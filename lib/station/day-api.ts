import type { StationDay } from "@/lib/generated/prisma/client";
import { AuthError } from "@/lib/auth/guards";
import { hasPermission, PERMISSIONS, type TenantActor } from "@/lib/auth/permissions";
import { mayAct, stationDayMachine } from "./day";

export function requireDayRead(actor: TenantActor) {
  const keys = [PERMISSIONS.TENANT_STATION_DAY_OPERATE.key, PERMISSIONS.TENANT_STATION_DAY_APPROVE.key, PERMISSIONS.TENANT_DIPPINGS_READ.key];
  if (!keys.some((k) => hasPermission(actor, k))) throw new AuthError(403, "Forbidden.");
}

/** A day as the API returns it, with the actions this user may take next. */
export function serialiseDay(day: StationDay, actor: TenantActor) {
  return {
    ...day,
    businessDate: day.businessDate.toISOString().slice(0, 10),
    actions: stationDayMachine.allowed(day.status).filter((a) => mayAct(actor, a)),
  };
}
