-- JamSync Milestone 19: Functional and composite indexes matching case-insensitive auth/room queries
CREATE INDEX IF NOT EXISTS idx_listening_rooms_upper_room_code
    ON listening_rooms (UPPER(room_code));

CREATE INDEX IF NOT EXISTS idx_users_lower_email
    ON users (LOWER(email));

CREATE INDEX IF NOT EXISTS idx_users_lower_username
    ON users (LOWER(username));

CREATE INDEX IF NOT EXISTS idx_room_participants_room_active_joined
    ON room_participants (room_id, joined_at)
    WHERE left_at IS NULL;
