import type { TenantActor } from "@/lib/auth/permissions";

/**
 * ARCH-001/003: what a station route passes to the service that does its
 * work (the `defineRoute` context, narrowed to what the services read).
 */
export type StationRouteCtx<B = undefined> = {
  actor: TenantActor;
  params: Record<string, string>;
  body: B;
  meta: { ip: string | null; userAgent: string | null };
  request: Request;
};
