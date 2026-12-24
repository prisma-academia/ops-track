import { randomBytes } from "node:crypto";
import { z } from "zod";
import { prisma } from "@/lib/db/client";
import { DomainError } from "@/lib/api/domain-error";
import type { DsrStatus } from "@/lib/generated/prisma/enums";
import { phoneKey } from "@/lib/parties/dedupe";
import { latestDsrExport } from "./dsr-export";

/**
 * CON-012: data subject requests (NDPA / GAID): a person asks for a copy of
 * their data or for it to be deleted. We answer within 30 days of receipt.
 *
 *   RECEIVED → IN_PROGRESS → COMPLETED   (identity must be verified first)
 *   RECEIVED | IN_PROGRESS → REJECTED    (reason required)
 *
 * Every step is an append-only action row (trigger `audit_immutable`).
 */
export const DSR_DAYS = 30;
const DAY = 86_400_000;

export const SUBJECT_KINDS = ["TENANT_USER", "CLIENT", "DRIVER", "PLATFORM_USER", "LEAD", "OTHER"] as const;

const phone = z.string().trim().regex(/^\+?[0-9 ]{7,20}$/, "Enter a phone number.");

export const CreateDsr = z
  .object({
    type: z.enum(["EXPORT", "DELETE"]),
    tenantId: z.string().min(1).max(100).optional(),
    subjectName: z.string().trim().min(2).max(200),
    subjectEmail: z.email().max(200).optional(),
    subjectPhone: phone.optional(),
    subjectKind: z.enum(SUBJECT_KINDS),
    subjectRef: z.string().max(100).optional(),
    details: z.string().trim().max(2000).optional(),
    /** When the request reached us (e-mail, letter); defaults to now. */
    receivedAt: z.coerce.date().optional(),
  })
  .refine((v) => v.subjectEmail || v.subjectPhone, { message: "Give the person's e-mail or phone so we can find their records.", path: ["subjectEmail"] });

export const DsrAction = z.discriminatedUnion("action", [
  z.object({ action: z.literal("start") }),
  z.object({ action: z.literal("verify"), note: z.string().trim().min(5, "Say how you checked who they are.").max(1000) }),
  z.object({ action: z.literal("complete"), note: z.string().trim().min(5, "Say what was sent or deleted.").max(2000) }),
  z.object({ action: z.literal("reject"), note: z.string().trim().min(5, "Give the reason you are refusing.").max(2000) }),
  z.object({ action: z.literal("note"), note: z.string().trim().min(1).max(2000) }),
  z.object({ action: z.literal("assign"), assignedToId: z.string().min(1).max(100).nullable() }),
]);
export type DsrAction = z.infer<typeof DsrAction>;

const OPEN: DsrStatus[] = ["RECEIVED", "IN_PROGRESS"];

/** Where a status move is allowed from. Other actions don't move the status. */
const MOVES: Partial<Record<DsrAction["action"], { from: DsrStatus[]; to: DsrStatus }>> = {
  start: { from: ["RECEIVED"], to: "IN_PROGRESS" },
  complete: { from: ["IN_PROGRESS"], to: "COMPLETED" },
  reject: { from: OPEN, to: "REJECTED" },
};

export const dueDate = (receivedAt: Date) => new Date(receivedAt.getTime() + DSR_DAYS * DAY);

export function isOverdue(r: { status: DsrStatus; dueAt: Date }, now = new Date()) {
  return OPEN.includes(r.status) && r.dueAt.getTime() < now.getTime();
}

const newReference = () => `DSR-${randomBytes(4).toString("hex").toUpperCase()}`;

export async function createDsr(actorId: string, input: z.infer<typeof CreateDsr>, now = new Date()) {
  const receivedAt = input.receivedAt ?? now;
  if (receivedAt.getTime() > now.getTime() + 60_000) throw new DomainError(400, "validation_error", "The received date can't be in the future.");
  if (input.tenantId) {
    const t = await prisma.tenant.findUnique({ where: { id: input.tenantId }, select: { id: true } });
    if (!t) throw new DomainError(404, "tenant_not_found", "Workspace not found.");
  }
  return prisma.dataSubjectRequest.create({
    data: {
      reference: newReference(),
      type: input.type,
      tenantId: input.tenantId ?? null,
      subjectName: input.subjectName,
      subjectEmail: input.subjectEmail?.toLowerCase() ?? null,
      subjectPhone: input.subjectPhone ?? null,
      subjectKind: input.subjectKind,
      subjectRef: input.subjectRef ?? null,
      details: input.details ?? null,
      receivedAt,
      dueAt: dueDate(receivedAt),
      createdById: actorId,
      actions: { create: { kind: "received", toStatus: "RECEIVED", note: input.details ?? null, actorId } },
    },
  });
}

export async function actOnDsr(id: string, actorId: string, input: DsrAction, now = new Date()) {
  return prisma.$transaction(async (tx) => {
    const r = await tx.dataSubjectRequest.findUnique({ where: { id } });
    if (!r) throw new DomainError(404, "not_found", "Request not found.");
    const closed = !OPEN.includes(r.status);
    if (closed && input.action !== "note") throw new DomainError(409, "dsr_closed", "This request is closed. Add a note instead.");

    const move = MOVES[input.action];
    if (move && !move.from.includes(r.status)) throw new DomainError(409, "invalid_transition", `A ${r.status.toLowerCase().replace("_", " ")} request can't be moved to ${move.to.toLowerCase().replace("_", " ")}.`);
    if (input.action === "complete" && !r.identityVerifiedAt) throw new DomainError(409, "dsr_identity_unverified", "Check who the person is before you send or delete anything.");
    if (input.action === "assign" && input.assignedToId) {
      const staff = await tx.platformUser.findUnique({ where: { id: input.assignedToId }, select: { id: true } });
      if (!staff) throw new DomainError(404, "not_found", "Staff member not found.");
    }

    const data =
      input.action === "verify"
        ? { identityVerifiedAt: now }
        : input.action === "assign"
          ? { assignedToId: input.assignedToId }
          : move
            ? { status: move.to, ...(move.to === "COMPLETED" || move.to === "REJECTED" ? { closedAt: now, outcome: "note" in input ? input.note : null } : {}) }
            : {};
    // Optimistic: the status must still be what we read.
    if (Object.keys(data).length) {
      const u = await tx.dataSubjectRequest.updateMany({ where: { id, status: r.status }, data });
      if (u.count === 0) throw new DomainError(409, "invalid_transition", "Someone else changed this request. Reload and try again.");
    }
    await tx.dataSubjectRequestAction.create({
      data: {
        requestId: id,
        kind: input.action === "start" ? "started" : input.action === "verify" ? "identity_verified" : input.action === "complete" ? "completed" : input.action === "reject" ? "rejected" : input.action === "assign" ? "assigned" : "note",
        fromStatus: move ? r.status : null,
        toStatus: move ? move.to : null,
        note: "note" in input ? input.note : input.action === "assign" ? (input.assignedToId ?? "unassigned") : null,
        actorId,
        createdAt: now,
      },
    });
    const after = await tx.dataSubjectRequest.findUniqueOrThrow({ where: { id } });
    // Q4 follow-up: an EXPORT request in progress with a checked identity gets its archive built automatically.
    let exportQueued: string | null = null;
    if (after.type === "EXPORT" && after.status === "IN_PROGRESS" && after.identityVerifiedAt && (input.action === "start" || input.action === "verify")) {
      const existing = await tx.dsrExport.findFirst({ where: { requestId: id, status: { in: ["QUEUED", "RUNNING", "READY"] } }, select: { id: true } });
      if (!existing) {
        const queued = await tx.dsrExport.create({ data: { requestId: id, requestedById: "system", status: "QUEUED", requestedAt: now }, select: { id: true } });
        await tx.dataSubjectRequestAction.create({ data: { requestId: id, kind: "export_queued", note: "Copy of the person's data queued (built automatically).", actorId, createdAt: now } });
        exportQueued = queued.id;
      }
    }
    return { before: r, after, exportQueued };
  });
}

export const DsrQuery = z.object({
  status: z.enum(["RECEIVED", "IN_PROGRESS", "COMPLETED", "REJECTED", "OPEN"]).optional(),
  type: z.enum(["EXPORT", "DELETE"]).optional(),
  tenantId: z.string().max(100).optional(),
  overdue: z.enum(["true", "false"]).optional(),
});

/** Open requests due soonest first, then closed ones. */
export async function listDsrs(q: z.infer<typeof DsrQuery>, now = new Date()) {
  const rows = await prisma.dataSubjectRequest.findMany({
    where: {
      ...(q.status === "OPEN" ? { status: { in: OPEN } } : q.status ? { status: q.status } : {}),
      ...(q.type ? { type: q.type } : {}),
      ...(q.tenantId ? { tenantId: q.tenantId } : {}),
      ...(q.overdue === "true" ? { status: { in: OPEN }, dueAt: { lt: now } } : {}),
    },
    orderBy: [{ closedAt: { sort: "desc", nulls: "first" } }, { dueAt: "asc" }],
    take: 200,
  });
  return rows.map((r) => ({ ...r, overdue: isOverdue(r, now), daysLeft: Math.ceil((r.dueAt.getTime() - now.getTime()) / DAY) }));
}

/** Where this person's data lives, so staff know what to export or delete. */
export async function findSubjectRecords(r: { tenantId: string | null; subjectEmail: string | null; subjectPhone: string | null }) {
  const email = r.subjectEmail ? { equals: r.subjectEmail, mode: "insensitive" as const } : undefined;
  const phone = r.subjectPhone?.replace(/\s/g, "");
  const inTenant = r.tenantId ? { tenantId: r.tenantId } : {};
  // Q4 follow-up: phones on the newer tables match on the last 10 digits too ("0803..." = "+234803...").
  const last10 = phoneKey(phone);
  const phoneOn = (field: "phone" | "contactPhone") => (phone ? [{ [field]: phone }, ...(last10 ? [{ [field]: { endsWith: last10 } }] : [])] : []);
  const [tenantUsers, clients, drivers, staff, leads, clientMembers, clientDrivers, transporterMembers, parties] = await Promise.all([
    email ? prisma.tenantUser.findMany({ where: { ...inTenant, email }, select: { id: true, tenantId: true } }) : [],
    email || phone ? prisma.client.findMany({ where: { ...inTenant, OR: [...(email ? [{ email }] : []), ...(phone ? [{ phone }] : [])] }, select: { id: true, tenantId: true } }) : [],
    phone ? prisma.driver.findMany({ where: { ...inTenant, phone }, select: { id: true, tenantId: true } }) : [],
    email && !r.tenantId ? prisma.platformUser.findMany({ where: { email }, select: { id: true } }) : [],
    email && !r.tenantId ? prisma.demoRequest.findMany({ where: { email }, select: { id: true } }) : [],
    email ? prisma.clientMember.findMany({ where: { ...inTenant, email }, select: { id: true, tenantId: true } }) : [],
    phone ? prisma.clientDriver.findMany({ where: { ...inTenant, OR: phoneOn("phone") }, select: { id: true, tenantId: true } }) : [],
    email || phone ? prisma.transporterMember.findMany({ where: { ...inTenant, OR: [...(email ? [{ email }] : []), ...phoneOn("phone")] }, select: { id: true, tenantId: true } }) : [],
    email || last10
      ? prisma.party.findMany({ where: { ...inTenant, OR: [...(email ? [{ email }] : []), ...(last10 ? [{ phoneKey: last10 }] : []), ...phoneOn("contactPhone")] }, select: { id: true, tenantId: true } })
      : [],
  ]);
  return { tenantUsers, clients, drivers, staff, leads, clientMembers, clientDrivers, transporterMembers, parties };
}

export async function getDsr(id: string, now = new Date()) {
  const r = await prisma.dataSubjectRequest.findUnique({ where: { id }, include: { actions: { orderBy: { createdAt: "asc" } } } });
  if (!r) throw new DomainError(404, "not_found", "Request not found.");
  // Q4: when personal data was last anonymised for this request (lib/platform/dsr-erase.ts).
  const erased = r.actions.filter((a) => a.kind === "erased").at(-1);
  const [records, exportCopy] = await Promise.all([findSubjectRecords(r), r.type === "EXPORT" ? latestDsrExport(r.id, now) : null]);
  return { ...r, overdue: isOverdue(r, now), records, erasedAt: erased?.createdAt ?? null, export: exportCopy };
}
