import { describe, expect, it } from "vitest";
import { inBroadcastQuietHours, missingCampaignValues, parseBroadcastAudience, settledStatus, tallyStats, tenantMatches } from "@/lib/shared/broadcast";
import { EvolutionAdapter, WhatsAppSendError, parseEvolutionReceipts, toWhatsAppNumber, verifyWhatsAppWebhookToken } from "@/lib/comms/whatsapp";

const tenant = { tenantId: "t1", modules: ["STATION"], planCode: "growth", subscriptionStatus: "ACTIVE", region: "Kano" };

describe("CON-006 audience", () => {
  it("matches everyone when empty and needs every given filter", () => {
    expect(tenantMatches({}, tenant)).toBe(true);
    expect(tenantMatches({ planCodes: ["growth"], regions: ["kano "] }, tenant)).toBe(true);
    expect(tenantMatches({ planCodes: ["growth"], modules: ["FLEET"] }, tenant)).toBe(false);
    expect(tenantMatches({ regions: ["Lagos"] }, tenant)).toBe(false);
    expect(tenantMatches({ regions: ["Kano"] }, { ...tenant, region: null })).toBe(false);
  });

  it("a malformed audience reaches no one", () => {
    const a = parseBroadcastAudience({ planCodes: "growth" });
    expect(a.tenantIds).toEqual([]);
    expect(tenantMatches(a, tenant)).toBe(false);
  });

  it("asks for required values the sender does not fill", () => {
    const vars = [
      { name: "firstName", required: true, sample: "" },
      { name: "effectiveDate", required: true, sample: "" },
      { name: "note", required: false, sample: "" },
    ];
    expect(missingCampaignValues(vars, {})).toEqual(["effectiveDate"]);
    expect(missingCampaignValues(vars, { effectiveDate: "1 Feb" })).toEqual([]);
  });
});

describe("CON-006 quiet hours (Lagos, UTC+1)", () => {
  it("holds 21:00 to 07:00 local", () => {
    expect(inBroadcastQuietHours(new Date("2027-01-10T20:30:00Z"))).toBe(true); // 21:30 Lagos
    expect(inBroadcastQuietHours(new Date("2027-01-10T05:59:00Z"))).toBe(true); // 06:59 Lagos
    expect(inBroadcastQuietHours(new Date("2027-01-10T06:00:00Z"))).toBe(false); // 07:00 Lagos
    expect(inBroadcastQuietHours(new Date("2027-01-10T12:00:00Z"))).toBe(false);
  });
});

describe("CON-006 stats", () => {
  it("counts a funnel and settles honestly", () => {
    const { byChannel, total } = tallyStats(
      [
        { channel: "WHATSAPP", status: "READ", count: 2 },
        { channel: "WHATSAPP", status: "DELIVERED", count: 3 },
        { channel: "WHATSAPP", status: "SENT", count: 1 },
        { channel: "WHATSAPP", status: "FAILED", count: 1 },
        { channel: "IN_APP", status: "SENT", count: 10 },
        { channel: "EMAIL", status: "SKIPPED", count: 4 },
        { channel: "EMAIL", status: "PENDING", count: 2 },
      ],
      7,
    );
    expect(byChannel.WHATSAPP).toMatchObject({ total: 7, sent: 6, delivered: 5, read: 2, failed: 1 });
    expect(byChannel.IN_APP).toMatchObject({ sent: 10, delivered: 10, read: 7 });
    expect(byChannel.EMAIL).toMatchObject({ waiting: 2, skipped: 4 });
    expect(total.total).toBe(23);
    expect(settledStatus(total)).toBe("PARTIAL");
    expect(settledStatus({ ...total, failed: 0 })).toBe("SENT");
    expect(settledStatus({ ...total, sent: 0 })).toBe("FAILED");
    expect(settledStatus({ ...total, sent: 0, failed: 0, skipped: 4 })).toBe("FAILED");
  });
});

describe("CON-006 WhatsApp adapter", () => {
  it("normalises Nigerian numbers", () => {
    expect(toWhatsAppNumber("0803 000 0000")).toBe("2348030000000");
    expect(toWhatsAppNumber("+234 803 000 0000")).toBe("2348030000000");
    expect(toWhatsAppNumber("00447700900123")).toBe("447700900123");
    expect(toWhatsAppNumber("12345")).toBeNull();
    expect(toWhatsAppNumber(null)).toBeNull();
  });

  it("sends through Evolution and classifies refusals", async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const ok = (async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      return new Response(JSON.stringify({ key: { id: "MSG1" } }), { status: 201 });
    }) as unknown as typeof fetch;
    const adapter = new EvolutionAdapter("https://wa.example.com/", "k", "pilot", ok);
    await expect(adapter.sendText("2348030000000", "Hello")).resolves.toEqual({ providerMessageId: "MSG1" });
    expect(calls[0].url).toBe("https://wa.example.com/message/sendText/pilot");
    expect((calls[0].init.headers as Record<string, string>).apikey).toBe("k");

    const refused = new EvolutionAdapter("https://wa.example.com", "k", "pilot", (async () => new Response("{}", { status: 400 })) as unknown as typeof fetch);
    await expect(refused.sendText("2348030000000", "x")).rejects.toMatchObject({ retryable: false });
    const down = new EvolutionAdapter("https://wa.example.com", "k", "pilot", (async () => new Response("{}", { status: 503 })) as unknown as typeof fetch);
    const err = await down.sendText("2348030000000", "x").catch((e) => e);
    expect(err).toBeInstanceOf(WhatsAppSendError);
    expect(err.retryable).toBe(true);
  });

  it("reads receipts from v1 and v2 payloads", () => {
    const at = new Date("2027-01-10T12:00:00Z");
    expect(parseEvolutionReceipts({ event: "messages.update", data: { keyId: "A", status: "DELIVERY_ACK" } }, at)).toEqual([{ providerMessageId: "A", status: "DELIVERED", at }]);
    expect(parseEvolutionReceipts({ event: "MESSAGES_UPDATE", data: [{ key: { id: "B" }, update: { status: 4 } }] }, at)).toEqual([{ providerMessageId: "B", status: "READ", at }]);
    expect(parseEvolutionReceipts({ event: "messages.upsert", data: { keyId: "C", status: "READ" } }, at)).toEqual([]);
    expect(parseEvolutionReceipts("nope", at)).toEqual([]);
  });

  it("webhook token fails closed", () => {
    expect(verifyWhatsAppWebhookToken("x".repeat(20), undefined)).toBe(false);
    expect(verifyWhatsAppWebhookToken("x".repeat(20), "x".repeat(20))).toBe(true);
    expect(verifyWhatsAppWebhookToken("y".repeat(20), "x".repeat(20))).toBe(false);
    expect(verifyWhatsAppWebhookToken(null, "x".repeat(20))).toBe(false);
  });
});
