import { Client, type IMessage } from "@stomp/stompjs";
import SockJS from "sockjs-client";
import { resolveApiBaseUrl } from "./api";
import type { RealtimeConnectionState, RoomEventMessage } from "@/types/jamsync";

export function resolveSockJsUrl(
  rawWsUrl: string | undefined = process.env.NEXT_PUBLIC_WS_URL,
  rawApiUrl: string | undefined = process.env.NEXT_PUBLIC_API_URL,
  pageProtocol?: string
): string {
  const activeProtocol = pageProtocol ?? (typeof window !== "undefined" ? window.location.protocol : undefined);
  const apiBase = resolveApiBaseUrl(rawApiUrl, activeProtocol);
  const rawCandidate = (rawWsUrl || `${apiBase}/ws`).trim().replace(/\/+$/, "");

  // SockJS expects http(s)://; safely translate ws(s):// if configured that way
  let candidate = rawCandidate;
  if (candidate.startsWith("wss://")) {
    candidate = "https://" + candidate.slice(6);
  } else if (candidate.startsWith("ws://")) {
    candidate = "http://" + candidate.slice(5);
  }

  if (!candidate.startsWith("https://") && !candidate.startsWith("http://")) {
    throw new Error("Invalid JamSync WebSocket URL configuration: must use https:// or wss:// (http:// locally).");
  }
  if (activeProtocol === "https:" && candidate.startsWith("http://")) {
    throw new Error("Insecure WebSocket URL cannot be used from an HTTPS page. Configure https:// or wss://.");
  }
  return candidate;
}

export function classifyStompErrorMessage(rawHeader?: string): string {
  const normalized = (rawHeader || "").trim();
  const lower = normalized.toLowerCase();
  if (
    lower.includes("unauthorized") ||
    lower.includes("token") ||
    lower.includes("forbidden") ||
    lower.includes("access denied") ||
    lower.includes("clientinboundchannel")
  ) {
    return "Real-time sync authentication or room permission failed. Rejoin the room or sign in again.";
  }
  return normalized || "Real-time room sync broker error.";
}

export class JamSyncWsClient {
  private client: Client | null = null;
  private connectionSeq = 0;

  connect(
    roomCode: string,
    token: string,
    onEvent: (event: RoomEventMessage) => void,
    onStateChange?: (state: RealtimeConnectionState, errorMessage?: string) => void
  ): void {
    this.disconnect();

    const connId = ++this.connectionSeq;
    let hasConnectedOnce = false;
    let stompAuthFailed = false;
    const isStale = () => connId !== this.connectionSeq;

    const normalizedCode = roomCode.toUpperCase();
    onStateChange?.("connecting");

    const wsUrl = resolveSockJsUrl();
    const client = new Client({
      webSocketFactory: () => new SockJS(wsUrl),
      connectHeaders: {
        Authorization: `Bearer ${token}`,
      },
      reconnectDelay: 3000,
      heartbeatIncoming: 10000,
      heartbeatOutgoing: 10000,
      onConnect: () => {
        if (isStale()) {
          void client.deactivate();
          return;
        }
        hasConnectedOnce = true;
        stompAuthFailed = false;
        onStateChange?.("connected");
        client.subscribe(`/topic/rooms/${normalizedCode}`, (msg: IMessage) => {
          if (isStale()) return;
          try {
            const parsed = JSON.parse(msg.body) as RoomEventMessage;
            onEvent(parsed);
          } catch {
            // Ignore malformed message
          }
        });
      },
      onDisconnect: () => {
        if (!isStale() && !stompAuthFailed) {
          onStateChange?.("disconnected", "Disconnected from real-time room sync.");
        }
      },
      onWebSocketClose: () => {
        if (!isStale() && !stompAuthFailed) {
          onStateChange?.(
            hasConnectedOnce ? "reconnecting" : "disconnected",
            hasConnectedOnce ? "WebSocket transport interrupted — reconnecting..." : "WebSocket connection closed."
          );
        }
      },
      onStompError: (frame) => {
        if (isStale()) return;
        stompAuthFailed = true;
        const msg = classifyStompErrorMessage(frame.headers["message"]);
        console.warn("[JamSync WS] STOMP error", { roomCode: normalizedCode, message: msg });
        onStateChange?.("failed", msg);
        // Stop endless reconnect loops when authentication/permission was explicitly rejected
        void client.deactivate();
      },
      onWebSocketError: () => {
        if (!isStale() && !stompAuthFailed) {
          onStateChange?.(
            hasConnectedOnce ? "reconnecting" : "failed",
            "WebSocket transport error — check network or backend availability."
          );
        }
      },
    });

    this.client = client;
    client.activate();
  }

  sendVibe(roomCode: string, content: string, reaction: boolean): void {
    if (!this.client?.connected) return;
    this.client.publish({
      destination: `/app/rooms/${roomCode.toUpperCase()}/vibe`,
      body: JSON.stringify({ content, reaction }),
    });
  }

  disconnect(): void {
    this.connectionSeq++;
    if (this.client) {
      const prev = this.client;
      this.client = null;
      void prev.deactivate();
    }
  }
}
