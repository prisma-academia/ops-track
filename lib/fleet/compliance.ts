import type { ComplianceDocType } from "@/lib/generated/prisma/client";
import { prisma } from "@/lib/db/client";
import { DomainError } from "@/lib/api/domain-error";
import { todayIn } from "@/lib/reports/date-range";
import { PERMISSIONS } from "@/lib/auth/permissions";
import { getTenantPolicy } from "@/lib/tenant/policy";
import { emailComplianceAlert } from "./compliance-email";

/**
 * FLT-007 (L20): compliance documents for trucks and drivers. A document is
 * valid through its expiry date. The latest document of a blocking type that
 * has expired stops the truck or driver being dispatched. Alerts go out 30,
 * 14 and 7 days before expiry and on the day it lapses.
 */
export const TZ = process.env.JOBS_TZ || "Africa/Lagos";
export const BLOCKING: ReadonlySet<ComplianceDocType> = new Set(["DRIVER_LICENCE", "TRUCK_INSURANCE", "TRUCK_ROADWORTHINESS"]);
export const TRUCK_TYPES: ComplianceDocType[] = ["TRUCK_INSURANCE", "TRUCK_ROADWORTHINESS", "TRUCK_PERMIT", "OTHER"];
export const DRIVER_TYPES: ComplianceDocType[] = ["DRIVER_LICENCE", "OTHER"];
export const DOC_LABEL: Record<ComplianceDocType, string> = {
  DRIVER_LICENCE: "Driver's licence",
  TRUCK_INSURANCE: "Insurance",
  TRUCK_ROADWORTHINESS: "Road-worthiness",
  TRUCK_PERMIT: "Permit",
  OTHER: "Other document",
};
const DAY = 86_400_000;

/** Today in the operating time zone as a UTC-midnight Date (matches @db.Date values). */
export const businessToday = (now: Date = new Date()) => new Date(`${todayIn(TZ, now)}T00:00:00Z`);
export const daysLeft = (expiresAt: Date, today: Date) => Math.round((expiresAt.getTime() - today.getTime()) / DAY);

export type DocStatus = "valid" | "expiring" | "expired";
export function docStatus(expiresAt: Date, today: Date): DocStatus {
  const left = daysLeft(expiresAt, today);
  return left < 0 ? "expired" : left <= 30 ? "expiring" : "valid";
}

/** Alert threshold reached: 30 / 14 / 7 days before, 0 once expired; null when further out. */
export function alertStage(left: number): number | null {
  if (left < 0) return 0;
  if (left <= 7) return 7;
  if (left <= 14) return 14;
  if (left <= 30) return 30;
  return null;
}

// The tenant-guarded client or one of its transactions.
type Db = Pick<typeof prisma, "complianceDocument" | "driver" | "tenantPolicy">;
export type Blocker = { subject: "truck" | "driver"; id: string; name: string; type: ComplianceDocType; expiresAt: Date };

/** Expired blocking documents for the given trucks and drivers. */
export async function dispatchBlockers(db: Db, tenantId: string, ids: { truckIds: string[]; driverIds: string[] }, today = businessToday()): Promise<Blocker[]> {
  const truckIds = [...new Set(ids.truckIds.filter(Boolean))];
  const driverIds = [...new Set(ids.driverIds.filter(Boolean))];
  if (!truckIds.length && !driverIds.length) return [];
  const docs = await db.complianceDocument.findMany({
    where: { tenantId, type: { in: [...BLOCKING] }, OR: [{ truckId: { in: truckIds } }, { driverId: { in: driverIds } }] },
    orderBy: { expiresAt: "desc" },
    select: { type: true, truckId: true, driverId: true, expiresAt: true, truck: { select: { name: true } }, driver: { select: { firstName: true, lastName: true } } },
  });
  const latest = new Map<string, (typeof docs)[number]>();
  for (const d of docs) {
    const key = `${d.truckId ?? d.driverId}:${d.type}`;
    if (!latest.has(key)) latest.set(key, d); // ordered newest expiry first
  }
  const out: Blocker[] = [];
  for (const d of latest.values()) {
    if (d.expiresAt >= today) continue;
    out.push(
      d.truckId
        ? { subject: "truck", id: d.truckId, name: d.truck?.name ?? "Truck", type: d.type, expiresAt: d.expiresAt }
        : { subject: "driver", id: d.driverId!, name: [d.driver?.firstName, d.driver?.lastName].filter(Boolean).join(" ") || "Driver", type: d.type, expiresAt: d.expiresAt },
    );
  }
  // A licence expiry typed on the driver record counts when no licence document exists.
  const withLicenceDoc = new Set(docs.filter((d) => d.type === "DRIVER_LICENCE").map((d) => d.driverId));
  const legacy = driverIds.filter((id) => !withLicenceDoc.has(id));
  if (legacy.length) {
    const drivers = await db.driver.findMany({
      where: { tenantId, id: { in: legacy }, licenseExpiryDate: { lt: today } },
      select: { id: true, firstName: true, lastName: true, licenseExpiryDate: true },
    });
    for (const d of drivers) {
      out.push({ subject: "driver", id: d.id, name: [d.firstName, d.lastName].filter(Boolean).join(" ") || "Driver", type: "DRIVER_LICENCE", expiresAt: d.licenseExpiryDate! });
    }
  }
  return out;
}

const fmt = (d: Date) => d.toLocaleDateString("en-NG", { timeZone: "UTC", day: "numeric", month: "short", year: "numeric" });

/** Throws 409 document_expired naming each expired document, unless the tenant's policy turns the block off (TEN-003). */
export async function assertDispatchable(db: Db, tenantId: string, assignments: Array<{ truckId?: string | null; driverId?: string | null }>, today = businessToday()) {
  const policy = await getTenantPolicy(tenantId, new Date(), db);
  if (!policy.documents.blockDispatchOnExpired) return;
  const blockers = await dispatchBlockers(
    db,
    tenantId,
    { truckIds: assignments.map((a) => a.truckId ?? "").filter(Boolean), driverIds: assignments.map((a) => a.driverId ?? "").filter(Boolean) },
    today,
  );
  if (!blockers.length) return;
  const list = blockers.map((b) => `${b.name}: ${DOC_LABEL[b.type].toLowerCase()} expired ${fmt(b.expiresAt)}`).join("; ");
  throw new DomainError(409, "document_expired", `Can't dispatch until expired documents are renewed. ${list}.`);
}

/**
 * Daily job: one in-app notice per tenant listing documents that crossed an
 * alert threshold since the last run. Each document is alerted once per stage.
 */
export async function runComplianceAlerts(now: Date = new Date()) {
  const today = businessToday(now);
  const horizon = new Date(today.getTime() + 30 * DAY);
  const docs = await prisma.complianceDocument.findMany({
    where: { expiresAt: { lte: horizon }, OR: [{ alertedAt: null }, { alertedAt: { gt: 0 } }] },
    select: { id: true, tenantId: true, type: true, expiresAt: true, alertedAt: true, truck: { select: { name: true, transporterId: true } }, driver: { select: { firstName: true, lastName: true, transporterId: true } } },
  });
  const due = docs
    .map((d) => ({ ...d, stage: alertStage(daysLeft(d.expiresAt, today)) }))
    .filter((d) => d.stage !== null && (d.alertedAt === null || d.stage < d.alertedAt));
  const byTenant = new Map<string, typeof due>();
  for (const d of due) byTenant.set(d.tenantId, [...(byTenant.get(d.tenantId) ?? []), d]);

  let notices = 0;
  let emails = 0;
  for (const [tenantId, list] of byTenant) {
    const recipients = await prisma.tenantUser.findMany({
      where: {
        tenantId,
        status: "ACTIVE",
        OR: [{ isOwner: true }, { fleetPermissions: { hasSome: [PERMISSIONS.TENANT_FLEET_TRUCKS_WRITE.key, PERMISSIONS.TENANT_FLEET_DRIVERS_WRITE.key] } }],
      },
      select: { id: true, email: true, firstName: true, lastName: true },
    });
    const lines = list.map((d) => {
      const who = d.truck?.name ?? ([d.driver?.firstName, d.driver?.lastName].filter(Boolean).join(" ") || "Driver");
      const left = daysLeft(d.expiresAt, today);
      const when = left < 0 ? `expired ${fmt(d.expiresAt)}` : left === 0 ? "expires today" : `expires in ${left} day${left === 1 ? "" : "s"} (${fmt(d.expiresAt)})`;
      return `• ${who}: ${DOC_LABEL[d.type]} ${when}${BLOCKING.has(d.type) ? "" : " (does not block dispatch)"}`;
    });
    const expired = list.some((d) => d.stage === 0 && BLOCKING.has(d.type));
    await prisma.$transaction(async (tx) => {
      if (recipients.length) {
        const message = await tx.notificationMessage.create({
          data: {
            tenantId,
            module: "FLEET",
            title: expired ? "Expired documents are blocking dispatch" : "Documents expiring soon",
            body: `${lines.join("\n")}\n\nRenew them on the truck or driver page.`,
            channels: ["IN_APP"],
            audienceType: "USERS",
            audienceIds: recipients.map((r) => r.id),
            audienceActorType: "TENANT_USER",
            createdById: null,
            status: "SENT",
            sentAt: now,
          },
        });
        await tx.notificationDelivery.createMany({
          data: recipients.map((r) => ({ tenantId, messageId: message.id, userId: r.id, actorType: "TENANT_USER" as const, channel: "IN_APP" as const, status: "SENT" as const, sentAt: now })),
        });
      }
      for (const d of list) await tx.complianceDocument.update({ where: { id: d.id }, data: { alertedAt: d.stage } });
    });
    if (recipients.length) notices++;
    // FLT-007 follow-up: the same list by e-mail to staff, and each transporter's own lines to its portal logins.
    const title = expired ? "Expired documents are blocking dispatch" : "Documents expiring soon";
    emails += await emailComplianceAlert({
      tenantId,
      title,
      staff: recipients.map((r) => ({ email: r.email, name: [r.firstName, r.lastName].filter(Boolean).join(" ") || null })),
      lines: list.map((d, i) => ({ text: lines[i], transporterId: d.truck?.transporterId ?? d.driver?.transporterId ?? null })),
    });
  }
  return { documents: due.length, tenantsNotified: notices, emails };
}
