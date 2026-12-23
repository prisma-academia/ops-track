import { z } from "zod";
import { NextResponse } from "next/server";
import { DomainError } from "@/lib/api/domain-error";
import { defineRoute } from "@/lib/api/define-route";
import { audit } from "@/lib/auth/audit";
import { assertTenantOwner, requireTenantActor, withPlatformContext } from "@/lib/auth/guards";
import { exportForDownload, verifyExportSignature } from "@/lib/tenant/export";

/**
 * BIL-011: download a workspace export. Either the signed link from the
 * "export ready" e-mail (works without signing in, also while the workspace
 * waits for deletion, until the link expires), or the signed-in owner.
 * Object storage: a 5-minute presigned redirect. Inline fallback: the bytes.
 */
export const GET = defineRoute({
  auth: { kind: "public" },
  query: z.object({ t: z.string().optional(), exp: z.coerce.number().optional(), sig: z.string().optional() }),
  rateLimit: { name: "workspace-export-download", limit: 30, windowSeconds: 15 * 60 },
  handler: async ({ query, params, meta }) => {
    const id = (params as { id: string }).id;
    let tenantId: string;
    let actorId: string | null = null;
    let file: Awaited<ReturnType<typeof exportForDownload>>;
    if (query.sig) {
      if (!query.t || !query.exp || !verifyExportSignature(query.t, id, query.exp, query.sig)) {
        throw new DomainError(410, "export_expired", "This download link has expired or isn't valid. Ask for a new export in Billing.");
      }
      tenantId = query.t;
      file = await withPlatformContext(() => exportForDownload(query.t!, id));
    } else {
      const actor = await requireTenantActor();
      assertTenantOwner(actor, "Only the workspace owner can download the export.");
      tenantId = actor.tenantId;
      actorId = actor.userId;
      file = await exportForDownload(actor.tenantId, id);
    }
    await withPlatformContext(() =>
      audit({ actorType: actorId ? "TENANT_USER" : "SYSTEM", actorId: actorId ?? "signed-link", tenantId, action: "workspace.export.download", targetType: "WorkspaceExport", targetId: id, ip: meta.ip, userAgent: meta.userAgent }),
    );
    if ("redirect" in file) return NextResponse.redirect(file.redirect, 302);
    return new Response(new Uint8Array(file.bytes), {
      status: 200,
      headers: {
        "content-type": "application/zip",
        "content-disposition": `attachment; filename="${file.filename}"`,
        "cache-control": "private, no-store",
      },
    });
  },
});
