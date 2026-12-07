package com.jamsync.config;

import com.jamsync.auth.security.JwtAuthenticationFilter;
import com.jamsync.common.response.ErrorResponse;
import lombok.RequiredArgsConstructor;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.http.HttpMethod;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.security.authentication.AuthenticationManager;
import org.springframework.security.config.Customizer;
import org.springframework.security.config.annotation.authentication.configuration.AuthenticationConfiguration;
import org.springframework.security.config.annotation.method.configuration.EnableMethodSecurity;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.config.annotation.web.configuration.EnableWebSecurity;
import org.springframework.security.config.annotation.web.configurers.AbstractHttpConfigurer;
import org.springframework.security.config.http.SessionCreationPolicy;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.security.web.authentication.UsernamePasswordAuthenticationFilter;
import org.springframework.boot.web.servlet.FilterRegistrationBean;
import org.springframework.security.web.header.writers.ReferrerPolicyHeaderWriter;
import org.springframework.web.cors.CorsConfiguration;
import org.springframework.web.cors.CorsConfigurationSource;
import org.springframework.web.cors.UrlBasedCorsConfigurationSource;
import tools.jackson.databind.ObjectMapper;

import java.util.List;

@Configuration
@EnableWebSecurity
@EnableMethodSecurity
@RequiredArgsConstructor
public class SecurityConfig {

    private final JwtAuthenticationFilter jwtAuthenticationFilter;
    private final RateLimitingFilter rateLimitingFilter;
    private final ObjectMapper objectMapper;

    @Value("${jamsync.cors.allowed-origins:http://localhost:3000}")
    private List<String> allowedOrigins;

    @Bean
    public SecurityFilterChain securityFilterChain(HttpSecurity http) throws Exception {
        http
                .csrf(AbstractHttpConfigurer::disable)
                .cors(Customizer.withDefaults())
                .sessionManagement(sm -> sm.sessionCreationPolicy(SessionCreationPolicy.STATELESS))
                .headers(headers -> headers
                        .contentTypeOptions(Customizer.withDefaults())
                        .frameOptions(frame -> frame.deny())
                        .httpStrictTransportSecurity(hsts -> hsts
                                .includeSubDomains(true)
                                .maxAgeInSeconds(31536000))
                        .referrerPolicy(referrer -> referrer
                                .policy(ReferrerPolicyHeaderWriter.ReferrerPolicy.STRICT_ORIGIN_WHEN_CROSS_ORIGIN))
                )
                .authorizeHttpRequests(auth -> auth
                        .requestMatchers("/actuator/health", "/actuator/health/liveness", "/actuator/health/readiness").permitAll()
                        .requestMatchers("/actuator/**").hasRole("ADMIN")
                        .requestMatchers("/ws/**", "/ws-native/**").permitAll()
                        .requestMatchers(HttpMethod.POST, "/api/v1/auth/register", "/api/v1/auth/login", "/api/v1/auth/guest").permitAll()
                        .requestMatchers(HttpMethod.GET, "/api/v1/rooms/public", "/api/v1/rooms/invitations/**").permitAll()
                        .requestMatchers(HttpMethod.GET, "/api/v1/rooms/mine").authenticated()
                        .requestMatchers(HttpMethod.GET, "/api/v1/rooms/*").permitAll()
                        .requestMatchers(HttpMethod.GET, "/api/v1/rooms/*/participants").permitAll()
                        .requestMatchers(HttpMethod.POST, "/api/v1/rooms/join").permitAll()
                        .requestMatchers(HttpMethod.GET, "/api/v1/streaming/capabilities").permitAll()
                        .anyRequest().authenticated()
                )
                .exceptionHandling(ex -> ex
                        .authenticationEntryPoint((req, res, authEx) -> {
                            res.setStatus(HttpStatus.UNAUTHORIZED.value());
                            res.setContentType(MediaType.APPLICATION_JSON_VALUE);
                            objectMapper.writeValue(res.getOutputStream(),
                                    ErrorResponse.of("UNAUTHORIZED", "Authentication is required", req.getRequestURI()));
                        })
                        .accessDeniedHandler((req, res, accessEx) -> {
                            res.setStatus(HttpStatus.FORBIDDEN.value());
                            res.setContentType(MediaType.APPLICATION_JSON_VALUE);
                            objectMapper.writeValue(res.getOutputStream(),
                                    ErrorResponse.of("FORBIDDEN", "Access denied", req.getRequestURI()));
                        })
                )
                .addFilterBefore(rateLimitingFilter, UsernamePasswordAuthenticationFilter.class)
                .addFilterBefore(jwtAuthenticationFilter, UsernamePasswordAuthenticationFilter.class);

        return http.build();
    }

    @Bean
    public FilterRegistrationBean<RateLimitingFilter> disableRateLimitRootFilter(RateLimitingFilter filter) {
        FilterRegistrationBean<RateLimitingFilter> registration = new FilterRegistrationBean<>(filter);
        registration.setEnabled(false);
        return registration;
    }

    @Bean
    public PasswordEncoder passwordEncoder() {
        return new BCryptPasswordEncoder();
    }

    @Bean
    public AuthenticationManager authenticationManager(AuthenticationConfiguration configuration) throws Exception {
        return configuration.getAuthenticationManager();
    }

    @Bean
    public CorsConfigurationSource corsConfigurationSource() {
        List<String> sanitizedOrigins = sanitizeAllowedOrigins(allowedOrigins);

        // REST API uses stateless Authorization: Bearer headers (no cookies), so credentials are disabled.
        CorsConfiguration apiConfig = buildCorsConfiguration(
                sanitizedOrigins,
                List.of("GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"),
                false
        );

        // SockJS cross-origin /ws/info XHR probes set xhr.withCredentials=true; restrict to explicit origins only.
        CorsConfiguration sockJsConfig = buildCorsConfiguration(
                sanitizedOrigins,
                List.of("GET", "POST", "OPTIONS"),
                true
        );

        UrlBasedCorsConfigurationSource source = new UrlBasedCorsConfigurationSource();
        source.registerCorsConfiguration("/ws/**", sockJsConfig);
        source.registerCorsConfiguration("/**", apiConfig);
        return source;
    }

    public static List<String> sanitizeAllowedOrigins(List<String> rawOrigins) {
        if (rawOrigins == null) {
            return List.of();
        }
        return rawOrigins.stream()
                .map(String::trim)
                .filter(origin -> !origin.isBlank())
                .peek(origin -> {
                    if (origin.contains("*")) {
                        throw new IllegalStateException("Wildcard CORS origins are not allowed: " + origin);
                    }
                })
                .toList();
    }

    private CorsConfiguration buildCorsConfiguration(
            List<String> origins,
            List<String> methods,
            boolean allowCredentials
    ) {
        CorsConfiguration config = new CorsConfiguration();
        config.setAllowedOrigins(origins);
        config.setAllowedMethods(methods);
        config.setAllowedHeaders(List.of(
                "Authorization",
                "Content-Type",
                "Accept",
                "Origin",
                "X-Requested-With",
                "X-Correlation-Id",
                "X-Request-Id",
                "Cache-Control"
        ));
        config.setExposedHeaders(List.of("X-Correlation-Id", "X-Request-Id"));
        config.setAllowCredentials(allowCredentials);
        config.setMaxAge(3600L);
        return config;
    }
}
