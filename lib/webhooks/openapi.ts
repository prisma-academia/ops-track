import { PUBLIC_EVENTS, TEST_EVENT, WEBHOOK_API_VERSION, type WebhookScope } from "./catalogue";
import { SIGNATURE_HEADER } from "./signing";

/**
 * ARCH-014 follow-up: the OpenAPI 3.1 `webhooks` section, so partners see each
 * event's body next to the API they call back into. Pure; kept in step with
 * the payload builders in `fanout.ts` by hand (thin payloads: ids and a few
 * facts). Only events of the given scope are listed: /api/v1 is the
 * workspace API, so console events stay out of it.
 */
type Schema = Record<string, unknown>;

const str = (description?: string): Schema => ({ type: ["string", "null"], ...(description ? { description } : {}) });
const decimal = (description: string): Schema => ({ type: ["string", "null"], description: `${description} (decimal as a string)` });

const STATION_DAY: Schema = {
  type: "object",
  required: ["stationDayId"],
  properties: {
    stationDayId: { type: "string" },
    stationId: str(),
    businessDate: str("YYYY-MM-DD in the workspace's time zone"),
    version: { type: "integer", description: "Day version (a reopened day counts up)" },
  },
};

const CLIENT_FILL: Schema = {
  type: "object",
  required: ["fillId"],
  properties: {
    fillId: { type: "string" },
    clientId: str(),
    stationId: str(),
    vehicleId: str(),
    product: str("PMS, AGO, DPK …"),
    litres: decimal("Litres dispensed"),
    pricePerLitre: decimal("Pump price per litre"),
    totalAmount: decimal("Amount"),
    currency: { type: "string", enum: ["NGN"] },
    status: str(),
    dispensedAt: str("ISO 8601"),
  },
};

const EXPENSE: Schema = {
  type: "object",
  required: ["expenseId"],
  properties: {
    expenseId: { type: "string" },
    stationId: str(),
    category: str(),
    amount: decimal("Amount"),
    currency: { type: "string", enum: ["NGN"] },
    status: str(),
    createdAt: str("ISO 8601"),
  },
};

const BILLING: Schema = {
  type: "object",
  properties: {
    tenantId: str(),
    kind: str("Notice kind (invoice issued, reminder, payment received …)"),
    planName: str(),
    amountKobo: { type: ["integer", "null"] },
    invoiceNumber: str(),
    date: str(),
    daysLeft: { type: ["integer", "null"] },
  },
};

const TEST: Schema = { type: "object", properties: { message: { type: "string" } } };

function dataSchema(type: string): Schema {
  if (type.startsWith("station_day.")) return STATION_DAY;
  if (type.startsWith("client_fill.")) return CLIENT_FILL;
  if (type === "expense.submitted") return EXPENSE;
  if (type === "billing.notice") return BILLING;
  return TEST;
}

function envelope(type: string): Schema {
  return {
    type: "object",
    required: ["id", "type", "apiVersion", "createdAt", "data"],
    properties: {
      id: { type: "string", description: "Event id: the same on every retry and replay, so use it to drop duplicates" },
      type: { type: "string", const: type },
      apiVersion: { type: "string", const: WEBHOOK_API_VERSION },
      createdAt: { type: "string", format: "date-time" },
      tenantId: { type: ["string", "null"] },
      data: dataSchema(type),
    },
  };
}

const HEADERS = {
  [SIGNATURE_HEADER]: { description: "t=<unix seconds>,v1=<hex HMAC-SHA256 of `t.body` with the endpoint secret>. During a secret rotation two v1 values are sent; accept either.", schema: { type: "string" } },
  "OpsTrack-Event-Id": { description: "Same as the body's id", schema: { type: "string" } },
  "OpsTrack-Event-Type": { schema: { type: "string" } },
  "OpsTrack-Delivery-Id": { schema: { type: "string" } },
  "OpsTrack-Delivery-Attempt": { description: "1 on the first try, counting up on retries and replays", schema: { type: "string" } },
};

export function webhooksOpenApi(scope: WebhookScope = "tenant"): Record<string, unknown> {
  const events: Array<{ type: string; label: string }> = [...PUBLIC_EVENTS.filter((e) => e.scope === scope), { type: TEST_EVENT, label: "Test ping sent by hand from the Webhooks screen" }];
  return Object.fromEntries(
    events.map((e) => [
      e.type,
      {
        post: {
          summary: e.label,
          description:
            "Sent as a POST with a JSON body to every active endpoint subscribed to this event. Answer with any 2xx within 10 seconds. Other answers are retried after 1 min, 5 min, 30 min, 2 h, 6 h, 12 h and 24 h; 410 Gone disables the endpoint. Check the signature and reject timestamps older than 5 minutes.",
          tags: ["Webhooks"],
          parameters: Object.entries(HEADERS).map(([name, h]) => ({ name, in: "header", required: true, ...h })),
          requestBody: { required: true, content: { "application/json": { schema: envelope(e.type) } } },
          responses: { "2XX": { description: "Received" }, "410": { description: "Gone: OpsTrack disables the endpoint" } },
        },
      },
    ]),
  );
}
