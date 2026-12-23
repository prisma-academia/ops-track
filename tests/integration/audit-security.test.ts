import { describe, expect, it, vi } from "vitest";

let actor: { kind: "platform"; userId: string; isSuperAdmin: boolean; permissions: ReadonlySet<string> } | null = null;
vi.mock("@/lib/api/csrf-guard", () => ({ requireCsrf: vi.fn(async () => undefined) }));
vi.mock("@/lib/auth/guards", async (orig) => ({ ...(await orig<typeof import("@/lib/auth/guards")>()), requirePlatformActor: vi.fn(async () => actor) }));

import { GET as listAudit } from "@/app/api/platform/audit-log/route";
import { GET as exportAudit } from "@/app/api/platform/audit-log/export/route";
import { GET as listImpersonations, POST as startImpersonation } from "@/app/api/platform/impersonations/route";
import { POST as endImpersonation } from "@/app/api/platform/impersonations/[id]/end/route";
import { GET as listDsrs, POST as createDsr } from "@/app/api/platform/dsr/route";
import { GET as getDsr, PATCH as actOnDsr } from "@/app/api/platform/dsr/[id]/route";
import { PERMISSIONS } from "@/lib/auth/permissions";
import { basePrisma } from "@/lib/db/base-client";
import { asPlatform, makeTenant, prisma, uniq } from "./helpers";

type Json = { data: unknown; error: { code: string; message: string } | null; meta?: Record<string, unknown> };
const call = async (r: Promise<Response>) => {
  const res = await r;
  return { status: res.status, json: (await res.json()) as Json };
};
const req = (path: string, method = "GET", body?: unknown) =>
  new Request(`http://admin.opstrack.test${path}`, { method, headers: { "content-type": "application/json", "user-agent": "vitest", "x-forwarded-for": "203.0.113.7" }, ...(body ? { body: JSON.stringify(body) } : {}) });
const idCtx = (id: string) => ({ params: Promise.resolve({ id }) });
// The pattern names the database message (not the test source Prisma quotes in its errors).
// Under PGlite the connection after a trigger error is dropped once; a throwaway query absorbs it.
const rejected = async (p: Promise<unknown>) => {
  await expect(p).rejects.toThrow(/audit_immutable: (UPDATE|DELETE|TRUNCATE) on \w+ is not allowed/);
  await basePrisma.$queryRawUnsafe('SELECT 1').catch(() => undefined);
};

async function staff() {
  const u = await asPlatform(() => prisma.platformUser.create({ data: { email: `${uniq("staff")}@example.com`, passwordHash: "x" } }));
  actor = { kind: "platform", userId: u.id, isSuperAdmin: false, permissions: new Set([PERMISSIONS.PLATFORM_ACTIVITY_READ.key, PERMISSIONS.PLATFORM_TENANTS_WRITE.key]) };
  return u;
}

describe("CON-012 security and audit", () => {
  it("audit rows can't be changed or deleted; only the retention function removes rows over two years old", async () => {
    const t = await makeTenant("Immutable Fuels");
    await asPlatform(async () => {
      const row = await prisma.activityLog.create({ data: { tenantId: t.id, actorType: "SYSTEM", action: uniq("con012.immutable.") } });
      await rejected(prisma.activityLog.update({ where: { id: row.id }, data: { action: "tampered" } }));
      await rejected(prisma.activityLog.delete({ where: { id: row.id } }));
      await rejected(prisma.activityLog.deleteMany({ where: { id: row.id } }));
      await rejected(basePrisma.$executeRawUnsafe(`TRUNCATE "ActivityLog"`));
      expect((await prisma.activityLog.findUniqueOrThrow({ where: { id: row.id } })).action).toBe(row.action);

      // Retention: refuses a cutoff younger than two years, deletes only older rows.
      const old = await prisma.activityLog.create({ data: { tenantId: t.id, actorType: "SYSTEM", action: uniq("con012.old."), createdAt: new Date(Date.now() - 3 * 365 * 86_400_000) } });
      await expect(basePrisma.$queryRawUnsafe(`SELECT "audit_purge_before"(NOW()::timestamp(3))`)).rejects.toThrow(/audit rows are kept for at least 2 years/);
      await basePrisma.$queryRawUnsafe("SELECT 1").catch(() => undefined);
      const cutoff = new Date(Date.now() - 2 * 366 * 86_400_000);
      await basePrisma.$queryRawUnsafe(`SELECT "audit_purge_before"($1::timestamp(3))`, cutoff);
      expect(await prisma.activityLog.findUnique({ where: { id: old.id } })).toBeNull();
      expect(await prisma.activityLog.findUnique({ where: { id: row.id } })).not.toBeNull();
      // The purge switch doesn't leak out of the function.
      await rejected(prisma.activityLog.delete({ where: { id: row.id } }));
    });
  });

  it("filters the log by actor, tenant, action and date, and exports CSV (audited)", async () => {
    const me = await staff();
    const a = await makeTenant("Kano Fuels");
    const b = await makeTenant("Kaduna Fuels");
    const prefix = uniq("con012f") + ".";
    await asPlatform(async () => {
      const at = (d: string) => new Date(`${d}T10:00:00.000Z`);
      await prisma.activityLog.createMany({
        data: [
          { tenantId: a.id, actorType: "PLATFORM_USER", actorId: me.id, action: `${prefix}tenant.suspend`, createdAt: at("2026-11-02"), afterJson: { note: "=HYPERLINK(\"x\")" } },
          { tenantId: a.id, actorType: "SYSTEM", action: `${prefix}billing.cycle`, createdAt: at("2026-11-15") },
          { tenantId: b.id, actorType: "PLATFORM_USER", actorId: me.id, action: `${prefix}tenant.extend`, createdAt: at("2026-11-20") },
          { tenantId: null, actorType: "PLATFORM_USER", actorId: me.id, action: `${prefix}settings.update`, createdAt: at("2026-12-01") },
        ],
      });
    });
    const q = async (qs: string) => {
      const r = await call(asPlatform(() => listAudit(req(`/api/platform/audit-log?action=${prefix}&${qs}`))));
      expect(r.status).toBe(200);
      return (r.json.data as { action: string; actor: string | null; tenantName: string | null }[]).map((x) => x.action.slice(prefix.length));
    };
    expect(await q("")).toEqual(["settings.update", "tenant.extend", "billing.cycle", "tenant.suspend"]);
    expect(await q(`tenantId=${a.id}`)).toEqual(["billing.cycle", "tenant.suspend"]);
    expect(await q("tenantId=PLATFORM")).toEqual(["settings.update"]);
    expect(await q(`actor=${encodeURIComponent(me.email.toUpperCase())}`)).toEqual(["settings.update", "tenant.extend", "tenant.suspend"]);
    expect(await q("actorType=SYSTEM")).toEqual(["billing.cycle"]);
    expect(await q("from=2026-11-15&to=2026-11-20")).toEqual(["tenant.extend", "billing.cycle"]);
    expect((await call(asPlatform(() => listAudit(req(`/api/platform/audit-log?action=${prefix}tenant.`))))).json.data).toHaveLength(2);
    expect((await call(asPlatform(() => listAudit(req("/api/platform/audit-log?from=yesterday"))))).json.error?.code).toBe("validation_error");

    // Keyset paging.
    const p1 = await call(asPlatform(() => listAudit(req(`/api/platform/audit-log?action=${prefix}&limit=3`))));
    expect((p1.json.data as unknown[]).length).toBe(3);
    const next = p1.json.meta?.nextCursor as string;
    const p2 = await call(asPlatform(() => listAudit(req(`/api/platform/audit-log?action=${prefix}&limit=3&cursor=${next}`))));
    expect((p2.json.data as { action: string }[]).map((x) => x.action)).toEqual([`${prefix}tenant.suspend`]);
    expect(p2.json.meta?.nextCursor).toBeNull();

    const res = await asPlatform(() => exportAudit(req(`/api/platform/audit-log/export?action=${prefix}&tenantId=${a.id}`)));
    expect(res.headers.get("content-type")).toContain("text/csv");
    expect(res.headers.get("x-export-rows")).toBe("2");
    const lines = (await res.text()).trim().split("\r\n");
    expect(lines[0]).toMatch(/^time_utc,tenant_id,tenant,actor_type/);
    expect(lines[1]).toContain(`${prefix}tenant.suspend`);
    expect(lines[1]).toContain("Kano Fuels");
    expect(lines[1]).toContain(me.email);
    expect(lines[1]).toContain(`"{""note"":""=HYPERLINK(\\""x\\"")""}"`);
    expect(lines[2]).toContain(`${prefix}billing.cycle`);
    const logged = await asPlatform(() => prisma.activityLog.findFirst({ where: { action: "audit.export", actorId: me.id }, orderBy: { createdAt: "desc" } }));
    expect(logged?.afterJson).toMatchObject({ rows: 2, truncated: false, filter: { tenantId: a.id } });
  });

  it("impersonation log: reason required, one at a time, stop once, expired sessions close themselves", async () => {
    const me = await staff();
    const t = await makeTenant("Support Fuels");
    const owner = await asPlatform(() => prisma.tenantUser.create({ data: { tenantId: t.id, email: `${uniq("o")}@example.com`, passwordHash: "x", isOwner: true } as never }));
    expect((await call(asPlatform(() => startImpersonation(req("/x", "POST", { tenantId: t.id, reason: "help" }))))).json.error?.code).toBe("validation_error");
    expect((await call(asPlatform(() => startImpersonation(req("/x", "POST", { tenantId: t.id, reason: "Owner reports a wrong sales total", minutes: 60 }))))).json.error?.code).toBe("validation_error");
    expect((await call(asPlatform(() => startImpersonation(req("/x", "POST", { tenantId: "nope", reason: "Owner reports a wrong sales total" }))))).status).toBe(404);

    const s = await call(asPlatform(() => startImpersonation(req("/x", "POST", { tenantId: t.id, targetUserId: (owner as { id: string }).id, reason: "Owner reports a wrong sales total", minutes: 15 }))));
    expect(s.status).toBe(201);
    const row = s.json.data as { id: string; readOnly: boolean; expiresAt: string; startedAt: string; ip: string };
    expect(row.readOnly).toBe(true);
    expect(new Date(row.expiresAt).getTime() - new Date(row.startedAt).getTime()).toBe(15 * 60_000);
    expect((await call(asPlatform(() => startImpersonation(req("/x", "POST", { tenantId: t.id, reason: "A second look at the same issue" }))))).json.error?.code).toBe("impersonation_active");

    // The row is locked except for ending it.
    await asPlatform(() => rejected(prisma.impersonationLog.update({ where: { id: row.id }, data: { reason: "something nicer" } })));
    await asPlatform(() => rejected(prisma.impersonationLog.delete({ where: { id: row.id } })));

    const e = await call(asPlatform(() => endImpersonation(req("/x", "POST"), idCtx(row.id))));
    expect(e.json.data).toMatchObject({ endReason: "ended" });
    expect((await call(asPlatform(() => endImpersonation(req("/x", "POST"), idCtx(row.id))))).json.error?.code).toBe("impersonation_ended");
    await asPlatform(() => rejected(prisma.impersonationLog.update({ where: { id: row.id }, data: { endedAt: new Date() } })));

    // Another staff member can't stop someone else's session.
    const mine = actor;
    const s2 = await call(asPlatform(() => startImpersonation(req("/x", "POST", { tenantId: t.id, reason: "Checking the stock report", minutes: 5 }))));
    const id2 = (s2.json.data as { id: string }).id;
    await staff();
    expect((await call(asPlatform(() => endImpersonation(req("/x", "POST"), idCtx(id2))))).status).toBe(404);
    actor = mine;

    // A session past its time box counts as expired and doesn't block a new one.
    await asPlatform(() => basePrisma.$executeRawUnsafe(`ALTER TABLE "impersonation_logs" DISABLE TRIGGER "impersonation_logs_immutable"`));
    await asPlatform(() => prisma.impersonationLog.update({ where: { id: id2 }, data: { expiresAt: new Date(Date.now() - 1000) } }));
    await asPlatform(() => basePrisma.$executeRawUnsafe(`ALTER TABLE "impersonation_logs" ENABLE TRIGGER "impersonation_logs_immutable"`));
    const s3 = await call(asPlatform(() => startImpersonation(req("/x", "POST", { tenantId: t.id, reason: "Follow-up on the stock report" }))));
    expect(s3.status).toBe(201);
    const list = await call(asPlatform(() => listImpersonations(req(`/api/platform/impersonations?tenantId=${t.id}`))));
    const states = (list.json.data as { id: string; state: string; endReason: string | null; staff: string }[]).map((r) => [r.id, r.state, r.endReason]);
    expect(states).toEqual([
      [(s3.json.data as { id: string }).id, "active", null],
      [id2, "ended", "expired"],
      [row.id, "ended", "ended"],
    ]);
    expect((list.json.data as { staff: string }[])[0].staff).toBe(me.email);
    const audits = await asPlatform(() => prisma.activityLog.findMany({ where: { tenantId: t.id, action: { startsWith: "impersonation." } }, select: { action: true } }));
    expect(audits.map((a) => a.action).sort()).toEqual(["impersonation.end", "impersonation.start", "impersonation.start", "impersonation.start"]);
  });

  it("DSR lifecycle: due in 30 days, verify before complete, closed requests only take notes, steps are append-only", async () => {
    await staff();
    const t = await makeTenant("Request Fuels");
    const email = `${uniq("subject")}@example.com`;
    await asPlatform(() => prisma.tenantUser.create({ data: { tenantId: t.id, email, passwordHash: "x" } as never }));
    expect((await call(asPlatform(() => createDsr(req("/x", "POST", { type: "EXPORT", tenantId: t.id, subjectName: "Amina Bello", subjectKind: "TENANT_USER" }))))).json.error?.code).toBe("validation_error");

    const received = new Date("2026-12-01T09:00:00.000Z");
    const c = await call(asPlatform(() => createDsr(req("/x", "POST", { type: "EXPORT", tenantId: t.id, subjectName: "Amina Bello", subjectEmail: email.toUpperCase(), subjectKind: "TENANT_USER", receivedAt: received.toISOString() }))));
    expect(c.status).toBe(201);
    const dsr = c.json.data as { id: string; reference: string; dueAt: string; status: string };
    expect(dsr.reference).toMatch(/^DSR-[0-9A-F]{8}$/);
    expect(dsr.status).toBe("RECEIVED");
    expect(dsr.dueAt).toBe("2026-12-31T09:00:00.000Z");

    const act = (body: unknown) => call(asPlatform(() => actOnDsr(req("/x", "PATCH", body), idCtx(dsr.id))));
    expect((await act({ action: "complete", note: "Sent the export" })).json.error?.code).toBe("invalid_transition");
    expect((await act({ action: "start" })).json.data).toMatchObject({ status: "IN_PROGRESS" });
    expect((await act({ action: "start" })).json.error?.code).toBe("invalid_transition");
    expect((await act({ action: "complete", note: "Sent the export" })).json.error?.code).toBe("dsr_identity_unverified");
    expect((await act({ action: "verify", note: "Called the number on file" })).json.data).toMatchObject({ status: "IN_PROGRESS" });
    expect((await act({ action: "assign", assignedToId: actor!.userId })).json.data).toMatchObject({ assignedToId: actor!.userId });
    const done = await act({ action: "complete", note: "Export e-mailed to the address on file" });
    expect(done.json.data).toMatchObject({ status: "COMPLETED", outcome: "Export e-mailed to the address on file" });
    expect((await act({ action: "reject", note: "Too late now" })).json.error?.code).toBe("dsr_closed");
    expect((await act({ action: "note", note: "Person confirmed receipt" })).status).toBe(200);

    const g = await call(asPlatform(() => getDsr(req("/x"), idCtx(dsr.id))));
    const detail = g.json.data as { overdue: boolean; actions: { id: string; kind: string; fromStatus: string | null; toStatus: string | null }[]; records: { tenantUsers: unknown[] } };
    expect(detail.actions.map((a) => a.kind)).toEqual(["received", "started", "identity_verified", "assigned", "completed", "note"]);
    expect(detail.actions[4]).toMatchObject({ fromStatus: "IN_PROGRESS", toStatus: "COMPLETED" });
    expect(detail.records.tenantUsers).toHaveLength(1);
    expect(detail.overdue).toBe(false);

    // History can't be rewritten and requests can't be deleted.
    await asPlatform(() => rejected(prisma.dataSubjectRequestAction.update({ where: { id: detail.actions[0].id }, data: { note: "edited" } })));
    await asPlatform(() => rejected(prisma.dataSubjectRequestAction.delete({ where: { id: detail.actions[0].id } })));
    await asPlatform(() => rejected(prisma.dataSubjectRequest.delete({ where: { id: dsr.id } })));

    // A deletion request received 40 days ago is overdue until it's closed; rejecting needs a reason.
    const late = await call(asPlatform(() => createDsr(req("/x", "POST", { type: "DELETE", tenantId: t.id, subjectName: "Musa Danladi", subjectPhone: "+234 803 000 0000", subjectKind: "DRIVER", receivedAt: new Date(Date.now() - 40 * 86_400_000).toISOString() }))));
    const lateId = (late.json.data as { id: string }).id;
    const overdue = await call(asPlatform(() => listDsrs(req(`/api/platform/dsr?tenantId=${t.id}&overdue=true`))));
    expect((overdue.json.data as { id: string; overdue: boolean }[]).map((r) => [r.id, r.overdue])).toEqual([[lateId, true]]);
    expect((await call(asPlatform(() => actOnDsr(req("/x", "PATCH", { action: "reject" }), idCtx(lateId))))).json.error?.code).toBe("validation_error");
    expect((await call(asPlatform(() => actOnDsr(req("/x", "PATCH", { action: "reject", note: "Trip records must be kept for tax law" }), idCtx(lateId))))).json.data).toMatchObject({ status: "REJECTED" });
    expect((await call(asPlatform(() => listDsrs(req(`/api/platform/dsr?tenantId=${t.id}&status=OPEN`))))).json.data).toEqual([]);
    expect((await call(asPlatform(() => createDsr(req("/x", "POST", { type: "EXPORT", subjectName: "Future Person", subjectEmail: "f@example.com", subjectKind: "LEAD", receivedAt: new Date(Date.now() + 86_400_000).toISOString() }))))).json.error?.code).toBe("validation_error");

    const audits = await asPlatform(() => prisma.activityLog.findMany({ where: { targetId: dsr.id }, select: { action: true, afterJson: true } }));
    expect(audits.map((a) => a.action).sort()).toEqual(["dsr.assign", "dsr.complete", "dsr.create", "dsr.note", "dsr.start", "dsr.verify"]);
    // Contact details stay off the audit log.
    expect(JSON.stringify(audits)).not.toContain(email);
  });
});
