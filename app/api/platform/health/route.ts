import { NextResponse } from "next/server";
import { PERMISSIONS } from "@/lib/auth/guards";
import { defineRoute } from "@/lib/api/define-route";
import { checkPrivateBucketHealth, checkS3Health } from "@/lib/storage/s3";
import { checkSmtpHealth } from "@/lib/email/transport";
import { checkRedisHealth } from "@/lib/auth/rate-limit";
import { checkDatabaseHealth, checkWhatsAppHealth, checkYusrHealth } from "@/lib/ops/health";
import { checkSmsHealth } from "@/lib/comms/sms";

/** System health for the console page: one boolean (or null: not set up here) per service, not the envelope. */
export const GET = defineRoute({
  // Restrict this endpoint to users who have platform activity read permission.
  auth: { kind: "platform", permission: PERMISSIONS.PLATFORM_ACTIVITY_READ.key },
  handler: async () => {
    const [dbResult, s3Result, smtpResult, redisResult, whatsappResult, yusrResult, smsResult] = await Promise.allSettled([
      checkDatabaseHealth(),
      // OPS-009: both buckets (public branding + private evidence) must answer.
      Promise.all([checkS3Health(), checkPrivateBucketHealth()]).then(([pub, priv]) => pub && priv),
      checkSmtpHealth(),
      checkRedisHealth(),
      // CON-011: outside services; null = not set up on this server.
      checkWhatsAppHealth(),
      checkYusrHealth(),
      // NOT-004 follow-up: the SMS provider.
      checkSmsHealth(),
    ]);

    const settled = <T,>(r: PromiseSettledResult<T>) => (r.status === "fulfilled" ? r.value : false);
    return NextResponse.json({
      database: settled(dbResult),
      s3: settled(s3Result), // Actually MinIO
      smtp: settled(smtpResult),
      redis: settled(redisResult),
      whatsapp: settled(whatsappResult),
      yusr: settled(yusrResult),
      sms: settled(smsResult),
    });
  },
});
