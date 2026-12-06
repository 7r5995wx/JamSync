export type UserRole = "HOST" | "CO_HOST" | "LISTENER" | "ADMIN";
export type RoomVisibility = "PUBLIC" | "PRIVATE";
export type RoomStatus = "CREATED" | "ACTIVE" | "ENDED";
export type ParticipantRole = "HOST" | "CO_HOST" | "LISTENER";
export type ConnectionStatus = "CONNECTED" | "RECONNECTING" | "DISCONNECTED" | "KICKED" | "LEFT";

export type RealtimeConnectionState =
  | "connecting"
  | "connected"
  | "reconnecting"
  | "disconnected"
  | "failed";

export type BroadcastLifecycleStatus =
  | "idle"
  | "initializing"
  | "broadcasting"
  | "interrupted"
  | "stopping"
  | "error";

export type AudioCaptureErrorCode =
  | "UNSUPPORTED_BROWSER"
  | "PERMISSION_DENIED"
  | "NO_AUDIO_TRACK"
  | "TRACK_ENDED"
  | "TRACK_MUTED"
  | "PUBLISH_FAILED";

export type AudioSourceType =
  | "BROWSER_TAB_AUDIO"
  | "BROWSER_SYSTEM_AUDIO";

export interface UserProfile {
  id: string;
  username: string;
  email: string;
  avatarUrl?: string | null;
  role: UserRole;
  createdAt: string;
}

export interface AuthResponse {
  accessToken: string;
  tokenType: string;
  expiresAt: string;
  guest: boolean;
  guestSessionId?: string | null;
  displayName: string;
  user?: UserProfile | null;
}

export interface CurrentIdentity {
  userId?: string | null;
  guestSessionId?: string | null;
  username: string;
  email?: string | null;
  avatarUrl?: string | null;
  role: UserRole;
  guest: boolean;
}

export interface RoomResponse {
  id: string;
  roomCode: string;
  name: string;
  hostId: string;
  hostUsername: string;
  visibility: RoomVisibility;
  status: RoomStatus;
  locked: boolean;
  maxParticipants: number;
  activeParticipantCount: number;
  broadcasting: boolean;
  broadcastSourceType?: AudioSourceType | null;
  broadcastSourceLabel?: string | null;
  createdAt: string;
  startedAt?: string | null;
  endedAt?: string | null;
}

export interface ParticipantResponse {
  id: string;
  roomId: string;
  userId?: string | null;
  displayName: string;
  role: ParticipantRole;
  guest: boolean;
  joinedAt: string;
  connectionStatus: ConnectionStatus;
}

export interface RoomDetailResponse {
  room: RoomResponse;
  participants: ParticipantResponse[];
}

export interface JoinRoomResponse {
  room: RoomDetailResponse;
  participant: ParticipantResponse;
  guestAuth?: AuthResponse | null;
}

export interface RoomInvitationResponse {
  id: string;
  roomId: string;
  roomCode: string;
  invitationToken: string;
  inviteUrl: string;
  expiresAt: string;
  createdAt: string;
}

export interface IceServerDto {
  urls: string[];
  username?: string | null;
  credential?: string | null;
}

export interface StreamingTokenResponse {
  token: string;
  livekitUrl: string;
  roomName: string;
  identity: string;
  canPublish: boolean;
  canSubscribe: boolean;
  expiresAt: string;
  iceServers: IceServerDto[];
}

export interface BroadcastSessionResponse {
  roomCode: string;
  broadcasting: boolean;
  broadcasterParticipantId?: string | null;
  broadcasterName?: string | null;
  sourceType?: AudioSourceType | null;
  sourceLabel?: string | null;
  updatedAt: string;
}

export interface AudioCaptureSourceDescriptor {
  type: AudioSourceType;
  platform: string;
  displayName: string;
  availableInBrowser: boolean;
  description: string;
}

export interface AudioCaptureCapabilitiesResponse {
  supportedSources: AudioCaptureSourceDescriptor[];
  recommendedCodec: string;
  recommendedBitrateKbps: number;
}

export type RoomEventType =
  | "ROOM_STARTED"
  | "ROOM_ENDED"
  | "ROOM_LOCKED"
  | "ROOM_UNLOCKED"
  | "PARTICIPANT_JOINED"
  | "PARTICIPANT_LEFT"
  | "PARTICIPANT_REMOVED"
  | "PARTICIPANT_ROLE_UPDATED"
  | "HOST_TRANSFERRED"
  | "HOST_CONNECTION_CHANGED"
  | "BROADCAST_STARTED"
  | "BROADCAST_STOPPED"
  | "REACTION_SENT"
  | "CHAT_MESSAGE";

export interface RoomEventMessage {
  type: RoomEventType;
  roomCode: string;
  actorName: string;
  payload: Record<string, unknown>;
  sequence?: number;
  timestamp: string;
}
