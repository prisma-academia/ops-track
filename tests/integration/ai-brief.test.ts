import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/email/send", () => ({ sendEmail: vi.fn(async () => undefined) }));

import { sendEmail } from "@/lib/email/send";
import type { AiClient } from "@/lib/ai/gateway";
import { generateMorningBrief } from "@/lib/ai/brief/generate";
import { drainOutbox } from "@/lib/outbox/relay";
import { outboxRegistry } from "@/lib/outbox/registry";
import { asPlatform, makeTenant, prisma, uniq } from "./helpers";

const FOR_DATE = "2026-12-21"; // Lagos day = 2026-12-20T23:00Z .. 2026-12-21T23:00Z

async function seed(opts: { sales?: boolean } = {}) {
  const t = await makeTenant();
  return asPlatform(async () => {
    const owner = await prisma.tenantUser.create({ data: { tenantId: t.id, email: `o-${uniq("")}@x.ng`, passwordHash: "x", firstName: "Ola", isOwner: true, activeModules: ["STATION"] } });
    const org = await prisma.organization.create({ data: { tenantId: t.id, name: "HQ", slug: uniq("o") } });
    const st = await prisma.station.create({ data: { tenantId: t.id, organizationId: org.id, code: uniq("S"), name: "Main Road" } });
    await prisma.tank.create({ data: { tenantId: t.id, stationId: st.id, name: "T1", productType: "PMS", capacity: 10000, currentLiters: 1500 } });
    if (opts.sales !== false) {
      const log = (iso: string, litres: number) =>
        prisma.salesLog.create({ data: { tenantId: t.id, stationId: st.id, recordedById: owner.id, productType: "PMS", litersSold: litres, pricePerLiter: 950, amountPos: 0, amountTransfer: 0, logDate: new Date(iso), status: "APPROVED" } });
      await log("2026-12-21T09:00:00Z", 800);
      await log("2026-12-21T15:00:00Z", 500);
      await log("2026-12-18T10:00:00Z", 4200); // last 7 days
    }
    return { t, owner };
  });
}

function fakeClient(output: unknown, stop = "end_turn") {
  const parse = vi.fn(async () => ({
    model: "claude-opus-5-5",
    stop_reason: stop,
    usage: { input_tokens: 1200, output_tokens: 150, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
    parsed_output: output,
  }));
  return { client: { beta: { messages: { parse } } } as unknown as AiClient, parse };
}

const optIn = (tenantId: string, extra: Record<string, unknown> = {}) =>
  asPlatform(() => prisma.tenantAiSettings.create({ data: { tenantId, enabled: true, consentAt: new Date(), ...extra } }));
const insight = (tenantId: string) => asPlatform(() => prisma.aiInsight.findFirstOrThrow({ where: { tenantId, forDate: FOR_DATE } }));
const calls = (tenantId: string) => asPlatform(() => prisma.aiInteraction.findMany({ where: { tenantId } }));

describe("AX-1 morning brief", () => {
  it("uses the template and never calls the model when the tenant has not opted in", async () => {
    const { t } = await seed();
    const { client, parse } = fakeClient({ headline: "x", highlights: [], watchouts: [], actions: [] });
    const r = await asPlatform(() => generateMorningBrief(t.id, FOR_DATE, { client }));
    expect(r).toMatchObject({ status: "template", reason: "tenant_off" });
    expect(parse).not.toHaveBeenCalled();
    const i = await insight(t.id);
    expect((i.narrative as { headline: string }).headline).toContain("₦1,235,000");
    expect((i.factsJson as { station: { lowStock: unknown[] } }).station.lowStock).toHaveLength(1);
    expect(await calls(t.id)).toHaveLength(0);
  });

  it("stores a grounded AI narrative and meters the call", async () => {
    const { t } = await seed();
    await optIn(t.id);
    const { client, parse } = fakeClient({
      headline: "Main Road sold 1,300 L for ₦1,235,000.",
      highlights: ["PMS carried the day."],
      watchouts: ["Main Road PMS is at 15% of capacity."],
      actions: ["Order PMS for Main Road today."],
    });
    const r = await asPlatform(() => generateMorningBrief(t.id, FOR_DATE, { client }));
    expect(r.status).toBe("ai");
    const req = (parse.mock.calls[0] as unknown[])[0] as Record<string, unknown>;
    expect(req).toMatchObject({ model: "claude-opus-5-5", fallbacks: "default", betas: ["server-side-fallback-2026-07-01"] });
    expect((req.output_config as { effort: string }).effort).toBe("low");
    expect(String((req.messages as Array<{ content: string }>)[0].content)).toContain("₦1,235,000");
    expect((await insight(t.id)).source).toBe("ai");
    const [m] = await calls(t.id);
    expect(m).toMatchObject({ ok: true, feature: "morning_brief", inputTokens: 1200, outputTokens: 150 });
    expect(m.costMicros).toBe(BigInt(1200 * 4 + 150 * 20));
  });

  it("discards an AI narrative with an invented number", async () => {
    const { t } = await seed();
    await optIn(t.id);
    const { client } = fakeClient({ headline: "Revenue hit ₦2,000,000.", highlights: [], watchouts: [], actions: [] });
    const r = await asPlatform(() => generateMorningBrief(t.id, FOR_DATE, { client }));
    expect(r.status).toBe("template");
    expect(r.reason).toMatch(/^ungrounded:2000000/);
    expect((await insight(t.id)).source).toBe("template");
  });

  it("falls back on refusal and on an exhausted budget", async () => {
    const a = await seed();
    await optIn(a.t.id);
    const refused = fakeClient(null, "refusal");
    expect(await asPlatform(() => generateMorningBrief(a.t.id, FOR_DATE, { client: refused.client }))).toMatchObject({ status: "template", reason: "refused" });
    expect((await calls(a.t.id))[0]).toMatchObject({ ok: false, error: "refused", stopReason: "refusal" });

    const b = await seed();
    await optIn(b.t.id, { monthlyBudgetMicros: BigInt(1) });
    await asPlatform(() => prisma.aiInteraction.create({ data: { tenantId: b.t.id, feature: "x", promptVersion: "x", model: "x", ok: true, costMicros: BigInt(5) } }));
    const capped = fakeClient({ headline: "x", highlights: [], watchouts: [], actions: [] });
    expect(await asPlatform(() => generateMorningBrief(b.t.id, FOR_DATE, { client: capped.client }))).toMatchObject({ status: "template", reason: "budget_exhausted" });
    expect(capped.parse).not.toHaveBeenCalled();
  });

  it("is idempotent per day, skips idle tenants, and e-mails owners once when asked", async () => {
    vi.mocked(sendEmail).mockClear();
    const { t, owner } = await seed();
    await asPlatform(() => prisma.tenantAiSettings.create({ data: { tenantId: t.id, briefEmail: true } }));
    expect((await asPlatform(() => generateMorningBrief(t.id, FOR_DATE))).status).toBe("template");
    expect((await asPlatform(() => generateMorningBrief(t.id, FOR_DATE))).status).toBe("exists");

    const ev = await asPlatform(() => prisma.outboxEvent.findUniqueOrThrow({ where: { dedupeKey: `brief:${t.id}:${FOR_DATE}` } }));
    const drain = () => asPlatform(() => drainOutbox(outboxRegistry(), { batch: 500 }));
    await drain();
    await drain();
    const mine = vi.mocked(sendEmail).mock.calls.filter(([m]) => m.to === owner.email);
    expect(mine).toHaveLength(1);
    expect(mine[0][0].subject).toContain(FOR_DATE);
    expect((await asPlatform(() => prisma.outboxEvent.findUniqueOrThrow({ where: { id: ev.id } }))).status).toBe("DONE");

    const idle = await seed({ sales: false });
    await asPlatform(() => prisma.tank.updateMany({ where: { tenantId: idle.t.id }, data: { currentLiters: 9000 } }));
    expect((await asPlatform(() => generateMorningBrief(idle.t.id, FOR_DATE))).status).toBe("skipped_no_activity");
  });
});
