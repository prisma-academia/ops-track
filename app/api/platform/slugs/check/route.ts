import { ok } from "@/lib/api/respond";
import { handleError } from "@/lib/api/errors";
import { checkSlug } from "@/lib/tenant/slug-availability";

export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    return ok(await checkSlug(url.searchParams.get("slug") ?? ""));
  } catch (e) {
    return handleError(e);
  }
}
