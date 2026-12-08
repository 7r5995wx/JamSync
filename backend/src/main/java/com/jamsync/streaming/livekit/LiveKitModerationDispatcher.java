package com.jamsync.streaming.livekit;

import java.util.Objects;

/**
 * Coordinates durable enqueueing of LiveKit moderation and room cleanup actions
 * within the caller's database transaction and post-commit best-effort dispatch.
 */
public interface LiveKitModerationDispatcher {

    void enqueueRemoveParticipant(String roomCode, String participantIdentity);

    void enqueueDemoteCoHost(String roomCode, String participantIdentity);

    void enqueueDeleteRoom(String roomCode);

    static LiveKitModerationDispatcher direct(LiveKitRoomModerationService moderationService) {
        LiveKitRoomModerationService target = Objects.requireNonNullElse(moderationService, LiveKitRoomModerationService.NO_OP);
        return new LiveKitModerationDispatcher() {
            @Override
            public void enqueueRemoveParticipant(String roomCode, String participantIdentity) {
                LiveKitRoomModerationService.runAfterCommit(
                        () -> target.removeParticipant(roomCode, participantIdentity));
            }

            @Override
            public void enqueueDemoteCoHost(String roomCode, String participantIdentity) {
                LiveKitRoomModerationService.runAfterCommit(
                        () -> target.demoteParticipantToListener(roomCode, participantIdentity));
            }

            @Override
            public void enqueueDeleteRoom(String roomCode) {
                LiveKitRoomModerationService.runAfterCommit(
                        () -> target.deleteRoom(roomCode));
            }
        };
    }
}
