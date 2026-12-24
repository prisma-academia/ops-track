import { ok } from "@/lib/api/respond";
import { parsePagination, buildPageMeta } from "@/lib/api/pagination";
import { PERMISSIONS } from "@/lib/auth/guards";
import { defineRoute } from "@/lib/api/define-route";
import { listDemoRequests } from "@/lib/platform/demo-requests";

export const GET = defineRoute({
  auth: { kind: "platform", permission: PERMISSIONS.PLATFORM_TENANTS_READ.key },
  handler: async ({ request }) => {
    const url = new URL(request.url);
    const { cursor, take } = parsePagination(url.searchParams);
    const status = url.searchParams.get("status") ?? undefined;
    const rows = await listDemoRequests({ status, cursor, take });
    return ok(rows, buildPageMeta(rows, take));
  },
});
