import type { ClientAccountStage, ClientKycType } from "@/lib/generated/prisma/client";
import { prisma } from "@/lib/db/client";
import { DomainError } from "@/lib/api/domain-error";
import { defineMachine, recordTransition } from "@/lib/state/machine";
import { keyBelongsTo } from "@/lib/storage/s3";

/**
 * COM-001 (L14): client account onboarding. Self-signups start APPLIED, can
 * log in to upload KYC and submit it for review, but cannot fuel until the
 * tenant approves and sets their terms. Worker-safe (no next/*).
 */
export const REQUIRED_KYC: ClientKycType[] = ["CAC_CERTIFICATE", "TIN", "DIRECTOR_ID"];
export const KYC_LABEL: Record<ClientKycType, string> = { CAC_CERTIFICATE: "CAC certificate (RC number)", TIN: "Tax ID (TIN)", DIRECTOR_ID: "Director's ID", OTHER: "Other" };

export type AccountAction = "submit" | "approve" | "decline" | "reopen" | "close";
export const accountMachine = defineMachine<ClientAccountStage, AccountAction>("client-account", {
  submit: { from: ["APPLIED"], to: "UNDER_REVIEW", label: "Submit for review" },
  approve: { from: ["UNDER_REVIEW"], to: "ACTIVE", label: "Approve the account" },
  decline: { from: ["UNDER_REVIEW"], to: "DECLINED", label: "Decline the account" },
  reopen: { from: ["DECLINED", "CLOSED"], to: "APPLIED", label: "Reopen the application" },
  close: { from: ["ACTIVE"], to: "CLOSED", label: "Close the account" },
});

/**
 * COM-001 (L14): suspend or reactivate an approved account. The stage stays
 * ACTIVE; the login status flips, so the client and its members can't sign in
 * or fuel while suspended. Recorded as a state transition with a reason.
 */
export type SuspensionAction = "suspend" | "reactivate";
export async function setAccountSuspension(input: { tenantId: string; clientId: string; action: SuspensionAction; actorId: string; reason?: string }) {
  const c = await prisma.client.findFirst({ where: { id: input.clientId, tenantId: input.tenantId }, select: { id: true, accountStage: true, status: true } });
  if (!c) throw new DomainError(404, "not_found", "Client not found.");
  if (c.accountStage !== "ACTIVE") throw new DomainError(409, "invalid_transition", "Only an approved account can be suspended or reactivated.");
  const reason = input.reason?.trim() || null;
  const to = input.action === "suspend" ? "SUSPENDED" : "ACTIVE";
  if (input.action === "suspend" && c.status !== "ACTIVE") throw new DomainError(409, "invalid_transition", "This account is already suspended.");
  if (input.action === "reactivate" && c.status === "ACTIVE") throw new DomainError(409, "invalid_transition", "This account is already active.");
  if (input.action === "suspend" && !reason) throw new DomainError(400, "remark_required", "Say why the account is suspended; the client sees it.");
  return prisma.$transaction(async (tx) => {
    const row = await tx.client.update({ where: { id: c.id }, data: { status: to, stageReason: reason }, select: { id: true, accountStage: true, stageReason: true, billingModel: true, creditLimit: true, billingCycleDays: true, status: true } });
    await recordTransition(tx, { tenantId: input.tenantId, aggregateType: "ClientAccountStatus", aggregateId: c.id, action: input.action, fromState: c.status, toState: to, actorId: input.actorId, reason });
    return row;
  });
}

/** Client-list filters (COM-001): "applications" = being prepared or waiting for review. */
export const CLIENT_STAGE_FILTERS = ["applications", "review", "active", "declined", "closed"] as const;
export type ClientStageFilter = (typeof CLIENT_STAGE_FILTERS)[number];
export function clientStageFilter(raw: string | null | undefined): { in: ClientAccountStage[] } | ClientAccountStage | null {
  switch (raw) {
    case "applications": return { in: ["APPLIED", "UNDER_REVIEW"] };
    case "review": return "UNDER_REVIEW";
    case "active": return "ACTIVE";
    case "declined": return "DECLINED";
    case "closed": return "CLOSED";
    default: return null;
  }
}

export const missingKyc =(have: ClientKycType[]) => REQUIRED_KYC.filter((t) => !have.includes(t));

export type Terms = { billingModel: "PREPAID" | "POSTPAID"; creditLimit?: number; billingCycleDays?: number };

export async function actOnAccount(input: { tenantId: string; clientId: string; action: AccountAction; actorId: string; reason?: string; terms?: Terms; now?: Date }) {
  const now = input.now ?? new Date();
  const c = await prisma.client.findFirst({
    where: { id: input.clientId, tenantId: input.tenantId },
    select: { id: true, accountStage: true, outstandingDebt: true, depositBalance: true, kycDocuments: { select: { type: true } } },
  });
  if (!c) throw new DomainError(404, "not_found", "Client not found.");
  const to = accountMachine.next(c.accountStage, input.action);
  const reason = input.reason?.trim() || null;
  let data: Record<string, unknown> = { accountStage: to, stageReason: reason };

  if (input.action === "submit") {
    const missing = missingKyc(c.kycDocuments.map((d) => d.type));
    if (missing.length) throw new DomainError(400, "validation_error", `Upload these first: ${missing.map((m) => KYC_LABEL[m]).join(", ")}.`);
  } else if (input.action === "approve") {
    const t = input.terms;
    if (!t) throw new DomainError(400, "validation_error", "Set the account terms: prepaid or postpaid, and for postpaid the credit limit and billing cycle.");
    if (t.billingModel === "POSTPAID" && !(t.creditLimit && t.creditLimit > 0)) throw new DomainError(400, "validation_error", "A postpaid account needs a credit limit above zero.");
    data = {
      ...data,
      billingModel: t.billingModel,
      creditLimit: t.billingModel === "POSTPAID" ? t.creditLimit : 0,
      ...(t.billingModel === "POSTPAID" ? { billingCycleDays: t.billingCycleDays ?? 30 } : {}),
      status: "ACTIVE",
      reviewedById: input.actorId,
      reviewedAt: now,
    };
  } else if (input.action === "decline") {
    if (!reason) throw new DomainError(400, "remark_required", "Say why the application is declined; the client sees it.");
    data = { ...data, reviewedById: input.actorId, reviewedAt: now };
  } else if (input.action === "close") {
    if (!reason) throw new DomainError(400, "remark_required", "Say why the account is closed.");
    if (Number(c.outstandingDebt) > 0 || Number(c.depositBalance) > 0) {
      throw new DomainError(409, "invalid_transition", "Settle the balance first: collect what is owed and refund any deposit before closing.");
    }
    data = { ...data, status: "SUSPENDED" };
  }

  const updated = await prisma.$transaction(async (tx) => {
    const row = await tx.client.update({ where: { id: c.id }, data, select: { id: true, accountStage: true, stageReason: true, billingModel: true, creditLimit: true, billingCycleDays: true, status: true } });
    await recordTransition(tx, { tenantId: input.tenantId, aggregateType: "ClientAccount", aggregateId: c.id, action: input.action, fromState: c.accountStage, toState: to, actorId: input.actorId, reason });
    return row;
  });
  return updated;
}

export async function addKycDocument(input: { tenantId: string; clientId: string; type: ClientKycType; storageKey: string; number?: string }) {
  if (!keyBelongsTo(input.storageKey, input.tenantId, "kyc")) throw new DomainError(400, "validation_error", "Upload the document first.");
  const c = await prisma.client.findFirst({ where: { id: input.clientId, tenantId: input.tenantId }, select: { accountStage: true } });
  if (!c) throw new DomainError(404, "not_found", "Client not found.");
  if (c.accountStage !== "APPLIED") throw new DomainError(409, "invalid_transition", "Documents can be added while the application is being prepared.");
  return prisma.clientKycDocument.create({ data: { tenantId: input.tenantId, clientId: input.clientId, type: input.type, storageKey: input.storageKey, number: input.number?.trim() || null } });
}
