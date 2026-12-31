import { z } from "zod";
import { prisma } from "@/lib/db/client";
import { requireTenantActor, PERMISSIONS } from "@/lib/auth/guards";
import { audit, requestMeta } from "@/lib/auth/audit";
import { ok } from "@/lib/api/respond";
import { handleError, DomainError } from "@/lib/api/errors";
import { requireCsrf } from "@/lib/api/csrf-guard";
import {
  mergePayrollIntoSettingsJson,
  parsePayrollSettings,
  payrollSettingsSchema,
} from "@/lib/payroll/settings";

const PatchSchema = payrollSettingsSchema.partial();

export async function GET() {
  try {
    const actor = await requireTenantActor(PERMISSIONS.TENANT_EXPENSES_READ.key, "STATION");
    const tenant = await prisma.tenant.findUnique({
      where: { id: actor.tenantId },
      select: { settingsJson: true },
    });
    if (!tenant) throw new DomainError(404, "not_found", "Tenant not found.");
    return ok({ payroll: parsePayrollSettings(tenant.settingsJson) });
  } catch (e) {
    return handleError(e);
  }
}

export async function PATCH(request: Request) {
  try {
    await requireCsrf(request);
    const actor = await requireTenantActor(PERMISSIONS.TENANT_EXPENSES_WRITE.key, "STATION");
    const body = PatchSchema.parse(await request.json());
    const meta = requestMeta(request);

    const before = await prisma.tenant.findUnique({
      where: { id: actor.tenantId },
      select: { settingsJson: true },
    });
    if (!before) throw new DomainError(404, "not_found", "Tenant not found.");

    const current = parsePayrollSettings(before.settingsJson);
    const merged = payrollSettingsSchema.parse({ ...current, ...body });
    const settingsJson = mergePayrollIntoSettingsJson(before.settingsJson, merged);

    await prisma.tenant.update({
      where: { id: actor.tenantId },
      data: { settingsJson: settingsJson as object },
    });

    await audit({
      actorType: "TENANT_USER",
      actorId: actor.userId,
      action: "payroll.config.update",
      tenantId: actor.tenantId,
      targetType: "Tenant",
      targetId: actor.tenantId,
      after: { payroll: merged } as object,
      ip: meta.ip,
      userAgent: meta.userAgent,
    });

    return ok({ payroll: merged });
  } catch (e) {
    return handleError(e);
  }
}