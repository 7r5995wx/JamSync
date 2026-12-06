package com.jamsync.room.repository;

import com.jamsync.room.entity.RoomInvitation;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

public interface RoomInvitationRepository extends JpaRepository<RoomInvitation, UUID> {

    Optional<RoomInvitation> findByInvitationToken(String invitationToken);

    List<RoomInvitation> findByRoomIdAndExpiresAtAfterOrderByCreatedAtDesc(UUID roomId, Instant now);

    @Modifying(clearAutomatically = true, flushAutomatically = true)
    @Query("DELETE FROM RoomInvitation i WHERE i.expiresAt < :cutoff")
    int deleteExpiredInvitations(@Param("cutoff") Instant cutoff);
}
