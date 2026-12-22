import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/email/send", () => ({ sendEmail: vi.fn(async () => undefined) }));
vi.mock("@/lib/notifications", () => ({ sendPushNotification: vi.fn(async () => undefined) }));

import { sendEmail } from "@/lib/email/send";
import { sendPushNotification } from "@/lib/notifications";
import { runWithContext } from "@/lib/db/tenant-context";
import { queueNotificationMessage } from "@/lib/notifications/dispatch";
import { drainOutbox } from "@/lib/outbox/relay";
import { outboxRegistry } from "@/lib/outbox/registry";
import { asPlatform, makeTenant, prisma, uniq } from "./helpers";

async function setup(emails: string[]) {
  const t = await makeTenant();
  const users = await asPlatform(() =>
    Promise.all(
      emails.map((e, i) =>
        prisma.tenantUser.create({
          data: { tenantId: t.id, email: e, passwordHash: "x", firstName: `U${i}`, activeModules: ["STATION"], expoPushTokens: [`ExponentPushToken[${uniq("p")}]`] },
        }),
      ),
    ),
  );
  const asTenant = <T>(fn: () => Promise<T>) => Promise.resolve(runWithContext({ mode: "tenant-admin", tenantId: t.id }, async () => await fn()));
  const draft = await asTenant(() =>
    prisma.notificationMessage.create({
      data: {
        tenantId: t.id,
        module: "STATION",
        title: "Price change",
        body: "PMS is now ₦950/L",
        channels: ["EMAIL", "IN_APP", "SMS"],
        audienceType: "ALL_MODULE_USERS",
        audienceIds: [],
        createdById: users[0].id,
      },
    }),
  );
  return { t, users, asTenant, draft };
}

const drainAt = (iso: string) => asPlatform(() => drainOutbox(outboxRegistry(), { now: () => new Date(iso), batch: 500 }));

describe("NOT-001 queued notifications", () => {
  it("queues in one transaction, refuses a second send, delivers after commit and settles SENT", async () => {
    vi.mocked(sendEmail).mockClear();
    const { asTenant, draft } = await setup([`a-${uniq("")}@x.ng`, `b-${uniq("")}@x.ng`]);
    const queued = await asTenant(() => queueNotificationMessage(draft));
    expect(queued.status).toBe("QUEUED");
    expect(sendEmail).not.toHaveBeenCalled(); // nothing sent inside the request
    await expect(asTenant(() => queueNotificationMessage(draft))).rejects.toMatchObject({ code: "already_sent" });

    const rows = await asPlatform(() => prisma.notificationDelivery.findMany({ where: { messageId: draft.id } }));
    expect(rows.filter((r) => r.channel === "EMAIL").every((r) => r.status === "PENDING")).toBe(true);
    expect(rows.filter((r) => r.channel === "IN_APP").every((r) => r.status === "SENT")).toBe(true);
    expect(rows.filter((r) => r.channel === "SMS").every((r) => r.status === "SKIPPED")).toBe(true);

    await drainAt(new Date().toISOString());
    expect(vi.mocked(sendEmail).mock.calls.filter(([m]) => m.subject === "Price change").length).toBe(2);
    expect(sendPushNotification).toHaveBeenCalled();
    const msg = await asPlatform(() => prisma.notificationMessage.findUniqueOrThrow({ where: { id: draft.id } }));
    expect(msg.status).toBe("SENT");
  });

  it("retries a failing recipient, then settles PARTIAL with the reason recorded", async () => {
    const bad = `bad-${uniq("")}@x.ng`;
    vi.mocked(sendEmail).mockReset();
    vi.mocked(sendEmail).mockImplementation(async (m: { to: string }) => {
      if (m.to === bad) throw new Error("mailbox unavailable");
    });
    const { asTenant, draft } = await setup([`ok-${uniq("")}@x.ng`, bad]);
    await asTenant(() => queueNotificationMessage(draft));
    // 5 attempts with outbox backoff (1, 2, 4, 8 min)
    const t0 = Date.now();
    for (const minutes of [0, 2, 5, 10, 20]) await drainAt(new Date(t0 + minutes * 60_000).toISOString());
    const msg = await asPlatform(() => prisma.notificationMessage.findUniqueOrThrow({ where: { id: draft.id } }));
    expect(msg.status).toBe("PARTIAL");
    const failed = await asPlatform(() => prisma.notificationDelivery.findFirstOrThrow({ where: { messageId: draft.id, status: "FAILED" } }));
    expect(failed).toMatchObject({ attempts: 5, error: "mailbox unavailable" });
    const okCalls = vi.mocked(sendEmail).mock.calls.filter(([m]) => m.to.startsWith("ok-")).length;
    expect(okCalls).toBe(1); // the healthy recipient is not re-mailed on retries
    vi.mocked(sendEmail).mockReset();
    vi.mocked(sendEmail).mockImplementation(async () => undefined);
  });
});

describe("NOT-003 preferences", () => {
  it("skips e-mail for a user who turned it off and holds announcement pushes in quiet hours", async () => {
    vi.mocked(sendEmail).mockClear();
    vi.mocked(sendPushNotification).mockClear();
    const { users, asTenant, draft } = await setup([`p-${uniq("")}@x.ng`, `q-${uniq("")}@x.ng`]);
    // User 1: no announcement e-mail, and quiet all day so announcement pushes wait.
    await asPlatform(() =>
      prisma.tenantUser.update({
        where: { id: users[1].id },
        data: { notificationPrefs: { announcements: { email: false, push: true }, alerts: { email: true, push: true }, quietHours: { start: "00:00", end: "23:59" } } },
      }),
    );
    await asTenant(() => queueNotificationMessage(draft));
    const rows = await asPlatform(() => prisma.notificationDelivery.findMany({ where: { messageId: draft.id, channel: "EMAIL" } }));
    expect(rows.find((r) => r.userId === users[1].id)).toMatchObject({ status: "SKIPPED", error: "Turned off by the recipient." });
    expect(rows.find((r) => r.userId === users[0].id)?.status).toBe("PENDING");
    expect(await asPlatform(() => prisma.notificationDelivery.count({ where: { messageId: draft.id, channel: "IN_APP", status: "SENT" } }))).toBe(2);

    await drainAt(new Date().toISOString());
    expect(vi.mocked(sendEmail).mock.calls.filter(([m]) => m.to === users[1].email)).toHaveLength(0);
    const pushed = vi.mocked(sendPushNotification).mock.calls.flatMap(([tokens]) => tokens as string[]);
    expect(pushed).toContain(users[0].expoPushTokens[0]);
    expect(pushed).not.toContain(users[1].expoPushTokens[0]);
  });
});
