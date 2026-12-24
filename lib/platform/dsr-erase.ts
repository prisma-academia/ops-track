import { randomBytes } from "node:crypto";
import { z } from "zod";
import { prisma } from "@/lib/db/client";
import { DomainError } from "@/lib/api/domain-error";
import { hashPassword } from "@/lib/auth/password";
import type { SessionUserType } from "@/lib/generated/prisma/enums";
import { findSubjectRecords } from "./dsr";
import { getComplianceSettings } from "./settings-compliance";

/**
 * Q4 (owner decision 2026-12-24, CON-012): carrying out a data subject
 * "delete my data" request. We anonymise, we do not delete rows:
 *
 *   blanked   names, e-mails and phones (plus a driver's licence number and
 *             address, a customer's contact person and address) on the
 *             person's staff, customer, driver, console staff and lead records
 *   kept      every financial, ledger and audit row (invoices, payments,
 *             journals, ActivityLog), which only point at the record by id
 *
 * The anonymised records are switched off (suspended / inactive), their
 * sessions and devices revoked and their sign-in secrets replaced, so nobody
 * can sign in as them again. E-mails become `erased-<id>@erased.invalid`
 * (unique, never deliverable). What was erased is written as an append-only
 * `erased` action on the request (counts only, no personal data).
 *
 * Refused: requests that are not open DELETE requests with a checked
 * identity (409 dsr_not_erasable / dsr_identity_unverified), and workspace
 * owners or console owners (409 dsr_erase_owner: hand over ownership first,
 * or close the workspace). Platform context.
 */

export const EraseDsrInput = z.strictObject({
  /** The request reference, typed to confirm (e.g. DSR-1A2B3C4D). */
  confirm: z.string().trim().min(1).max(40),
  note: z.string().trim().max(1000).optional(),
});

export const ERASED_LABEL = "Erased";
export const erasedEmail = (id: string) => `erased-${id.toLowerCase()}@erased.invalid`;

export type EraseCounts = { tenantUsers: number; clients: number; drivers: number; staff: number; leads: number };

/** What an erase changes and keeps; shown before staff confirm. */
export const ERASE_SUMMARY = {
  blanked: ["names", "e-mail addresses", "phone numbers", "driver licence numbers and addresses", "customer contact person and address"],
  kept: ["invoices, payments and receipts", "ledger journals", "fuel sales and stock records", "the audit log", "business name, RC number and TIN of customer companies"],
} as const;

/** What an erase changes and keeps under the console setting `dsrKeepsBuyerTaxIdentity` (Settings → Compliance). */
export function eraseSummary(keepsBuyerTaxIdentity: boolean): { blanked: string[]; kept: string[] } {
  if (keepsBuyerTaxIdentity) return { blanked: [...ERASE_SUMMARY.blanked], kept: [...ERASE_SUMMARY.kept] };
  return {
    blanked: [...ERASE_SUMMARY.blanked, "business name, RC number and TIN of customer companies"],
    kept: ERASE_SUMMARY.kept.filter((k) => !k.startsWith("business name")),
  };
}

export async function eraseDsrSubject(id: string, actorId: string, input: z.infer<typeof EraseDsrInput>, now = new Date()) {
  const r = await prisma.dataSubjectRequest.findFirst({ where: { id } });
  if (!r) throw new DomainError(404, "not_found", "Request not found.");
  if (input.confirm !== r.reference) throw new DomainError(400, "confirmation_mismatch", `Type ${r.reference} to confirm.`);
  if (r.type !== "DELETE") throw new DomainError(409, "dsr_not_erasable", "Only a deletion request can erase personal data.");
  if (r.status !== "IN_PROGRESS") throw new DomainError(409, "dsr_not_erasable", "Start work on the request before erasing; closed requests can't erase.");
  if (!r.identityVerifiedAt) throw new DomainError(409, "dsr_identity_unverified", "Check who the person is before you delete anything.");

  const found = await findSubjectRecords(r);
  const ids = {
    tenantUsers: found.tenantUsers.map((x) => x.id),
    clients: found.clients.map((x) => x.id),
    drivers: found.drivers.map((x) => x.id),
    staff: found.staff.map((x) => x.id),
    leads: found.leads.map((x) => x.id),
  };
  if (ids.staff.includes(actorId)) throw new DomainError(409, "dsr_erase_owner", "You can't erase your own console account.");

  // Q4: a customer company's business name, RC number and TIN stay (needed on invoices) unless the console setting says otherwise.
  const keepsBuyer = (await getComplianceSettings()).dsrKeepsBuyerTaxIdentity;
  const buyerFields = keepsBuyer ? {} : { companyName: null, rcNumber: null, tin: null };

  // One unusable password hash for every erased login (nobody knows the input).
  const deadHash = await hashPassword(randomBytes(32).toString("base64url"));
  const bannedReason = `Personal data erased (${r.reference})`;

  const counts = await prisma.$transaction(async (tx) => {
    const owners = ids.tenantUsers.length ? await tx.tenantUser.count({ where: { id: { in: ids.tenantUsers }, isOwner: true } }) : 0;
    const consoleOwners = ids.staff.length ? await tx.platformUser.count({ where: { id: { in: ids.staff }, isSuperAdmin: true } }) : 0;
    if (owners || consoleOwners) {
      throw new DomainError(409, "dsr_erase_owner", owners ? "This person owns a workspace. Hand ownership to someone else (or close the workspace) before erasing." : "This person is a console owner. Remove the owner role before erasing.");
    }

    for (const uid of ids.tenantUsers) {
      await tx.tenantUser.updateMany({
        where: { id: uid },
        data: { email: erasedEmail(uid), firstName: ERASED_LABEL, lastName: "person", otherName: null, phone: null, status: "SUSPENDED", bannedReason, passwordHash: deadHash, mustChangePassword: true, mfaSecretEnc: null, mfaEnabledAt: null, mfaRecoveryHashes: [], expoPushTokens: [] },
      });
    }
    for (const cid of ids.clients) {
      await tx.client.updateMany({
        where: { id: cid },
        data: { email: erasedEmail(cid), firstName: ERASED_LABEL, lastName: "customer", otherName: null, phone: null, contactPerson: null, address: null, status: "SUSPENDED", passwordHash: null, ...buyerFields },
      });
    }
    if (ids.drivers.length) {
      await tx.driver.updateMany({ where: { id: { in: ids.drivers } }, data: { firstName: ERASED_LABEL, lastName: "driver", phone: null, licenseNumber: null, address: null, isActive: false } });
    }
    for (const sid of ids.staff) {
      await tx.platformUser.updateMany({
        where: { id: sid },
        data: { email: erasedEmail(sid), firstName: ERASED_LABEL, lastName: "staff", otherName: null, phone: null, status: "SUSPENDED", permissions: [], passwordHash: deadHash, mustChangePassword: true, mfaSecretEnc: null, mfaEnabledAt: null, mfaRecoveryHashes: [] },
      });
    }
    for (const lid of ids.leads) {
      await tx.demoRequest.updateMany({ where: { id: lid }, data: { contactName: ERASED_LABEL, email: erasedEmail(lid), phone: null, message: null } });
    }

    // Nobody signs in as an erased person again.
    const logins: Array<[SessionUserType, string[]]> = [
      ["TENANT", ids.tenantUsers],
      ["CLIENT", ids.clients],
      ["PLATFORM", ids.staff],
    ];
    for (const [userType, userIds] of logins) {
      if (!userIds.length) continue;
      await tx.session.updateMany({ where: { userType, userId: { in: userIds }, revokedAt: null }, data: { revokedAt: now } });
      await tx.refreshToken.updateMany({ where: { revokedAt: null, device: { userType, userId: { in: userIds } } }, data: { revokedAt: now } });
      await tx.device.updateMany({ where: { userType, userId: { in: userIds } }, data: { revokedAt: now, pushToken: null, name: null } });
    }

    const c: EraseCounts = { tenantUsers: ids.tenantUsers.length, clients: ids.clients.length, drivers: ids.drivers.length, staff: ids.staff.length, leads: ids.leads.length };
    const summary = Object.entries(c)
      .filter(([, n]) => n)
      .map(([k, n]) => `${n} ${k.replace(/([A-Z])/g, " $1").toLowerCase()}`)
      .join(", ");
    await tx.dataSubjectRequestAction.create({
      data: {
        requestId: id,
        kind: "erased",
        note: `${summary ? `Anonymised ${summary}` : "No matching records left to anonymise"}. Financial, ledger and audit records kept.${input.note ? ` ${input.note}` : ""}`,
        actorId,
        createdAt: now,
      },
    });
    return c;
  });

  return { request: r, counts };
}
