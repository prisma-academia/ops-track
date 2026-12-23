import { describe, expect, it } from "vitest";
import { runConsoleTenantAction } from "@/lib/platform/tenant-actions";
import { decideApproval, listApprovals } from "@/lib/platform/four-eyes";
import { loadTenant360 } from "@/lib/platform/tenant-360";
import { asPlatform, makeTenant, prisma } from "./helpers";

const code = async (p: Promise<unknown>) => p.then(() => "ok", (e) => (e as { code: string }).code);
const staff = (id: string) => ({ kind: "platform" as const, userId: id, isSuperAdmin: false, permissions: new Set(["platform.tenants:read", "platform.tenants:write"]) });

describe("CON-003 console lifecycle + four-eyes", () => {
  it("read-only switch, deletion needs a second approver, cancel within the window", async () => {
    const t = await makeTenant("Four Eyes Fuels");
    await asPlatform(async () => {
      // Read-only on an active workspace, with a reason.
      expect(await code(runConsoleTenantAction({ tenantId: t.id, action: "set_read_only", reason: " ", actorId: "staff-a" }))).toBe("validation_error");
      const ro = await runConsoleTenantAction({ tenantId: t.id, action: "set_read_only", reason: "Chargeback review", actorId: "staff-a" });
      expect(ro).toMatchObject({ outcome: "done", after: { status: "ACTIVE", readOnly: true } });
      await runConsoleTenantAction({ tenantId: t.id, action: "clear_read_only", reason: "Cleared", actorId: "staff-a" });

      // Deletion isn't offered for an active workspace.
      expect(await code(runConsoleTenantAction({ tenantId: t.id, action: "schedule_deletion", reason: "Owner asked", confirm: t.slug, actorId: "staff-a" }))).toBe("invalid_transition");
      await runConsoleTenantAction({ tenantId: t.id, action: "archive", reason: "Owner left", actorId: "staff-a" });

      // Typed confirmation, then a request instead of the change.
      expect(await code(runConsoleTenantAction({ tenantId: t.id, action: "schedule_deletion", reason: "Owner asked", confirm: "wrong", actorId: "staff-a" }))).toBe("confirmation_mismatch");
      const req = await runConsoleTenantAction({ tenantId: t.id, action: "schedule_deletion", reason: "Owner asked", confirm: t.slug, actorId: "staff-a" });
      expect(req.outcome).toBe("approval_requested");
      expect((await prisma.tenant.findUniqueOrThrow({ where: { id: t.id } })).status).toBe("ARCHIVED");
      expect(await code(runConsoleTenantAction({ tenantId: t.id, action: "schedule_deletion", reason: "Again", confirm: t.slug, actorId: "staff-c" }))).toBe("approval_pending");

      const [open] = await listApprovals({ tenantId: t.id, status: "PENDING" });
      expect(await code(decideApproval({ id: open.id, decision: "approve", actor: staff("staff-a") }))).toBe("four_eyes_same_actor");
      const done = await decideApproval({ id: open.id, decision: "approve", actor: staff("staff-b") });
      expect(done.approval).toMatchObject({ status: "EXECUTED", decidedById: "staff-b" });
      expect(await code(decideApproval({ id: open.id, decision: "approve", actor: staff("staff-c") }))).toBe("approval_closed");
      const deleted = await prisma.tenant.findUniqueOrThrow({ where: { id: t.id } });
      expect(deleted.status).toBe("PENDING_DELETION");
      expect(deleted.deletionDueAt).toBeTruthy();

      // Restore within the window: back to archived, deletion date cleared.
      const back = await runConsoleTenantAction({ tenantId: t.id, action: "cancel_deletion", reason: "Owner changed their mind", actorId: "staff-b" });
      expect(back).toMatchObject({ outcome: "done", after: { status: "ARCHIVED" } });

      const view = await loadTenant360(t.id);
      expect(view.lifecycle.status).toBe("ARCHIVED");
      expect(view.lifecycle.deletionDueAt).toBeNull();
      expect(view.history.map((h) => h.action)).toEqual(["cancel_deletion", "schedule_deletion", "archive", "clear_read_only", "set_read_only"]);
      expect(view.approvals[0]).toMatchObject({ status: "EXECUTED" });
    });
  });

  it("a rejected request needs a note and changes nothing", async () => {
    const t = await makeTenant("Reject Fuels");
    await asPlatform(async () => {
      await runConsoleTenantAction({ tenantId: t.id, action: "suspend", reason: "Unpaid", actorId: "staff-a" });
      const r = await runConsoleTenantAction({ tenantId: t.id, action: "schedule_deletion", reason: "Unpaid for long", confirm: t.slug, actorId: "staff-a" });
      if (r.outcome !== "approval_requested") throw new Error("expected a request");
      expect(await code(decideApproval({ id: r.approvalId, decision: "reject", actor: staff("staff-b") }))).toBe("validation_error");
      const rej = await decideApproval({ id: r.approvalId, decision: "reject", actor: staff("staff-b"), note: "Talk to the owner first" });
      expect(rej.approval.status).toBe("REJECTED");
      expect((await prisma.tenant.findUniqueOrThrow({ where: { id: t.id } })).status).toBe("SUSPENDED");
    });
  });
});
