#!/usr/bin/env node
import { createRequire } from "node:module";
import crypto from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const stompModulePath = path.resolve(__dirname, "../../frontend/node_modules/@stomp/stompjs/esm6/index.js");
const { Client } = await import(stompModulePath);

const API_URL = (process.env.JAMSYNC_API_URL || "http://localhost:8080").replace(/\/+$/, "");
const WS_URL = (process.env.JAMSYNC_WS_URL || API_URL.replace(/^http/, "ws") + "/ws-native").replace(/\/+$/, "");
const ADMIN_TOKEN = process.env.JAMSYNC_ADMIN_TOKEN || "";
const MODE = process.argv.find((a) => a.startsWith("--mode="))?.split("=")[1] || "all";
const STAGE_VUS = (process.env.JAMSYNC_VUS || "5,10,25,50")
  .split(",")
  .map((v) => Number(v.trim()))
  .filter((n) => Number.isFinite(n) && n > 0);
const STAGE_DURATION_MS = Number(process.env.JAMSYNC_STAGE_DURATION_MS || "6000");

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function percentile(sorted, p) {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return Number(sorted[idx].toFixed(2));
}

function summarizeLatencies(samples) {
  const sorted = [...samples].sort((a, b) => a - b);
  return {
    count: sorted.length,
    minMs: sorted.length ? Number(sorted[0].toFixed(2)) : 0,
    p50Ms: percentile(sorted, 50),
    p95Ms: percentile(sorted, 95),
    p99Ms: percentile(sorted, 99),
    maxMs: sorted.length ? Number(sorted[sorted.length - 1].toFixed(2)) : 0,
  };
}

async function timedRequest(method, urlPath, { token, body } = {}) {
  const start = performance.now();
  let status = 0;
  let data = null;
  try {
    const res = await fetch(`${API_URL}${urlPath}`, {
      method,
      headers: {
        ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    status = res.status;
    const text = await res.text();
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = text;
    }
  } catch (err) {
    status = 0;
    data = { error: err?.message || String(err) };
  }
  const durationMs = performance.now() - start;
  return { status, data, durationMs };
}

function unwrap(data) {
  return data && typeof data === "object" && "data" in data ? data.data : data;
}

async function scrapePrometheus() {
  if (!ADMIN_TOKEN) return null;
  const res = await fetch(`${API_URL}/actuator/prometheus`, {
    headers: { Authorization: `Bearer ${ADMIN_TOKEN}` },
  });
  if (!res.ok) return null;
  const text = await res.text();
  const extract = (regex) => {
    const m = text.match(regex);
    return m ? Number(m[1]) : null;
  };
  return {
    jvmHeapUsedMb: (() => {
      const matches = [...text.matchAll(/^jvm_memory_used_bytes\{[^}]*area="heap"[^}]*\}\s+([0-9eE.+_-]+)$/gm)];
      if (!matches.length) return null;
      return Number((matches.reduce((sum, m) => sum + Number(m[1]), 0) / (1024 * 1024)).toFixed(2));
    })(),
    processCpuPct: (() => {
      const v = extract(/^process_cpu_usage\{[^}]*\}\s+([0-9eE.+_-]+)$/m);
      return v !== null ? Number((v * 100).toFixed(2)) : null;
    })(),
    hikariActive: extract(/^hikaricp_connections_active\{[^}]*\}\s+([0-9eE.+_-]+)$/m),
    hikariPending: extract(/^hikaricp_connections_pending\{[^}]*\}\s+([0-9eE.+_-]+)$/m),
    hikariMax: extract(/^hikaricp_connections_max\{[^}]*\}\s+([0-9eE.+_-]+)$/m),
    hikariTimeoutTotal: extract(/^hikaricp_connections_timeout_total\{[^}]*\}\s+([0-9eE.+_-]+)$/m),
    wsActive: extract(/^jamsync_websocket_connections_active\{[^}]*\}\s+([0-9eE.+_-]+)$/m),
    roomsActive: extract(/^jamsync_rooms_active\{[^}]*\}\s+([0-9eE.+_-]+)$/m),
    participantsActive: extract(/^jamsync_participants_active\{[^}]*\}\s+([0-9eE.+_-]+)$/m),
    dbFailuresTotal: (() => {
      const matches = [...text.matchAll(/^jamsync_db_failures_total\{[^}]*\}\s+([0-9eE.+_-]+)$/gm)];
      return matches.reduce((sum, m) => sum + Number(m[1]), 0);
    })(),
    redisFailuresTotal: (() => {
      const matches = [...text.matchAll(/^jamsync_redis_operations_total\{[^}]*outcome="failure"[^}]*\}\s+([0-9eE.+_-]+)$/gm)];
      return matches.reduce((sum, m) => sum + Number(m[1]), 0);
    })(),
  };
}

async function measureWsEventLatency(roomCode, listenerToken, hostToken) {
  return new Promise(async (resolve, reject) => {
    const client = new Client({
      webSocketFactory: () => new globalThis.WebSocket(WS_URL),
      connectHeaders: { Authorization: `Bearer ${listenerToken}` },
      reconnectDelay: 0,
    });
    const samples = [];
    let sendTs = 0;
    let pendingResolve = null;

    const timer = setTimeout(() => {
      void client.deactivate();
      reject(new Error("Timed out waiting for baseline STOMP event"));
    }, 10000);

    client.onConnect = async () => {
      client.subscribe(`/topic/rooms/${roomCode}`, (msg) => {
        const parsed = JSON.parse(msg.body);
        if (parsed.type === "BROADCAST_STARTED" || parsed.type === "BROADCAST_STOPPED") {
          const rtt = performance.now() - sendTs;
          samples.push(rtt);
          if (pendingResolve) {
            const fn = pendingResolve;
            pendingResolve = null;
            fn();
          }
        }
      });

      await sleep(150);
      for (let i = 0; i < 6; i++) {
        const broadcasting = i % 2 === 0;
        const donePromise = new Promise((r) => { pendingResolve = r; });
        sendTs = performance.now();
        const res = await timedRequest("POST", `/api/v1/streaming/rooms/${roomCode}/broadcast`, {
          token: hostToken,
          body: { broadcasting, sourceType: "BROWSER_TAB_AUDIO", sourceLabel: `Baseline ${i}` },
        });
        if (res.status !== 200) {
          clearTimeout(timer);
          await client.deactivate();
          return reject(new Error(`Broadcast toggle failed status=${res.status}`));
        }
        await donePromise;
      }
      clearTimeout(timer);
      await client.deactivate();
      resolve(summarizeLatencies(samples));
    };

    client.onStompError = (f) => {
      clearTimeout(timer);
      reject(new Error(`STOMP error: ${f.headers["message"]}`));
    };

    client.activate();
  });
}

async function runBaseline() {
  const createdRooms = [];
  const results = {};

  // 1. Health endpoints (20 sequential probes)
  for (const [label, path] of [
    ["health", "/actuator/health"],
    ["liveness", "/actuator/health/liveness"],
    ["readiness", "/actuator/health/readiness"],
  ]) {
    const latencies = [];
    for (let i = 0; i < 20; i++) {
      const r = await timedRequest("GET", path);
      if (r.status !== 200) throw new Error(`${path} returned ${r.status}`);
      latencies.push(r.durationMs);
    }
    results[label] = summarizeLatencies(latencies);
  }

  // 2. Register + Login (8 iterations within rate-limit budget)
  const regLatencies = [];
  const loginLatencies = [];
  let primaryHostToken = null;
  let primaryListenerToken = null;
  for (let i = 0; i < 4; i++) {
    const suffix = `${Date.now().toString(36)}_${i}_${crypto.randomBytes(2).toString("hex")}`;
    const reg = await timedRequest("POST", "/api/v1/auth/register", {
      body: { username: `perf_${suffix}`.slice(0, 28), email: `perf_${suffix}@example.com`, password: "PerfPassword123!" },
    });
    if (reg.status === 201 || reg.status === 200) {
      regLatencies.push(reg.durationMs);
      const token = unwrap(reg.data).accessToken;
      if (i === 0) primaryHostToken = token;
      if (i === 1) primaryListenerToken = token;

      const login = await timedRequest("POST", "/api/v1/auth/login", {
        body: { identifier: `perf_${suffix}@example.com`, password: "PerfPassword123!" },
      });
      if (login.status === 200) loginLatencies.push(login.durationMs);
    }
  }
  results.register = summarizeLatencies(regLatencies);
  results.login = summarizeLatencies(loginLatencies);

  // 3. Guest auth (6 iterations)
  const guestLatencies = [];
  for (let i = 0; i < 6; i++) {
    const r = await timedRequest("POST", "/api/v1/auth/guest", { body: { displayName: `PerfGuest_${i}` } });
    if (r.status === 200 || r.status === 201) guestLatencies.push(r.durationMs);
  }
  results.guestAuth = summarizeLatencies(guestLatencies);

  // 4. Room Create / Join / Details / Invitation / Streaming Token / End (10 iterations)
  const createLat = [];
  const joinLat = [];
  const detailLat = [];
  const inviteLat = [];
  const resolveInviteLat = [];
  const lkTokenLat = [];
  const endLat = [];

  for (let i = 0; i < 8; i++) {
    const cr = await timedRequest("POST", "/api/v1/rooms", {
      token: primaryHostToken,
      body: { name: `Baseline Room ${i}`, visibility: "PUBLIC", maxParticipants: 50 },
    });
    if (cr.status !== 201 && cr.status !== 200) throw new Error(`Create room failed status=${cr.status} body=${JSON.stringify(cr.data)}`);
    createLat.push(cr.durationMs);
    const roomCode = unwrap(cr.data).room.roomCode;
    createdRooms.push(roomCode);

    const jr = await timedRequest("POST", "/api/v1/rooms/join", {
      token: primaryListenerToken,
      body: { roomCode, displayName: "ListenerOne" },
    });
    if (jr.status !== 200) throw new Error(`Join room failed status=${jr.status} body=${JSON.stringify(jr.data)}`);
    joinLat.push(jr.durationMs);

    const dr = await timedRequest("GET", `/api/v1/rooms/${roomCode}`, { token: primaryHostToken });
    if (dr.status === 200) detailLat.push(dr.durationMs);

    const ir = await timedRequest("POST", `/api/v1/rooms/${roomCode}/invitations`, {
      token: primaryHostToken,
      body: { expiresInHours: 1 },
    });
    if (ir.status === 201 || ir.status === 200) {
      inviteLat.push(ir.durationMs);
      const invToken = unwrap(ir.data).invitationToken;
      const ri = await timedRequest("GET", `/api/v1/rooms/invitations/${invToken}`);
      if (ri.status === 200) resolveInviteLat.push(ri.durationMs);
    }

    const tr = await timedRequest("POST", `/api/v1/streaming/rooms/${roomCode}/token`, { token: primaryListenerToken });
    if (tr.status === 200) lkTokenLat.push(tr.durationMs);

    if (i === 0) {
      results.wsEventPropagation = await measureWsEventLatency(roomCode, primaryListenerToken, primaryHostToken);
    }

    const er = await timedRequest("POST", `/api/v1/rooms/${roomCode}/end`, { token: primaryHostToken });
    if (er.status === 200) endLat.push(er.durationMs);
  }

  results.createRoom = summarizeLatencies(createLat);
  results.joinRoom = summarizeLatencies(joinLat);
  results.roomDetails = summarizeLatencies(detailLat);
  results.createInvitation = summarizeLatencies(inviteLat);
  results.resolveInvitation = summarizeLatencies(resolveInviteLat);
  results.livekitToken = summarizeLatencies(lkTokenLat);
  results.endRoom = summarizeLatencies(endLat);

  return { baseline: results, prom: await scrapePrometheus() };
}

async function seedUserPool(count) {
  // Space registrations slightly or reuse up to 10 registered accounts + many guest accounts?
  // Remember RateLimitingFilter limits auth to 30/min per IP cleanly!
  // Let's register 4 host accounts (within budget) and 1 shared load room per VU capped by pool size cleanly.
  const hosts = [];
  for (let i = 0; i < count; i++) {
    const suffix = `ld_${Date.now().toString(36)}_${i}_${crypto.randomBytes(2).toString("hex")}`;
    const reg = await timedRequest("POST", "/api/v1/auth/register", {
      body: { username: suffix.slice(0, 28), email: `${suffix}@example.com`, password: "PerfPassword123!" },
    });
    if (reg.status !== 200 && reg.status !== 201) {
      if (hosts.length > 0) break;
      throw new Error(`Seed host failed status=${reg.status} body=${JSON.stringify(reg.data)}`);
    }
    hosts.push(unwrap(reg.data).accessToken);
  }
  return hosts;
}

async function runStageLoad(vus, seedHosts) {
  const steadyRooms = [];
  for (let i = 0; i < seedHosts.length; i++) {
    const token = seedHosts[i];
    const cr = await timedRequest("POST", "/api/v1/rooms", {
      token,
      body: { name: `Steady Load Room ${i}`, visibility: "PUBLIC", maxParticipants: 100 },
    });
    if (cr.status === 200 || cr.status === 201) {
      const roomCode = unwrap(cr.data).room.roomCode;
      // Add another registered user from seedHosts as listener cleanly
      const listenerToken = seedHosts[(i + 1) % seedHosts.length];
      await timedRequest("POST", "/api/v1/rooms/join", {
        token: listenerToken,
        body: { roomCode, displayName: `SteadyListener_${i}` },
      });
      const invRes = await timedRequest("POST", `/api/v1/rooms/${roomCode}/invitations`, {
        token,
        body: { expiresInHours: 1 },
      });
      const invitationToken = invRes.status === 201 || invRes.status === 200 ? unwrap(invRes.data).invitationToken : null;
      steadyRooms.push({ roomCode, hostToken: token, listenerToken, invitationToken });
    }
  }
  if (!steadyRooms.length) throw new Error("Failed creating steady rooms");

  const statusCounts = {};
  const latencies = [];
  const byOp = {};
  const endTime = performance.now() + STAGE_DURATION_MS;
  const promBefore = await scrapePrometheus();

  const record = (op, res) => {
    statusCounts[res.status] = (statusCounts[res.status] || 0) + 1;
    latencies.push(res.durationMs);
    if (!byOp[op]) byOp[op] = [];
    byOp[op].push(res.durationMs);
  };

  const tStart = performance.now();
  await Promise.all(
    Array.from({ length: vus }, async (_, vuIdx) => {
      const ctx = steadyRooms[vuIdx % steadyRooms.length];
      let iter = 0;
      while (performance.now() < endTime) {
        iter++;
        const mod = iter % 12;
        if (mod === 0) {
          record("health_readiness", await timedRequest("GET", "/actuator/health/readiness"));
        } else if (mod === 1 || mod === 2) {
          record("list_public", await timedRequest("GET", "/api/v1/rooms/public"));
        } else if (mod === 3 || mod === 4) {
          record("room_details", await timedRequest("GET", `/api/v1/rooms/${ctx.roomCode}`, { token: ctx.hostToken }));
        } else if (mod === 5) {
          record("participants_list", await timedRequest("GET", `/api/v1/rooms/${ctx.roomCode}/participants`, { token: ctx.hostToken }));
        } else if (mod === 6) {
          record("participant_conn_status", await timedRequest("PATCH", `/api/v1/rooms/${ctx.roomCode}/connection-status`, {
            token: ctx.listenerToken,
            body: { status: iter % 24 === 6 ? "RECONNECTING" : "CONNECTED" },
          }));
        } else if (mod === 7 || mod === 8) {
          record("streaming_token", await timedRequest("POST", `/api/v1/streaming/rooms/${ctx.roomCode}/token`, { token: ctx.listenerToken }));
        } else if (mod === 9) {
          record("create_invitation", await timedRequest("POST", `/api/v1/rooms/${ctx.roomCode}/invitations`, {
            token: ctx.hostToken,
            body: { expiresInHours: 1 },
          }));
        } else if (mod === 10) {
          record("broadcast_toggle", await timedRequest("POST", `/api/v1/streaming/rooms/${ctx.roomCode}/broadcast`, {
            token: ctx.hostToken,
            body: { broadcasting: (iter % 2 === 0), sourceType: "BROWSER_TAB_AUDIO", sourceLabel: `VU-${vuIdx}` },
          }));
        } else {
          const cr = await timedRequest("POST", "/api/v1/rooms", {
            token: ctx.hostToken,
            body: { name: `Ephemeral ${vuIdx}-${iter}`, visibility: "PUBLIC", maxParticipants: 25 },
          });
          record("create_room", cr);
          if (cr.status === 200 || cr.status === 201) {
            const rc = unwrap(cr.data).room.roomCode;
            record("end_room", await timedRequest("POST", `/api/v1/rooms/${rc}/end`, { token: ctx.hostToken }));
          }
        }
      }
    })
  );
  const elapsedSec = (performance.now() - tStart) / 1000;
  const promAfter = await scrapePrometheus();

  // Clean up steady rooms
  for (const r of steadyRooms) {
    await timedRequest("POST", `/api/v1/rooms/${r.roomCode}/end`, { token: r.hostToken });
  }

  const totalRequests = latencies.length;
  const errorsNon2xx = Object.entries(statusCounts)
    .filter(([code]) => Number(code) < 200 || Number(code) >= 300)
    .reduce((sum, [, count]) => sum + count, 0);

  return {
    vus,
    elapsedSec: Number(elapsedSec.toFixed(2)),
    totalRequests,
    rps: Number((totalRequests / elapsedSec).toFixed(2)),
    errorRatePct: Number(((errorsNon2xx / Math.max(1, totalRequests)) * 100).toFixed(2)),
    statusCounts,
    overallLatency: summarizeLatencies(latencies),
    byOpLatency: Object.fromEntries(Object.entries(byOp).map(([k, arr]) => [k, summarizeLatencies(arr)])),
    prometheusAfter: promAfter,
    deltaDbFailures: promBefore && promAfter ? promAfter.dbFailuresTotal - promBefore.dbFailuresTotal : null,
    deltaRedisFailures: promBefore && promAfter ? promAfter.redisFailuresTotal - promBefore.redisFailuresTotal : null,
  };
}

async function main() {
  const report = {
    apiUrl: API_URL,
    wsUrl: WS_URL,
    timestamp: new Date().toISOString(),
  };

  if (MODE === "baseline" || MODE === "all") {
    report.baseline = await runBaseline();
  }

  if (MODE === "load" || MODE === "all") {
    // Pause briefly only if needed to respect auth rate limit window (30/min) after baseline
    if (MODE === "all") {
      await sleep(2000);
    }
    const seedHosts = await seedUserPool(5);
    report.loadStages = [];
    for (const vus of STAGE_VUS) {
      report.loadStages.push(await runStageLoad(vus, seedHosts));
      await sleep(1000);
    }
  }

  console.log(JSON.stringify(report, null, 2));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
