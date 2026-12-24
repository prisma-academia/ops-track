import { z } from "zod";
import { NextResponse } from "next/server";
import { DomainError } from "@/lib/api/domain-error";
import { defineRoute } from "@/lib/api/define-route";
import { audit } from "@/lib/auth/audit";
import { PERMISSIONS, requirePlatformActor, withPlatformContext } from "@/lib/auth/guards";
import { dsrExportForDownload, verifyDsrExportSignature } from "@/lib/platform/dsr-export";

/**
 * Q4 follow-up (CON-012): download the copy of a person's data. Either the
 * signed link the person was sent (works without signing in until it
 * expires, 7 days) or console staff who may act on requests. Object storage:
 * a 5-minute presigned redirect; inline fallback: the bytes. Audited.
 */
export const GET = defineRoute({
  auth: { kind: "public" },
  query: z.object({ e: z.string().max(100).optional(), exp: z.coerce.number().optional(), sig: z.string().max(200).optional() }),
  rateLimit: { name: "dsr-export-download", limit: 20, windowSeconds: 15 * 60 },
  handler: async ({ query, params, meta }) => {
    const requestId = (params as { id: string }).id;
    let actorId: string | null = null;
    let exportId: string;
    if (query.sig) {
      if (!query.e || !query.exp || !verifyDsrExportSignature(query.e, query.exp, query.sig)) {
        throw new DomainError(410, "export_expired", "This download link has expired or isn't valid. Ask us for a new copy.");
      }
      exportId = query.e;
    } else {
      const actor = await requirePlatformActor(PERMISSIONS.PLATFORM_TENANTS_WRITE.key);
      actorId = actor.userId;
      if (!query.e) throw new DomainError(400, "validation_error", "Say which copy to download.");
      exportId = query.e;
    }
    const file = await withPlatformContext(() => dsrExportForDownload(requestId, exportId));
    await withPlatformContext(() =>
      audit({ actorType: actorId ? "PLATFORM_USER" : "SYSTEM", actorId: actorId ?? "signed-link", tenantId: file.tenantId, action: "dsr.export.download", targetType: "DataSubjectRequest", targetId: requestId, after: { exportId }, ip: meta.ip, userAgent: meta.userAgent }),
    );
    if ("redirect" in file) return NextResponse.redirect(file.redirect, 302);
    return new Response(new Uint8Array(file.bytes), {
      status: 200,
      headers: { "content-type": "application/zip", "content-disposition": `attachment; filename="${file.filename}"`, "cache-control": "private, no-store" },
    });
  },
});
