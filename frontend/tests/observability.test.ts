import test from "node:test";
import assert from "node:assert/strict";
import { ApiClientError, formatClientError, resolveApiBaseUrl } from "../src/lib/api";
import { classifyStompErrorMessage, resolveSockJsUrl } from "../src/lib/ws";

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
