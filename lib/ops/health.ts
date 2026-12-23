/**
 * CON-011: status checks for the outside services the console's System health
 * page lists next to the database, storage, mail and cache. Each answers
 * true (reachable), false (configured but not answering) or null (not set up
 * here). Status only: no secret value is ever returned.
 */
import { prisma } from "@/lib/db/client";

const TIMEOUT_MS = 5_000;

/** The database answers a trivial read (false on any error). */
export async function checkDatabaseHealth(): Promise<boolean> {
  return prisma.tenant.findFirst({ select: { id: true } }).then(() => true).catch(() => false);
}

/** WhatsApp (Evolution API, D-08): the instance must be connected to a phone ("open"). */
export async function checkWhatsAppHealth(env: NodeJS.ProcessEnv = process.env, fetchImpl: typeof fetch = fetch): Promise<boolean | null> {
  const url = env.EVOLUTION_API_URL;
  const key = env.EVOLUTION_API_KEY;
  const instance = env.EVOLUTION_INSTANCE;
  if (!url || !key || !instance) return null;
  try {
    const res = await fetchImpl(`${url.replace(/\/+$/, "")}/instance/connectionState/${encodeURIComponent(instance)}`, {
      headers: { apikey: key },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) return false;
    const body = (await res.json().catch(() => null)) as { instance?: { state?: string }; state?: string } | null;
    return (body?.instance?.state ?? body?.state) === "open";
  } catch {
    return false;
  }
}

/**
 * Yusr (the only way tenants pay the platform, D-06): the API host answers.
 * Any HTTP answer below 500 counts as up; no key is sent with the check.
 */
export async function checkYusrHealth(env: NodeJS.ProcessEnv = process.env, fetchImpl: typeof fetch = fetch): Promise<boolean | null> {
  if (!env.YUSR_SECRET_KEY) return null;
  const base = (env.YUSR_API_BASE || "https://api.yusr.ng").replace(/\/+$/, "");
  try {
    const res = await fetchImpl(base, { method: "GET", signal: AbortSignal.timeout(TIMEOUT_MS) });
    return res.status < 500;
  } catch {
    return false;
  }
}
