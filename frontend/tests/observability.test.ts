import test from "node:test";
import assert from "node:assert/strict";
import { ApiClientError, formatClientError, resolveApiBaseUrl } from "../src/lib/api";
import { classifyStompErrorMessage, resolveSockJsUrl } from "../src/lib/ws";
import { buildContentSecurityPolicy, buildSecurityHeaderEntries } from "../src/lib/securityHeaders";

test("ApiClientError and formatClientError attach correlation IDs without exposing secrets", () => {
  const errWithCorrelation = new ApiClientError(
    503,
    "SERVICE_UNAVAILABLE",
    "Database service temporarily unavailable",
    "corr-abc-123"
  );
  assert.equal(
    formatClientError(errWithCorrelation, "Fallback"),
    "Database service temporarily unavailable (Ref: corr-abc-123)"
  );

  const errWithoutCorrelation = new ApiClientError(404, "NOT_FOUND", "Listening room not found");
  assert.equal(formatClientError(errWithoutCorrelation, "Fallback"), "Listening room not found");

  assert.equal(formatClientError(null, "Default message"), "Default message");
});

test("classifyStompErrorMessage distinguishes authentication/permission failures from broker errors", () => {
  const authMsg = classifyStompErrorMessage("Unauthorized: WebSocket token has expired or been revoked");
  assert.match(authMsg, /authentication or room permission failed/i);

  const deniedMsg = classifyStompErrorMessage("Access denied to private room topic");
  assert.match(deniedMsg, /authentication or room permission failed/i);

  const channelMsg = classifyStompErrorMessage(
    "Failed to send message to ExecutorSubscribableChannel[clientInboundChannel]"
  );
  assert.match(channelMsg, /authentication or room permission failed/i);

  assert.equal(classifyStompErrorMessage("Broker overloaded"), "Broker overloaded");
  assert.equal(classifyStompErrorMessage(undefined), "Real-time room sync broker error.");
});

test("resolveApiBaseUrl and resolveSockJsUrl normalize trailing slashes, translate wss, and block insecure HTTP on HTTPS", () => {
  assert.equal(resolveApiBaseUrl("https://api.jamsync.example/", "https:"), "https://api.jamsync.example");
  assert.equal(resolveApiBaseUrl(undefined, "http:"), "http://localhost:8080");
  assert.throws(() => resolveApiBaseUrl(undefined, "https:"), /Missing NEXT_PUBLIC_API_URL.*Insecure http:\/\//i);
  assert.throws(() => resolveApiBaseUrl("http://api.jamsync.example", "https:"), /Insecure http:\/\//i);
  assert.throws(() => resolveApiBaseUrl("ftp://invalid", "http:"), /must start with https:\/\/ or http:\/\//i);

  assert.equal(
    resolveSockJsUrl("wss://api.jamsync.example/ws/", "https://api.jamsync.example", "https:"),
    "https://api.jamsync.example/ws"
  );
  assert.equal(
    resolveSockJsUrl(undefined, "https://api.jamsync.example/", "https:"),
    "https://api.jamsync.example/ws"
  );
  assert.throws(
    () => resolveSockJsUrl("ws://api.jamsync.example/ws", "https://api.jamsync.example", "https:"),
    /Insecure WebSocket URL/i
  );
});

test("buildContentSecurityPolicy derives narrow prod connect-src without unsafe-eval or wildcards", () => {
  const prodCsp = buildContentSecurityPolicy({
    nodeEnv: "production",
    apiUrl: "https://jamsync-backend.up.railway.app/",
    wsUrl: "https://jamsync-backend.up.railway.app/ws",
    livekitUrl: "wss://jamsync.livekit.cloud/",
  });

  assert.equal(prodCsp.headerName, "Content-Security-Policy");
  assert.doesNotMatch(prodCsp.value, /unsafe-eval/);
  assert.doesNotMatch(prodCsp.value, /\*/);
  assert.doesNotMatch(prodCsp.value, /http:\/\//);
  assert.doesNotMatch(prodCsp.value, /ws:\/\//);
  assert.match(prodCsp.value, /https:\/\/jamsync-backend\.up\.railway\.app/);
  assert.match(prodCsp.value, /wss:\/\/jamsync-backend\.up\.railway\.app/);
  assert.match(prodCsp.value, /wss:\/\/jamsync\.livekit\.cloud/);
  assert.match(prodCsp.value, /https:\/\/jamsync\.livekit\.cloud/);
  assert.match(prodCsp.value, /upgrade-insecure-requests/);

  const reportOnly = buildContentSecurityPolicy({
    nodeEnv: "production",
    apiUrl: "https://jamsync-backend.up.railway.app",
    livekitUrl: "wss://jamsync.livekit.cloud",
    cspReportOnly: true,
  });
  assert.equal(reportOnly.headerName, "Content-Security-Policy-Report-Only");
});

test("buildSecurityHeaderEntries supports local development without upgrade-insecure-requests and sets Permissions-Policy", () => {
  const localHeaders = buildSecurityHeaderEntries({
    nodeEnv: "production",
    apiUrl: "http://localhost:8080",
    wsUrl: "http://localhost:8080/ws",
    livekitUrl: "ws://localhost:7880",
  });

  const csp = localHeaders.find((h) => h.key === "Content-Security-Policy");
  assert.ok(csp);
  assert.doesNotMatch(csp.value, /upgrade-insecure-requests/);
  assert.match(csp.value, /http:\/\/localhost:8080/);
  assert.match(csp.value, /http:\/\/127\.0\.0\.1:8080/);
  assert.match(csp.value, /ws:\/\/localhost:7880/);

  const permissions = localHeaders.find((h) => h.key === "Permissions-Policy");
  assert.equal(permissions?.value, "camera=(), microphone=(), geolocation=(), display-capture=(self)");
});
