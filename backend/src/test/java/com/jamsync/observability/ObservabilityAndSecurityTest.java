package com.jamsync.observability;

import com.jamsync.auth.security.JwtTokenProvider;
import com.jamsync.common.exception.GlobalExceptionHandler;
import com.jamsync.common.response.ErrorResponse;
import com.jamsync.user.entity.UserRole;
import io.micrometer.core.instrument.Meter;
import io.micrometer.core.instrument.MeterRegistry;
import io.micrometer.core.instrument.Tag;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.transaction.CannotCreateTransactionException;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

import java.util.UUID;

import static org.hamcrest.Matchers.containsString;
import static org.hamcrest.Matchers.matchesPattern;
import static org.junit.jupiter.api.Assertions.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles("test")
class ObservabilityAndSecurityTest {

    @Autowired
    private MockMvc mockMvc;

    @Autowired
    private ObjectMapper objectMapper;

    @Autowired
    private JwtTokenProvider jwtTokenProvider;

    @Autowired
    private MeterRegistry meterRegistry;

    @Autowired
    private GlobalExceptionHandler globalExceptionHandler;

    @Test
    void correlationIdIsGeneratedValidatedAndPropagatedInHeadersAndErrorBody() throws Exception {
        // 1. Missing header -> generates valid UUID request & correlation IDs
        mockMvc.perform(get("/actuator/health"))
                .andExpect(status().isOk())
                .andExpect(header().string(ObservabilityContext.REQUEST_ID_HEADER, matchesPattern("^[A-Za-z0-9._-]{1,64}$")))
                .andExpect(header().string(ObservabilityContext.CORRELATION_ID_HEADER, matchesPattern("^[A-Za-z0-9._-]{1,64}$")));

        // 2. Valid external correlation ID -> echoed in headers and JSON ErrorResponse
        String validCorrelation = "web-client-trace-42";
        mockMvc.perform(get("/api/v1/rooms/JAM-NOPE99")
                        .header(ObservabilityContext.CORRELATION_ID_HEADER, validCorrelation))
                .andExpect(status().isNotFound())
                .andExpect(header().string(ObservabilityContext.CORRELATION_ID_HEADER, validCorrelation))
                .andExpect(jsonPath("$.correlationId").value(validCorrelation));

        // 3. Invalid/newline injection attempt -> rejected, replaced, and counted
        double beforeInvalid = meterRegistry.counter("jamsync.correlation.invalid").count();
        String malicious = "bad\r\ninjected-log-line";
        MvcResult rejectedRes = mockMvc.perform(get("/api/v1/rooms/JAM-NOPE99")
                        .header(ObservabilityContext.CORRELATION_ID_HEADER, malicious))
                .andExpect(status().isNotFound())
                .andReturn();

        String returnedCorr = rejectedRes.getResponse().getHeader(ObservabilityContext.CORRELATION_ID_HEADER);
        assertNotNull(returnedCorr);
        assertNotEquals(malicious, returnedCorr);
        assertTrue(SensitiveDataRedactor.isValidCorrelationId(returnedCorr));
        assertTrue(meterRegistry.counter("jamsync.correlation.invalid").count() >= beforeInvalid + 1.0);
    }

    @Test
    void actuatorHealthProbesArePublicWithoutDetailsWhileMetricsRequireAdminRole() throws Exception {
        String hostToken = jwtTokenProvider.generateUserToken(UUID.randomUUID(), "normal_host", UserRole.HOST).token();
        String adminToken = jwtTokenProvider.generateUserToken(UUID.randomUUID(), "ops_admin", UserRole.ADMIN).token();

        // Anonymous caller gets only top-level status without components
        mockMvc.perform(get("/actuator/health"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("UP"))
                .andExpect(jsonPath("$.components").doesNotExist());

        mockMvc.perform(get("/actuator/health/liveness"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("UP"))
                .andExpect(jsonPath("$.components").doesNotExist());

        mockMvc.perform(get("/actuator/health/readiness"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("UP"))
                .andExpect(jsonPath("$.components").doesNotExist());

        // Normal HOST cannot access details or metrics/prometheus
        mockMvc.perform(get("/actuator/health").header(HttpHeaders.AUTHORIZATION, "Bearer " + hostToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.components").doesNotExist());

        mockMvc.perform(get("/actuator/metrics"))
                .andExpect(status().isUnauthorized());
        mockMvc.perform(get("/actuator/prometheus"))
                .andExpect(status().isUnauthorized());

        mockMvc.perform(get("/actuator/metrics").header(HttpHeaders.AUTHORIZATION, "Bearer " + hostToken))
                .andExpect(status().isForbidden());
        mockMvc.perform(get("/actuator/prometheus").header(HttpHeaders.AUTHORIZATION, "Bearer " + hostToken))
                .andExpect(status().isForbidden());

        // ADMIN can inspect detailed components, metrics, and Prometheus scrape output
        mockMvc.perform(get("/actuator/health").header(HttpHeaders.AUTHORIZATION, "Bearer " + adminToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.components.db.status").value("UP"))
                .andExpect(jsonPath("$.components.presenceStore.status").value("UP"))
                .andExpect(jsonPath("$.components.configuration.status").value("UP"))
                .andExpect(jsonPath("$.components.livekit.status").value("UP"));

        mockMvc.perform(get("/actuator/metrics").header(HttpHeaders.AUTHORIZATION, "Bearer " + adminToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.names").isArray());

        mockMvc.perform(get("/actuator/prometheus").header(HttpHeaders.AUTHORIZATION, "Bearer " + adminToken))
                .andExpect(status().isOk())
                .andExpect(content().string(containsString("jamsync_rooms_active")));
    }

    @Test
    void businessMetricsUpdateOnRoomTokenAndBroadcastFlowsWithBoundedTags() throws Exception {
        String suffix = UUID.randomUUID().toString().substring(0, 6);
        String regRes = mockMvc.perform(post("/api/v1/auth/register")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "username": "obs_%s",
                                  "email": "obs_%s@example.com",
                                  "password": "Password123!"
                                }
                                """.formatted(suffix, suffix)))
                .andExpect(status().isCreated())
                .andReturn().getResponse().getContentAsString();
        String hostToken = objectMapper.readTree(regRes).at("/data/accessToken").asString();

        double createdBefore = meterRegistry.counter("jamsync.rooms.created", "visibility", "PUBLIC").count();

        String roomRes = mockMvc.perform(post("/api/v1/rooms")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + hostToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"name\":\"Obs Metric Room\",\"visibility\":\"PUBLIC\",\"maxParticipants\":15}"))
                .andExpect(status().isCreated())
                .andReturn().getResponse().getContentAsString();
        JsonNode roomJson = objectMapper.readTree(roomRes);
        String roomCode = roomJson.at("/data/room/roomCode").asString();

        assertEquals(createdBefore + 1.0, meterRegistry.counter("jamsync.rooms.created", "visibility", "PUBLIC").count());
        assertTrue(meterRegistry.get("jamsync.rooms.active").gauge().value() >= 1.0);
        assertTrue(meterRegistry.get("jamsync.participants.active").gauge().value() >= 1.0);

        mockMvc.perform(post("/api/v1/streaming/rooms/" + roomCode + "/token")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + hostToken))
                .andExpect(status().isOk());

        assertTrue(meterRegistry.counter("jamsync.livekit.tokens", "role", "HOST", "outcome", "success").count() >= 1.0);

        mockMvc.perform(post("/api/v1/streaming/rooms/" + roomCode + "/broadcast")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + hostToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"broadcasting\":true,\"sourceType\":\"BROWSER_TAB_AUDIO\",\"sourceLabel\":\"Synth\"}"))
                .andExpect(status().isOk());

        assertTrue(meterRegistry.get("jamsync.broadcasts.active").gauge().value() >= 1.0);
        assertTrue(meterRegistry.counter("jamsync.broadcasts.events", "action", "start").count() >= 1.0);

        mockMvc.perform(post("/api/v1/rooms/" + roomCode + "/end")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + hostToken))
                .andExpect(status().isOk());

        assertTrue(meterRegistry.counter("jamsync.rooms.ended", "reason", "host_ended").count() >= 1.0);
        assertTrue(meterRegistry.counter("jamsync.broadcasts.events", "action", "auto_stop").count() >= 1.0);

        // Ensure no JamSync custom metric uses unbounded identifier tags
        for (Meter meter : meterRegistry.getMeters()) {
            if (meter.getId().getName().startsWith("jamsync.")) {
                for (Tag tag : meter.getId().getTags()) {
                    assertNotEquals("roomCode", tag.getKey());
                    assertNotEquals("userId", tag.getKey());
                    assertNotEquals("token", tag.getKey());
                    assertNotEquals(roomCode, tag.getValue());
                }
            }
        }
    }

    @Test
    void databaseTransactionOutageReturns503AndUnknownPathsReturn404() throws Exception {
        double beforeTxFailure = meterRegistry.counter("jamsync.db.failures", "operation", "transaction").count();
        ResponseEntity<ErrorResponse> txResponse = globalExceptionHandler.handleDataAccess(
                new CannotCreateTransactionException("Could not open JPA EntityManager"),
                new MockHttpServletRequest("GET", "/api/v1/rooms/public")
        );
        assertEquals(HttpStatus.SERVICE_UNAVAILABLE, txResponse.getStatusCode());
        assertEquals("SERVICE_UNAVAILABLE", txResponse.getBody().errorCode());
        assertEquals(beforeTxFailure + 1.0, meterRegistry.counter("jamsync.db.failures", "operation", "transaction").count());

        String hostToken = jwtTokenProvider.generateUserToken(UUID.randomUUID(), "normal_host_404", UserRole.HOST).token();
        mockMvc.perform(get("/api/v1/nonexistent-endpoint-check")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + hostToken))
                .andExpect(status().isNotFound())
                .andExpect(jsonPath("$.errorCode").value("NOT_FOUND"));
    }
}
