-- JamSync Initial PostgreSQL Schema
CREATE TABLE users (
    id              UUID PRIMARY KEY,
    username        VARCHAR(50)  NOT NULL,
    email           VARCHAR(255) NOT NULL,
    password_hash   VARCHAR(255) NOT NULL,
    avatar_url      VARCHAR(512),
    role            VARCHAR(20)  NOT NULL DEFAULT 'LISTENER',
    created_at      TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    updated_at      TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    CONSTRAINT uk_users_username UNIQUE (username),
    CONSTRAINT uk_users_email UNIQUE (email),
    CONSTRAINT chk_users_role CHECK (role IN ('HOST', 'CO_HOST', 'LISTENER', 'ADMIN'))
);

CREATE INDEX idx_users_username ON users (username);
CREATE INDEX idx_users_email ON users (email);

CREATE TABLE listening_rooms (
    id               UUID PRIMARY KEY,
    room_code        VARCHAR(16)  NOT NULL,
    name             VARCHAR(120) NOT NULL,
    host_id          UUID         NOT NULL,
    visibility       VARCHAR(16)  NOT NULL,
    status           VARCHAR(16)  NOT NULL,
    locked           BOOLEAN      NOT NULL DEFAULT FALSE,
    max_participants INTEGER      NOT NULL,
    created_at       TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    updated_at       TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    started_at       TIMESTAMPTZ,
    ended_at         TIMESTAMPTZ,
    CONSTRAINT uk_listening_rooms_room_code UNIQUE (room_code),
    CONSTRAINT fk_listening_rooms_host FOREIGN KEY (host_id) REFERENCES users (id),
    CONSTRAINT chk_listening_rooms_visibility CHECK (visibility IN ('PUBLIC', 'PRIVATE')),
    CONSTRAINT chk_listening_rooms_status CHECK (status IN ('CREATED', 'ACTIVE', 'ENDED')),
    CONSTRAINT chk_listening_rooms_max_participants CHECK (max_participants >= 2 AND max_participants <= 500)
);

CREATE INDEX idx_listening_rooms_status_visibility ON listening_rooms (status, visibility);
CREATE INDEX idx_listening_rooms_host_id ON listening_rooms (host_id);
CREATE INDEX idx_listening_rooms_room_code ON listening_rooms (room_code);

CREATE TABLE room_participants (
    id                UUID PRIMARY KEY,
    room_id           UUID        NOT NULL,
    user_id           UUID,
    guest_session_id  VARCHAR(64),
    display_name      VARCHAR(60) NOT NULL,
    role              VARCHAR(20) NOT NULL,
    joined_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    left_at           TIMESTAMPTZ,
    connection_status VARCHAR(24) NOT NULL,
    CONSTRAINT fk_room_participants_room FOREIGN KEY (room_id) REFERENCES listening_rooms (id) ON DELETE CASCADE,
    CONSTRAINT fk_room_participants_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE SET NULL,
    CONSTRAINT chk_room_participants_role CHECK (role IN ('HOST', 'CO_HOST', 'LISTENER')),
    CONSTRAINT chk_room_participants_status CHECK (connection_status IN ('CONNECTED', 'RECONNECTING', 'DISCONNECTED', 'KICKED', 'LEFT')),
    CONSTRAINT chk_room_participants_identity CHECK (user_id IS NOT NULL OR guest_session_id IS NOT NULL)
);

CREATE INDEX idx_room_participants_room_active ON room_participants (room_id) WHERE left_at IS NULL;
CREATE INDEX idx_room_participants_user_id ON room_participants (user_id);

-- Prevent duplicate active participation for both registered users and guests
CREATE UNIQUE INDEX uk_active_room_user
    ON room_participants (room_id, user_id)
    WHERE left_at IS NULL AND user_id IS NOT NULL;

CREATE UNIQUE INDEX uk_active_room_guest
    ON room_participants (room_id, guest_session_id)
    WHERE left_at IS NULL AND guest_session_id IS NOT NULL;

CREATE TABLE room_invitations (
    id                 UUID PRIMARY KEY,
    room_id            UUID         NOT NULL,
    invitation_token   VARCHAR(128) NOT NULL,
    created_by_user_id UUID,
    expires_at         TIMESTAMPTZ  NOT NULL,
    created_at         TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    CONSTRAINT uk_room_invitations_token UNIQUE (invitation_token),
    CONSTRAINT fk_room_invitations_room FOREIGN KEY (room_id) REFERENCES listening_rooms (id) ON DELETE CASCADE,
    CONSTRAINT fk_room_invitations_creator FOREIGN KEY (created_by_user_id) REFERENCES users (id) ON DELETE SET NULL
);

CREATE INDEX idx_room_invitations_room_id ON room_invitations (room_id);
CREATE INDEX idx_room_invitations_expires_at ON room_invitations (expires_at);
