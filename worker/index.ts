/**
 * ARCH-006: background worker (second Dokploy app from the same image:
 * `node worker.mjs`). Two loops:
 *  - outbox relay every OUTBOX_POLL_MS (default 5 s)
 *  - scheduled jobs check every 30 s (exactly once per slot across replicas)
 * Health: GET http://0.0.0.0:${WORKER_HEALTH_PORT:-3001}/health → 200 while
 * both loops have ticked within the last 2 minutes.
 */
import http from "node:http";
import { logger } from "@/lib/logger";
import { runOutbox } from "@/lib/outbox/run";
import { runWebhookDeliveries } from "@/lib/webhooks/run";
import { runDueJobs } from "@/lib/jobs/runner";
import { JOBS } from "@/lib/jobs/catalog";

const OUTBOX_POLL_MS = Number(process.env.OUTBOX_POLL_MS ?? 5000);
const JOBS_POLL_MS = 30_000;
const STALE_MS = 120_000;

let stopping = false;
const lastTick = { outbox: Date.now(), jobs: Date.now() };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function loop(name: keyof typeof lastTick, everyMs: number, fn: () => Promise<unknown>) {
  while (!stopping) {
    try {
      await fn();
    } catch (err) {
      logger.error({ err, loop: name }, "worker_loop_error");
    }
    lastTick[name] = Date.now();
    await sleep(everyMs);
  }
}

const health = http.createServer((req, res) => {
  const fresh = Date.now() - Math.min(lastTick.outbox, lastTick.jobs) < STALE_MS;
  res.writeHead(req.url === "/health" && fresh && !stopping ? 200 : 503, { "content-type": "application/json" });
  res.end(JSON.stringify({ ok: fresh && !stopping, lastTick }));
});

async function main() {
  const port = Number(process.env.WORKER_HEALTH_PORT ?? 3001);
  health.listen(port, "0.0.0.0");
  logger.info({ port, outboxPollMs: OUTBOX_POLL_MS, jobs: JOBS.map((j) => j.name) }, "worker_started");
  const loops = [
    // ARCH-014: outbound webhooks go out right after the relay fans events out.
    loop("outbox", OUTBOX_POLL_MS, async () => ({ outbox: await runOutbox({ batch: 100 }), webhooks: await runWebhookDeliveries({ batch: 25 }) })),
    loop("jobs", JOBS_POLL_MS, () => runDueJobs(JOBS)),
  ];
  const shutdown = (signal: string) => {
    if (stopping) return;
    stopping = true;
    logger.info({ signal }, "worker_stopping");
    // Let the current iteration finish; Swarm sends SIGKILL after its grace period.
    Promise.allSettled(loops).then(() => {
      health.close();
      process.exit(0);
    });
  };
  process.on("SIGTERM", () => shutdown("SIGTERM"));
  process.on("SIGINT", () => shutdown("SIGINT"));
}

void main();
