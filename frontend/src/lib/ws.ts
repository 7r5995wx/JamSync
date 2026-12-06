import { Client, type IMessage } from "@stomp/stompjs";
import SockJS from "sockjs-client";
import type { RealtimeConnectionState, RoomEventMessage } from "@/types/jamsync";

const API_BASE = (process.env.NEXT_PUBLIC_API_URL || "http://localhost:8080").replace(/\/+$/, "");
const WS_URL = (process.env.NEXT_PUBLIC_WS_URL || `${API_BASE}/ws`).replace(/\/+$/, "");

export class JamSyncWsClient {
  private client: Client | null = null;
  private hasConnectedOnce = false;
  private intentionallyClosed = false;

  connect(
    roomCode: string,
    token: string,
    onEvent: (event: RoomEventMessage) => void,
    onStateChange?: (state: RealtimeConnectionState, errorMessage?: string) => void
  ): void {
    this.disconnect();
    this.intentionallyClosed = false;
    this.hasConnectedOnce = false;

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
        if (!this.intentionallyClosed) {
          onStateChange?.("disconnected");
        }
      },
      onWebSocketClose: () => {
        if (!this.intentionallyClosed) {
          onStateChange?.(this.hasConnectedOnce ? "reconnecting" : "disconnected");
        }
      },
      onStompError: (frame) => {
        const msg = frame.headers["message"] || "Real-time room sync authentication or broker error.";
        onStateChange?.("failed", msg);
      },
      onWebSocketError: () => {
        if (!this.intentionallyClosed) {
          onStateChange?.(this.hasConnectedOnce ? "reconnecting" : "failed", "WebSocket connection interrupted.");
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
