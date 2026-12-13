import type { NextConfig } from "next";
import { EMBED_CSP_ORIGINS } from "./src/lib/external-media";

const isDev = process.env.NODE_ENV !== "production";

// 'unsafe-inline' is required for Next's inline bootstrap scripts without nonce middleware;
// 'unsafe-eval' only in dev (React refresh). Embeds are locked to EMBED_CSP_ORIGINS.
const csp = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${isDev ? " 'unsafe-eval'" : ""}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' https: data: blob:",
  "media-src 'self' https: blob:",
  `frame-src 'self' ${EMBED_CSP_ORIGINS.join(" ")}`,
  "font-src 'self' data:",
  "connect-src 'self' https:",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ");

const nextConfig: NextConfig = {
  poweredByHeader: false,
  compress: true,
  serverExternalPackages: ['archiver', 'sharp', 'bullmq', 'ioredis', 'pg', 'undici'],
  outputFileTracingExcludes: {
    '*': ['./local.db*', './test.db*', './uploads/**/*', 'local.db*', 'test.db*', 'uploads/**/*'],
  },
  async headers() {
    return [
      {
        source: '/(.*)',
        headers: [
          { key: 'X-Robots-Tag', value: 'noarchive' },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
          { key: 'Content-Security-Policy', value: csp },
          // Only meaningful over HTTPS; browsers ignore it on plain HTTP.
          { key: 'Strict-Transport-Security', value: 'max-age=31536000; includeSubDomains' },
        ],
      },
    ];
  },
};

export default nextConfig;
