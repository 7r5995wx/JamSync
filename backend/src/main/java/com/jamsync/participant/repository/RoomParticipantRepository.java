package com.jamsync.participant.repository;

import com.jamsync.participant.entity.ConnectionStatus;
import com.jamsync.participant.entity.ParticipantRole;
import com.jamsync.participant.entity.RoomParticipant;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.time.Instant;
import java.util.Collection;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

public interface RoomParticipantRepository extends JpaRepository<RoomParticipant, UUID> {

    List<RoomParticipant> findByRoomIdAndLeftAtIsNullOrderByJoinedAtAsc(UUID roomId);

    long countByRoomIdAndLeftAtIsNull(UUID roomId);

    long countByLeftAtIsNull();

    @Query("SELECT p.roomId, COUNT(p) FROM RoomParticipant p " +
           "WHERE p.roomId IN :roomIds AND p.leftAt IS NULL GROUP BY p.roomId")
    List<Object[]> countActiveByRoomIds(@Param("roomIds") Collection<UUID> roomIds);

    Optional<RoomParticipant> findByRoomIdAndUserIdAndLeftAtIsNull(UUID roomId, UUID userId);

    Optional<RoomParticipant> findByRoomIdAndGuestSessionIdAndLeftAtIsNull(UUID roomId, String guestSessionId);

    Optional<RoomParticipant> findByIdAndRoomIdAndLeftAtIsNull(UUID id, UUID roomId);

    Optional<RoomParticipant> findByIdAndRoomId(UUID id, UUID roomId);

    Optional<RoomParticipant> findByRoomIdAndRoleAndLeftAtIsNull(UUID roomId, ParticipantRole role);

    boolean existsByRoomIdAndUserIdAndConnectionStatus(UUID roomId, UUID userId, ConnectionStatus connectionStatus);

    boolean existsByRoomIdAndGuestSessionIdAndConnectionStatus(UUID roomId, String guestSessionId, ConnectionStatus connectionStatus);

    @Modifying(clearAutomatically = true, flushAutomatically = true)
    @Query("UPDATE RoomParticipant p SET p.leftAt = :leftAt, p.connectionStatus = :status " +
           "WHERE p.roomId = :roomId AND p.leftAt IS NULL")
    int markAllLeftByRoomId(
            @Param("roomId") UUID roomId,
            @Param("leftAt") Instant leftAt,
            @Param("status") ConnectionStatus status);

    @Modifying(clearAutomatically = true, flushAutomatically = true)
    @Query("UPDATE RoomParticipant p SET p.leftAt = :leftAt, p.connectionStatus = :status " +
           "WHERE p.roomId IN :roomIds AND p.leftAt IS NULL")
    int markAllLeftByRoomIds(
            @Param("roomIds") Collection<UUID> roomIds,
            @Param("leftAt") Instant leftAt,
            @Param("status") ConnectionStatus status);
}
