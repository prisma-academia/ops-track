import { z } from "zod";
import { zWorkspaceUpload as zUploadedFile } from "@/lib/storage/file-ref-server";
import { prisma } from "@/lib/db/client";
import { DomainError } from "@/lib/api/domain-error";
import { AuthError } from "@/lib/auth/guards";
import { hasPermission, PERMISSIONS, type TenantActor } from "@/lib/auth/permissions";
import { BLOCKING, businessToday, daysLeft, docStatus, DRIVER_TYPES, TRUCK_TYPES } from "./compliance";

/** FLT-007: shared validation and serialisation for the compliance-document routes. */
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD.");
export const DocInput = z.object({
  type: z.enum(["DRIVER_LICENCE", "TRUCK_INSURANCE", "TRUCK_ROADWORTHINESS", "TRUCK_PERMIT", "OTHER"]),
  truckId: z.string().min(1).optional(),
  driverId: z.string().min(1).optional(),
  number: z.string().trim().max(80).optional().nullable(),
  issuedAt: day.optional().nullable(),
  expiresAt: day,
  fileUrl: zUploadedFile().optional().nullable(),
  notes: z.string().trim().max(500).optional().nullable(),
});
export const DocPatch = DocInput.omit({ type: true, truckId: true, driverId: true }).partial();

export const asDate = (d: string) => new Date(`${d}T00:00:00Z`);

export function requireSubjectWrite(actor: TenantActor, subject: { truckId?: string | null; driverId?: string | null }) {
  const key = subject.truckId ? PERMISSIONS.TENANT_FLEET_TRUCKS_WRITE.key : PERMISSIONS.TENANT_FLEET_DRIVERS_WRITE.key;
  if (!hasPermission(actor, key)) throw new AuthError(403, "Forbidden.");
}

export async function assertSubject(tenantId: string, input: { type: string; truckId?: string; driverId?: string }) {
  if (!!input.truckId === !!input.driverId) throw new DomainError(400, "validation_error", "Attach the document to one truck or one driver.");
  if (input.truckId) {
    if (!TRUCK_TYPES.includes(input.type as never)) throw new DomainError(400, "validation_error", "That document type is for drivers.");
    const t = await prisma.truck.findFirst({ where: { id: input.truckId, tenantId }, select: { id: true } });
    if (!t) throw new DomainError(404, "not_found", "Truck not found.");
  } else {
    if (!DRIVER_TYPES.includes(input.type as never)) throw new DomainError(400, "validation_error", "That document type is for trucks.");
    const d = await prisma.driver.findFirst({ where: { id: input.driverId, tenantId }, select: { id: true } });
    if (!d) throw new DomainError(404, "not_found", "Driver not found.");
  }
}

type Row = { id: string; type: string; number: string | null; issuedAt: Date | null; expiresAt: Date; fileUrl: string | null; notes: string | null; truckId: string | null; driverId: string | null };
export function serialise(d: Row, today = businessToday()) {
  return {
    ...d,
    issuedAt: d.issuedAt?.toISOString().slice(0, 10) ?? null,
    expiresAt: d.expiresAt.toISOString().slice(0, 10),
    status: docStatus(d.expiresAt, today),
    daysLeft: daysLeft(d.expiresAt, today),
    blocking: BLOCKING.has(d.type as never),
  };
}
