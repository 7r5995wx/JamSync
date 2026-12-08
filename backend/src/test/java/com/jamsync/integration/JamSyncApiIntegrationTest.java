package com.jamsync.integration;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

import static org.hamcrest.Matchers.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles("test")
class JamSyncApiIntegrationTest {

    @Autowired
    private MockMvc mockMvc;

    @Autowired
    private ObjectMapper objectMapper;

    @Test
    void fullListeningPartyLifecycleAndAuthorizationFlow() throws Exception {
        // 1. Register Host and Listener
        String hostToken = registerAndExtractToken("host_dj", "host@jamsync.io", "Password123!");
        String listenerToken = registerAndExtractToken("listener_sam", "sam@jamsync.io", "Password123!");

        // 2. Host creates a private listening room
        MvcResult createResult = mockMvc.perform(post("/api/v1/rooms")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + hostToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "name": "Midnight Vinyl Set",
                                  "visibility": "PRIVATE",
                                  "maxParticipants": 10
                                }
                                """))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.data.room.name").value("Midnight Vinyl Set"))
                .andExpect(jsonPath("$.data.room.status").value("CREATED"))
                .andExpect(jsonPath("$.data.participants", hasSize(1)))
                .andReturn();

        JsonNode createJson = objectMapper.readTree(createResult.getResponse().getContentAsString());
        String roomCode = createJson.at("/data/room/roomCode").asString();

        // 3. Unauthenticated users cannot inspect private rooms, /rooms/mine, or TURN credentials
        mockMvc.perform(get("/api/v1/rooms/" + roomCode))
                .andExpect(status().isForbidden());
        mockMvc.perform(get("/api/v1/rooms/mine"))
                .andExpect(status().isUnauthorized());
        mockMvc.perform(get("/api/v1/streaming/ice-servers"))
                .andExpect(status().isUnauthorized());

        // 3b. Profile updates reject unsafe avatar URL schemes (e.g. javascript:)
        mockMvc.perform(patch("/api/v1/users/me")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + listenerToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"avatarUrl\": \"javascript:alert(1)\"}"))
                .andExpect(status().isBadRequest());

        // 4. Host generates an invitation link
        MvcResult inviteResult = mockMvc.perform(post("/api/v1/rooms/" + roomCode + "/invitations")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + hostToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"expiresInHours\": 12}"))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.data.invitationToken").isNotEmpty())
                .andReturn();

        String invitationToken = objectMapper.readTree(inviteResult.getResponse().getContentAsString())
                .at("/data/invitationToken").asString();

        // 5. Guest joins via invitation token (no prior auth header -> guest token auto-issued)
        MvcResult guestJoinResult = mockMvc.perform(post("/api/v1/rooms/join")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "invitationToken": "%s",
                                  "displayName": "Guest Maya"
                                }
                                """.formatted(invitationToken)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.participant.displayName").value("Guest Maya"))
                .andExpect(jsonPath("$.data.participant.guest").value(true))
                .andExpect(jsonPath("$.data.guestAuth.accessToken").isNotEmpty())
                .andReturn();

        JsonNode guestJoinJson = objectMapper.readTree(guestJoinResult.getResponse().getContentAsString());
        String guestToken = guestJoinJson.at("/data/guestAuth/accessToken").asString();
        String guestParticipantId = guestJoinJson.at("/data/participant/id").asString();

        // 6. Private room rejects join by roomCode alone without invitation token, allows via invitation
        mockMvc.perform(post("/api/v1/rooms/join")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + listenerToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "roomCode": "%s"
                                }
                                """.formatted(roomCode)))
                .andExpect(status().isForbidden());

        MvcResult listenerJoinResult = mockMvc.perform(post("/api/v1/rooms/join")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + listenerToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "invitationToken": "%s"
                                }
                                """.formatted(invitationToken)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.room.participants", hasSize(3)))
                .andReturn();

        String listenerParticipantId = objectMapper.readTree(listenerJoinResult.getResponse().getContentAsString())
                .at("/data/participant/id").asString();

        // 7. Re-joining by the same user does not create duplicate active participation
        mockMvc.perform(post("/api/v1/rooms/join")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + listenerToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "roomCode": "%s"
                                }
                                """.formatted(roomCode)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.room.participants", hasSize(3)));

        // 8. Listener and guest are forbidden from host-only operations
        mockMvc.perform(post("/api/v1/rooms/" + roomCode + "/start")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + listenerToken))
                .andExpect(status().isForbidden());

        mockMvc.perform(post("/api/v1/rooms/" + roomCode + "/lock")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + guestToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"locked\": true}"))
                .andExpect(status().isForbidden());

        // 9. Host starts party (CREATED -> ACTIVE) & issues LiveKit tokens
        mockMvc.perform(post("/api/v1/rooms/" + roomCode + "/start")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + hostToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.room.status").value("ACTIVE"));

        mockMvc.perform(post("/api/v1/streaming/rooms/" + roomCode + "/token")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + hostToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.canPublish").value(true))
                .andExpect(jsonPath("$.data.canSubscribe").value(true));

        mockMvc.perform(post("/api/v1/streaming/rooms/" + roomCode + "/token")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + guestToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.canPublish").value(false))
                .andExpect(jsonPath("$.data.canSubscribe").value(true));

        // 10. Host starts & stops browser-tab broadcast; listener cannot hijack or query falsely
        mockMvc.perform(post("/api/v1/streaming/rooms/" + roomCode + "/broadcast")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + guestToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"broadcasting\": true}"))
                .andExpect(status().isForbidden());

        mockMvc.perform(post("/api/v1/streaming/rooms/" + roomCode + "/broadcast")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + hostToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "broadcasting": true,
                                  "sourceType": "BROWSER_TAB_AUDIO",
                                  "sourceLabel": "YouTube Tab"
                                }
                                """))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.broadcasting").value(true))
                .andExpect(jsonPath("$.data.sourceType").value("BROWSER_TAB_AUDIO"))
                .andExpect(jsonPath("$.data.sourceLabel").value("YouTube Tab"));

        mockMvc.perform(get("/api/v1/streaming/rooms/" + roomCode + "/broadcast")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + guestToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.broadcasting").value(true))
                .andExpect(jsonPath("$.data.sourceLabel").value("YouTube Tab"));

        mockMvc.perform(post("/api/v1/streaming/rooms/" + roomCode + "/broadcast")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + hostToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"broadcasting\": false}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.broadcasting").value(false));

        mockMvc.perform(get("/api/v1/streaming/rooms/" + roomCode + "/broadcast")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + guestToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.broadcasting").value(false));

        // 10b. Host connection status transition (RECONNECTING -> CONNECTED) & actuator health check
        mockMvc.perform(patch("/api/v1/rooms/" + roomCode + "/connection-status")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + hostToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"status\": \"RECONNECTING\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.connectionStatus").value("RECONNECTING"));

        mockMvc.perform(patch("/api/v1/rooms/" + roomCode + "/connection-status")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + hostToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"status\": \"CONNECTED\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.connectionStatus").value("CONNECTED"));

        mockMvc.perform(get("/actuator/health"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("UP"))
                .andExpect(header().string("X-Content-Type-Options", "nosniff"))
                .andExpect(header().string("X-Frame-Options", "DENY"));

        // 11. Host kicks guest & verifies guest cannot rejoin
        mockMvc.perform(delete("/api/v1/rooms/" + roomCode + "/participants/" + guestParticipantId)
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + hostToken))
                .andExpect(status().isOk());

        mockMvc.perform(post("/api/v1/rooms/join")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + guestToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"roomCode\": \"" + roomCode + "\"}"))
                .andExpect(status().isForbidden());

        // 12. Host transfers host privileges to listener_sam
        mockMvc.perform(post("/api/v1/rooms/" + roomCode + "/transfer-host")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + hostToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"targetParticipantId\": \"" + listenerParticipantId + "\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.room.hostUsername").value("listener_sam"));

        // 13. New host ends party (ACTIVE -> ENDED) & invalid transition ENDED -> ACTIVE fails
        mockMvc.perform(post("/api/v1/rooms/" + roomCode + "/end")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + listenerToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.room.status").value("ENDED"));

        mockMvc.perform(post("/api/v1/rooms/" + roomCode + "/start")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + listenerToken))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.errorCode").value("INVALID_ROOM_STATE"));

        // 14. Logout revokes JWT immediately
        mockMvc.perform(post("/api/v1/auth/logout")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + hostToken))
                .andExpect(status().isOk());

        mockMvc.perform(get("/api/v1/auth/me")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + hostToken))
                .andExpect(status().isUnauthorized());
    }

    @Test
    void registrationValidationRejectsSpacesAndReturnsFieldErrorsAndAcceptsAllowedCharacters() throws Exception {
        // Username containing whitespace -> 400 VALIDATION_ERROR with fieldErrors.username
        mockMvc.perform(post("/api/v1/auth/register")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "username": "Bb N",
                                  "email": "bbn@example.com",
                                  "password": "Password123!"
                                }
                                """))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.errorCode").value("VALIDATION_ERROR"))
                .andExpect(jsonPath("$.fieldErrors.username").value(
                        "Username may only contain letters, numbers, underscores, dots, and hyphens"));

        // Invalid email and short password -> field-level errors
        mockMvc.perform(post("/api/v1/auth/register")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "username": "dj_valid_name",
                                  "email": "invalid-email",
                                  "password": "short"
                                }
                                """))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.errorCode").value("VALIDATION_ERROR"))
                .andExpect(jsonPath("$.fieldErrors.email").value("Email must be valid"))
                .andExpect(jsonPath("$.fieldErrors.password").value("Password must be between 8 and 100 characters"));

        // Valid username using letters, numbers, underscores, dots, and hyphens -> 201 CREATED
        mockMvc.perform(post("/api/v1/auth/register")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "username": "dj_mid.1-a",
                                  "email": "dj_mid.1-a@example.com",
                                  "password": "Password123!"
                                }
                                """))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.data.accessToken").isNotEmpty());
    }

    private String registerAndExtractToken(String username, String email, String password) throws Exception {
        MvcResult result = mockMvc.perform(post("/api/v1/auth/register")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "username": "%s",
                                  "email": "%s",
                                  "password": "%s"
                                }
                                """.formatted(username, email, password)))
                .andExpect(status().isCreated())
                .andReturn();

        return objectMapper.readTree(result.getResponse().getContentAsString())
                .at("/data/accessToken").asString();
    }
}
