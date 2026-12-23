import { afterAll, describe, expect, it, vi } from "vitest";

const sent: { to: string; subject: string; html: string }[] = [];
vi.mock("@/lib/email/send", () => ({ sendEmail: vi.fn(async (m: { to: string; subject: string; html: string }) => void sent.push(m)) }));
let actor: { kind: "platform"; userId: string; isSuperAdmin: boolean; permissions: Set<string> } | null = null;
vi.mock("@/lib/api/csrf-guard", () => ({ requireCsrf: vi.fn(async () => undefined) }));
vi.mock("@/lib/auth/guards", async (orig) => ({ ...(await orig<typeof import("@/lib/auth/guards")>()), requirePlatformActor: vi.fn(async () => actor) }));

import { GET as list, POST as create } from "@/app/api/platform/comms-templates/route";
import { PUT as saveDraftRoute } from "@/app/api/platform/comms-templates/[id]/draft/route";
import { POST as publishRoute } from "@/app/api/platform/comms-templates/[id]/versions/[versionId]/publish/route";
import { POST as rollbackRoute } from "@/app/api/platform/comms-templates/[id]/rollback/route";
import { POST as unpublishRoute } from "@/app/api/platform/comms-templates/[id]/unpublish/route";
import { POST as previewRoute } from "@/app/api/platform/comms-templates/[id]/preview/route";
import { renderPublished, renderWithFallback } from "@/lib/comms/templates";
import { renderTemplate } from "@/lib/shared/message-template";
import { SYSTEM_TEMPLATES, billingTemplateKey } from "@/lib/comms/catalogue";
import { billingMessage, billingMessages, billingTemplateData, deliverBillingNotice } from "@/lib/billing/comms";
import { asPlatform, makeTenant, prisma, uniq } from "./helpers";

type Json = { data: Record<string, unknown> | null; error: { code: string; message: string } | null };
const call = async (r: Promise<Response> | Response) => {
  const res = await r;
  return { status: res.status, json: (await res.json()) as Json };
};
const req = (method: string, body?: unknown) => new Request("http://console.opstrack.test/x", { method, headers: { "content-type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}) });
const p = <T extends Record<string, string>>(params: T) => ({ params: Promise.resolve(params) });

describe("CON-007 message templates", () => {
  afterAll(() =>
    // Other suites expect the built-in billing text: take everything we published down again.
    asPlatform(() => prisma.commsTemplateVersion.updateMany({ where: { status: "PUBLISHED", template: { isSystem: true } }, data: { status: "RETIRED" } })),
  );

  it("installs built-ins once, versions drafts, refuses a failing lint, publishes, rolls back and unpublishes", async () => {
    actor = { kind: "platform", userId: uniq("staff"), isSuperAdmin: true, permissions: new Set() };
    await asPlatform(async () => {
      const first = await call(list(req("GET")));
      expect(first.status).toBe(200);
      await call(list(req("GET"))); // idempotent
      const system = await prisma.commsTemplate.findMany({ where: { isSystem: true }, include: { versions: true } });
      expect(system).toHaveLength(SYSTEM_TEMPLATES.length);
      expect(system.every((t) => t.versions.length === 1 && t.versions[0].status === "DRAFT" && t.versions[0].version === 1)).toBe(true);

      const c = await call(create(req("POST", { key: uniq("broadcast.test_").toLowerCase(), channel: "SMS", name: "Price change", variables: [{ name: "station", required: true, sample: "Zaria Rd" }, { name: "price", sample: "₦1,050" }] })));
      expect(c.status).toBe(201);
      const tpl = c.json.data!.template as { id: string; key: string };
      const dup = await call(create(req("POST", { key: tpl.key, channel: "SMS", name: "Again" })));
      expect(dup.json.error?.code).toBe("template_exists");

      // Lint failure: the required {{station}} is missing and {{litres}} is unknown.
      const bad = await call(saveDraftRoute(req("PUT", { locale: "en", body: "New price {{price}} for {{litres}}" }), p({ id: tpl.id })));
      const badDraft = bad.json.data!.draft as { id: string; version: number };
      expect(badDraft.version).toBe(1);
      expect((bad.json.data!.issues as { code: string }[]).map((i) => i.code).sort()).toEqual(["missing_variable", "unknown_variable"]);
      const refused = await call(publishRoute(req("POST"), p({ id: tpl.id, versionId: badDraft.id })));
      expect(refused.json.error?.code).toBe("template_lint_failed");

      // Saving again edits the same draft.
      const fixed = await call(saveDraftRoute(req("PUT", { locale: "en", body: "{{station}}: PMS now {{price}}" }), p({ id: tpl.id })));
      expect((fixed.json.data!.draft as { id: string }).id).toBe(badDraft.id);
      expect(await call(publishRoute(req("POST"), p({ id: tpl.id, versionId: badDraft.id })))).toMatchObject({ status: 200 });

      // Hausa needs English live first; it is, so it publishes, and other locales fall back to English.
      const ha = await call(saveDraftRoute(req("PUT", { locale: "ha", body: "{{station}}: sabon farashi {{price}}" }), p({ id: tpl.id })));
      await call(publishRoute(req("POST"), p({ id: tpl.id, versionId: (ha.json.data!.draft as { id: string }).id })));
      expect((await renderPublished(tpl.key, "SMS", "ha", { station: "Kano", price: "₦1,000" }))?.body).toBe("Kano: sabon farashi ₦1,000");
      expect((await renderPublished(tpl.key, "SMS", "yo", { station: "Kano", price: "₦1,000" }))?.body).toBe("Kano: PMS now ₦1,000");

      // v2 goes live; v1 is retired but kept.
      const v2 = await call(saveDraftRoute(req("PUT", { locale: "en", body: "{{station}} price update: {{price}}" }), p({ id: tpl.id })));
      const v2d = v2.json.data!.draft as { id: string; version: number };
      expect(v2d.version).toBe(2);
      await call(publishRoute(req("POST"), p({ id: tpl.id, versionId: v2d.id })));
      const en = await prisma.commsTemplateVersion.findMany({ where: { templateId: tpl.id, locale: "en" }, orderBy: { version: "asc" } });
      expect(en.map((v) => `${v.version}:${v.status}`)).toEqual(["1:RETIRED", "2:PUBLISHED"]);
      expect((await call(publishRoute(req("POST"), p({ id: tpl.id, versionId: v2d.id })))).json.error?.code).toBe("template_already_published");

      // Rollback puts v1 back; there is nothing before v1.
      await call(rollbackRoute(req("POST", { locale: "en" }), p({ id: tpl.id })));
      expect((await renderPublished(tpl.key, "SMS", "en", { station: "Kano", price: "₦1" }))?.body).toBe("Kano: PMS now ₦1");
      expect((await call(rollbackRoute(req("POST", { locale: "en" }), p({ id: tpl.id })))).json.error?.code).toBe("template_nothing_to_roll_back");

      // English cannot go while Hausa relies on it.
      expect((await call(unpublishRoute(req("POST", { locale: "en" }), p({ id: tpl.id })))).json.error?.code).toBe("template_base_locale_required");
      await call(unpublishRoute(req("POST", { locale: "ha" }), p({ id: tpl.id })));
      await call(unpublishRoute(req("POST", { locale: "en" }), p({ id: tpl.id })));
      expect(await renderPublished(tpl.key, "SMS", "en", { station: "Kano" })).toBeNull();

      const preview = await call(previewRoute(req("POST", { body: "{{station}} at {{price}}", data: { price: "₦900" } }), p({ id: tpl.id })));
      expect(preview.json.data).toMatchObject({ rendered: { body: "Zaria Rd at ₦900" }, issues: [] });

      const audits = await prisma.activityLog.count({ where: { actorId: actor!.userId, action: { startsWith: "comms_template." } } });
      expect(audits).toBeGreaterThanOrEqual(8);
    });
  });

  it("billing notices use the published template in the workspace's language and fall back to the built-in text", async () => {
    actor = { kind: "platform", userId: uniq("staff"), isSuperAdmin: true, permissions: new Set() };
    const t = await makeTenant("Template Fuels");
    await asPlatform(async () => {
      await call(list(req("GET")));
      const ctx = { tenantName: t.name, billingUrl: "https://tpl.opstrack.test/admin/billing", daysLeft: 1, date: new Date("2027-01-15T00:00:00Z") };

      // Built-in starters render to exactly today's text.
      for (const kind of ["trial_reminder", "trial_expired", "renewal_invoice", "past_due", "suspended", "cancelled"] as const) {
        const c = { ...ctx, amountKobo: BigInt(4_500_000), invoiceNumber: "OT-1", planName: "Growth" };
        const s = SYSTEM_TEMPLATES.find((x) => x.key === billingTemplateKey(kind) && x.channel === "EMAIL")!;
        const r = renderTemplate("EMAIL", s.variables, s.starter, billingTemplateData(c));
        expect({ subject: r.subject, title: r.title, body: r.body }, kind).toEqual(billingMessage(kind, c));
      }

      // Nothing published: the built-in text.
      const none = await billingMessages("trial_reminder", ctx, "ha");
      expect(none.email).toMatchObject({ source: "fallback", subject: "Your OpsTrack trial ends in 1 day" });

      const email = await prisma.commsTemplate.findUniqueOrThrow({ where: { key_channel: { key: "billing.trial_reminder", channel: "EMAIL" } }, include: { versions: true } });
      await call(publishRoute(req("POST"), p({ id: email.id, versionId: email.versions[0].id })));
      const ha = await call(saveDraftRoute(req("PUT", { locale: "ha", subject: "Gwajin ku zai kare cikin {{daysLeftText}}", title: "Sauran {{daysLeftText}}", body: "{{tenantName}}: zaɓi tsari a {{billingUrl}}" }), p({ id: email.id })));
      await call(publishRoute(req("POST"), p({ id: email.id, versionId: (ha.json.data!.draft as { id: string }).id })));

      const hausa = await billingMessages("trial_reminder", ctx, "ha");
      expect(hausa.email).toMatchObject({ source: "template", subject: "Gwajin ku zai kare cikin 1 day", body: `${t.name}: zaɓi tsari a https://tpl.opstrack.test/admin/billing` });
      expect(hausa.inApp.source).toBe("fallback"); // the in-app template is still a draft

      // A workspace set to Hausa gets the Hausa e-mail from the real delivery path.
      await prisma.tenant.update({ where: { id: t.id }, data: { settingsJson: { locale: "ha" } } });
      const owner = await prisma.tenantUser.create({ data: { tenantId: t.id, email: `${uniq("o")}@example.com`, passwordHash: "x", firstName: "Ada", isOwner: true } });
      await deliverBillingNotice({ id: uniq("evt"), tenantId: t.id, payload: { kind: "trial_reminder", ctx: { daysLeft: 3, date: "2027-01-15T00:00:00Z" } } });
      const mail = sent.find((m) => m.to === owner.email)!;
      expect(mail.subject).toBe("Gwajin ku zai kare cikin 3 days");
      expect(mail.html).toContain("zaɓi tsari");

      // A template that cannot render (a required value missing) never stops the notice.
      const broken = await renderWithFallback("billing.trial_reminder", "EMAIL", "ha", { tenantName: "X" }, () => ({ subject: "Built in", title: "Built in", body: "Built-in body" }));
      expect(broken).toMatchObject({ source: "fallback", subject: "Built in" });
    });
  });
});
