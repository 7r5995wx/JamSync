import type {
  AudioCaptureCapabilitiesResponse,
  AuthResponse,
  BroadcastSessionResponse,
  ConnectionStatus,
  CurrentIdentity,
  JoinRoomResponse,
  ParticipantResponse,
  ParticipantRole,
  RoomDetailResponse,
  RoomInvitationResponse,
  RoomResponse,
  RoomVisibility,
  StreamingTokenResponse,
  UserProfile,
} from "@/types/jamsync";

import type { FieldErrors } from "./validation";

export function resolveApiBaseUrl(
  rawApiUrl: string | undefined = process.env.NEXT_PUBLIC_API_URL,
  pageProtocol?: string
): string {
  const candidate = (rawApiUrl || "http://localhost:8080").trim().replace(/\/+$/, "");
  if (!candidate.startsWith("https://") && !candidate.startsWith("http://")) {
    throw new Error("Invalid JamSync API URL configuration: must start with https:// or http://.");
  }
  const activeProtocol = pageProtocol ?? (typeof window !== "undefined" ? window.location.protocol : undefined);
  if (activeProtocol === "https:" && candidate.startsWith("http://")) {
    if (!rawApiUrl || !rawApiUrl.trim()) {
      throw new Error("Missing NEXT_PUBLIC_API_URL: insecure http://localhost:8080 fallback cannot be used from an HTTPS page.");
    }
    throw new Error("Insecure http:// JamSync API URL cannot be used from an HTTPS page. Configure https://.");
  }
  return candidate;
}

const TOKEN_STORAGE_KEY = "jamsync_access_token";
const IDENTITY_STORAGE_KEY = "jamsync_identity";

export interface ApiEnvelope<T> {
  success: boolean;
  data: T;
  message?: string | null;
  timestamp: string;
}

export class ApiClientError extends Error {
  status: number;
  errorCode: string;
  correlationId?: string;
  fieldErrors?: FieldErrors;

  constructor(
    status: number,
    errorCode: string,
    message: string,
    correlationId?: string,
    fieldErrors?: FieldErrors
  ) {
    super(message);
    this.status = status;
    this.errorCode = errorCode;
    this.correlationId = correlationId;
    this.fieldErrors = fieldErrors;
  }
}

function sanitizeFieldErrors(raw: unknown): FieldErrors | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return undefined;
  }
  const clean: FieldErrors = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof value === "string" && value.trim()) {
      clean[key] = value.trim();
    }
  }
  return Object.keys(clean).length > 0 ? clean : undefined;
}

export function parseApiErrorPayload(
  status: number,
  payload: unknown,
  responseCorrelationId?: string,
  fallbackCorrelationId?: string | null
): ApiClientError {
  const body = payload && typeof payload === "object" ? (payload as Record<string, unknown>) : null;
  const correlationId =
    responseCorrelationId ||
    (typeof body?.correlationId === "string" ? body.correlationId : undefined) ||
    fallbackCorrelationId ||
    undefined;
  const errorCode = typeof body?.errorCode === "string" ? body.errorCode : "REQUEST_FAILED";
  const fieldErrors = sanitizeFieldErrors(body?.fieldErrors);
  const rawMessage = typeof body?.message === "string" ? body.message.trim() : "";

  let message = rawMessage || `Request failed with status ${status}`;
  if (
    fieldErrors &&
    (!rawMessage || rawMessage === "Request validation failed" || rawMessage === "Constraint validation failed")
  ) {
    message = Object.values(fieldErrors).join(" ");
  }

  return new ApiClientError(status, errorCode, message, correlationId, fieldErrors);
}

export function formatClientError(err: unknown, fallback: string): string {
  if (err instanceof ApiClientError) {
    return err.correlationId ? `${err.message} (Ref: ${err.correlationId})` : err.message;
  }
  if (err instanceof Error && err.message) {
    return err.message;
  }
  return fallback;
}

function generateCorrelationId(): string | null {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return null;
}

export function getStoredToken(): string | null {
  if (typeof window === "undefined") return null;
  return localStorage.getItem(TOKEN_STORAGE_KEY);
}

export function storeAuthSession(auth: AuthResponse): void {
  if (typeof window === "undefined") return;
  localStorage.setItem(TOKEN_STORAGE_KEY, auth.accessToken);
  localStorage.setItem(
    IDENTITY_STORAGE_KEY,
    JSON.stringify({
      userId: auth.user?.id ?? null,
      guestSessionId: auth.guestSessionId ?? null,
      username: auth.displayName,
      email: auth.user?.email ?? null,
      role: auth.user?.role ?? "LISTENER",
      guest: auth.guest,
    })
  );
}

export function getStoredIdentity(): CurrentIdentity | null {
  if (typeof window === "undefined") return null;
  const raw = localStorage.getItem(IDENTITY_STORAGE_KEY);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as CurrentIdentity;
  } catch {
    return null;
  }
}

export function clearAuthSession(): void {
  if (typeof window === "undefined") return;
  localStorage.removeItem(TOKEN_STORAGE_KEY);
  localStorage.removeItem(IDENTITY_STORAGE_KEY);
}

export function updateStoredIdentity(patch: Partial<CurrentIdentity>): void {
  if (typeof window === "undefined") return;
  const current = getStoredIdentity();
  if (!current) return;
  localStorage.setItem(IDENTITY_STORAGE_KEY, JSON.stringify({ ...current, ...patch }));
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const token = getStoredToken();
  const headers = new Headers(init.headers);
  if (!headers.has("Content-Type") && init.body) {
    headers.set("Content-Type", "application/json");
  }
  if (token) {
    headers.set("Authorization", `Bearer ${token}`);
  }
  const clientCorrelationId = generateCorrelationId();
  if (clientCorrelationId && !headers.has("X-Correlation-Id")) {
    headers.set("X-Correlation-Id", clientCorrelationId);
  }

  let res: Response;
  const apiBase = resolveApiBaseUrl();
  try {
    res = await fetch(`${apiBase}${path}`, {
      ...init,
      headers,
    });
  } catch {
    console.error("[JamSync API] Network error", {
      method: init.method || "GET",
      path,
      correlationId: clientCorrelationId,
    });
    throw new ApiClientError(
      0,
      "NETWORK_ERROR",
      "Unable to reach JamSync API server. Check your connection or backend availability.",
      clientCorrelationId ?? undefined
    );
  }

  const responseCorrelationId = res.headers.get("X-Correlation-Id") || undefined;
  const payload = await res.json().catch(() => null);
  if (!res.ok) {
    if (res.status === 401 && token && !path.startsWith("/api/v1/auth/login") && !path.startsWith("/api/v1/auth/register")) {
      clearAuthSession();
    }
    const apiErr = parseApiErrorPayload(res.status, payload, responseCorrelationId, clientCorrelationId);
    if (res.status >= 500) {
      console.error("[JamSync API] Server error", {
        method: init.method || "GET",
        path,
        status: res.status,
        errorCode: apiErr.errorCode,
        correlationId: apiErr.correlationId,
      });
    }
    throw apiErr;
  }
  return (payload as ApiEnvelope<T>).data;
}

export const jamSyncApi = {
  register: async (username: string, email: string, password: string): Promise<AuthResponse> => {
    const data = await request<AuthResponse>("/api/v1/auth/register", {
      method: "POST",
      body: JSON.stringify({ username, email, password }),
    });
    storeAuthSession(data);
    return data;
  },

  login: async (identifier: string, password: string): Promise<AuthResponse> => {
    const data = await request<AuthResponse>("/api/v1/auth/login", {
      method: "POST",
      body: JSON.stringify({ identifier, password }),
    });
    storeAuthSession(data);
    return data;
  },

  logout: async (): Promise<void> => {
    try {
      await request<void>("/api/v1/auth/logout", { method: "POST" });
    } finally {
      clearAuthSession();
    }
  },

  getMe: () => request<CurrentIdentity>("/api/v1/auth/me"),

  getProfile: () => request<UserProfile>("/api/v1/users/me"),

  updateProfile: async (payload: { username?: string; avatarUrl?: string }): Promise<UserProfile> => {
    const updated = await request<UserProfile>("/api/v1/users/me", {
      method: "PATCH",
      body: JSON.stringify(payload),
    });
    updateStoredIdentity({
      username: updated.username,
      avatarUrl: updated.avatarUrl ?? null,
    });
    return updated;
  },

  listPublicRooms: () => request<RoomResponse[]>("/api/v1/rooms/public"),

  listMyRooms: () => request<RoomResponse[]>("/api/v1/rooms/mine"),

  createRoom: (name: string, visibility: RoomVisibility, maxParticipants: number) =>
    request<RoomDetailResponse>("/api/v1/rooms", {
      method: "POST",
      body: JSON.stringify({ name, visibility, maxParticipants }),
    }),

  getRoom: (roomCode: string) => request<RoomDetailResponse>(`/api/v1/rooms/${encodeURIComponent(roomCode)}`),

  resolveInvitation: (token: string) =>
    request<RoomResponse>(`/api/v1/rooms/invitations/${encodeURIComponent(token)}`),

  joinRoom: async (params: {
    roomCode?: string;
    invitationToken?: string;
    displayName?: string;
  }): Promise<JoinRoomResponse> => {
    const data = await request<JoinRoomResponse>("/api/v1/rooms/join", {
      method: "POST",
      body: JSON.stringify(params),
    });
    if (data.guestAuth) {
      storeAuthSession(data.guestAuth);
    }
    return data;
  },

  leaveRoom: (roomCode: string) =>
    request<void>(`/api/v1/rooms/${encodeURIComponent(roomCode)}/leave`, { method: "POST" }),

  startParty: (roomCode: string) =>
    request<RoomDetailResponse>(`/api/v1/rooms/${encodeURIComponent(roomCode)}/start`, { method: "POST" }),

  endParty: (roomCode: string) =>
    request<RoomDetailResponse>(`/api/v1/rooms/${encodeURIComponent(roomCode)}/end`, { method: "POST" }),

  setRoomLocked: (roomCode: string, locked: boolean) =>
    request<RoomDetailResponse>(`/api/v1/rooms/${encodeURIComponent(roomCode)}/lock`, {
      method: "POST",
      body: JSON.stringify({ locked }),
    }),

  createInvitation: (roomCode: string, expiresInHours = 24) =>
    request<RoomInvitationResponse>(`/api/v1/rooms/${encodeURIComponent(roomCode)}/invitations`, {
      method: "POST",
      body: JSON.stringify({ expiresInHours }),
    }),

  transferHost: (roomCode: string, targetParticipantId: string) =>
    request<RoomDetailResponse>(`/api/v1/rooms/${encodeURIComponent(roomCode)}/transfer-host`, {
      method: "POST",
      body: JSON.stringify({ targetParticipantId }),
    }),

  removeParticipant: (roomCode: string, participantId: string) =>
    request<void>(`/api/v1/rooms/${encodeURIComponent(roomCode)}/participants/${participantId}`, {
      method: "DELETE",
    }),

  updateParticipantRole: (roomCode: string, participantId: string, role: ParticipantRole) =>
    request<ParticipantResponse>(`/api/v1/rooms/${encodeURIComponent(roomCode)}/participants/${participantId}/role`, {
      method: "PATCH",
      body: JSON.stringify({ role }),
    }),

  issueStreamingToken: (roomCode: string) =>
    request<StreamingTokenResponse>(`/api/v1/streaming/rooms/${encodeURIComponent(roomCode)}/token`, {
      method: "POST",
    }),

  updateBroadcastState: (roomCode: string, broadcasting: boolean, sourceType?: string, sourceLabel?: string) =>
    request<BroadcastSessionResponse>(`/api/v1/streaming/rooms/${encodeURIComponent(roomCode)}/broadcast`, {
      method: "POST",
      body: JSON.stringify({ broadcasting, sourceType, sourceLabel }),
    }),

  stopBroadcastKeepalive: (roomCode: string): void => {
    const token = getStoredToken();
    if (!token || typeof fetch === "undefined") return;
    let apiBase: string;
    try {
      apiBase = resolveApiBaseUrl();
    } catch {
      return;
    }
    void fetch(`${apiBase}/api/v1/streaming/rooms/${encodeURIComponent(roomCode)}/broadcast`, {
      method: "POST",
      keepalive: true,
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ broadcasting: false }),
    }).catch(() => undefined);
  },

  updateConnectionStatus: (roomCode: string, status: ConnectionStatus) =>
    request<ParticipantResponse>(`/api/v1/rooms/${encodeURIComponent(roomCode)}/connection-status`, {
      method: "PATCH",
      body: JSON.stringify({ status }),
    }),

  getCapabilities: () => request<AudioCaptureCapabilitiesResponse>("/api/v1/streaming/capabilities"),
};
