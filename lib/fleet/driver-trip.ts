import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { prisma } from "@/lib/db/client";
import { runWithContext } from "@/lib/db/tenant-context";
import { DomainError } from "@/lib/api/domain-error";
import { Prisma } from "@/lib/generated/prisma/client";
import { PERMISSIONS, type TenantActor } from "@/lib/auth/permissions";
import { tenantHttpOrigin } from "@/lib/url/tenant";
import { toWhatsAppNumber, whatsappAdapter, WhatsAppSendError, type WhatsAppAdapter } from "@/lib/comms/whatsapp";
import { smsAdapter, smsText, type SmsAdapter } from "@/lib/comms/sms";
import { milestoneUpdate, type Milestone } from "@/lib/fleet/trip";
import { loadTenantGate } from "@/lib/tenant/gate-cache";
import { assertTenantOpen } from "@/lib/tenant/gate";
import { globalMaintenance } from "@/lib/ops/flags";
import { tenantAccess, writePolicyFor } from "@/lib/billing/access";
import { notifyInApp } from "@/lib/notifications/in-app";
import { recordTransition } from "@/lib/state/machine";
import { keyIsFor, keyOfFileRef } from "@/lib/storage/file-ref";
import { storeUpload, storageConfigured } from "@/lib/storage/store";
import { sniffReceiptType } from "@/lib/storage/upload-guard";
import { CASH_CATEGORIES, cashTotals } from "@/lib/fleet/trip-cash";
import { postTripCashQuietly } from "@/lib/fleet/fleet-ledger";

/**
 * FLT-011 (US-9.1–9.3, `13` D1): the driver's trip without an app or an account.
 *
 * Staff create a **trip link** for a trip on the road and send it to the
 * driver on WhatsApp (through the adapter, D-08) or copy it. The link opens a
 * light page (`/admin/driver/<token>`) that works on low-end Android phones:
 * the trip card, four check-in buttons (at depot, loaded, departed, arrived)
 * that capture the phone's location, the loading ticket and seal numbers when
 * loaded, and a proof of delivery (receiver, litres, signature). Taps made
 * without signal are queued on the phone and sent later; each carries a
 * `clientRef`, so a retry never records twice.
 *
 * The token is `<tenantId>.<linkId>.<expiry>.<hmac>`: signed (SESSION_SECRET),
 * expiring, and revocable through the link row. Loaded / departed / arrived
 * check-ins also set the trip's milestones (FLT-002) when they are not set yet
 * and fit the order; otherwise the check-in is kept and the milestone left.
 * The receiver gets a WhatsApp copy of the proof of delivery when a number is
 * given and WhatsApp is set up.
 */

export const LINK_TTL_DAYS = 7;
export const CHECK_IN_STAGES = ["AT_DEPOT", "LOADED", "DEPARTED", "ARRIVED"] as const;
export type CheckInStage = (typeof CHECK_IN_STAGES)[number];
const MILESTONE_OF: Partial<Record<CheckInStage, Milestone>> = { LOADED: "LOADED", DEPARTED: "DEPARTED", ARRIVED: "ARRIVED" };
/** A signature PNG drawn on a phone canvas is ~5–40 KB; the cap keeps rows small. */
export const MAX_SIGNATURE_CHARS = 200_000;

function secret(): string {
  const s = process.env.SESSION_SECRET;
  if (!s) throw new Error("SESSION_SECRET is not set");
  return s;
}

const sign = (tenantId: string, linkId: string, exp: number) => createHmac("sha256", secret()).update(`driver-trip:${tenantId}:${linkId}:${exp}`).digest("base64url");

export function driverToken(tenantId: string, linkId: string, exp: number): string {
  return `${tenantId}.${linkId}.${exp}.${sign(tenantId, linkId, exp)}`;
}

/** Checks the signature and expiry only (the link row is checked by `openDriverLink`). */
export function parseDriverToken(token: string, now = Date.now()): { tenantId: string; linkId: string; exp: number } | null {
  const parts = token.split(".");
  if (parts.length !== 4) return null;
  const [tenantId, linkId, expRaw, sig] = parts;
  const exp = Number(expRaw);
  if (!tenantId || !linkId || !Number.isFinite(exp) || exp < now) return null;
  const want = Buffer.from(sign(tenantId, linkId, exp));
  const got = Buffer.from(sig);
  return want.length === got.length && timingSafeEqual(want, got) ? { tenantId, linkId, exp } : null;
}

const INVALID = () => new DomainError(410, "driver_link_invalid", "This trip link has expired or was replaced. Ask dispatch for a new one.");

export type OpenLink = { tenantId: string; linkId: string; transportId: string };

/** Run `fn` bound to the link's workspace, once the link is valid and live. */
export async function withDriverLink<T>(token: string, fn: (link: OpenLink) => Promise<T>, now = new Date()): Promise<T> {
  const parsed = parseDriverToken(token, now.getTime());
  if (!parsed) throw INVALID();
  const { tenantId } = parsed;
  // Same gates as a signed-in request: workspace open, fleet module on, billing write policy (BIL-012).
  const writePolicy = await runWithContext({ mode: "tenant-admin", tenantId }, async () => {
    const gate = await loadTenantGate(tenantId);
    if (!gate) throw INVALID();
    assertTenantOpen(gate, "admin", { maintenanceMessage: await globalMaintenance() });
    if (!gate.activeModules.includes("FLEET")) throw INVALID();
    return writePolicyFor(await tenantAccess(tenantId), !!gate.readOnlyAt);
  });
  return runWithContext({ mode: "tenant-admin", tenantId, ...(writePolicy ? { writePolicy } : {}) }, async () => {
    const link = await prisma.driverTripLink.findFirst({ where: { id: parsed.linkId, tenantId }, select: { id: true, transportId: true, revokedAt: true, expiresAt: true } });
    if (!link || link.revokedAt || link.expiresAt < now) throw INVALID();
    // Best effort: a read-only workspace still shows the trip card.
    await prisma.driverTripLink.update({ where: { id: link.id, tenantId }, data: { lastUsedAt: now } }).catch(() => undefined);
    return fn({ tenantId, linkId: link.id, transportId: link.transportId });
  }) as Promise<T>;
}

const L = (n: number) => `${n.toLocaleString("en-NG", { maximumFractionDigits: 0 })} L`;
const lagos = (d: Date) => d.toLocaleString("en-NG", { timeZone: "Africa/Lagos", dateStyle: "medium", timeStyle: "short" });

async function tripForLink(tenantId: string, transportId: string) {
  const trip = await prisma.transport.findFirst({
    where: { id: transportId, tenantId },
    select: {
      id: true, status: true, destination: true, productType: true, litersCarried: true, createdAt: true, loadedAt: true, departedAt: true, arrivedAt: true,
      oneTimeTruckPlate: true, oneTimeDriverName: true,
      truck: { select: { name: true, plateNumber: true } },
      driver: { select: { firstName: true, lastName: true, phone: true } },
      order: { select: { reference: true, sourceDepot: true, productType: true } },
      originLocation: { select: { name: true } },
      destinationLocation: { select: { name: true } },
      deliveries: { select: { id: true, litersDespatched: true, station: { select: { name: true } }, customer: { select: { name: true } } } },
    },
  });
  if (!trip) throw new DomainError(404, "not_found", "Transport not found.");
  return trip;
}

// ---------------------------------------------------------------- staff side

export const CreateLink = z.object({ send: z.boolean().default(true) });

/** Create a fresh link (older live links for the trip stop working) and send it on WhatsApp if asked. */
export async function createDriverLink(actor: TenantActor, transportId: string, opts: { send: boolean }, deps: { adapter?: WhatsAppAdapter | null; now?: Date } = {}) {
  const now = deps.now ?? new Date();
  const trip = await tripForLink(actor.tenantId, transportId);
  if (trip.status !== "IN_TRANSIT") throw new DomainError(409, "invalid_transition", "Trip links are for trips on the road.");
  const tenant = await prisma.tenant.findUnique({ where: { id: actor.tenantId }, select: { slug: true, name: true } });
  if (!tenant) throw new DomainError(404, "not_found", "Workspace not found.");

  const expiresAt = new Date(now.getTime() + LINK_TTL_DAYS * 86_400_000);
  const link = await prisma.$transaction(async (tx) => {
    await tx.driverTripLink.updateMany({ where: { tenantId: actor.tenantId, transportId, revokedAt: null }, data: { revokedAt: now } });
    return tx.driverTripLink.create({ data: { tenantId: actor.tenantId, transportId, expiresAt, createdById: actor.userId } });
  });
  const url = `${tenantHttpOrigin(tenant.slug)}/admin/driver/${driverToken(actor.tenantId, link.id, expiresAt.getTime())}`;

  let sent: { ok: boolean; reason?: string } = { ok: false, reason: "Not sent: copy the link to the driver." };
  if (opts.send) {
    const to = toWhatsAppNumber(trip.driver?.phone);
    const adapter = deps.adapter === undefined ? whatsappAdapter() : deps.adapter;
    if (!to) sent = { ok: false, reason: "The driver has no phone number on record. Copy the link instead." };
    else if (!adapter) sent = { ok: false, reason: "WhatsApp is not set up for this workspace. Copy the link instead." };
    else {
      const truck = trip.truck?.name ?? trip.oneTimeTruckPlate ?? "your truck";
      const text = [
        `${tenant.name}: your trip`,
        `${String(trip.productType ?? trip.order?.productType ?? "")} ${L(Number(trip.litersCarried))} on ${truck}`.trim(),
        `From ${trip.originLocation?.name ?? trip.order?.sourceDepot ?? "the depot"} to ${trip.destinationLocation?.name ?? trip.destination}`,
        "",
        "Tap to check in at the depot, when loaded, on departure and on arrival, and to collect the proof of delivery:",
        url,
        "",
        // FLT-011 follow-up: check-ins by WhatsApp reply (lib/fleet/driver-whatsapp.ts).
        "No data? Reply to this chat with AT DEPOT, LOADED, DEPARTED or ARRIVED.",
      ].join("\n");
      try {
        await adapter.sendText(to, text);
        await prisma.driverTripLink.update({ where: { id: link.id, tenantId: actor.tenantId }, data: { sentVia: "WHATSAPP", sentAt: new Date() } });
        sent = { ok: true };
      } catch (e) {
        sent = { ok: false, reason: e instanceof WhatsAppSendError ? e.message : "WhatsApp did not take the message. Copy the link instead." };
      }
    }
  }
  return { link: { id: link.id, expiresAt: link.expiresAt.toISOString() }, url, sent };
}

export async function revokeDriverLinks(actor: TenantActor, transportId: string, now = new Date()) {
  const r = await prisma.driverTripLink.updateMany({ where: { tenantId: actor.tenantId, transportId, revokedAt: null }, data: { revokedAt: now } });
  return r.count;
}

/** What staff see on the trip page: live link, check-ins, proofs of delivery. */
export async function driverActivity(tenantId: string, transportId: string, now = new Date()) {
  const [links, checkIns, pods] = await Promise.all([
    prisma.driverTripLink.findMany({ where: { tenantId, transportId }, orderBy: { createdAt: "desc" }, take: 5, select: { id: true, expiresAt: true, revokedAt: true, sentVia: true, sentAt: true, lastUsedAt: true, createdAt: true } }),
    prisma.driverCheckIn.findMany({ where: { tenantId, transportId }, orderBy: { at: "asc" } }),
    prisma.tripProofOfDelivery.findMany({ where: { tenantId, transportId }, orderBy: { at: "asc" }, select: { id: true, receiverName: true, receiverPhone: true, litresReceived: true, note: true, at: true, latitude: true, longitude: true, receiverCopy: true, deliveryId: true, signature: true, photos: true } }),
  ]);
  const live = links.find((l) => !l.revokedAt && l.expiresAt > now) ?? null;
  return {
    liveLink: live ? { id: live.id, expiresAt: live.expiresAt.toISOString(), sentVia: live.sentVia, lastUsedAt: live.lastUsedAt?.toISOString() ?? null } : null,
    checkIns: checkIns.map((c) => ({
      id: c.id, stage: c.stage, at: c.at.toISOString(), receivedAt: c.receivedAt.toISOString(), source: c.source,
      latitude: c.latitude === null ? null : Number(c.latitude), longitude: c.longitude === null ? null : Number(c.longitude),
      details: (c.details ?? null) as { loadingTicket?: string; seals?: string[]; note?: string; milestone?: string; photos?: DriverPhoto[] } | null,
    })),
    pods: pods.map((p) => ({
      id: p.id, receiverName: p.receiverName, receiverPhone: p.receiverPhone, litresReceived: p.litresReceived === null ? null : Number(p.litresReceived), note: p.note,
      at: p.at.toISOString(), latitude: p.latitude === null ? null : Number(p.latitude), longitude: p.longitude === null ? null : Number(p.longitude),
      receiverCopy: p.receiverCopy, deliveryId: p.deliveryId, signature: p.signature,
      photos: Array.isArray(p.photos) ? (p.photos as DriverPhoto[]) : [],
    })),
  };
}
export type DriverActivity = Awaited<ReturnType<typeof driverActivity>>;

// --------------------------------------------------------------- driver side

/** The trip card the driver sees. No prices, no other trips, no staff names. */
export async function driverTripCard(link: OpenLink) {
  const trip = await tripForLink(link.tenantId, link.transportId);
  const tenant = await prisma.tenant.findUnique({ where: { id: link.tenantId }, select: { name: true } });
  const [checkIns, pods, cash] = await Promise.all([
    prisma.driverCheckIn.findMany({ where: { tenantId: link.tenantId, transportId: link.transportId }, orderBy: { at: "asc" }, select: { stage: true, at: true } }),
    prisma.tripProofOfDelivery.findMany({ where: { tenantId: link.tenantId, transportId: link.transportId }, orderBy: { at: "asc" }, select: { receiverName: true, litresReceived: true, at: true, deliveryId: true } }),
    driverCashCard(link),
  ]);
  const last = new Map(checkIns.map((c) => [c.stage, c.at.toISOString()]));
  return {
    company: tenant?.name ?? "",
    reference: trip.order?.reference ?? null,
    status: trip.status,
    product: String(trip.productType ?? trip.order?.productType ?? ""),
    litres: Number(trip.litersCarried),
    truck: trip.truck ? `${trip.truck.name}${trip.truck.plateNumber ? ` (${trip.truck.plateNumber})` : ""}` : trip.oneTimeTruckPlate,
    driver: trip.driver ? `${trip.driver.firstName} ${trip.driver.lastName}`.trim() : trip.oneTimeDriverName,
    from: trip.originLocation?.name ?? trip.order?.sourceDepot ?? null,
    to: trip.destinationLocation?.name ?? trip.destination,
    stages: CHECK_IN_STAGES.map((s) => {
      const milestone = s === "LOADED" ? trip.loadedAt : s === "DEPARTED" ? trip.departedAt : s === "ARRIVED" ? trip.arrivedAt : null;
      return { stage: s, at: last.get(s) ?? milestone?.toISOString() ?? null };
    }),
    drops: trip.deliveries.map((d) => ({ id: d.id, to: d.station?.name ?? d.customer?.name ?? "Drop", litres: Number(d.litersDespatched) })),
    pods: pods.map((p) => ({ receiverName: p.receiverName, litres: p.litresReceived === null ? null : Number(p.litresReceived), at: p.at.toISOString(), deliveryId: p.deliveryId })),
    cash,
  };
}
export type DriverTripCard = Awaited<ReturnType<typeof driverTripCard>>;

const zLat = z.coerce.number().min(-90).max(90).nullish();
const zLng = z.coerce.number().min(-180).max(180).nullish();
const zAt = z.string().datetime({ offset: true });
const zClientRef = z.string().trim().min(8).max(64).regex(/^[A-Za-z0-9_-]+$/);
/** FLT-011 follow-up: a photo the driver took, uploaded first through the link (`storeDriverPhoto`). */
const zPhoto = z.object({ label: z.string().trim().min(1).max(60), url: z.string().trim().max(300).refine((v) => keyOfFileRef(v) !== null, { message: "Take the photo again." }) });
export const MAX_PHOTOS = 6;

export const CheckInBody = z.object({
  stage: z.enum(CHECK_IN_STAGES),
  at: zAt,
  clientRef: zClientRef,
  latitude: zLat,
  longitude: zLng,
  accuracyM: z.coerce.number().min(0).max(100_000).nullish(),
  loadingTicket: z.string().trim().max(60).nullish(),
  seals: z.array(z.string().trim().min(1).max(40)).max(20).optional(),
  note: z.string().trim().max(500).nullish(),
  /** FLT-011 follow-up: loading ticket and seal photos (LOADED), or any check-in photo. */
  photos: z.array(zPhoto).max(MAX_PHOTOS).optional(),
});
export type CheckInInput = z.infer<typeof CheckInBody>;

/** Device time is trusted within reason: not ahead of the server, not more than 3 days old (offline queue). */
function checkedTime(raw: string, now: Date): Date {
  const at = new Date(raw);
  if (at.getTime() > now.getTime() + 5 * 60_000) return now;
  if (at.getTime() < now.getTime() - 3 * 86_400_000) throw new DomainError(400, "validation_error", "This check-in is too old to record. Tell dispatch instead.");
  return at;
}

const dec = (n: number | null | undefined, places: number) => (n === null || n === undefined ? null : new Prisma.Decimal(n.toFixed(places)));

export async function recordCheckIn(link: OpenLink, input: CheckInInput, now = new Date(), source: "PWA" | "WHATSAPP" = "PWA") {
  const existing = await prisma.driverCheckIn.findUnique({ where: { transportId_clientRef: { transportId: link.transportId, clientRef: input.clientRef } }, select: { id: true, stage: true } });
  if (existing) return { checkIn: existing, milestone: null as string | null, replay: true };

  const trip = await prisma.transport.findFirst({ where: { id: link.transportId, tenantId: link.tenantId }, select: { id: true, status: true, loadedAt: true, departedAt: true, arrivedAt: true } });
  if (!trip) throw INVALID();
  if (trip.status !== "IN_TRANSIT") throw new DomainError(409, "invalid_transition", "This trip is closed. Tell dispatch if something is wrong.");
  const at = checkedTime(input.at, now);

  // Milestone (FLT-002) when not yet set and in order; a check-in is kept either way.
  let milestone: string | null = null;
  let milestoneData: Record<string, Date> | null = null;
  const m = MILESTONE_OF[input.stage];
  if (m) {
    const field = { LOADED: "loadedAt", DEPARTED: "departedAt", ARRIVED: "arrivedAt" }[m] as "loadedAt" | "departedAt" | "arrivedAt";
    if (!trip[field]) {
      try {
        milestoneData = milestoneUpdate(trip, m, at, now) as Record<string, Date>;
        milestone = "recorded";
      } catch (e) {
        milestone = e instanceof DomainError ? `not recorded: ${e.message}` : "not recorded";
      }
    } else milestone = "already recorded";
  }

  const details: Record<string, unknown> = {};
  if (input.loadingTicket) details.loadingTicket = input.loadingTicket;
  if (input.seals?.length) details.seals = input.seals;
  if (input.note) details.note = input.note;
  if (milestone) details.milestone = milestone;
  if (input.photos?.length) details.photos = checkedPhotos(link.tenantId, input.photos);

  try {
    const checkIn = await prisma.$transaction(async (tx) => {
      const c = await tx.driverCheckIn.create({
        data: {
          tenantId: link.tenantId, transportId: link.transportId, linkId: link.linkId, stage: input.stage, at,
          latitude: dec(input.latitude, 6), longitude: dec(input.longitude, 6), accuracyM: dec(input.accuracyM, 1),
          source, clientRef: input.clientRef, details: Object.keys(details).length ? (details as Prisma.InputJsonValue) : undefined,
        },
        select: { id: true, stage: true },
      });
      if (milestoneData) await tx.transport.update({ where: { id: trip.id, tenantId: link.tenantId }, data: milestoneData });
      return c;
    });
    return { checkIn, milestone, replay: false };
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
      const again = await prisma.driverCheckIn.findUnique({ where: { transportId_clientRef: { transportId: link.transportId, clientRef: input.clientRef } }, select: { id: true, stage: true } });
      if (again) return { checkIn: again, milestone: null, replay: true };
    }
    throw e;
  }
}

export const PodBody = z.object({
  clientRef: zClientRef,
  at: zAt,
  deliveryId: z.string().uuid().nullish(),
  receiverName: z.string().trim().min(2).max(120),
  receiverPhone: z.string().trim().max(30).nullish(),
  litresReceived: z.coerce.number().min(0).max(100_000).nullish(),
  signature: z.string().max(MAX_SIGNATURE_CHARS).regex(/^data:image\/png;base64,[A-Za-z0-9+/=]+$/, "The signature isn't a picture.").nullish(),
  note: z.string().trim().max(1000).nullish(),
  latitude: zLat,
  longitude: zLng,
  /** FLT-011 follow-up: the signed delivery note, the meter, the seals at discharge. */
  photos: z.array(zPhoto).max(MAX_PHOTOS).optional(),
});
export type PodInput = z.infer<typeof PodBody>;

export async function recordProofOfDelivery(link: OpenLink, input: PodInput, deps: { adapter?: WhatsAppAdapter | null; sms?: SmsAdapter | null; now?: Date } = {}) {
  const now = deps.now ?? new Date();
  const existing = await prisma.tripProofOfDelivery.findUnique({ where: { transportId_clientRef: { transportId: link.transportId, clientRef: input.clientRef } }, select: { id: true, receiverCopy: true } });
  if (existing) return { pod: existing, replay: true };

  const trip = await tripForLink(link.tenantId, link.transportId);
  if (trip.status === "CANCELLED") throw new DomainError(409, "invalid_transition", "This trip was cancelled.");
  if (input.deliveryId && !trip.deliveries.some((d) => d.id === input.deliveryId)) throw new DomainError(404, "not_found", "That drop is not on this trip.");
  const at = checkedTime(input.at, now);
  const photos = input.photos?.length ? checkedPhotos(link.tenantId, input.photos) : null;

  let pod: { id: string; receiverCopy: string | null };
  try {
    pod = await prisma.tripProofOfDelivery.create({
      data: {
        tenantId: link.tenantId, transportId: link.transportId, deliveryId: input.deliveryId ?? null,
        receiverName: input.receiverName, receiverPhone: input.receiverPhone ?? null, litresReceived: dec(input.litresReceived, 2),
        signature: input.signature ?? null, note: input.note ?? null, latitude: dec(input.latitude, 6), longitude: dec(input.longitude, 6),
        at, clientRef: input.clientRef, ...(photos ? { photos: photos as Prisma.InputJsonValue } : {}),
      },
      select: { id: true, receiverCopy: true },
    });
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
      const again = await prisma.tripProofOfDelivery.findUnique({ where: { transportId_clientRef: { transportId: link.transportId, clientRef: input.clientRef } }, select: { id: true, receiverCopy: true } });
      if (again) return { pod: again, replay: true };
    }
    throw e;
  }

  // US-9.3: the receiver gets a WhatsApp copy; FLT-011 follow-up: by SMS when WhatsApp is not set up or does not take it.
  const to = toWhatsAppNumber(input.receiverPhone);
  const adapter = deps.adapter === undefined ? whatsappAdapter() : deps.adapter;
  const sms = deps.sms === undefined ? smsAdapter() : deps.sms;
  let copy: string;
  if (!to) copy = "SKIPPED: no receiver number";
  else if (!adapter && !sms) copy = "SKIPPED: WhatsApp and SMS are not set up";
  else {
    const tenant = await prisma.tenant.findUnique({ where: { id: link.tenantId }, select: { name: true } });
    const drop = input.deliveryId ? trip.deliveries.find((d) => d.id === input.deliveryId) : null;
    const text = [
      `${tenant?.name ?? "Delivery"}: proof of delivery`,
      `${String(trip.productType ?? trip.order?.productType ?? "Product")}${input.litresReceived ? ` ${L(input.litresReceived)}` : ""} delivered${drop ? ` to ${drop.station?.name ?? drop.customer?.name}` : ""}`,
      `Truck: ${trip.truck?.name ?? trip.oneTimeTruckPlate ?? "-"}`,
      `Received by ${input.receiverName} on ${lagos(at)}`,
      trip.order?.reference ? `Ref: ${trip.order.reference}` : "",
      "Reply to this message if anything is wrong.",
    ].filter(Boolean).join("\n");
    let failure: string | null = null;
    copy = "";
    if (adapter) {
      try {
        await adapter.sendText(to, text);
        copy = "SENT";
      } catch (e) {
        failure = e instanceof Error ? e.message.slice(0, 160) : "not sent";
      }
    }
    if (!copy && sms) {
      try {
        await sms.sendText(to, smsText(`${tenant?.name ?? "Delivery"}: proof of delivery`, text.split("\n").slice(1, -1).join(". ")));
        copy = "SENT_SMS";
      } catch (e) {
        failure = [failure, e instanceof Error ? e.message.slice(0, 120) : "SMS not sent"].filter(Boolean).join("; ");
      }
    }
    if (!copy) copy = `FAILED: ${(failure ?? "not sent").slice(0, 200)}`;
  }
  await prisma.tripProofOfDelivery.update({ where: { id: pod.id, tenantId: link.tenantId }, data: { receiverCopy: copy, receiverCopyAt: new Date() } });
  return { pod: { id: pod.id, receiverCopy: copy }, replay: false };
}

// ------------------------------------------------- FLT-011 follow-up: incidents

export const DriverIncidentBody = z.object({
  clientRef: zClientRef,
  at: zAt,
  type: z.enum(["BREAKDOWN", "ACCIDENT", "ROBBERY", "DIVERSION", "SPILL", "OTHER"]),
  location: z.string().trim().max(200).nullish(),
  description: z.string().trim().min(5).max(2000),
  latitude: zLat,
  longitude: zLng,
});
export type DriverIncidentInput = z.infer<typeof DriverIncidentBody>;

const INCIDENT_WORD: Record<DriverIncidentInput["type"], string> = { BREAKDOWN: "Breakdown", ACCIDENT: "Accident", ROBBERY: "Robbery", DIVERSION: "Diversion", SPILL: "Spill", OTHER: "Problem" };

/**
 * The driver reports a problem from the trip link (breakdown, accident,
 * robbery…). It is recorded as an OPEN incident on the trip (FLT-006) with
 * no litres or cost: staff check it and record any loss themselves, so a
 * report from the phone never books a deduction on its own. Dispatch staff
 * get an in-app notice. A resend with the same `clientRef` records once.
 */
export async function recordDriverIncident(link: OpenLink, input: DriverIncidentInput, deps: { now?: Date; notify?: (tenantId: string, title: string, body: string) => Promise<void> } = {}) {
  const now = deps.now ?? new Date();
  const existing = await prisma.tripIncident.findUnique({ where: { transportId_clientRef: { transportId: link.transportId, clientRef: input.clientRef } }, select: { id: true } });
  if (existing) return { incident: existing, replay: true };

  const trip = await tripForLink(link.tenantId, link.transportId);
  if (trip.status !== "IN_TRANSIT") throw new DomainError(409, "invalid_transition", "This trip is closed. Call dispatch to report a problem.");
  const at = checkedTime(input.at, now);
  const gps = input.latitude != null && input.longitude != null ? `GPS ${input.latitude.toFixed(5)}, ${input.longitude.toFixed(5)}` : null;
  const location = [input.location || null, gps].filter(Boolean).join(" · ") || null;
  const actorId = `driver-link:${link.linkId}`;

  let incident: { id: string };
  try {
    incident = await prisma.$transaction(async (tx) => {
      const row = await tx.tripIncident.create({
        data: { tenantId: link.tenantId, transportId: link.transportId, type: input.type, occurredAt: at, location, description: input.description, litresLost: 0, cost: 0, reportedById: actorId, clientRef: input.clientRef },
        select: { id: true },
      });
      await recordTransition(tx, { tenantId: link.tenantId, aggregateType: "TripIncident", aggregateId: row.id, action: "report", fromState: null, toState: "OPEN", actorId, reason: "Reported by the driver from the trip link" });
      return row;
    });
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
      const again = await prisma.tripIncident.findUnique({ where: { transportId_clientRef: { transportId: link.transportId, clientRef: input.clientRef } }, select: { id: true } });
      if (again) return { incident: again, replay: true };
    }
    throw e;
  }

  const truck = trip.truck?.name ?? trip.oneTimeTruckPlate ?? "A truck";
  const driver = trip.driver ? `${trip.driver.firstName} ${trip.driver.lastName}`.trim() : trip.oneTimeDriverName;
  const title = `${INCIDENT_WORD[input.type]} reported by the driver: ${truck}`;
  const body = `${driver ? `${driver} reported` : "The driver reported"} on ${lagos(at)}${location ? ` at ${location}` : ""}:\n${input.description}\n\nOpen the trip to the destination ${trip.destinationLocation?.name ?? trip.destination}, check the incident and record any litres lost or cost.`;
  try {
    if (deps.notify) await deps.notify(link.tenantId, title, body);
    else {
      const staff = await prisma.tenantUser.findMany({ where: { tenantId: link.tenantId, status: "ACTIVE", OR: [{ isOwner: true }, { fleetPermissions: { has: PERMISSIONS.TENANT_FLEET_TRANSPORTS_WRITE.key } }] }, select: { id: true } });
      await notifyInApp({ tenantId: link.tenantId, module: "FLEET", title, body, userIds: staff.map((s) => s.id), now });
    }
  } catch {
    /* best effort: the incident is saved */
  }
  return { incident, replay: false };
}

// ------------------------------------- FLT-011 / FLT-010 follow-ups: photos and expenses

export type DriverPhoto = { label: string; url: string };

/** Photo references on a driver request must be uploads made for this workspace (never another workspace's or an outside URL). */
function checkedPhotos(tenantId: string, photos: DriverPhoto[]): DriverPhoto[] {
  for (const p of photos) {
    const key = keyOfFileRef(p.url);
    if (!key || !keyIsFor(key, tenantId, "receipt")) throw new DomainError(400, "validation_error", "A photo did not upload properly. Take it again.");
  }
  return photos.map((p) => ({ label: p.label, url: p.url }));
}

/** A phone photo, shrunk on the phone to a JPEG of a few hundred KB; the cap leaves room for an uncompressed fallback. */
export const MAX_DRIVER_PHOTO_BYTES = 4 * 1024 * 1024;
export const DRIVER_PHOTO_PURPOSES = ["LOADING_TICKET", "SEAL", "POD", "RECEIPT", "OTHER"] as const;

export const DriverPhotoBody = z.object({
  purpose: z.enum(DRIVER_PHOTO_PURPOSES),
  dataUrl: z.string().max(Math.ceil((MAX_DRIVER_PHOTO_BYTES * 4) / 3) + 64).regex(/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/, "That isn't a photo."),
});
export type DriverPhotoInput = z.infer<typeof DriverPhotoBody>;

/**
 * Store a photo taken on the driver's phone (loading ticket, seals, delivery
 * note, a receipt) in the workspace's private bucket, and return the file
 * reference to attach to a check-in, proof of delivery or expense. The type
 * comes from the bytes. Staff open it through /api/tenant/files like any receipt.
 */
export async function storeDriverPhoto(link: OpenLink, input: DriverPhotoInput) {
  const trip = await prisma.transport.findFirst({ where: { id: link.transportId, tenantId: link.tenantId }, select: { status: true } });
  if (!trip) throw INVALID();
  if (trip.status === "CANCELLED") throw new DomainError(409, "invalid_transition", "This trip was cancelled.");
  if (!storageConfigured()) throw new DomainError(503, "storage_unconfigured", "Photos can't be saved right now. Tell dispatch instead.");
  const body = Buffer.from(input.dataUrl.slice(input.dataUrl.indexOf(",") + 1), "base64");
  if (!body.length) throw new DomainError(400, "invalid_file", "The photo is empty. Take it again.");
  if (body.length > MAX_DRIVER_PHOTO_BYTES) throw new DomainError(413, "file_too_large", "The photo is too big. Take it again.");
  const contentType = sniffReceiptType(body.subarray(0, 16));
  if (!contentType || !contentType.startsWith("image/")) throw new DomainError(400, "invalid_type", "That isn't a photo.");
  const { publicUrl, key } = await storeUpload({ tenantId: link.tenantId, kind: "receipt", contentType, body });
  return { url: publicUrl, key, bytes: body.length, contentType };
}

/** What the driver sees of their cash on this trip: totals and the lines they sent from the link. */
async function driverCashCard(link: OpenLink) {
  const [lines, settlement] = await Promise.all([
    prisma.tripCashLine.findMany({ where: { tenantId: link.tenantId, transportId: link.transportId }, orderBy: { occurredAt: "asc" }, select: { kind: true, category: true, amount: true, occurredAt: true, receiptRef: true, voidedAt: true, source: true } }),
    prisma.tripCashSettlement.findFirst({ where: { tenantId: link.tenantId, transportId: link.transportId }, select: { settledAt: true, status: true } }),
  ]);
  const totals = cashTotals(lines.map((l) => ({ kind: l.kind, amount: Number(l.amount), receiptRef: l.receiptRef, voidedAt: l.voidedAt })));
  return {
    advanced: totals.advanced,
    spent: totals.spent,
    balance: totals.balance,
    // Q12: a settlement waiting for a second person is not settled yet for the driver either.
    settled: settlement?.status === "SETTLED",
    mine: lines
      .filter((l) => l.source === "DRIVER_LINK" && l.kind === "EXPENSE")
      .map((l) => ({ category: l.category, amount: Number(l.amount), at: l.occurredAt.toISOString(), receipt: !!l.receiptRef, voided: !!l.voidedAt })),
  };
}

export const DriverExpenseBody = z.object({
  clientRef: zClientRef,
  at: zAt,
  category: z.enum(CASH_CATEGORIES),
  amount: z.coerce.number().positive().max(10_000_000),
  receiptRef: z.string().trim().max(300).nullish(),
  note: z.string().trim().max(500).nullish(),
});
export type DriverExpenseInput = z.infer<typeof DriverExpenseBody>;

/**
 * FLT-010 follow-up: the driver records what they spent on the trip (diesel,
 * tolls, police…) with a photo of the receipt, from the trip link. It is an
 * EXPENSE cash line like one staff enter, marked DRIVER_LINK, so staff see who
 * sent it and can void it. Allowed until the trip's cash is settled, also after
 * arrival (receipts often come in at the end). A resend records once.
 */
export async function recordDriverExpense(link: OpenLink, input: DriverExpenseInput, now = new Date()) {
  const existing = await prisma.tripCashLine.findUnique({ where: { transportId_clientRef: { transportId: link.transportId, clientRef: input.clientRef } }, select: { id: true } });
  if (existing) return { line: existing, replay: true };

  const trip = await prisma.transport.findFirst({ where: { id: link.transportId, tenantId: link.tenantId }, select: { id: true, status: true, cashSettlement: { select: { id: true } } } });
  if (!trip) throw INVALID();
  if (trip.status === "CANCELLED") throw new DomainError(409, "invalid_transition", "This trip was cancelled. Give your receipts to dispatch.");
  if (trip.cashSettlement) throw new DomainError(409, "trip_cash_settled", "Your cash on this trip is already settled. Give the receipt to dispatch.");
  const at = checkedTime(input.at, now);
  const receiptRef = input.receiptRef ? checkedPhotos(link.tenantId, [{ label: "Receipt", url: input.receiptRef }])[0].url : null;

  let line: { id: string };
  try {
    line = await prisma.tripCashLine.create({
      data: {
        tenantId: link.tenantId, transportId: link.transportId, kind: "EXPENSE", category: input.category, amount: new Prisma.Decimal(input.amount.toFixed(2)),
        occurredAt: at, receiptRef, note: input.note ?? null, recordedById: `driver-link:${link.linkId}`, source: "DRIVER_LINK", clientRef: input.clientRef,
      },
      select: { id: true },
    });
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
      const again = await prisma.tripCashLine.findUnique({ where: { transportId_clientRef: { transportId: link.transportId, clientRef: input.clientRef } }, select: { id: true } });
      if (again) return { line: again, replay: true };
    }
    throw e;
  }
  await postTripCashQuietly(link.tenantId, link.transportId);
  return { line, replay: false };
}
