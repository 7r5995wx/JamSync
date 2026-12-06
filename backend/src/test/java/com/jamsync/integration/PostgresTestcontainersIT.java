package com.jamsync.integration;

import com.jamsync.participant.entity.ConnectionStatus;
import com.jamsync.participant.entity.ParticipantRole;
import com.jamsync.participant.entity.RoomParticipant;
import com.jamsync.participant.repository.RoomParticipantRepository;
import com.jamsync.room.entity.ListeningRoom;
import com.jamsync.room.entity.RoomStatus;
import com.jamsync.room.entity.RoomVisibility;
import com.jamsync.room.repository.ListeningRoomRepository;
import com.jamsync.user.entity.User;
import com.jamsync.user.entity.UserRole;
import com.jamsync.user.repository.UserRepository;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import java.time.Instant;

import static org.junit.jupiter.api.Assertions.*;

@SpringBootTest
@Testcontainers(disabledWithoutDocker = true)
class PostgresTestcontainersIT {

    @Container
    static final PostgreSQLContainer<?> POSTGRES = new PostgreSQLContainer<>("postgres:16-alpine")
            .withDatabaseName("jamsync")
            .withUsername("jamsync")
            .withPassword("jamsync");

    @DynamicPropertySource
    static void configureProperties(DynamicPropertyRegistry registry) {
        registry.add("spring.datasource.url", POSTGRES::getJdbcUrl);
        registry.add("spring.datasource.username", POSTGRES::getUsername);
        registry.add("spring.datasource.password", POSTGRES::getPassword);
        registry.add("spring.datasource.driver-class-name", () -> "org.postgresql.Driver");
        registry.add("spring.jpa.hibernate.ddl-auto", () -> "validate");
        registry.add("spring.flyway.enabled", () -> "true");
        registry.add("jamsync.redis.enabled", () -> "false");
    }

    @Autowired
    private UserRepository userRepository;

    @Autowired
    private ListeningRoomRepository roomRepository;

    @Autowired
    private RoomParticipantRepository participantRepository;

    @Test
    void flywaySchemaAndUniqueActiveParticipationConstraintShouldHold() {
        User host = userRepository.save(User.builder()
                .username("tc_host")
                .email("tc_host@jamsync.io")
                .passwordHash("hashed")
                .role(UserRole.HOST)
                .build());

        ListeningRoom room = roomRepository.save(ListeningRoom.builder()
                .roomCode("JAM-TC0001")
                .name("Testcontainers Audio Lounge")
                .hostId(host.getId())
                .visibility(RoomVisibility.PUBLIC)
                .status(RoomStatus.CREATED)
                .maxParticipants(15)
                .build());

        RoomParticipant first = participantRepository.save(RoomParticipant.builder()
                .roomId(room.getId())
                .userId(host.getId())
                .displayName("tc_host")
                .role(ParticipantRole.HOST)
                .joinedAt(Instant.now())
                .connectionStatus(ConnectionStatus.CONNECTED)
                .build());
        assertNotNull(first.getId());

        // Partial unique index uk_active_room_user must prevent duplicate active participation
        assertThrows(DataIntegrityViolationException.class, () ->
                participantRepository.saveAndFlush(RoomParticipant.builder()
                        .roomId(room.getId())
                        .userId(host.getId())
                        .displayName("tc_host")
                        .role(ParticipantRole.LISTENER)
                        .joinedAt(Instant.now())
                        .connectionStatus(ConnectionStatus.CONNECTED)
                        .build())
        );
    }
}
