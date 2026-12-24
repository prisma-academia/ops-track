import { describe, expect, it, vi } from "vitest";

let clientActor: { kind: "client"; clientId: string; tenantId: string } | null = null;
vi.mock("@/lib/api/csrf-guard", () => ({ requireCsrf: vi.fn(async () => undefined) }));
vi.mock("@/lib/auth/guards", async (orig) => ({
  ...(await orig<typeof import("@/lib/auth/guards")>()),
  requireClientActor: vi.fn(async () => clientActor),
}));

import { GET as kycGet, POST as kycAdd } from "@/app/api/client/kyc/route";
import { POST as kycSubmit } from "@/app/api/client/kyc/submit/route";
import { actOnAccount } from "@/lib/commercial/onboarding";
import { runWithContext } from "@/lib/db/tenant-context";
import { asPlatform, makeTenant, prisma, uniq } from "./helpers";

const code = async (p: Promise<unknown>) => p.then(() => "ok", (e) => (e as { code: string }).code);
const keyFor = (tenantId: string, n: number) => `tenants/onboarding-fuels-${tenantId}/kyc/${String(n).padStart(16, "0")}.pdf`;
const json = (body: unknown) => new Request("http://opstrack.test/x", { method: "POST", body: JSON.stringify(body) });

describe("COM-001 client onboarding", () => {
  it("application → KYC → review → approved with terms", async () => {
    const t = await makeTenant("Onboarding Fuels");
    const c = await asPlatform(() => prisma.client.create({ data: { tenantId: t.id, email: `${uniq("c")}@example.com`, companyName: "Jos Freight", accountStage: "APPLIED" } }));
    clientActor = { kind: "client", clientId: c.id, tenantId: t.id };

    await runWithContext({ mode: "tenant-client", tenantId: t.id }, async () => {
      // Can't submit without the required documents.
      expect((await kycSubmit(json({}))).status).toBe(400);
      // A key from another workspace, or a made-up link, is refused.
      expect((await kycAdd(json({ type: "TIN", key: keyFor("someone-else", 9) }))).status).toBe(400);
      expect((await kycAdd(json({ type: "TIN", key: "https://evil.example.com/x.pdf" }))).status).toBe(400);
      let n = 0;
      for (const type of ["CAC_CERTIFICATE", "TIN", "DIRECTOR_ID"]) {
        expect((await kycAdd(json({ type, key: keyFor(t.id, ++n), number: type === "TIN" ? "12345678-0001" : undefined }))).status).toBe(200);
      }
      expect((await (await kycGet(new Request("http://c.opstrack.test/api/client/kyc"))).json()).data.missing).toEqual([]);
      expect((await kycSubmit(json({}))).status).toBe(200);
      // Once submitted, documents are frozen.
      expect((await kycAdd(json({ type: "OTHER", key: keyFor(t.id, 99) }))).status).toBe(409);
    });

    await asPlatform(async () => {
      expect(await code(actOnAccount({ tenantId: t.id, clientId: c.id, action: "approve", actorId: "u1" }))).toBe("validation_error");
      expect(await code(actOnAccount({ tenantId: t.id, clientId: c.id, action: "approve", actorId: "u1", terms: { billingModel: "POSTPAID" } }))).toBe("validation_error");
      const ok = await actOnAccount({ tenantId: t.id, clientId: c.id, action: "approve", actorId: "u1", terms: { billingModel: "POSTPAID", creditLimit: 2_000_000, billingCycleDays: 14 } });
      expect({ stage: ok.accountStage, model: ok.billingModel, limit: Number(ok.creditLimit), cycle: ok.billingCycleDays }).toEqual({ stage: "ACTIVE", model: "POSTPAID", limit: 2_000_000, cycle: 14 });
      const log = await prisma.stateTransition.findMany({ where: { aggregateType: "ClientAccount", aggregateId: c.id }, orderBy: { createdAt: "asc" }, select: { action: true } });
      expect(log.map((l) => l.action)).toEqual(["submit", "approve"]);
    });
  });

  it("decline needs a reason; close needs a settled balance", async () => {
    const t = await makeTenant("Onboarding Two");
    await asPlatform(async () => {
      const c = await prisma.client.create({ data: { tenantId: t.id, email: `${uniq("c")}@example.com`, accountStage: "UNDER_REVIEW" } });
      expect(await code(actOnAccount({ tenantId: t.id, clientId: c.id, action: "decline", actorId: "u1" }))).toBe("remark_required");
      expect((await actOnAccount({ tenantId: t.id, clientId: c.id, action: "decline", actorId: "u1", reason: "RC number doesn't match CAC records" })).accountStage).toBe("DECLINED");

      const active = await prisma.client.create({ data: { tenantId: t.id, email: `${uniq("c")}@example.com`, outstandingDebt: 5000 } });
      expect(await code(actOnAccount({ tenantId: t.id, clientId: active.id, action: "close", actorId: "u1", reason: "Moving away" }))).toBe("invalid_transition");
      await prisma.client.update({ where: { id: active.id }, data: { outstandingDebt: 0 } });
      const closed = await actOnAccount({ tenantId: t.id, clientId: active.id, action: "close", actorId: "u1", reason: "Moving away" });
      expect([closed.accountStage, closed.status]).toEqual(["CLOSED", "SUSPENDED"]);
    });
  });
});
