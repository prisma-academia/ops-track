import { prisma } from "@/lib/db/client";
import { ok } from "@/lib/api/respond";
import { handleError, DomainError } from "@/lib/api/errors";
import { parseTenantSettings } from "@/lib/tenant/settings";
import { resolveLogoUrl } from "@/lib/email/branding";
import { runWithContext } from "@/lib/db/tenant-context";

/**
 * Public, unauthenticated workspace lookup for login pickers (web + mobile).
 *
 * SEC-013: `?slug=acme` returns just that ACTIVE workspace (or 404), which is
 * all a login picker needs. The full directory of every tenant is only served
 * while WORKSPACE_DIRECTORY_PUBLIC is not "false" — kept on by default so the
 * current mobile app keeps working (D-21); turn it off once the app uses the
 * slug lookup.
 */
export async function GET(request: Request) {
  try {
    const slug = new URL(request.url).searchParams.get("slug")?.trim().toLowerCase() || null;
    const directoryPublic = process.env.WORKSPACE_DIRECTORY_PUBLIC !== "false";
    if (!slug && !directoryPublic) {
      throw new DomainError(404, "not_found", "Enter your workspace name.");
    }

    const rows = await runWithContext({ mode: "platform", tenantId: null }, () =>
      prisma.tenant.findMany({
        where: { status: "ACTIVE", ...(slug ? { slug } : {}) },
        select: { slug: true, name: true, settingsJson: true },
        orderBy: { name: "asc" },
        take: slug ? 1 : 500,
      }),
    );
    if (slug && rows.length === 0) {
      throw new DomainError(404, "not_found", "Workspace not found.");
    }
    const tenants = rows.map((t) => ({
      slug: t.slug,
      name: t.name,
      logoUrl: resolveLogoUrl(parseTenantSettings(t.settingsJson).logoKey),
    }));
    return ok({ tenants });
  } catch (e) {
    return handleError(e, request);
  }
}
