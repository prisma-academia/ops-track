import { NextResponse } from "next/server";
import { requirePlatformActor, PERMISSIONS } from "@/lib/auth/guards";
import { prisma } from "@/lib/db/client";
import { checkPrivateBucketHealth, checkS3Health } from "@/lib/storage/s3";
import { checkSmtpHealth } from "@/lib/email/transport";
import { checkRedisHealth } from "@/lib/auth/rate-limit";
import { checkWhatsAppHealth, checkYusrHealth } from "@/lib/ops/health";

export async function GET() {
  try {
    // Restrict this endpoint to users who have platform activity read permission.
    await requirePlatformActor(PERMISSIONS.PLATFORM_ACTIVITY_READ.key);

    const [dbResult, s3Result, smtpResult, redisResult, whatsappResult, yusrResult] = await Promise.allSettled([
      prisma.tenant.findFirst({ select: { id: true } }).then(() => true).catch(() => false),
      // OPS-009: both buckets (public branding + private evidence) must answer.
      Promise.all([checkS3Health(), checkPrivateBucketHealth()]).then(([pub, priv]) => pub && priv),
      checkSmtpHealth(),
      checkRedisHealth(),
      // CON-011: outside services; null = not set up on this server.
      checkWhatsAppHealth(),
      checkYusrHealth(),
    ]);

    const dbHealth = dbResult.status === "fulfilled" ? dbResult.value : false;
    const s3Health = s3Result.status === "fulfilled" ? s3Result.value : false;
    const smtpHealth = smtpResult.status === "fulfilled" ? smtpResult.value : false;
    const redisHealth = redisResult.status === "fulfilled" ? redisResult.value : false;
    const whatsappHealth = whatsappResult.status === "fulfilled" ? whatsappResult.value : false;
    const yusrHealth = yusrResult.status === "fulfilled" ? yusrResult.value : false;

    return NextResponse.json({
      database: dbHealth,
      s3: s3Health, // Actually MinIO
      smtp: smtpHealth,
      redis: redisHealth,
      whatsapp: whatsappHealth,
      yusr: yusrHealth,
    });
  } catch (error: unknown) {
    const e = error as { status?: number; message?: string };
    if (e.status === 401 || e.status === 403 || e.status === 404) {
      return NextResponse.json({ error: e.message }, { status: e.status });
    }
    return NextResponse.json({ error: "Internal Server Error" }, { status: 500 });
  }
}
