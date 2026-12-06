package com.jamsync.observability;

import ch.qos.logback.classic.spi.ILoggingEvent;
import ch.qos.logback.classic.spi.IThrowableProxy;
import org.springframework.boot.json.JsonWriter;
import org.springframework.boot.logging.structured.StructuredLogFormatter;
import org.springframework.core.env.Environment;

import java.time.Instant;
import java.util.Map;

/**
 * Single-line structured JSON log formatter for production and Docker environments.
 * Emits standard service/correlation fields while redacting sensitive values.
 */
public class JamSyncStructuredLogFormatter implements StructuredLogFormatter<ILoggingEvent> {

    private final String serviceName;
    private final String environmentName;
    private final JsonWriter<ILoggingEvent> writer;

    public JamSyncStructuredLogFormatter() {
        this("jamsync-backend", "default");
    }

    public JamSyncStructuredLogFormatter(Environment environment) {
        this(
                environment != null
                        ? environment.getProperty("spring.application.name", "jamsync-backend")
                        : "jamsync-backend",
                resolveEnvironment(environment)
        );
    }

    public JamSyncStructuredLogFormatter(String serviceName, String environmentName) {
        this.serviceName = serviceName;
        this.environmentName = environmentName;
        this.writer = JsonWriter.<ILoggingEvent>of((members) -> {
            members.add("timestamp", (event) -> Instant.ofEpochMilli(event.getTimeStamp()).toString());
            members.add("level", (event) -> event.getLevel().toString());
            members.add("service", (ignored) -> this.serviceName);
            members.add("environment", (ignored) -> this.environmentName);
            members.add("logger", ILoggingEvent::getLoggerName);
            members.add("thread", ILoggingEvent::getThreadName);
            members.add("message", (event) -> SensitiveDataRedactor.redact(event.getFormattedMessage()));

            addMdcString(members, ObservabilityContext.MDC_REQUEST_ID);
            addMdcString(members, ObservabilityContext.MDC_CORRELATION_ID);
            addMdcString(members, ObservabilityContext.MDC_HTTP_METHOD);
            addMdcString(members, ObservabilityContext.MDC_HTTP_PATH);
            addMdcLong(members, ObservabilityContext.MDC_HTTP_STATUS);
            addMdcLong(members, ObservabilityContext.MDC_DURATION_MS);
            addMdcString(members, ObservabilityContext.MDC_USER_ID);
            addMdcString(members, ObservabilityContext.MDC_ROOM_CODE);

            members.add("exception", (event) -> event.getThrowableProxy())
                    .whenNotNull()
                    .usingMembers((exMembers) -> {
                        exMembers.add("type", IThrowableProxy::getClassName);
                        exMembers.add("message", (tp) -> SensitiveDataRedactor.redact(tp.getMessage()));
                    });
        }).withNewLineAtEnd();
    }

    @Override
    public String format(ILoggingEvent event) {
        return this.writer.writeToString(event);
    }

    private static void addMdcString(JsonWriter.Members<ILoggingEvent> members, String key) {
        members.add(key, (event) -> {
            Map<String, String> mdc = event.getMDCPropertyMap();
            if (mdc == null) {
                return null;
            }
            String val = mdc.get(key);
            return val != null && !val.isBlank() ? SensitiveDataRedactor.redact(val) : null;
        }).whenNotNull();
    }

    private static void addMdcLong(JsonWriter.Members<ILoggingEvent> members, String key) {
        members.add(key, (event) -> {
            Map<String, String> mdc = event.getMDCPropertyMap();
            if (mdc == null) {
                return null;
            }
            String val = mdc.get(key);
            if (val == null || val.isBlank()) {
                return null;
            }
            try {
                return Long.parseLong(val);
            } catch (NumberFormatException ex) {
                return null;
            }
        }).whenNotNull();
    }

    private static String resolveEnvironment(Environment environment) {
        if (environment == null) {
            return "default";
        }
        String[] active = environment.getActiveProfiles();
        if (active.length > 0) {
            return String.join(",", active);
        }
        String[] defaults = environment.getDefaultProfiles();
        return defaults.length > 0 ? String.join(",", defaults) : "default";
    }
}
