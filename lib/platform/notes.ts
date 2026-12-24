import { z } from "zod";
import { prisma } from "@/lib/db/client";
import { DomainError } from "@/lib/api/domain-error";
import type { PlatformActor } from "@/lib/auth/permissions";

/**
 * CON-003: structured staff notes on a workspace (todov1/22 §2.2 "notes"),
 * shown on the tenant 360 timeline. Never shown to the workspace. Anyone who
 * can open the workspace in the console can add one; only the author (or an
 * owner) can change or remove it. Removing keeps the row (deletedAt) so the
 * audit trail still resolves. Platform context.
 */
export const NOTE_KINDS = ["NOTE", "CALL", "MEETING", "RISK", "BILLING"] as const;
export type NoteKind = (typeof NOTE_KINDS)[number];
export const NOTE_KIND_LABEL: Record<NoteKind, string> = { NOTE: "Note", CALL: "Call", MEETING: "Meeting", RISK: "Risk", BILLING: "Billing" };

export const NoteInput = z.object({
  kind: z.enum(NOTE_KINDS).default("NOTE"),
  body: z.string().trim().min(2, "Write the note.").max(4000),
  pinned: z.boolean().default(false),
});
export const NotePatch = z.object({
  body: z.string().trim().min(2).max(4000).optional(),
  kind: z.enum(NOTE_KINDS).optional(),
  pinned: z.boolean().optional(),
});

const staffName = (u: { email: string; firstName: string | null; lastName: string | null }) => `${u.firstName ?? ""} ${u.lastName ?? ""}`.trim() || u.email;

export type TenantNote = { id: string; kind: NoteKind; body: string; pinned: boolean; authorId: string; author: string; createdAt: string; editedAt: string | null };

/** Live notes, pinned first, then newest. */
export async function listTenantNotes(tenantId: string, take = 100): Promise<TenantNote[]> {
  const rows = await prisma.platformNote.findMany({ where: { tenantId, deletedAt: null }, orderBy: [{ pinned: "desc" }, { createdAt: "desc" }], take });
  const ids = [...new Set(rows.map((r) => r.authorId))];
  const staff = ids.length ? await prisma.platformUser.findMany({ where: { id: { in: ids } }, select: { id: true, email: true, firstName: true, lastName: true } }) : [];
  const who = new Map(staff.map((s) => [s.id, staffName(s)]));
  return rows.map((r) => ({
    id: r.id,
    kind: (NOTE_KINDS as readonly string[]).includes(r.kind) ? (r.kind as NoteKind) : "NOTE",
    body: r.body,
    pinned: r.pinned,
    authorId: r.authorId,
    author: who.get(r.authorId) ?? "Former staff member",
    createdAt: r.createdAt.toISOString(),
    editedAt: r.editedAt?.toISOString() ?? null,
  }));
}

export async function createTenantNote(tenantId: string, input: z.infer<typeof NoteInput>, authorId: string) {
  const tenant = await prisma.tenant.findUnique({ where: { id: tenantId }, select: { id: true } });
  if (!tenant) throw new DomainError(404, "not_found", "Workspace not found.");
  return prisma.platformNote.create({ data: { tenantId, kind: input.kind, body: input.body, pinned: input.pinned, authorId } });
}

async function ownNote(tenantId: string, noteId: string, actor: PlatformActor) {
  const note = await prisma.platformNote.findFirst({ where: { id: noteId, tenantId, deletedAt: null } });
  if (!note) throw new DomainError(404, "not_found", "Note not found.");
  if (note.authorId !== actor.userId && !actor.isSuperAdmin) throw new DomainError(403, "forbidden", "Only the person who wrote this note, or an owner, can change it.");
  return note;
}

export async function updateTenantNote(tenantId: string, noteId: string, patch: z.infer<typeof NotePatch>, actor: PlatformActor, now = new Date()) {
  const before = await ownNote(tenantId, noteId, actor);
  const bodyChanged = patch.body !== undefined && patch.body !== before.body;
  const after = await prisma.platformNote.update({
    where: { id: noteId },
    data: { ...patch, ...(bodyChanged ? { editedAt: now } : {}) },
  });
  return { before: { body: before.body, kind: before.kind, pinned: before.pinned }, after: { body: after.body, kind: after.kind, pinned: after.pinned } };
}

export async function deleteTenantNote(tenantId: string, noteId: string, actor: PlatformActor, now = new Date()) {
  const before = await ownNote(tenantId, noteId, actor);
  await prisma.platformNote.update({ where: { id: noteId }, data: { deletedAt: now, deletedById: actor.userId } });
  return { id: before.id, kind: before.kind };
}
