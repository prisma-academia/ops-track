import { describe, expect, it } from "vitest";
import { SMS_MAX_CHARS, SmsSendError, TermiiAdapter, parseSmsReceipts, smsAdapter, smsText, verifySmsWebhookToken } from "@/lib/comms/sms";

describe("NOT-004 SMS adapter", () => {
  it("is only configured with a provider, key and sender", () => {
    expect(smsAdapter({} as unknown as NodeJS.ProcessEnv)).toBeNull();
    expect(smsAdapter({ SMS_PROVIDER: "termii", TERMII_API_KEY: "k" } as unknown as NodeJS.ProcessEnv)).toBeNull();
    expect(smsAdapter({ SMS_PROVIDER: "Termii", TERMII_API_KEY: "k", TERMII_SENDER_ID: "OpsTrack" } as unknown as NodeJS.ProcessEnv)?.name).toBe("termii");
  });

  it("fits the text in three parts on a word boundary", () => {
    expect(smsText("Title", "Body")).toBe("Title: Body");
    const long = smsText("Title", "word ".repeat(200));
    expect(long.length).toBeLessThanOrEqual(SMS_MAX_CHARS);
    expect(long.endsWith("…")).toBe(true);
  });

  it("sends and keeps the provider id; a 4xx refusal is final", async () => {
    const ok = new TermiiAdapter("key", "OpsTrack", "https://sms.example.com", (async () => new Response(JSON.stringify({ message_id: 42 }), { status: 200 })) as typeof fetch);
    await expect(ok.sendText("2348030000000", "hi")).resolves.toEqual({ providerMessageId: "42" });
    const refused = new TermiiAdapter("key", "OpsTrack", "https://sms.example.com", (async () => new Response(JSON.stringify({ message: "bad number" }), { status: 400 })) as typeof fetch);
    const err = await refused.sendText("1", "hi").catch((e: unknown) => e);
    expect(err).toBeInstanceOf(SmsSendError);
    expect((err as SmsSendError).retryable).toBe(false);
  });

  it("reads only final delivery states", () => {
    const at = new Date("2026-12-23T10:00:00Z");
    expect(parseSmsReceipts([{ message_id: "a", status: "DELIVERED" }, { message_id: "b", status: "Message Failed" }, { message_id: "c", status: "Message Sent" }, { message_id: "d", status: "undelivered" }], at)).toEqual([
      { providerMessageId: "a", status: "DELIVERED", at },
      { providerMessageId: "b", status: "FAILED", at },
      { providerMessageId: "d", status: "FAILED", at },
    ]);
    expect(parseSmsReceipts("nope")).toEqual([]);
  });

  it("fails closed on the webhook token", () => {
    expect(verifySmsWebhookToken("x", undefined)).toBe(false);
    expect(verifySmsWebhookToken("short", "short")).toBe(false);
    expect(verifySmsWebhookToken("a-long-enough-token", "a-long-enough-token")).toBe(true);
    expect(verifySmsWebhookToken("a-long-enough-tokeX", "a-long-enough-token")).toBe(false);
  });
});
