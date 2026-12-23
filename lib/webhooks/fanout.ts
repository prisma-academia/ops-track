import { prisma } from "@/lib/db/client";
import type { OutboxEvent } from "@/lib/generated/prisma/client";
import { ALL_EVENTS, OUTBOX_TO_PUBLIC, WEBHOOK_API_VERSION, scopeOf, type PublicEventType } from "./catalogue";

/**
 * ARCH-014: outbox subscriber "webhooks-out". For an outbox event with a
 * public type, write one WebhookDelivery per active endpoint subscribed to it
 * (unique per endpoint + event, so a retried fan-out never doubles up). The
 * HTTP calls happen later in `deliver.ts`, each delivery with its own retries,
 * so a slow or broken receiver never holds up the event for anyone else.
 *
 * Payloads are thin: ids and the few facts a receiver needs to decide whether
 * to fetch more through /api/v1. Runs in platform context.
 */
type Data = Record<string, unknown>;

const dec = (v: { toString(): string } | null | undefined) => (v == null ? null : v.toString());
const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);

async function buildData(type: Exclude<PublicEventType, "webhook.test">, event: Pick<OutboxEvent, "aggregateId" | "tenantId" | "payload">): Promise<Data> {
  const p = (event.payload ?? {}) as Record<string, unknown>;
  switch (type) {
    case "station_day.opened":
    case "station_day.submitted":
    case "station_day.approved":
    case "station_day.returned":
    case "station_day.reopened":
    case "station_day.locked":
      return { stationDayId: event.aggregateId, stationId: p.stationId ?? null, businessDate: p.businessDate ?? null, version: typeof p.version === "number" ? p.version : 1 };
    case "client_fill.dispensed":
    case "client_fill.voided": {
      const fillId = String(p.orderId ?? event.aggregateId ?? "");
      const o = fillId
        ? await prisma.clientFuelOrder.findUnique({
            where: { id: fillId },
            select: { stationId: true, clientId: true, vehicleId: true, productType: true, liters: true, pricePerLiter: true, totalAmount: true, status: true, dispensedAt: true },
          })
        : null;
      if (!o) return { fillId };
      return {
        fillId,
        clientId: o.clientId,
        stationId: o.stationId,
        vehicleId: o.vehicleId,
        product: o.productType,
        litres: dec(o.liters),
        pricePerLitre: dec(o.pricePerLiter),
        totalAmount: dec(o.totalAmount),
        currency: "NGN",
        status: o.status,
        dispensedAt: iso(o.dispensedAt),
      };
    }
    case "expense.submitted": {
      const expenseId = String(p.expenseId ?? event.aggregateId ?? "");
      const e = expenseId
        ? await prisma.expense.findUnique({ where: { id: expenseId }, select: { stationId: true, category: true, amount: true, status: true, createdAt: true } })
        : null;
      if (!e) return { expenseId };
      return { expenseId, stationId: e.stationId, category: e.category, amount: dec(e.amount), currency: "NGN", status: e.status, createdAt: iso(e.createdAt) };
    }
    case "billing.notice": {
      const ctx = (p.ctx ?? {}) as Record<string, unknown>;
      // actionUrl is left out: it can carry a signed download link meant for the owner.
      return {
        tenantId: event.tenantId,
        kind: p.kind ?? null,
        planName: ctx.planName ?? null,
        amountKobo: ctx.amountKobo ?? null,
        invoiceNumber: ctx.invoiceNumber ?? null,
        date: ctx.date ?? null,
        daysLeft: ctx.daysLeft ?? null,
      };
    }
  }
}

export function webhookBody(input: { id: string; type: string; occurredAt: Date; tenantId: string | null; data: Data }): string {
  return JSON.stringify({ id: input.id, type: input.type, apiVersion: WEBHOOK_API_VERSION, createdAt: input.occurredAt.toISOString(), tenantId: input.tenantId, data: input.data });
}

export async function fanoutWebhooks(event: OutboxEvent): Promise<void> {
  const type = OUTBOX_TO_PUBLIC[event.type];
  if (!type) return;
  const scope = scopeOf(type);
  if (scope === "tenant" && !event.tenantId) return;
  const endpoints = await prisma.webhookEndpoint.findMany({
    where: {
      tenantId: scope === "tenant" ? event.tenantId : null,
      status: "ACTIVE",
      OR: [{ events: { has: type } }, { events: { has: ALL_EVENTS } }],
    },
    select: { id: true, tenantId: true },
  });
  if (!endpoints.length) return;
  const body = webhookBody({ id: event.id, type, occurredAt: event.occurredAt, tenantId: event.tenantId, data: await buildData(type, event) });
  await prisma.webhookDelivery.createMany({
    data: endpoints.map((e) => ({ tenantId: e.tenantId, endpointId: e.id, eventId: event.id, eventType: type, body })),
    skipDuplicates: true,
  });
}
