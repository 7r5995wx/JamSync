import http from "node:http";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const APP_URL = (process.env.JAMSYNC_E2E_APP_URL || "http://localhost:3000").replace(/\/+$/, "");
const API_URL = (process.env.JAMSYNC_E2E_API_URL || "http://localhost:8080").replace(/\/+$/, "");

function resolveChromeBinary() {
  const candidates = [
    process.env.CHROME_PATH,
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/Applications/Chromium.app/Contents/MacOS/Chromium",
    "/usr/bin/google-chrome",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
  ].filter(Boolean);

  for (const bin of candidates) {
    if (fs.existsSync(bin)) {
      return bin;
    }
  }
  throw new Error("Could not find Chrome/Chromium binary. Set CHROME_PATH env var.");
}

const CHROME = resolveChromeBinary();
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function assert(cond, msg) {
  if (!cond) {
    throw new Error(`ASSERTION FAILED: ${msg}`);
  }
}

function startToneServer() {
  const server = http.createServer((_req, res) => {
    res.writeHead(200, { "Content-Type": "text/html" });
    res.end(`<!doctype html>
      <html>
        <head><title>JamSync Tone Source</title></head>
        <body style="font-family:sans-serif;background:#111;color:#fff">
          <h1>JamSync Synthetic Tone Source</h1>
          <script>
            window.startTone = async (freq = 440) => {
              if (!window.__toneCtx) {
                const ctx = new AudioContext();
                await ctx.resume();
                const osc = ctx.createOscillator();
                const gain = ctx.createGain();
                osc.type = "sine";
                osc.frequency.value = freq;
                gain.gain.value = 0.25;
                osc.connect(gain);
                gain.connect(ctx.destination);
                osc.start();
                window.__toneCtx = ctx;
              }
              return window.__toneCtx.state;
            };
          </script>
        </body>
      </html>`);
  });
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve({ server, port: server.address().port }));
  });
}

const openCdpClients = new Set();

class CdpClient {
  constructor(wsUrl) {
    this.wsUrl = wsUrl;
    this.id = 1;
    this.pending = new Map();
    this.ws = null;
  }

  async connect() {
    this.ws = new WebSocket(this.wsUrl);
    openCdpClients.add(this);
    await new Promise((resolve, reject) => {
      this.ws.onopen = resolve;
      this.ws.onerror = reject;
    });
    this.ws.addEventListener("message", (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(JSON.stringify(msg.error)));
        else resolve(msg.result);
      }
    });
    await this.send("Runtime.enable");
    await this.send("Page.enable");
  }

  send(method, params = {}) {
    return new Promise((resolve, reject) => {
      const reqId = this.id++;
      this.pending.set(reqId, { resolve, reject });
      this.ws.send(JSON.stringify({ id: reqId, method, params }));
    });
  }

  async injectPeerConnectionObserverOnNewDoc() {
    const script = `
      (() => {
        if (window.__jamPcHooked) return;
        window.__jamPcHooked = true;
        window.__jamPcs = [];
        const OrigPC = window.RTCPeerConnection;
        window.RTCPeerConnection = function(...args) {
          const pc = new OrigPC(...args);
          window.__jamPcs.push(pc);
          return pc;
        };
        window.RTCPeerConnection.prototype = OrigPC.prototype;
        Object.setPrototypeOf(window.RTCPeerConnection, OrigPC);
      })();
    `;
    await this.send("Page.addScriptToEvaluateOnNewDocument", { source: script });
  }

  async eval(expression, userGesture = true) {
    const res = await this.send("Runtime.evaluate", {
      expression,
      awaitPromise: true,
      returnByValue: true,
      userGesture,
    });
    if (res.exceptionDetails) {
      throw new Error(`Eval exception: ${JSON.stringify(res.exceptionDetails)}`);
    }
    return res.result?.value;
  }

  async navigate(url) {
    await this.send("Page.navigate", { url });
    for (let i = 0; i < 50; i++) {
      const ready = await this.eval(
        `document.readyState === "complete" && Boolean(document.body) && document.body.innerText.length > 0`
      ).catch(() => false);
      if (ready) break;
      await sleep(150);
    }
    await sleep(300);
  }

  close() {
    try {
      this.ws?.close();
    } catch {
      // Ignore socket close error
    }
  }
}

async function launchChrome({ cdpPort, extraArgs = [], startUrl }) {
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), `jamsync-e2e-${cdpPort}-`));
  const proc = spawn(
    CHROME,
    [
      "--headless=new",
      "--no-first-run",
      "--no-default-browser-check",
      "--disable-gpu",
      "--disable-background-timer-throttling",
      "--disable-renderer-backgrounding",
      "--disable-backgrounding-occluded-windows",
      "--enable-usermedia-screen-capturing",
      `--remote-debugging-port=${cdpPort}`,
      `--user-data-dir=${userDataDir}`,
      ...extraArgs,
      startUrl,
    ],
    { stdio: ["ignore", "pipe", "pipe"] }
  );

  let stderr = "";
  proc.stderr.on("data", (d) => {
    stderr += d.toString();
  });

  for (let i = 0; i < 60; i++) {
    try {
      const res = await fetch(`http://127.0.0.1:${cdpPort}/json/list`);
      if (res.ok) {
        const list = await res.json();
        if (list.length > 0) {
          return {
            proc,
            cdpPort,
            cleanup: () => {
              try {
                proc.kill("SIGKILL");
              } catch {
                // Ignore kill error
              }
              try {
                fs.rmSync(userDataDir, { recursive: true, force: true });
              } catch {
                // Ignore temp cleanup race
              }
            },
          };
        }
      }
    } catch {
      // Retry until CDP ready
    }
    await sleep(200);
  }
  try {
    proc.kill("SIGKILL");
  } catch {
    // Ignore
  }
  try {
    fs.rmSync(userDataDir, { recursive: true, force: true });
  } catch {
    // Ignore
  }
  throw new Error(`Chrome on CDP port ${cdpPort} failed to start: ${stderr}`);
}

async function newTab(cdpPort, url = "about:blank") {
  const res = await fetch(`http://127.0.0.1:${cdpPort}/json/new?${encodeURIComponent(url)}`, {
    method: "PUT",
  });
  const target = await res.json();
  const client = new CdpClient(target.webSocketDebuggerUrl);
  await client.connect();
  return { target, client };
}

async function listTargets(cdpPort) {
  return await (await fetch(`http://127.0.0.1:${cdpPort}/json/list`)).json();
}

async function waitFor(fn, timeoutMs = 15000, desc = "condition", debugClient = null) {
  const deadline = Date.now() + timeoutMs;
  let lastErr;
  while (Date.now() < deadline) {
    try {
      const val = await fn();
      if (val) return val;
    } catch (err) {
      lastErr = err;
    }
    await sleep(250);
  }
  let diag = "";
  if (debugClient) {
    diag = await debugClient
      .eval(`JSON.stringify({ href: location.href, text: document.body?.innerText?.slice(0, 2500) })`)
      .catch(() => "");
  }
  throw new Error(
    `Timed out waiting for ${desc}${lastErr ? `: ${lastErr.message}` : ""}${diag ? ` [page=${diag}]` : ""}`
  );
}

async function reactSetInput(client, selector, value) {
  await client.eval(`(() => {
    const el = document.querySelector(${JSON.stringify(selector)});
    if (!el) throw new Error("Input not found: " + ${JSON.stringify(selector)});
    el.focus();
    const prev = el.value;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
    setter.call(el, ${JSON.stringify(value)});
    if (el._valueTracker) el._valueTracker.setValue(prev);
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
  })()`);
  await sleep(50);
}

async function clickByText(client, selector, textMatch) {
  const clicked = await client.eval(`(() => {
    const els = Array.from(document.querySelectorAll(${JSON.stringify(selector)}));
    const el = els.find((e) => !e.disabled && (e.textContent || "").includes(${JSON.stringify(textMatch)}));
    if (!el) return false;
    el.click();
    return true;
  })()`);
  assert(clicked, `Element '${selector}' matching '${textMatch}' not found or disabled`);
}

async function collectWebRtcStats(client) {
  return await client.eval(`(async () => {
    const pcs = window.__jamPcs || [];
    const results = [];
    for (let idx = 0; idx < pcs.length; idx++) {
      const pc = pcs[idx];
      const stats = await pc.getStats();
      const candidates = {};
      stats.forEach((r) => {
        if (r.type === "local-candidate" || r.type === "remote-candidate") {
          candidates[r.id] = r;
        }
      });
      const summary = {
        index: idx,
        connectionState: pc.connectionState,
        inboundAudio: [],
        outboundAudio: [],
        senderMaxBitrates: pc.getSenders()
          .filter((s) => s.track && s.track.kind === "audio")
          .map((s) => s.getParameters()?.encodings?.[0]?.maxBitrate ?? null),
        activeCandidatePairs: [],
        codecs: [],
      };
      stats.forEach((r) => {
        if (r.type === "inbound-rtp" && r.kind === "audio") {
          summary.inboundAudio.push({
            packetsReceived: r.packetsReceived,
            bytesReceived: r.bytesReceived,
            packetsLost: r.packetsLost,
            jitter: r.jitter,
          });
        }
        if (r.type === "outbound-rtp" && r.kind === "audio") {
          summary.outboundAudio.push({
            codecId: r.codecId,
            packetsSent: r.packetsSent,
            bytesSent: r.bytesSent,
            targetBitrate: r.targetBitrate,
          });
        }
        if (r.type === "codec") {
          summary.codecs.push({
            id: r.id,
            mimeType: r.mimeType,
            clockRate: r.clockRate,
            channels: r.channels,
            sdpFmtpLine: r.sdpFmtpLine,
          });
        }
        if (r.type === "candidate-pair" && (r.state === "succeeded" || r.nominated)) {
          const local = candidates[r.localCandidateId] || {};
          const remote = candidates[r.remoteCandidateId] || {};
          summary.activeCandidatePairs.push({
            state: r.state,
            nominated: r.nominated,
            localType: local.candidateType,
            localProtocol: local.protocol,
            remoteType: remote.candidateType,
          });
        }
      });
      results.push(summary);
    }
    return results;
  })()`);
}

async function measureAudioSignal(client) {
  return await client.eval(`(async () => {
    const audio = document.querySelector("audio");
    if (!audio) return { hasAudioEl: false };
    const srcObject = audio.srcObject;
    const tracks = srcObject && srcObject.getAudioTracks ? srcObject.getAudioTracks() : [];
    const base = {
      hasAudioEl: true,
      paused: audio.paused,
      muted: audio.muted,
      volume: audio.volume,
      hasSrcObject: Boolean(srcObject),
      trackCount: tracks.length,
    };
    if (!srcObject || tracks.length === 0) return base;

    const ctx = new AudioContext();
    await ctx.resume();
    const src = ctx.createMediaStreamSource(srcObject);
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 4096;
    src.connect(analyser);
    const timeBuf = new Float32Array(analyser.fftSize);
    const freqBuf = new Uint8Array(analyser.frequencyBinCount);

    let maxRms = 0;
    let peakHz = 0;
    for (let i = 0; i < 6; i++) {
      await new Promise((r) => setTimeout(r, 150));
      analyser.getFloatTimeDomainData(timeBuf);
      analyser.getByteFrequencyData(freqBuf);
      let sum = 0;
      for (const v of timeBuf) sum += v * v;
      const rms = Math.sqrt(sum / timeBuf.length);
      if (rms > maxRms) {
        maxRms = rms;
        let maxBin = 0;
        for (let b = 1; b < freqBuf.length; b++) {
          if (freqBuf[b] > freqBuf[maxBin]) maxBin = b;
        }
        peakHz = Math.round((maxBin * ctx.sampleRate) / analyser.fftSize);
      }
    }
    src.disconnect();
    analyser.disconnect();
    await ctx.close();
    return { ...base, maxRms, peakHz };
  })()`);
}

const results = [];
function pass(name, details) {
  console.log(`PASS [${name}]: ${details}`);
  results.push({ name, status: "PASS", details });
}

const { server: toneServer, port: tonePort } = await startToneServer();
let hostChrome = null;
let listenerChrome = null;
let coHostChrome = null;
let lateChrome = null;
let guardChrome = null;

try {
  // Verify backend health before running browsers
  const health = await fetch(`${API_URL}/actuator/health`).then((r) => r.json());
  assert(health.status === "UP", `Backend actuator not UP: ${JSON.stringify(health)}`);
  pass("0. Live Stack Ready", `${APP_URL} & ${API_URL} UP`);

  hostChrome = await launchChrome({
    cdpPort: 19322,
    extraArgs: [
      "--autoplay-policy=no-user-gesture-required",
      "--auto-select-tab-capture-source-by-title=JamSync Tone Source",
      `--unsafely-treat-insecure-origin-as-secure=http://localhost:${tonePort}`,
    ],
    startUrl: `http://localhost:${tonePort}/tone`,
  });

  const hostTargets = await listTargets(19322);
  const toneTab = new CdpClient(hostTargets[0].webSocketDebuggerUrl);
  await toneTab.connect();
  assert((await toneTab.eval("window.startTone(440)")) === "running", "Tone context failed");
  pass("1. Synthetic Tone Tab", `http://localhost:${tonePort}/tone generating 440Hz sine`);

  const { client: hostClient } = await newTab(19322, "about:blank");
  await hostClient.injectPeerConnectionObserverOnNewDoc();

  await hostClient.navigate(`${APP_URL}/register`);
  const suffix = Date.now().toString(36).slice(-5);
  const hostUser = `host_${suffix}`;
  await waitFor(() => hostClient.eval(`Boolean(document.querySelector('input[placeholder="dj_midnight"]'))`), 10000, "register form", hostClient);
  await reactSetInput(hostClient, 'input[placeholder="dj_midnight"]', hostUser);
  await reactSetInput(hostClient, 'input[type="email"]', `${hostUser}@example.com`);
  await reactSetInput(hostClient, 'input[type="password"]', "TestPass123!");
  await clickByText(hostClient, 'main button[type="submit"]', "Create Account");
  await waitFor(() => hostClient.eval(`window.location.pathname === "/"`), 15000, "host redirect", hostClient);
  pass("2. Host Account Created", hostUser);

  await clickByText(hostClient, "button", "Host a Listening Room");
  await waitFor(() => hostClient.eval(`Boolean(document.querySelector('input[placeholder*="Late Night"]'))`), 5000, "create modal", hostClient);
  await reactSetInput(hostClient, 'input[placeholder*="Late Night"]', "E2E Stereo Lounge");
  await clickByText(hostClient, "button", "Open Listening Room");

  const roomCode = await waitFor(async () => {
    const p = await hostClient.eval(`window.location.pathname`);
    const m = p.match(/^\/rooms\/(JAM-[A-Z0-9]+)$/);
    return m ? m[1] : null;
  }, 15000, "room navigation", hostClient);

  await waitFor(
    () => hostClient.eval(`(() => { const t = document.body.innerText.toLowerCase(); return t.includes("media connected") && t.includes("sync: connected"); })()`),
    15000,
    "host LiveKit & STOMP connected",
    hostClient
  );
  const has128KbpsCap = await hostClient.eval(
    `document.body.innerText.toLowerCase().includes("opus stereo (48khz) · 128 kbps")`
  );
  assert(has128KbpsCap, "Expected Browser Audio Capabilities banner to advertise Opus Stereo (48kHz) · 128 kbps");
  await clickByText(hostClient, "button", "Start Listening Party");
  await waitFor(() => hostClient.eval(`document.body.innerText.toUpperCase().includes("ACTIVE")`), 10000, "room ACTIVE after Start Party", hostClient);
  pass("3. Room Created & Started", `${roomCode} ACTIVE (no transactional race)`);

  // Launch Listener Chrome (default autoplay policy)
  listenerChrome = await launchChrome({ cdpPort: 19323, startUrl: "about:blank" });
  const listenerClient = new CdpClient((await listTargets(19323))[0].webSocketDebuggerUrl);
  await listenerClient.connect();
  await listenerClient.injectPeerConnectionObserverOnNewDoc();
  await listenerClient.navigate(`${APP_URL}/join/${roomCode}`);
  await waitFor(() => listenerClient.eval(`Boolean(document.querySelector('input[placeholder*="How should"]'))`), 10000, "join input", listenerClient);
  await reactSetInput(listenerClient, 'input[placeholder*="How should"]', `Listener_${suffix}`);
  await clickByText(listenerClient, "button", "Enter Listening Room");
  await waitFor(
    () => listenerClient.eval(`(() => { const t = document.body.innerText.toLowerCase(); return window.location.pathname === "/rooms/${roomCode}" && t.includes("listener stage") && t.includes("webrtc sfu receiver · read-only listener") && t.includes("sync: connected"); })()`),
    15000,
    "listener studio ready",
    listenerClient
  );

  const lToken = await listenerClient.eval(`(async () => {
    const t = localStorage.getItem("jamsync_access_token");
    return await (await fetch("${API_URL}/api/v1/streaming/rooms/${roomCode}/token", { method: "POST", headers: { Authorization: "Bearer " + t } })).json();
  })()`);
  assert(lToken.data.canPublish === false && lToken.data.canSubscribe === true, "Listener must have canPublish=false");
  pass("4. Listener Joined & Token Scoped", `Guest joined ${roomCode}; canPublish=false`);

  // Host starts sharing
  await hostClient.send("Page.bringToFront");
  await clickByText(hostClient, "button", "Share Browser Tab Audio");
  await waitFor(() => hostClient.eval(`document.body.innerText.toLowerCase().includes("on air — sharing tab audio")`), 15000, "host transmitting live", hostClient);
  pass("5. Host Browser-Tab Audio Broadcast", "Captured via native Chrome getDisplayMedia & published to LiveKit");

  await waitFor(
    () => listenerClient.eval(`document.body.innerText.toLowerCase().includes("receiving real-time browser tab audio") && Boolean(document.querySelector("audio")?.srcObject)`),
    15000,
    "listener audio track subscription",
    listenerClient
  );
  const sig1 = await measureAudioSignal(listenerClient);
  assert(sig1.maxRms > 0.01 && sig1.peakHz >= 415 && sig1.peakHz <= 465, `Expected ~440Hz non-silent audio, got ${JSON.stringify(sig1)}`);
  const hStats = await collectWebRtcStats(hostClient);
  const lStats = await collectWebRtcStats(listenerClient);
  const outPc = hStats.find((s) => s.outboundAudio.some((a) => a.bytesSent > 0));
  const outRtp = outPc?.outboundAudio.find((a) => a.bytesSent > 0);
  const outCodec = outPc?.codecs.find((c) => c.id === outRtp?.codecId);
  const maxBitrate = outPc?.senderMaxBitrates?.[0];
  const inRtp = lStats.flatMap((s) => s.inboundAudio).find((a) => a.bytesReceived > 0);
  const pair = lStats.flatMap((s) => s.activeCandidatePairs).find((p) => p.state === "succeeded");
  assert(outRtp && inRtp && pair, "Missing active WebRTC RTP or ICE candidate pair");
  assert(outCodec?.mimeType?.toLowerCase() === "audio/opus", `Expected Opus codec, got ${JSON.stringify(outCodec)}`);
  assert(maxBitrate === 128000, `Expected maxBitrate 128000, got ${maxBitrate}`);
  pass("6. End-to-End Real WebRTC Audio + ICE Stats", `RMS=${sig1.maxRms.toFixed(4)}, Peak=${sig1.peakHz}Hz, codec=${outCodec.mimeType}/${outCodec.clockRate}/${outCodec.channels}ch, maxBitrate=${maxBitrate}, sent=${outRtp.bytesSent}B, recv=${inRtp.bytesReceived}B, ICE=${pair.localType}/${pair.localProtocol}`);

  // Listener Mute & Volume
  await listenerClient.eval(`document.querySelector('button[title="Mute"]').click()`);
  await sleep(150);
  assert(await listenerClient.eval(`(() => { const a = document.querySelector("audio"); return a.muted === true && a.volume === 0; })()`), "Mute failed");
  await listenerClient.eval(`document.querySelector('button[title="Unmute"]').click()`);
  await reactSetInput(listenerClient, 'input[aria-label="Listener volume"]', "0.4");
  await sleep(150);
  assert(await listenerClient.eval(`(() => { const a = document.querySelector("audio"); return a.muted === false && Math.abs(a.volume - 0.4) < 0.02; })()`), "Volume control failed");
  pass("7. Listener Mute & Volume Controls", "Mute/unmute + 0.4 volume verified on <audio>");

  // Co-Host promotion while Host is broadcasting: must still hear stream!
  coHostChrome = await launchChrome({
    cdpPort: 19324,
    extraArgs: ["--autoplay-policy=no-user-gesture-required"],
    startUrl: "about:blank",
  });
  const coClient = new CdpClient((await listTargets(19324))[0].webSocketDebuggerUrl);
  await coClient.connect();
  await coClient.navigate(`${APP_URL}/register`);
  const coUser = `co_${suffix}`;
  await waitFor(() => coClient.eval(`Boolean(document.querySelector('input[placeholder="dj_midnight"]'))`), 10000, "cohost register form", coClient);
  await reactSetInput(coClient, 'input[placeholder="dj_midnight"]', coUser);
  await reactSetInput(coClient, 'input[type="email"]', `${coUser}@example.com`);
  await reactSetInput(coClient, 'input[type="password"]', "TestPass123!");
  await clickByText(coClient, 'main button[type="submit"]', "Create Account");
  await waitFor(() => coClient.eval(`window.location.pathname === "/"`), 15000, "cohost home", coClient);
  await coClient.navigate(`${APP_URL}/rooms/${roomCode}`);
  await waitFor(
    () => coClient.eval(`document.body.innerText.toLowerCase().includes("receiving real-time browser tab audio") && Boolean(document.querySelector("audio")?.srcObject)`),
    15000,
    "cohost initial listener stream",
    coClient
  );
  // Host opens participant moderation menu for coUser and promotes to CO_HOST
  await hostClient.eval(`(() => {
    const manageBtn = document.querySelector('button[aria-label="Manage ${coUser}"]');
    if (!manageBtn) throw new Error("Participant menu button missing for ${coUser}");
    manageBtn.click();
  })()`);
  await waitFor(
    () => hostClient.eval(`Array.from(document.querySelectorAll('button[role="menuitem"]')).some(b => (b.textContent || "").includes("Promote to Co-Host"))`),
    5000,
    "promote menuitem visible",
    hostClient
  );
  await clickByText(hostClient, 'button[role="menuitem"]', "Promote to Co-Host");
  await waitFor(
    () => coClient.eval(`(() => { const t = document.body.innerText.toLowerCase(); return t.includes("host broadcast console") && t.includes("receiving real-time browser tab audio") && Boolean(document.querySelector("audio")?.srcObject); })()`),
    15000,
    "promoted cohost retains Listener Stage audio playback",
    coClient
  );
  const coSig = await measureAudioSignal(coClient);
  assert(coSig.maxRms > 0.01 && coSig.peakHz >= 415 && coSig.peakHz <= 465, `Co-Host audio failed: ${JSON.stringify(coSig)}`);
  pass("8. Co-Host Promotion Preserves Playback", `Promoted ${coUser} receives 440Hz stream (RMS=${coSig.maxRms.toFixed(4)})`);
  coClient.close();
  coHostChrome.cleanup();
  coHostChrome = null;

  // Late Joiner + Autoplay Block/Unlock on Reload
  lateChrome = await launchChrome({ cdpPort: 19325, startUrl: "about:blank" });
  const lateClient = new CdpClient((await listTargets(19325))[0].webSocketDebuggerUrl);
  await lateClient.connect();
  await lateClient.navigate(`${APP_URL}/join/${roomCode}`);
  await waitFor(() => lateClient.eval(`Boolean(document.querySelector('input[placeholder*="How should"]'))`), 10000, "late join input", lateClient);
  await reactSetInput(lateClient, 'input[placeholder*="How should"]', `Late_${suffix}`);
  await clickByText(lateClient, "button", "Enter Listening Room");
  await waitFor(
    () => lateClient.eval(`window.location.pathname === "/rooms/${roomCode}" && Boolean(document.querySelector("audio")?.srcObject)`),
    15000,
    "late joiner audio subscription",
    lateClient
  );
  await lateClient.eval(`window.__reloadSentinel = true`);
  await lateClient.send("Page.reload", {});
  await waitFor(
    () => lateClient.eval(`window.__reloadSentinel === undefined && window.location.pathname === "/rooms/${roomCode}" && document.body.innerText.toLowerCase().includes("listener stage") && Boolean(document.querySelector("audio")?.srcObject)`),
    15000,
    "late joiner reload subscription",
    lateClient
  );
  const blocked = await lateClient.eval(`document.body.innerText.toLowerCase().includes("playback blocked by browser autoplay policy")`);
  if (blocked) {
    await clickByText(lateClient, "button", "Enable Audio Playback");
    await sleep(250);
  }
  const lateSig = await measureAudioSignal(lateClient);
  assert(!lateSig.paused && lateSig.maxRms > 0.01, `Late joiner failed audio: ${JSON.stringify(lateSig)}`);
  pass("9. Late Joiner & Autoplay Unlock", `${blocked ? "Autoplay blocked then unlocked via click" : "Stream resumed immediately"} (RMS=${lateSig.maxRms.toFixed(4)})`);
  lateClient.close();
  lateChrome.cleanup();
  lateChrome = null;

  // Stop & Re-share without duplicate tracks
  await clickByText(hostClient, "button", "Stop Sharing Audio");
  await waitFor(() => hostClient.eval(`document.body.innerText.toLowerCase().includes("standby")`), 10000, "host standby", hostClient);
  await waitFor(
    () => listenerClient.eval(`document.body.innerText.toLowerCase().includes("stopped sharing audio") && !document.querySelector("audio")?.srcObject`),
    10000,
    "listener stopped state",
    listenerClient
  );
  pass("10. Stop Sharing Transition", "Host Standby; Listener cleared <audio>.srcObject");

  await hostClient.send("Page.bringToFront");
  await clickByText(hostClient, "button", "Share Browser Tab Audio");
  await waitFor(() => hostClient.eval(`document.body.innerText.toLowerCase().includes("on air — sharing tab audio")`), 15000, "host re-share", hostClient);
  await waitFor(
    () => listenerClient.eval(`document.body.innerText.toLowerCase().includes("receiving real-time browser tab audio") && Boolean(document.querySelector("audio")?.srcObject)`),
    15000,
    "listener re-subscribed",
    listenerClient
  );
  const senderCount = await hostClient.eval(`(window.__jamPcs || []).flatMap(p => p.getSenders()).filter(s => s.track && s.track.kind === "audio").length`);
  assert(senderCount === 1, `Expected 1 active RTCRtpSender, got ${senderCount}`);
  const sig2 = await measureAudioSignal(listenerClient);
  assert(sig2.maxRms > 0.01 && sig2.peakHz >= 415 && sig2.peakHz <= 465, `Re-share signal invalid: ${JSON.stringify(sig2)}`);
  pass("11. Re-Share Without Duplicate Tracks", `Active RTCRtpSenders=${senderCount}, RMS=${sig2.maxRms.toFixed(4)}, Peak=${sig2.peakHz}Hz`);

  // Tab close triggers rawTrack.onended -> automatic stop
  await fetch(`http://127.0.0.1:19322/json/close/${hostTargets[0].id}`);
  toneTab.close();
  await waitFor(() => hostClient.eval(`document.body.innerText.toLowerCase().includes("standby")`), 10000, "host auto-stop on tab close", hostClient);
  await waitFor(() => listenerClient.eval(`document.body.innerText.toLowerCase().includes("stopped sharing audio")`), 10000, "listener stop on tab close", listenerClient);
  pass("12. Source Tab Close Auto-Stop", "Chrome track.onended stopped Host & updated Listener cleanly");

  // 523Hz re-share + Host unexpected refresh while sharing
  const { client: toneTab2 } = await newTab(19322, `http://localhost:${tonePort}/tone`);
  await sleep(400);
  await toneTab2.eval("window.startTone(523)");
  await hostClient.send("Page.bringToFront");
  await clickByText(hostClient, "button", "Share Browser Tab Audio");
  await waitFor(() => hostClient.eval(`document.body.innerText.toLowerCase().includes("on air — sharing tab audio")`), 15000, "host 523Hz share", hostClient);
  await waitFor(() => listenerClient.eval(`document.body.innerText.toLowerCase().includes("receiving real-time browser tab audio")`), 15000, "listener 523Hz subscribe", listenerClient);
  const sig523 = await measureAudioSignal(listenerClient);
  assert(sig523.peakHz >= 495 && sig523.peakHz <= 550, `Expected ~523Hz, got ${sig523.peakHz}Hz`);

  await hostClient.eval(`window.__reloadSentinel = true`);
  await hostClient.send("Page.reload", {});
  await waitFor(
    () => hostClient.eval(`(() => { const t = document.body.innerText.toLowerCase(); return window.__reloadSentinel === undefined && t.includes("media connected") && t.includes("share browser tab audio"); })()`),
    15000,
    "host reload recovery",
    hostClient
  );
  await waitFor(
    () => listenerClient.eval(`document.body.innerText.toLowerCase().includes("stopped sharing audio") && !document.querySelector("audio")?.srcObject`),
    15000,
    "listener host refresh cleanup",
    listenerClient
  );
  pass("13. Host Refresh Recovery", `Verified 523Hz tone (${sig523.peakHz}Hz), then host refresh cleanly reset broadcast`);

  await clickByText(hostClient, "button", "End Party");
  await waitFor(() => hostClient.eval(`document.body.innerText.includes("Confirm End")`), 5000, "confirm end button", hostClient);
  await clickByText(hostClient, "button", "Confirm End");
  await waitFor(() => hostClient.eval(`document.body.innerText.toUpperCase().includes("ENDED")`), 10000, "host ENDED", hostClient);
  await waitFor(() => listenerClient.eval(`document.body.innerText.toLowerCase().includes("party ended")`), 10000, "listener PARTY ENDED", listenerClient);
  pass("14. End Party Lifecycle", "Host & Listener transitioned to ENDED");

  // Guard checks: video-only screen share & unsupported browser UI message
  guardChrome = await launchChrome({
    cdpPort: 19326,
    extraArgs: ["--auto-select-desktop-capture-source=Entire screen"],
    startUrl: "about:blank",
  });
  const gClient = new CdpClient((await listTargets(19326))[0].webSocketDebuggerUrl);
  await gClient.connect();
  await gClient.navigate(`${APP_URL}/register`);
  const gUser = `grd_${suffix}`;
  await waitFor(() => gClient.eval(`Boolean(document.querySelector('input[placeholder="dj_midnight"]'))`), 10000, "guard register", gClient);
  await reactSetInput(gClient, 'input[placeholder="dj_midnight"]', gUser);
  await reactSetInput(gClient, 'input[type="email"]', `${gUser}@example.com`);
  await reactSetInput(gClient, 'input[type="password"]', "TestPass123!");
  await clickByText(gClient, 'main button[type="submit"]', "Create Account");
  await waitFor(() => gClient.eval(`window.location.pathname === "/"`), 15000, "guard home", gClient);
  await clickByText(gClient, "button", "Host a Listening Room");
  await waitFor(() => gClient.eval(`Boolean(document.querySelector('input[placeholder*="Late Night"]'))`), 5000, "guard modal", gClient);
  await reactSetInput(gClient, 'input[placeholder*="Late Night"]', "Guard Check Lounge");
  await clickByText(gClient, "button", "Open Listening Room");
  await waitFor(
    () => gClient.eval(`window.location.pathname.startsWith("/rooms/JAM-") && document.body.innerText.toLowerCase().includes("media connected")`),
    15000,
    "guard studio",
    gClient
  );
  await gClient.send("Page.bringToFront");
  await clickByText(gClient, "button", "Share Browser Tab Audio");
  await waitFor(
    () => gClient.eval(`document.body.innerText.includes("No audio track was included in the shared source.") || document.body.innerText.includes("Audio capture permission was denied or cancelled.")`),
    15000,
    "no-audio / permission denial guidance",
    gClient
  );
  const noAudioErr = await gClient.eval(`Array.from(document.querySelectorAll('[role="alert"]')).pop()?.innerText || ""`);
  pass("15. No-Audio / Denial Guard UI", noAudioErr.replace(/\s+/g, " ").trim());

  // Permission denied guidance check (NotAllowedError)
  await gClient.eval(`Object.defineProperty(navigator.mediaDevices, "getDisplayMedia", { value: async () => { const e = new Error("Permission denied"); e.name = "NotAllowedError"; throw e; }, configurable: true })`);
  await clickByText(gClient, "button", "Share Browser Tab Audio");
  await waitFor(
    () => gClient.eval(`document.body.innerText.includes("Audio capture permission was denied or cancelled.")`),
    5000,
    "permission denied error",
    gClient
  );
  pass("16. Permission Denied Messaging", "Actionable getDisplayMedia permission denial message displayed");

  // Unsupported browser messaging check
  await gClient.eval(`Object.defineProperty(navigator.mediaDevices, "getDisplayMedia", { value: undefined, configurable: true })`);
  await clickByText(gClient, "button", "Share Browser Tab Audio");
  await waitFor(
    () => gClient.eval(`document.body.innerText.includes("Your browser does not support tab or system audio capture (getDisplayMedia).")`),
    5000,
    "unsupported browser error",
    gClient
  );
  pass("17. Unsupported Browser Messaging", "Actionable getDisplayMedia unsupported message displayed");

  console.log(`\nALL ${results.length} E2E VERIFICATION CHECKS PASSED.`);
} finally {
  for (const client of openCdpClients) {
    client.close();
  }
  hostChrome?.cleanup();
  listenerChrome?.cleanup();
  coHostChrome?.cleanup();
  lateChrome?.cleanup();
  guardChrome?.cleanup();
  toneServer.closeAllConnections?.();
  toneServer.close();
}
