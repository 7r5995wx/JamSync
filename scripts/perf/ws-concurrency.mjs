#!/usr/bin/env node
import crypto from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const stompModulePath = path.resolve(__dirname, "../../frontend/node_modules/@stomp/stompjs/esm6/index.js");
const { Client } = await import(stompModulePath);

const API_URL = (process.env.JAMSYNC_API_URL || "http://localhost:8080").replace(/\/+$/, "");
const WS_URL = (process.env.JAMSYNC_WS_URL || API_URL.replace(/^http/, "ws") + "/ws-native").replace(/\/+$/, "");
const ADMIN_TOKEN = process.env.JAMSYNC_ADMIN_TOKEN || "";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function percentile(sorted, p) {
  if (!sorted.length) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return Number(sorted[idx].toFixed(2));
}

async function api(method, urlPath, { token, body } = {}) {
  const res = await fetch(`${API_URL}${urlPath}`, {
    method,
    headers: {
      ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = text;
  }
  return { status: res.status, data: json?.data ?? json };
}

async function getWsActiveMetric() {
  if (!ADMIN_TOKEN) return null;
  const res = await fetch(`${API_URL}/actuator/prometheus`, {
    headers: { Authorization: `Bearer ${ADMIN_TOKEN}` },
  });
  if (!res.ok) return null;
  const text = await res.text();
  const m = text.match(/^jamsync_websocket_connections_active\{[^}]*\}\s+([0-9eE.+_-]+)$/m);
  return m ? Number(m[1]) : null;
}

function connectStompClient({ token, topic, onMessage, onErrorFrame, reconnectDelay = 500 }) {
  return new Promise((resolve, reject) => {
    const client = new Client({
      webSocketFactory: () => new globalThis.WebSocket(WS_URL),
      connectHeaders: token ? { Authorization: `Bearer ${token}` } : {},
      reconnectDelay,
      heartbeatIncoming: 5000,
      heartbeatOutgoing: 5000,
    });
    let resolved = false;
    const timer = setTimeout(() => {
      if (!resolved) {
        resolved = true;
        void client.deactivate();
        reject(new Error("STOMP connect timeout"));
      }
    }, 10000);

    client.onConnect = () => {
      if (topic) {
        client.subscribe(topic, (msg) => {
          onMessage?.(JSON.parse(msg.body), performance.now());
        });
      }
      if (!resolved) {
        resolved = true;
        clearTimeout(timer);
        resolve(client);
      }
    };

    client.onStompError = (frame) => {
      onErrorFrame?.(frame);
      if (!resolved) {
        resolved = true;
        clearTimeout(timer);
        reject(new Error(`STOMP_ERROR:${frame.headers["message"] || "unknown"}`));
      }
    };

    client.onWebSocketClose = (ev) => {
      if (!resolved && ev?.code && ev.code !== 1000) {
        resolved = true;
        clearTimeout(timer);
        reject(new Error(`WS_CLOSED:${ev.code}`));
      }
    };

    client.activate();
  });
}

async function testConcurrentFanout(concurrency, hostToken, guestTokens, roomCode) {
  const perClientReceived = Array.from({ length: concurrency }, () => []);
  const clients = [];
  const connectStart = performance.now();

  await Promise.all(
    Array.from({ length: concurrency }, async (_, i) => {
      const token = guestTokens[i % guestTokens.length];
      const c = await connectStompClient({
        token,
        topic: `/topic/rooms/${roomCode}`,
        onMessage: (evt, recvAt) => {
          perClientReceived[i].push({ ...evt, recvAt });
        },
        reconnectDelay: 0,
      });
      clients.push(c);
    })
  );
  const connectMs = Number((performance.now() - connectStart).toFixed(2));
  await sleep(250);

  // Trigger 5 concurrent/sequential room events while all subscribers listen
  const sentLabels = [];
  const sendTimestamps = [];
  for (let round = 0; round < 5; round++) {
    const label = `FanoutRound_${concurrency}_${round}`;
    sentLabels.push(label);
    sendTimestamps.push(performance.now());
    const res = await api("POST", `/api/v1/streaming/rooms/${roomCode}/broadcast`, {
      token: hostToken,
      body: { broadcasting: round % 2 === 0, sourceType: "BROWSER_TAB_AUDIO", sourceLabel: label },
    });
    if (res.status !== 200) throw new Error(`Broadcast update failed status=${res.status}`);
    await sleep(60);
  }

  // Wait up to 3s for all events across all N clients
  const deadline = performance.now() + 3000;
  while (performance.now() < deadline) {
    if (perClientReceived.every((list) => list.length >= 5)) break;
    await sleep(50);
  }

  // Validate delivery, ordering, and duplicates
  let missingEvents = 0;
  let duplicateSeqs = 0;
  let outOfOrder = 0;
  const fanoutLastLatencies = [];

  for (let round = 0; round < 5; round++) {
    const label = sentLabels[round];
    const arrivalTimes = [];
    for (const list of perClientReceived) {
      const match = list.find((e) => e.payload?.sourceLabel === label);
      if (match) {
        arrivalTimes.push(match.recvAt - sendTimestamps[round]);
      } else {
        missingEvents++;
      }
    }
    if (arrivalTimes.length) {
      fanoutLastLatencies.push(Math.max(...arrivalTimes));
    }
  }

  for (const list of perClientReceived) {
    const seenSeq = new Set();
    let lastSeq = -1;
    for (const e of list) {
      if (seenSeq.has(e.sequence)) duplicateSeqs++;
      seenSeq.add(e.sequence);
      if (e.sequence < lastSeq) outOfOrder++;
      lastSeq = e.sequence;
    }
  }

  await Promise.all(clients.map((c) => c.deactivate()));
  await sleep(150);

  fanoutLastLatencies.sort((a, b) => a - b);
  return {
    concurrency,
    connectTotalMs: connectMs,
    eventsExpected: concurrency * 5,
    missingEvents,
    duplicateSeqs,
    outOfOrder,
    lastSubscriberFanoutP50Ms: percentile(fanoutLastLatencies, 50),
    lastSubscriberFanoutMaxMs: fanoutLastLatencies.length ? Number(Math.max(...fanoutLastLatencies).toFixed(2)) : 0,
  };
}

async function testConnectDisconnectChurn(cycles, token, roomCode) {
  const beforeWsActive = await getWsActiveMetric();
  for (let i = 0; i < cycles; i++) {
    const c = await connectStompClient({ token, topic: `/topic/rooms/${roomCode}`, reconnectDelay: 0 });
    await c.deactivate();
  }
  await sleep(500);
  const afterWsActive = await getWsActiveMetric();
  return { cycles, beforeWsActive, afterWsActive };
}

async function testNetworkInterruptionReconnect(hostToken, listenerToken, roomCode) {
  const receivedAfterReconnect = [];
  let connectCount = 0;

  const client = await new Promise((resolve, reject) => {
    const c = new Client({
      webSocketFactory: () => new globalThis.WebSocket(WS_URL),
      connectHeaders: { Authorization: `Bearer ${listenerToken}` },
      reconnectDelay: 250,
    });
    const timer = setTimeout(() => reject(new Error("Reconnect setup timeout")), 10000);
    c.onConnect = () => {
      connectCount++;
      c.subscribe(`/topic/rooms/${roomCode}`, (msg) => {
        receivedAfterReconnect.push(JSON.parse(msg.body));
      });
      if (connectCount === 1) {
        clearTimeout(timer);
        resolve(c);
      }
    };
    c.onStompError = (f) => reject(new Error(f.headers["message"]));
    c.activate();
  });

  // Abruptly force-drop underlying socket (simulating transient network drop)
  await client.forceDisconnect();
  const deadline = performance.now() + 6000;
  while (performance.now() < deadline && connectCount < 2) {
    await sleep(50);
  }
  const reconnected = connectCount >= 2;
  if (reconnected) {
    await sleep(150);
    await api("POST", `/api/v1/rooms/${roomCode}/lock`, { token: hostToken, body: { locked: true } });
    const evtDeadline = performance.now() + 3000;
    while (performance.now() < evtDeadline && !receivedAfterReconnect.some((e) => e.type === "ROOM_LOCKED")) {
      await sleep(50);
    }
    await api("POST", `/api/v1/rooms/${roomCode}/lock`, { token: hostToken, body: { locked: false } });
  }
  await client.deactivate();
  return {
    connectCount,
    reconnected,
    receivedRoomLockedAfterReconnect: receivedAfterReconnect.some((e) => e.type === "ROOM_LOCKED"),
  };
}

async function testSecurityAndAuthz(privateRoomCode, outsiderToken) {
  let unauthorizedRejected = false;
  try {
    const badClient = await connectStompClient({ token: "invalid.jwt.token", reconnectDelay: 0 });
    await badClient.deactivate();
  } catch (err) {
    unauthorizedRejected = err.message.includes("STOMP_ERROR") || err.message.includes("WS_CLOSED");
  }

  let privateSubscribeRejected = false;
  let errorFrameMessage = "";
  const client = await connectStompClient({
    token: outsiderToken,
    topic: null,
    reconnectDelay: 0,
    onErrorFrame: (f) => {
      privateSubscribeRejected = true;
      errorFrameMessage = f.headers["message"] || "";
    },
  });
  client.subscribe(`/topic/rooms/${privateRoomCode}`, () => {});
  await sleep(600);
  await client.deactivate();

  return { unauthorizedRejected, privateSubscribeRejected, errorFrameMessage };
}

async function testConcurrentStateUpdates(hostToken, roomCode) {
  const received = [];
  const listener = await connectStompClient({
    token: hostToken,
    topic: `/topic/rooms/${roomCode}`,
    reconnectDelay: 0,
    onMessage: (evt) => received.push(evt),
  });
  await sleep(150);

  // Fire 10 concurrent vibe messages over WS + 4 concurrent HTTP lock flips
  for (let i = 0; i < 10; i++) {
    listener.publish({
      destination: `/app/rooms/${roomCode}/vibe`,
      body: JSON.stringify({ content: `Concurrent vibe #${i}`, reaction: false }),
    });
  }
  await Promise.all([
    api("POST", `/api/v1/rooms/${roomCode}/lock`, { token: hostToken, body: { locked: true } }),
    api("POST", `/api/v1/rooms/${roomCode}/lock`, { token: hostToken, body: { locked: false } }),
    api("POST", `/api/v1/rooms/${roomCode}/lock`, { token: hostToken, body: { locked: true } }),
    api("POST", `/api/v1/rooms/${roomCode}/lock`, { token: hostToken, body: { locked: false } }),
  ]);

  await sleep(800);
  await listener.deactivate();
  const seqs = received.map((e) => e.sequence);
  const uniqueSeqs = new Set(seqs);
  return {
    eventsReceived: received.length,
    uniqueSequences: uniqueSeqs.size,
    hasDuplicateSequences: seqs.length !== uniqueSeqs.size,
  };
}

async function main() {
  const hostSuffix = `ws_${Date.now().toString(36)}_${crypto.randomBytes(2).toString("hex")}`;
  const hostReg = await api("POST", "/api/v1/auth/register", {
    body: { username: `${hostSuffix}_h`.slice(0, 28), email: `${hostSuffix}_h@example.com`, password: "PerfPassword123!" },
  });
  const outsiderReg = await api("POST", "/api/v1/auth/register", {
    body: { username: `${hostSuffix}_o`.slice(0, 28), email: `${hostSuffix}_o@example.com`, password: "PerfPassword123!" },
  });
  if (hostReg.status !== 201 && hostReg.status !== 200) {
    throw new Error(`Register failed status=${hostReg.status}`);
  }
  const hostToken = hostReg.data.accessToken;
  const outsiderToken = outsiderReg.data.accessToken;

  const publicRoom = await api("POST", "/api/v1/rooms", {
    token: hostToken,
    body: { name: "WS Concurrency Room", visibility: "PUBLIC", maxParticipants: 100 },
  });
  const roomCode = publicRoom.data.room.roomCode;

  const privateRoom = await api("POST", "/api/v1/rooms", {
    token: hostToken,
    body: { name: "WS Private Room", visibility: "PRIVATE", maxParticipants: 20 },
  });
  const privateRoomCode = privateRoom.data.room.roomCode;

  // Pool of guest listener tokens (within guest auth limit cleanly: 5 tokens)
  const guestTokens = [hostToken];
  for (let i = 0; i < 4; i++) {
    const g = await api("POST", "/api/v1/rooms/join", {
      body: { roomCode, displayName: `WsGuest_${i}` },
    });
    if (g.status === 200 && g.data?.guestAuth?.accessToken) {
      guestTokens.push(g.data.guestAuth.accessToken);
    }
  }

  const fanoutResults = [];
  for (const n of [10, 25, 50]) {
    fanoutResults.push(await testConcurrentFanout(n, hostToken, guestTokens, roomCode));
  }

  const churn = await testConnectDisconnectChurn(30, guestTokens[0], roomCode);
  const reconnect = await testNetworkInterruptionReconnect(hostToken, guestTokens[1] || hostToken, roomCode);
  const authz = await testSecurityAndAuthz(privateRoomCode, outsiderToken);
  const concurrentState = await testConcurrentStateUpdates(hostToken, roomCode);

  await api("POST", `/api/v1/rooms/${roomCode}/end`, { token: hostToken });
  await api("POST", `/api/v1/rooms/${privateRoomCode}/end`, { token: hostToken });
  await sleep(300);
  const finalWsActive = await getWsActiveMetric();

  console.log(JSON.stringify({
    wsUrl: WS_URL,
    fanoutResults,
    churn,
    reconnect,
    authz,
    concurrentState,
    finalWsActive,
  }, null, 2));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
