package com.jamsync.config;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.server.ServletServerHttpRequest;
import org.springframework.http.server.ServletServerHttpResponse;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.TestPropertySource;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.web.socket.WebSocketHandler;
import org.springframework.web.socket.server.support.OriginHandshakeInterceptor;

import java.util.HashMap;
import java.util.List;

import static org.hamcrest.Matchers.containsString;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.mock;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.options;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles("test")
@TestPropertySource(properties = {
        "jamsync.cors.allowed-origins=https://jamsync.vercel.app,http://localhost:3000"
})
class NetworkingAndCorsIntegrationTest {

    private static final String ALLOWED_PROD_ORIGIN = "https://jamsync.vercel.app";
    private static final String UNTRUSTED_ORIGIN = "https://preview-abc123.vercel.app";

    @Autowired
    private MockMvc mockMvc;

    @Test
    void preflightAllowsExplicitOriginWithAuthAndCorrelationHeadersWithoutRestCredentials() throws Exception {
        mockMvc.perform(options("/api/v1/rooms/public")
                        .header(HttpHeaders.ORIGIN, ALLOWED_PROD_ORIGIN)
                        .header(HttpHeaders.ACCESS_CONTROL_REQUEST_METHOD, "POST")
                        .header(HttpHeaders.ACCESS_CONTROL_REQUEST_HEADERS, "Authorization,Content-Type,X-Correlation-Id"))
                .andExpect(status().isOk())
                .andExpect(header().string(HttpHeaders.ACCESS_CONTROL_ALLOW_ORIGIN, ALLOWED_PROD_ORIGIN))
                .andExpect(header().string(HttpHeaders.ACCESS_CONTROL_ALLOW_HEADERS, containsString("Authorization")))
                .andExpect(header().string(HttpHeaders.ACCESS_CONTROL_ALLOW_HEADERS, containsString("X-Correlation-Id")))
                .andExpect(header().doesNotExist(HttpHeaders.ACCESS_CONTROL_ALLOW_CREDENTIALS));

        mockMvc.perform(get("/api/v1/rooms/public")
                        .header(HttpHeaders.ORIGIN, ALLOWED_PROD_ORIGIN))
                .andExpect(status().isOk())
                .andExpect(header().string(HttpHeaders.ACCESS_CONTROL_ALLOW_ORIGIN, ALLOWED_PROD_ORIGIN))
                .andExpect(header().string(HttpHeaders.ACCESS_CONTROL_EXPOSE_HEADERS, containsString("X-Correlation-Id")))
                .andExpect(header().string(HttpHeaders.ACCESS_CONTROL_EXPOSE_HEADERS, containsString("X-Request-Id")))
                .andExpect(header().doesNotExist(HttpHeaders.ACCESS_CONTROL_ALLOW_CREDENTIALS));
    }

    @Test
    void preflightRejectsArbitraryPreviewAndUnauthorizedOrigins() throws Exception {
        mockMvc.perform(options("/api/v1/rooms/public")
                        .header(HttpHeaders.ORIGIN, UNTRUSTED_ORIGIN)
                        .header(HttpHeaders.ACCESS_CONTROL_REQUEST_METHOD, "GET"))
                .andExpect(status().isForbidden())
                .andExpect(header().doesNotExist(HttpHeaders.ACCESS_CONTROL_ALLOW_ORIGIN));

        mockMvc.perform(get("/api/v1/rooms/public")
                        .header(HttpHeaders.ORIGIN, UNTRUSTED_ORIGIN))
                .andExpect(status().isForbidden())
                .andExpect(header().doesNotExist(HttpHeaders.ACCESS_CONTROL_ALLOW_ORIGIN));
    }

    @Test
    void sockJsEndpointAllowsExplicitOriginCredentialsWhileRejectingUntrustedOrigins() throws Exception {
        mockMvc.perform(get("/ws/info")
                        .header(HttpHeaders.ORIGIN, ALLOWED_PROD_ORIGIN))
                .andExpect(status().isOk())
                .andExpect(header().string(HttpHeaders.ACCESS_CONTROL_ALLOW_ORIGIN, ALLOWED_PROD_ORIGIN))
                .andExpect(header().string(HttpHeaders.ACCESS_CONTROL_ALLOW_CREDENTIALS, "true"))
                .andExpect(jsonPath("$.cookie_needed").value(false));

        mockMvc.perform(get("/ws/info")
                        .header(HttpHeaders.ORIGIN, UNTRUSTED_ORIGIN))
                .andExpect(status().isForbidden())
                .andExpect(header().doesNotExist(HttpHeaders.ACCESS_CONTROL_ALLOW_ORIGIN));
    }

    @Test
    void hstsHeaderIsSentOnlyOnSecureHttpsRequests() throws Exception {
        mockMvc.perform(get("/actuator/health").secure(false))
                .andExpect(status().isOk())
                .andExpect(header().doesNotExist("Strict-Transport-Security"));

        mockMvc.perform(get("/actuator/health").secure(true))
                .andExpect(status().isOk())
                .andExpect(header().string("Strict-Transport-Security", containsString("max-age=31536000")));
    }

    @Test
    void webSocketHandshakeRejectsUnauthorizedOriginViaCorsAndOriginInterceptor() throws Exception {
        mockMvc.perform(get("/ws-native")
                        .header(HttpHeaders.ORIGIN, UNTRUSTED_ORIGIN)
                        .header(HttpHeaders.CONNECTION, "Upgrade")
                        .header(HttpHeaders.UPGRADE, "websocket"))
                .andExpect(status().isForbidden());

        OriginHandshakeInterceptor interceptor = new OriginHandshakeInterceptor(
                SecurityConfig.sanitizeAllowedOrigins(List.of(ALLOWED_PROD_ORIGIN))
        );
        WebSocketHandler handler = mock(WebSocketHandler.class);

        MockHttpServletRequest allowedReq = new MockHttpServletRequest("GET", "/ws-native");
        allowedReq.addHeader(HttpHeaders.ORIGIN, ALLOWED_PROD_ORIGIN);
        MockHttpServletResponse allowedRes = new MockHttpServletResponse();
        assertTrue(interceptor.beforeHandshake(
                new ServletServerHttpRequest(allowedReq),
                new ServletServerHttpResponse(allowedRes),
                handler,
                new HashMap<>()
        ));

        MockHttpServletRequest rejectedReq = new MockHttpServletRequest("GET", "/ws-native");
        rejectedReq.addHeader(HttpHeaders.ORIGIN, UNTRUSTED_ORIGIN);
        MockHttpServletResponse rejectedRes = new MockHttpServletResponse();
        assertFalse(interceptor.beforeHandshake(
                new ServletServerHttpRequest(rejectedReq),
                new ServletServerHttpResponse(rejectedRes),
                handler,
                new HashMap<>()
        ));
        assertEquals(HttpStatus.FORBIDDEN.value(), rejectedRes.getStatus());
    }

    @Test
    void sanitizeAllowedOriginsRejectsWildcardEntries() {
        assertThrows(IllegalStateException.class,
                () -> SecurityConfig.sanitizeAllowedOrigins(List.of("https://*.vercel.app")));
        assertThrows(IllegalStateException.class,
                () -> SecurityConfig.sanitizeAllowedOrigins(List.of("*")));
        assertEquals(
                List.of("https://jamsync.vercel.app"),
                SecurityConfig.sanitizeAllowedOrigins(List.of(" https://jamsync.vercel.app ", " "))
        );
    }
}
