import { termiiClient, type TermiiClient, type TermiiSenderId } from "./termii";
import { smsAdapter } from "./sms";

/**
 * NOT-004: what the console shows about the SMS provider (Termii): whether
 * a key is set, the sender id and OTP route in use, whether signed delivery
 * reports are set up, the account balance and the sender ids on the account.
 * Never the key itself.
 */
export type SmsProviderStatus = {
  provider: "termii";
  configured: boolean;
  sendingEnabled: boolean;
  senderId: string | null;
  otpChannel: "dnd" | "generic";
  webhookConfigured: boolean;
  balance: { amount: number; currency: string } | null;
  senderIds: TermiiSenderId[];
  error: string | null;
};

export async function smsProviderStatus(client: TermiiClient = termiiClient(), env: NodeJS.ProcessEnv = process.env): Promise<SmsProviderStatus> {
  const base: SmsProviderStatus = {
    provider: "termii",
    configured: client.configured,
    sendingEnabled: !!smsAdapter(env),
    senderId: client.senderId,
    otpChannel: client.otpChannel,
    webhookConfigured: (env.TERMII_WEBHOOK_SECRET ?? "").trim().length >= 16,
    balance: null,
    senderIds: [],
    error: null,
  };
  if (!client.configured) return base;
  const [balance, senders] = await Promise.allSettled([client.balance(), client.senderIds()]);
  return {
    ...base,
    balance: balance.status === "fulfilled" && balance.value ? { amount: balance.value.balance, currency: balance.value.currency } : null,
    senderIds: senders.status === "fulfilled" ? senders.value : [],
    error: balance.status === "rejected" ? (balance.reason instanceof Error ? balance.reason.message : "Termii did not answer.") : null,
  };
}
