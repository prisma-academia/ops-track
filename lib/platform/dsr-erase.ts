import { randomBytes } from "node:crypto";
import { z } from "zod";
import { prisma } from "@/lib/db/client";
import { DomainError } from "@/lib/api/domain-error";
import { hashPassword } from "@/lib/auth/password";
import type { SessionUserType } from "@/lib/generated/prisma/enums";
import { partyMatchKey, phoneKey } from "@/lib/parties/dedupe";
import { findSubjectRecords } from "./dsr";
import { removeStoredFiles, type StoredFile } from "./dsr-files";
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
 * Q4 follow-up: the erase also covers customer team members (ClientMember),
 * customer drivers (ClientDriver), transporter portal members
 * (TransporterMember) and party contacts (Party): names, e-mails and phones
 * blanked, ids and every financial link kept. A person party (kind PERSON) is
 * blanked whole; an organisation party keeps its legal name, RC number and
 * TIN and loses only the contact fields that matched the person. Stored files
 * of the person (customer KYC documents, customer driver ID card and photos,
 * pump photos of that driver, fleet driver licence scans) are deleted through
 * the storage layer after the database change commits; the rows keep their
 * id and type, the file link and document number are cleared.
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

export type EraseCounts = {
  tenantUsers: number;
  clients: number;
  drivers: number;
  staff: number;
  leads: number;
  clientMembers: number;
  clientDrivers: number;
  transporterMembers: number;
  parties: number;
  filesRemoved: number;
  filesFailed: number;
};

/** What an erase changes and keeps; shown before staff confirm. */
export const ERASE_SUMMARY = {
  blanked: ["names", "e-mail addresses", "phone numbers", "driver licence numbers and addresses", "customer contact person and address", "customer team members, customer drivers and transporter portal members", "party contacts (a person party whole; a company keeps its legal name, RC and TIN)"],
  deletedFiles: ["customer KYC documents", "customer driver ID card and photos (also on their fills)", "fleet driver licence and other document scans"],
  kept: ["invoices, payments and receipts", "ledger journals", "fuel sales and stock records", "the audit log", "business name, RC number and TIN of customer companies", "record ids and every financial link"],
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
    clientMembers: found.clientMembers.map((x) => x.id),
    clientDrivers: found.clientDrivers.map((x) => x.id),
    transporterMembers: found.transporterMembers.map((x) => x.id),
    parties: found.parties.map((x) => x.id),
  };
  const subjectEmail = r.subjectEmail?.toLowerCase() ?? null;
  const subjectPhoneKey = phoneKey(r.subjectPhone);
  if (ids.staff.includes(actorId)) throw new DomainError(409, "dsr_erase_owner", "You can't erase your own console account.");

  // Q4: a customer company's business name, RC number and TIN stay (needed on invoices) unless the console setting says otherwise.
  const keepsBuyer = (await getComplianceSettings()).dsrKeepsBuyerTaxIdentity;
  const buyerFields = keepsBuyer ? {} : { companyName: null, rcNumber: null, tin: null };

  // One unusable password hash for every erased login (nobody knows the input).
  const deadHash = await hashPassword(randomBytes(32).toString("base64url"));
  const bannedReason = `Personal data erased (${r.reference})`;

  const files: StoredFile[] = [];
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

    // Q4 follow-up: customer team members, customer drivers, transporter members, party contacts.
    for (const mid of ids.clientMembers) {
      await tx.clientMember.updateMany({
        where: { id: mid },
        data: { email: erasedEmail(mid), fullName: `${ERASED_LABEL} person`, status: "DISABLED", passwordHash: null, inviteTokenHash: null, inviteExpiresAt: null, lockedUntil: null },
      });
    }
    if (ids.clientDrivers.length) {
      const drivers = await tx.clientDriver.findMany({ where: { id: { in: ids.clientDrivers } }, select: { tenantId: true, idCardPhotoUrl: true, driverPhotoUrl: true } });
      for (const d of drivers) for (const ref of [d.idCardPhotoUrl, d.driverPhotoUrl]) if (ref) files.push({ tenantId: d.tenantId, ref });
      const fills = await tx.clientFuelOrder.findMany({ where: { driverId: { in: ids.clientDrivers }, driverPhotoUrl: { not: null } }, select: { tenantId: true, driverPhotoUrl: true } });
      for (const f of fills) if (f.driverPhotoUrl) files.push({ tenantId: f.tenantId, ref: f.driverPhotoUrl });
      await tx.clientDriver.updateMany({
        where: { id: { in: ids.clientDrivers } },
        data: { fullName: `${ERASED_LABEL} driver`, phone: "", licenseNumber: null, idCardPhotoUrl: null, driverPhotoUrl: null, pinCodeHash: null, authSecretEnc: null, lastCodeStep: null, isActive: false },
      });
      await tx.clientFuelOrder.updateMany({ where: { driverId: { in: ids.clientDrivers }, driverPhotoUrl: { not: null } }, data: { driverPhotoUrl: null } });
    }
    for (const tid of ids.transporterMembers) {
      await tx.transporterMember.updateMany({
        where: { id: tid },
        data: { email: erasedEmail(tid), fullName: `${ERASED_LABEL} person`, phone: null, status: "DISABLED", passwordHash: null, inviteTokenHash: null, inviteExpiresAt: null, lockedUntil: null },
      });
    }
    if (ids.parties.length) {
      const parties = await tx.party.findMany({ where: { id: { in: ids.parties } }, select: { id: true, kind: true, email: true, phoneKey: true, contactPhone: true } });
      for (const party of parties) {
        if (party.kind === "PERSON") {
          const label = `${ERASED_LABEL} person`;
          await tx.party.updateMany({
            where: { id: party.id },
            data: { legalName: label, tradingName: null, matchKey: partyMatchKey(`${label} ${party.id}`), email: null, phone: null, phoneKey: null, address: null, contactPerson: null, contactPhone: null },
          });
          continue;
        }
        // An organisation keeps its legal identity; only the matching contact fields go.
        const ownEmail = !!subjectEmail && party.email?.toLowerCase() === subjectEmail;
        const ownPhone = !!subjectPhoneKey && party.phoneKey === subjectPhoneKey;
        const contact = !!subjectPhoneKey && phoneKey(party.contactPhone) === subjectPhoneKey;
        await tx.party.updateMany({
          where: { id: party.id },
          data: {
            ...(ownEmail ? { email: null } : {}),
            ...(ownPhone ? { phone: null, phoneKey: null } : {}),
            ...(contact || ownEmail || ownPhone ? { contactPerson: null, contactPhone: null } : {}),
          },
        });
      }
    }
    // Stored files: customer KYC documents and fleet driver document scans (links and numbers cleared here, objects deleted after commit).
    if (ids.clients.length) {
      const kyc = await tx.clientKycDocument.findMany({ where: { clientId: { in: ids.clients } }, select: { tenantId: true, storageKey: true, url: true } });
      for (const k of kyc) for (const ref of [k.storageKey, k.url]) if (ref) files.push({ tenantId: k.tenantId, ref });
      await tx.clientKycDocument.updateMany({ where: { clientId: { in: ids.clients } }, data: { storageKey: null, url: null, number: null } });
      await tx.client.updateMany({ where: { id: { in: ids.clients } }, data: { profileJson: {} } });
    }
    if (ids.drivers.length) {
      const docs = await tx.complianceDocument.findMany({ where: { driverId: { in: ids.drivers }, fileUrl: { not: null } }, select: { tenantId: true, fileUrl: true } });
      for (const d of docs) if (d.fileUrl) files.push({ tenantId: d.tenantId, ref: d.fileUrl });
      await tx.complianceDocument.updateMany({ where: { driverId: { in: ids.drivers } }, data: { fileUrl: null, number: null } });
    }

    // Nobody signs in as an erased person again.
    const logins: Array<[SessionUserType, string[]]> = [
      ["TENANT", ids.tenantUsers],
      ["CLIENT", ids.clients],
      ["PLATFORM", ids.staff],
      // Customer team members sign in as CLIENT, transporter members as TRANSPORTER (their own ids).
      ["CLIENT", ids.clientMembers],
      ["TRANSPORTER", ids.transporterMembers],
    ];
    for (const [userType, userIds] of logins) {
      if (!userIds.length) continue;
      await tx.session.updateMany({ where: { userType, userId: { in: userIds }, revokedAt: null }, data: { revokedAt: now } });
      await tx.refreshToken.updateMany({ where: { revokedAt: null, device: { userType, userId: { in: userIds } } }, data: { revokedAt: now } });
      await tx.device.updateMany({ where: { userType, userId: { in: userIds } }, data: { revokedAt: now, pushToken: null, name: null } });
    }

    const c = {
      tenantUsers: ids.tenantUsers.length,
      clients: ids.clients.length,
      drivers: ids.drivers.length,
      staff: ids.staff.length,
      leads: ids.leads.length,
      clientMembers: ids.clientMembers.length,
      clientDrivers: ids.clientDrivers.length,
      transporterMembers: ids.transporterMembers.length,
      parties: ids.parties.length,
    };
    const summary = Object.entries(c)
      .filter(([, n]) => n)
      .map(([k, n]) => `${n} ${k.replace(/([A-Z])/g, " $1").toLowerCase()}`)
      .join(", ");
    await tx.dataSubjectRequestAction.create({
      data: {
        requestId: id,
        kind: "erased",
        note: `${summary ? `Anonymised ${summary}` : "No matching records left to anonymise"}. Financial, ledger and audit records kept.${files.length ? ` ${files.length} stored file(s) to remove.` : ""}${input.note ? ` ${input.note}` : ""}`,
        actorId,
        createdAt: now,
      },
    });
    return c;
  });

  // Files go after the commit: a storage error never undoes the anonymisation.
  const removal = await removeStoredFiles(files);
  if (files.length) {
    const note = removal.storageOff
      ? `${files.length} stored file(s) not removed: object storage is not configured. Remove them from the bucket by hand.`
      : `${removal.removed} stored file(s) removed${removal.skipped ? `, ${removal.skipped} skipped (not this workspace's storage)` : ""}${removal.failed.length ? `; ${removal.failed.length} could not be removed: ${removal.failed.slice(0, 10).join(", ")}` : ""}.`;
    await prisma.dataSubjectRequestAction.create({ data: { requestId: id, kind: "files_removed", note, actorId, createdAt: new Date() } }).catch(() => undefined);
  }
  const c: EraseCounts = { ...counts, filesRemoved: removal.removed, filesFailed: removal.storageOff ? removal.skipped : removal.failed.length };

  return { request: r, counts: c };
}
