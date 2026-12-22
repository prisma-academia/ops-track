import type { NextConfig } from "next";
import path from "node:path";
import createNextIntlPlugin from "next-intl/plugin";
import { securityHeaders } from "./lib/security/headers";

const withNextIntl = createNextIntlPlugin("./lib/i18n/request.ts");

const nextConfig: NextConfig = {
  // OPS-001: minimal self-contained server for the Docker "web" target.
  output: "standalone",
  // A stray lockfile in a parent folder must not become the tracing root.
  outputFileTracingRoot: path.resolve(process.cwd()),
  turbopack: { root: path.resolve(process.cwd()) },
  serverExternalPackages: ["argon2", "ioredis"],
  poweredByHeader: false,
  // SEC-014: security headers on every response (CSP enforce subset + report-only allow-list).
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders() }];
  },
  experimental: {
    // Receipt photos are posted through /api. Keep headroom if a matcher
    // ever includes those routes again (default proxy buffer is 10MB).
    proxyClientMaxBodySize: "20mb",
  },
  images: {
    remotePatterns: [
      {
        protocol: "https",
        hostname: "images.unsplash.com",
      },
      {
        protocol: "https",
        hostname: "res.cloudinary.com",
      },
      {
        protocol: "https",
        hostname: "ui-avatars.com",
      },
      {
        protocol: "https",
        hostname: "placehold.co",
      },
      {
        protocol: "https",
        hostname: "cdn.jsdelivr.net",
      }
    ],
  },
};

export default withNextIntl(nextConfig);

