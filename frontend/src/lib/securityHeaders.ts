export interface SecurityHeaderOptions {
  apiUrl?: string;
  wsUrl?: string;
  livekitUrl?: string;
  nodeEnv?: string;
  cspReportOnly?: boolean;
}

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);

function addEndpointVariants(target: Set<string>, rawUrl: string): boolean {
  const trimmed = rawUrl.trim();
  if (!trimmed) return false;
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return false;
  }

  const host = parsed.host;
  const hostname = parsed.hostname.toLowerCase();
  const isLocal = LOCAL_HOSTS.has(hostname);

  if (parsed.protocol === "https:" || parsed.protocol === "wss:") {
    target.add(`https://${host}`);
    target.add(`wss://${host}`);
    return isLocal;
  }

  if (isLocal && (parsed.protocol === "http:" || parsed.protocol === "ws:")) {
    target.add(`http://${host}`);
    target.add(`ws://${host}`);
    if (parsed.hostname.toLowerCase() === "localhost") {
      const portSuffix = parsed.port ? `:${parsed.port}` : "";
      target.add(`http://127.0.0.1${portSuffix}`);
      target.add(`ws://127.0.0.1${portSuffix}`);
    }
    return true;
  }

  return false;
}

/**
 * Derives narrow connect-src origins for Next.js, Railway REST/SockJS/STOMP,
 * and LiveKit Cloud without wildcard hosts or insecure non-local protocols.
 */
export function buildContentSecurityPolicy(options: SecurityHeaderOptions = {}): {
  headerName: "Content-Security-Policy" | "Content-Security-Policy-Report-Only";
  value: string;
} {
  const nodeEnv = options.nodeEnv ?? process.env.NODE_ENV;
  const isDev = nodeEnv === "development";

  const apiUrl = options.apiUrl ?? process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8080";
  const wsUrl = options.wsUrl ?? process.env.NEXT_PUBLIC_WS_URL ?? `${apiUrl.replace(/\/+$/, "")}/ws`;
  const livekitUrl = options.livekitUrl ?? process.env.NEXT_PUBLIC_LIVEKIT_URL ?? "ws://localhost:7880";

  const connectOrigins = new Set<string>(["'self'"]);
  const hasLocalEndpoint = [
    addEndpointVariants(connectOrigins, apiUrl),
    addEndpointVariants(connectOrigins, wsUrl),
    addEndpointVariants(connectOrigins, livekitUrl),
  ].some(Boolean);

  const scriptDirectives = isDev
    ? "script-src 'self' 'unsafe-inline' 'unsafe-eval'"
    : "script-src 'self' 'unsafe-inline'";

  const directives = [
    "default-src 'self'",
    "base-uri 'self'",
    "frame-ancestors 'none'",
    "form-action 'self'",
    "object-src 'none'",
    scriptDirectives,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    "media-src 'self' blob: mediastream:",
    "worker-src 'self' blob:",
    `connect-src ${Array.from(connectOrigins).join(" ")}`,
  ];

  if (!isDev && !hasLocalEndpoint) {
    directives.push("upgrade-insecure-requests");
  }

  return {
    headerName: options.cspReportOnly ? "Content-Security-Policy-Report-Only" : "Content-Security-Policy",
    value: directives.join("; "),
  };
}

export function buildSecurityHeaderEntries(options: SecurityHeaderOptions = {}) {
  const csp = buildContentSecurityPolicy(options);
  return [
    { key: csp.headerName, value: csp.value },
    { key: "X-Content-Type-Options", value: "nosniff" },
    { key: "X-Frame-Options", value: "DENY" },
    { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
    {
      key: "Permissions-Policy",
      value: "camera=(), microphone=(), geolocation=(), display-capture=(self)",
    },
  ];
}
