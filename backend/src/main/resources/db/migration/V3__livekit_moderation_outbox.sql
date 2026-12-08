-- Durable transactional outbox for reconciling LiveKit Server API moderation & room cleanup
CREATE TABLE livekit_moderation_outbox (
    id                   UUID         PRIMARY KEY,
    operation_type       VARCHAR(32)  NOT NULL,
    room_code            VARCHAR(16)  NOT NULL,
    participant_identity VARCHAR(64),
    status               VARCHAR(24)  NOT NULL,
    attempt_count        INTEGER      NOT NULL DEFAULT 0,
    max_attempts         INTEGER      NOT NULL DEFAULT 8,
    next_attempt_at      TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    locked_until         TIMESTAMPTZ,
    locked_by            VARCHAR(64),
    last_error_code      VARCHAR(64),
    created_at           TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    updated_at           TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    completed_at         TIMESTAMPTZ,
    CONSTRAINT chk_livekit_outbox_op CHECK (operation_type IN ('REMOVE_PARTICIPANT', 'DEMOTE_CO_HOST', 'DELETE_ROOM')),
    CONSTRAINT chk_livekit_outbox_status CHECK (status IN ('PENDING', 'PROCESSING', 'SUCCEEDED', 'ALREADY_ABSENT', 'DEAD_LETTER')),
    CONSTRAINT chk_livekit_outbox_identity CHECK (
        (operation_type = 'DELETE_ROOM' AND participant_identity IS NULL)
        OR (operation_type IN ('REMOVE_PARTICIPANT', 'DEMOTE_CO_HOST') AND participant_identity IS NOT NULL)
    )
);

CREATE INDEX idx_livekit_outbox_due
    ON livekit_moderation_outbox (status, next_attempt_at, locked_until, created_at);

CREATE UNIQUE INDEX uk_livekit_outbox_active_op
    ON livekit_moderation_outbox (operation_type, room_code, COALESCE(participant_identity, ''))
    WHERE status IN ('PENDING', 'PROCESSING');
