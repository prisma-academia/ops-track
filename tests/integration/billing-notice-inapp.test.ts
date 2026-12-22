import { describe, expect, it, vi } from "vitest";

const sent: string[] = [];
vi.mock("@/lib/email/send", () => ({
  sendEmail: vi.fn(async ({ to }: { to: string }) => {
    sent.push(to);
  }),
}));

import { deliverBillingNotice } from "@/lib/billing/comms";
import { asPlatform, makeTenant, prisma, uniq } from "./helpers";

describe("BIL-013 billing notices reach the in-app inbox", () => {
  it("e-mails and posts one system notice per owner, once per event", async () => {
    const t = await makeTenant();
    const owner = await asPlatform(() =>
      prisma.tenantUser.create({ data: { tenantId: t.id, email: `${uniq("o")}@example.com`, passwordHash: "x", firstName: "Ada", isOwner: true } }),
    );
    // Non-owners do not get billing notices.
    await asPlatform(() => prisma.tenantUser.create({ data: { tenantId: t.id, email: `${uniq("s")}@example.com`, passwordHash: "x", firstName: "Sam" } }));

    const event = { id: uniq("evt"), tenantId: t.id, payload: { kind: "trial_reminder", ctx: { daysLeft: 3, date: "2027-01-15T00:00:00Z" } } };
    await asPlatform(() => deliverBillingNotice(event));
    await asPlatform(() => deliverBillingNotice(event)); // outbox retry

    const inbox = await asPlatform(() =>
      prisma.notificationDelivery.findMany({ where: { tenantId: t.id, channel: "IN_APP" }, include: { message: true } }),
    );
    expect(inbox).toHaveLength(1);
    expect(inbox[0]).toMatchObject({ userId: owner.id, status: "SENT" });
    expect(inbox[0].message).toMatchObject({ createdById: null, title: "3 days left in your trial" });
    expect(sent.filter((to) => to === owner.email)).toHaveLength(1);
  });
});
