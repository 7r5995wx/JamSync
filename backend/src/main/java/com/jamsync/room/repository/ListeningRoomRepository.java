package com.jamsync.room.repository;

import com.jamsync.room.entity.ListeningRoom;
import com.jamsync.room.entity.RoomStatus;
import com.jamsync.room.entity.RoomVisibility;
import jakarta.persistence.LockModeType;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Lock;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

public interface ListeningRoomRepository extends JpaRepository<ListeningRoom, UUID> {

    @Query("SELECT r FROM ListeningRoom r WHERE UPPER(r.roomCode) = UPPER(:roomCode)")
    Optional<ListeningRoom> findByRoomCodeIgnoreCase(@Param("roomCode") String roomCode);

    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("SELECT r FROM ListeningRoom r WHERE UPPER(r.roomCode) = UPPER(:roomCode)")
    Optional<ListeningRoom> findByRoomCodeForUpdate(@Param("roomCode") String roomCode);

    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("SELECT r FROM ListeningRoom r WHERE r.id = :id")
    Optional<ListeningRoom> findByIdForUpdate(@Param("id") UUID id);

    boolean existsByRoomCodeIgnoreCase(String roomCode);

    long countByStatusIn(List<RoomStatus> statuses);

    List<ListeningRoom> findByVisibilityAndStatusInOrderByCreatedAtDesc(
            RoomVisibility visibility, List<RoomStatus> statuses);

    List<ListeningRoom> findByHostIdAndStatusInOrderByCreatedAtDesc(
            UUID hostId, List<RoomStatus> statuses);

    @Query("SELECT r.id FROM ListeningRoom r WHERE r.status = :status AND r.createdAt < :cutoff")
    List<UUID> findIdsByStatusAndCreatedAtBefore(
            @Param("status") RoomStatus status,
            @Param("cutoff") Instant cutoff);

    @Query("SELECT r.roomCode FROM ListeningRoom r WHERE r.id IN :ids")
    List<String> findRoomCodesByIds(@Param("ids") List<UUID> ids);

    @Modifying(clearAutomatically = true, flushAutomatically = true)
    @Query("UPDATE ListeningRoom r SET r.status = :endedStatus, r.endedAt = :now " +
           "WHERE r.status = :createdStatus AND r.createdAt < :cutoff")
    int endStaleCreatedRooms(
            @Param("createdStatus") RoomStatus createdStatus,
            @Param("endedStatus") RoomStatus endedStatus,
            @Param("cutoff") Instant cutoff,
            @Param("now") Instant now);
}
