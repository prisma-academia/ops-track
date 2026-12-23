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
  // DOM-006: in development every surface is a *.localhost subdomain
  // (admin., app., api., <tenant>.). Next blocks dev assets (HMR, /_next dev
  // endpoints) for origins other than "localhost" unless they are listed.
  // Dev-server only; no effect on production builds.
  allowedDevOrigins: ["*.localhost"],
  turbopack: { root: path.resolve(process.cwd()) },
  serverExternalPackages: ["argon2", "ioredis"],
  poweredByHeader: false,
  // SEC-014: security headers on every response (CSP enforce subset + report-only allow-list).
  async headers() {
    return [
      { source: "/:path*", headers: securityHeaders() },
      // UX-012: the service worker is always fetched fresh so an update reaches phones at once.
      { source: "/sw.js", headers: [{ key: "Content-Type", value: "application/javascript; charset=utf-8" }, { key: "Cache-Control", value: "no-cache, no-store, must-revalidate" }] },
    ];
  },
  // ARCH-008: /api/v1 is the versioned surface for apps and integrations. It maps onto the
  // same handlers; checked after the filesystem so real /api/v1 routes (openapi.json) win.
  async rewrites() {
    return {
      beforeFiles: [],
      afterFiles: [
        { source: "/api/v1/:family(auth|tenant|client|partner)/:path*", destination: "/api/:family/:path*" },
        // ARCH-009: the sync protocol's own paths (08 §8): /api/v1/sync/commands and /api/v1/sync/changes.
        { source: "/api/v1/sync/:path(commands|changes)", destination: "/api/tenant/sync/:path" },
      ],
      fallback: [],
    };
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

