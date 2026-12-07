import type { NextConfig } from "next";
import { buildSecurityHeaderEntries } from "./src/lib/securityHeaders";

const nextConfig: NextConfig = {
  output: "standalone",
  async headers() {
    const cspReportOnly = process.env.NEXT_CSP_REPORT_ONLY === "true";
    return [
      {
        source: "/(.*)",
        headers: buildSecurityHeaderEntries({ cspReportOnly }),
      },
      {
        source: "/(.*)",
        has: [{ type: "header", key: "x-forwarded-proto", value: "https" }],
        headers: [
          {
            key: "Strict-Transport-Security",
            value: "max-age=31536000; includeSubDomains",
          },
        ],
      },
    ];
  },
};

export default nextConfig;
