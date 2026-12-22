import { urls } from "@/lib/hosts";

/** Origin of a tenant workspace (https in production). */
export function tenantHttpOrigin(slug: string): string {
  return urls.tenant(slug, "");
}
