import { Client, type IMessage } from "@stomp/stompjs";
import SockJS from "sockjs-client";
import type { RealtimeConnectionState, RoomEventMessage } from "@/types/jamsync";

const API_BASE = (process.env.NEXT_PUBLIC_API_URL || "http://localhost:8080").replace(/\/+$/, "");
const WS_URL = (process.env.NEXT_PUBLIC_WS_URL || `${API_BASE}/ws`).replace(/\/+$/, "");

export function classifyStompErrorMessage(rawHeader?: string): string {
  const normalized = (rawHeader || "").trim();
  const lower = normalized.toLowerCase();
  if (
    lower.includes("unauthorized") ||
    lower.includes("token") ||
    lower.includes("forbidden") ||
    lower.includes("access denied")
  ) {
    return "Real-time sync authentication or room permission failed. Rejoin the room or sign in again.";
  }
  return normalized || "Real-time room sync broker error.";
}

export class JamSyncWsClient {
  private client: Client | null = null;
  private hasConnectedOnce = false;
  private intentionallyClosed = false;
  private stompAuthFailed = false;

  connect(
    roomCode: string,
    token: string,
    onEvent: (event: RoomEventMessage) => void,
    onStateChange?: (state: RealtimeConnectionState, errorMessage?: string) => void
  ): void {
    this.disconnect();
    this.intentionallyClosed = false;
    this.hasConnectedOnce = false;
    this.stompAuthFailed = false;

    const normalizedCode = roomCode.toUpperCase();
    onStateChange?.("connecting");

    this.client = new Client({
      webSocketFactory: () => new SockJS(WS_URL),
      connectHeaders: {
        Authorization: `Bearer ${token}`,
      },
      reconnectDelay: 3000,
      heartbeatIncoming: 10000,
      heartbeatOutgoing: 10000,
      onConnect: () => {
        this.hasConnectedOnce = true;
        this.stompAuthFailed = false;
        onStateChange?.("connected");
        this.client?.subscribe(`/topic/rooms/${normalizedCode}`, (msg: IMessage) => {
          try {
            const parsed = JSON.parse(msg.body) as RoomEventMessage;
            onEvent(parsed);
          } catch {
            // Ignore malformed message
          }
        });
      },
      onDisconnect: () => {
        if (!this.intentionallyClosed && !this.stompAuthFailed) {
          onStateChange?.("disconnected", "Disconnected from real-time room sync.");
        }
      },
      onWebSocketClose: () => {
        if (!this.intentionallyClosed && !this.stompAuthFailed) {
          onStateChange?.(
            this.hasConnectedOnce ? "reconnecting" : "disconnected",
            this.hasConnectedOnce ? "WebSocket transport interrupted — reconnecting..." : "WebSocket connection closed."
          );
        }
      },
      onStompError: (frame) => {
        this.stompAuthFailed = true;
        const msg = classifyStompErrorMessage(frame.headers["message"]);
        console.warn("[JamSync WS] STOMP error", { roomCode: normalizedCode, message: msg });
        onStateChange?.("failed", msg);
        // Stop endless reconnect loops when authentication/permission was explicitly rejected
        void this.client?.deactivate();
      },
      onWebSocketError: () => {
        if (!this.intentionallyClosed && !this.stompAuthFailed) {
          onStateChange?.(
            this.hasConnectedOnce ? "reconnecting" : "failed",
            "WebSocket transport error — check network or backend availability."
          );
        }
      },
    });

    this.client.activate();
  }

  sendVibe(roomCode: string, content: string, reaction: boolean): void {
    if (!this.client?.connected) return;
    this.client.publish({
      destination: `/app/rooms/${roomCode.toUpperCase()}/vibe`,
      body: JSON.stringify({ content, reaction }),
    });
  }

  disconnect(): void {
    this.intentionallyClosed = true;
    if (this.client) {
      void this.client.deactivate();
      this.client = null;
    }
  }
}
