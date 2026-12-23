import { z } from "zod";
import { prisma } from "@/lib/db/client";
import { DomainError } from "@/lib/api/domain-error";

/** Console: demo requests from the marketing site (moved out of the route files, ARCH-003). */

export const DemoRequestUpdate = z.object({
  status:             z.enum(["PENDING","CONTACTED","NEGOTIATING","CONVERTED","LOST"]).optional(),
  reviewNotes:        z.string().max(2000).optional(),
  assignedTo:         z.string().optional(),
  scheduledAt:        z.string().datetime().optional().nullable(),
  convertedToTenantId: z.string().optional().nullable(),
});

/** Newest first, cursor-paged. */
export async function listDemoRequests(opts: { status?: string; cursor: string | null; take: number }) {
  return prisma.demoRequest.findMany({
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    where: opts.status ? { status: opts.status as any } : undefined,
    orderBy: { createdAt: "desc" },
    take: opts.take,
    ...(opts.cursor ? { skip: 1, cursor: { id: opts.cursor } } : {}),
  });
}

export async function getDemoRequest(id: string) {
  const row = await prisma.demoRequest.findUnique({ where: { id } });
  if (!row) throw new DomainError(404, "not_found", "Demo request not found.");
  return row;
}

/** Update the review fields; returns the row before and after. */
export async function updateDemoRequest(id: string, body: z.infer<typeof DemoRequestUpdate>) {
  const existing = await getDemoRequest(id);
  const updated = await prisma.demoRequest.update({
    where: { id },
    data: {
      ...(body.status !== undefined ? { status: body.status } : {}),
      ...(body.reviewNotes !== undefined ? { reviewNotes: body.reviewNotes } : {}),
      ...(body.assignedTo !== undefined ? { assignedTo: body.assignedTo } : {}),
      ...(body.scheduledAt !== undefined ? { scheduledAt: body.scheduledAt ? new Date(body.scheduledAt) : null } : {}),
      ...(body.convertedToTenantId !== undefined ? { convertedToTenantId: body.convertedToTenantId } : {}),
      reviewedAt: new Date(),
    },
  });
  return { existing, updated };
}
