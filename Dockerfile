# syntax=docker/dockerfile:1.7
# OPS-001 / SEC-010: multi-stage build. No secrets are baked into any layer;
# every runtime value comes from Dokploy environment variables.
#
# Targets:
#   web      (default) Next.js standalone server, non-root, tini, HEALTHCHECK
#   worker   outbox relay + scheduled jobs (ARCH-006), same app code
#   migrate  one-shot `prisma migrate deploy` (Dokploy "migrate" app, see todov1/21)
# Keep `web` as the LAST stage: it is the default target.

ARG NODE_VERSION=24-alpine

FROM node:${NODE_VERSION} AS base
RUN apk add --no-cache libc6-compat
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1

# ---- dependencies (cached on lockfile) --------------------------------------
FROM base AS deps
COPY package.json package-lock.json ./
COPY prisma ./prisma
COPY prisma.config.ts ./
RUN --mount=type=cache,target=/root/.npm npm ci --no-audit --no-fund

# ---- build ------------------------------------------------------------------
FROM base AS build
COPY --from=deps /app/node_modules ./node_modules
COPY . .
# Build-time only: env validation is skipped and the DB URL is a non-secret
# placeholder (nothing connects during build). Neither reaches the runner.
ARG NEXT_DEPLOYMENT_ID
ENV NEXT_DEPLOYMENT_ID=${NEXT_DEPLOYMENT_ID} \
    SKIP_ENV_VALIDATION=1 \
    DATABASE_URL=postgresql://build:build@127.0.0.1:5432/build \
    NODE_OPTIONS=--max-old-space-size=4096
RUN npx prisma generate && npx next build && npm run build:worker

# ---- migrate (one-shot) -----------------------------------------------------
FROM base AS migrate
ENV NODE_ENV=production
COPY --from=deps /app/node_modules ./node_modules
COPY package.json prisma.config.ts ./
COPY prisma ./prisma
USER node
CMD ["npx", "prisma", "migrate", "deploy"]

# ---- bootstrap (one-shot): migrate, then idempotent platform seed -----------
# Seeds permissions, the platform admin (PLATFORM_ADMIN_EMAIL/PASSWORD) and the
# billing catalogue. Safe to re-run on every release. A one-off command
# override can also run the demo seed (README, Demo data).
FROM base AS bootstrap
ENV NODE_ENV=production
COPY --from=deps /app/node_modules ./node_modules
# The whole source (minus .dockerignore), so one-off CLIs in prisma/ such as
# seed-demo.ts (npm run seed:demo) can run here through tsx.
COPY . .
# The generated client is git-ignored; build it here (no DB connection needed).
RUN DATABASE_URL=postgresql://build:build@127.0.0.1:5432/build npx prisma generate
USER node
CMD ["sh", "-c", "npx prisma migrate deploy && npx tsx prisma/seed.ts"]

# ---- worker (runtime) -------------------------------------------------------
# Runs on the standalone server's node_modules plus a bundled worker.cjs.
FROM node:${NODE_VERSION} AS worker
RUN apk add --no-cache tini libc6-compat
WORKDIR /app
ENV NODE_ENV=production \
    SERVICE_NAME=opstrack-worker \
    WORKER_HEALTH_PORT=3001
COPY --from=build --chown=node:node /app/.next/standalone ./
COPY --from=build --chown=node:node /app/dist/worker.cjs ./worker.cjs
USER node
EXPOSE 3001
HEALTHCHECK --interval=30s --timeout=3s --start-period=30s --retries=3 \
  CMD wget -qO- "http://127.0.0.1:${WORKER_HEALTH_PORT}/health" >/dev/null || exit 1
ENTRYPOINT ["/sbin/tini", "--"]
CMD ["node", "worker.cjs"]

# ---- web (runtime) ----------------------------------------------------------
FROM node:${NODE_VERSION} AS web
RUN apk add --no-cache tini libc6-compat
WORKDIR /app
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    PORT=3000 \
    HOSTNAME=0.0.0.0
COPY --from=build --chown=node:node /app/public ./public
COPY --from=build --chown=node:node /app/.next/standalone ./
COPY --from=build --chown=node:node /app/.next/static ./.next/static
USER node
EXPOSE 3000
HEALTHCHECK --interval=15s --timeout=3s --start-period=30s --retries=3 \
  CMD wget -qO- "http://127.0.0.1:${PORT}/api/health/live" >/dev/null || exit 1
ENTRYPOINT ["/sbin/tini", "--"]
CMD ["node", "server.js"]
