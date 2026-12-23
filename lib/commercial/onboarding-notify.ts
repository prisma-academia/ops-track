import { prisma } from "@/lib/db/client";
import { PERMISSIONS } from "@/lib/auth/permissions";
import { notifyInApp } from "@/lib/notifications/in-app";
import { sendEmail } from "@/lib/email/send";
import { notificationEmail } from "@/lib/email/templates";
import { emailBrandFromTenant } from "@/lib/email/branding";
import { formatMoney } from "@/lib/format";
import { urls } from "@/lib/hosts";
import { logger } from "@/lib/logger";

/**
 * COM-001 (L14): tell the right people when a client application moves.
 * Best-effort: the stage change is already committed, and the staff inbox
 * (lib/tasks/inbox.ts) and the client portal show the state either way.
 */

const clientName = (c: { companyName: string | null; firstName: string | null; email: string }) => c.companyName || c.firstName || c.email;

/** A client has submitted its documents: staff who can approve clients get an inbox notice and an e-mail. */
export async function notifyApplicationSubmitted(tenantId: string, clientId: string) {
  try {
    const [client, tenant, reviewers] = await Promise.all([
      prisma.client.findFirst({ where: { id: clientId, tenantId }, select: { companyName: true, firstName: true, email: true } }),
      prisma.tenant.findUnique({ where: { id: tenantId } }),
      prisma.tenantUser.findMany({
        where: { tenantId, status: "ACTIVE", OR: [{ isOwner: true }, { stationPermissions: { has: PERMISSIONS.TENANT_CLIENTS_WRITE.key } }] },
        select: { id: true, email: true, firstName: true },
      }),
    ]);
    if (!client || !tenant) return;
    const name = clientName(client);
    const title = `New client application: ${name}`;
    const body = `${name} has uploaded its KYC documents (CAC certificate, TIN, director's ID) and is waiting for approval.\nOpen Corporate Clients → Applications to check the documents and set prepaid or postpaid terms.`;
    await notifyInApp({ tenantId, module: "STATION", title, body, userIds: reviewers.map((r) => r.id) });
    const link = urls.tenant(tenant.slug, `/admin/station/clients/${clientId}`);
    await Promise.all(
      reviewers.map((r) =>
        sendEmail({
          to: r.email,
          subject: title,
          html: notificationEmail({ name: r.firstName, title, body: `${body}\n${link}`, moduleLabel: tenant.name, brand: emailBrandFromTenant(tenant) }),
        }).catch((err) => logger.warn({ err, tenantId, clientId }, "client_application_email_failed")),
      ),
    );
  } catch (err) {
    logger.warn({ err, tenantId, clientId }, "client_application_notice_failed");
  }
}

/** The tenant approved or declined the application: the client hears about it by e-mail. */
export async function notifyApplicationDecision(tenantId: string, clientId: string, decision: "approve" | "decline") {
  return notifyAccountChange(tenantId, clientId, decision);
}

export type AccountChange = "approve" | "decline" | "reopen" | "close" | "suspend" | "reactivate";

/** COM-001: the client hears by e-mail when its account is approved, declined, reopened, closed, suspended or reactivated. */
export async function notifyAccountChange(tenantId: string, clientId: string, decision: AccountChange) {
  try {
    const [client, tenant] = await Promise.all([
      prisma.client.findFirst({
        where: { id: clientId, tenantId },
        select: { companyName: true, firstName: true, email: true, billingModel: true, creditLimit: true, billingCycleDays: true, stageReason: true },
      }),
      prisma.tenant.findUnique({ where: { id: tenantId } }),
    ]);
    if (!client || !tenant) return;
    const portal = urls.tenant(tenant.slug, "/c/dashboard");
    const terms = client.billingModel === "POSTPAID"
      ? `Your terms: postpaid, credit limit ${formatMoney(Number(client.creditLimit))}, billed every ${client.billingCycleDays} days.`
      : "Your terms: prepaid. Pay money into your account before your drivers fuel.";
    const why = client.stageReason ? `Reason: ${client.stageReason}\n` : "";
    const { title, body } = {
      approve: { title: `Your account with ${tenant.name} is approved`, body: `${terms}\nAdd your vehicles and drivers in the client portal; your drivers can then fuel at the stations you are allowed to use.\n${portal}` },
      decline: { title: `Your application to ${tenant.name} was declined`, body: `${why}Contact ${tenant.name} if you think this is a mistake. They can reopen your application so you can send new documents.` },
      reopen: { title: `Your application to ${tenant.name} is open again`, body: `${why}Sign in to the client portal to check your KYC documents and submit them for review. Your drivers can fuel again once the account is approved.\n${portal}` },
      close: { title: `Your account with ${tenant.name} is closed`, body: `${why}Your drivers can no longer fuel on this account. Contact ${tenant.name} if you want to open it again.` },
      suspend: { title: `Your account with ${tenant.name} is suspended`, body: `${why}While it is suspended your drivers cannot fuel on the account and nobody can sign in to the client portal. Contact ${tenant.name} to sort it out.` },
      reactivate: { title: `Your account with ${tenant.name} is active again`, body: `Your drivers can fuel on the account again, and your team can sign in to the client portal.\n${portal}` },
    }[decision];
    await sendEmail({
      to: client.email,
      subject: title,
      html: notificationEmail({ name: clientName(client), title, body, moduleLabel: tenant.name, brand: emailBrandFromTenant(tenant) }),
    });
  } catch (err) {
    logger.warn({ err, tenantId, clientId }, "client_decision_email_failed");
  }
}
