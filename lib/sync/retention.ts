import { prisma } from "@/lib/db/client";

/**
 * ARCH-009: how long offline sync rows are kept. A finished command is kept
 * 30 days, so a device that resends within that time gets the stored result.
 * The change log is kept 14 days; a device whose cursor is older than that is
 * told to pull a fresh snapshot (cursor_expired). Platform context.
 */
export const SYNC_COMMAND_DAYS = 30;
export const SYNC_CHANGE_DAYS = 14;

/** The highest change id purged so far (ids are global and follow commit order). */
const WATERMARK_KEY = "sync.changes.purgedThrough";

type SettingsReader = { platformSetting: { findUnique: (args: { where: { key: string } }) => PromiseLike<{ value: unknown } | null> } };

export async function purgedThrough(db: SettingsReader = prisma): Promise<bigint> {
  try {
    const row = await db.platformSetting.findUnique({ where: { key: WATERMARK_KEY } });
    const v = (row?.value as { id?: unknown } | null)?.id;
    return typeof v === "string" && /^\d{1,19}$/.test(v) ? BigInt(v) : BigInt(0);
  } catch {
    return BigInt(0);
  }
}

const DAY = 86_400_000;

export async function purgeSyncRows(now = new Date()) {
  const commands = await prisma.syncCommand.deleteMany({
    where: { status: { not: "PROCESSING" }, completedAt: { lt: new Date(now.getTime() - SYNC_COMMAND_DAYS * DAY) } },
  });
  // Delete by id up to the newest old row, so the watermark is exact.
  const edge = await prisma.syncChange.aggregate({ where: { createdAt: { lt: new Date(now.getTime() - SYNC_CHANGE_DAYS * DAY) } }, _max: { id: true } });
  let changes = 0;
  const maxId = edge._max.id;
  if (maxId !== null && maxId !== undefined) {
    const current = await purgedThrough();
    const through = maxId > current ? maxId : current;
    // Watermark first: a device asking between the two steps is sent for a snapshot, never given a gap.
    await prisma.platformSetting.upsert({
      where: { key: WATERMARK_KEY },
      create: { key: WATERMARK_KEY, value: { id: String(through) } },
      update: { value: { id: String(through) } },
    });
    changes = (await prisma.syncChange.deleteMany({ where: { id: { lte: through } } })).count;
  }
  return { syncCommands: commands.count, syncChanges: changes };
}
