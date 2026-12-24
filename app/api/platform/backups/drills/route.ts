import { PERMISSIONS } from "@/lib/auth/guards";
import { audit } from "@/lib/auth/audit";
import { defineRoute } from "@/lib/api/define-route";
import { RestoreDrillInput, recordRestoreDrill } from "@/lib/ops/backups";

/** OPS-008: record a restore drill (backup restored into a scratch DB and checked); RTO is computed from the times. */
export const POST = defineRoute({
  auth: { kind: "platform", permission: PERMISSIONS.PLATFORM_SETTINGS_WRITE.key },
  body: RestoreDrillInput,
  status: 201,
  handler: async ({ actor, body, meta }) => {
    const drill = await recordRestoreDrill(body, actor.userId);
    await audit({
      actorType: "PLATFORM_USER",
      actorId: actor.userId,
      tenantId: null,
      action: "backup.restore_drill.record",
      targetType: "RestoreDrill",
      targetId: drill.id,
      after: { environment: drill.environment, rtoMinutes: drill.rtoMinutes, passed: drill.passed },
      ip: meta.ip,
      userAgent: meta.userAgent,
    });
    return { drill };
  },
});
