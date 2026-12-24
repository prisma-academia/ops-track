import { NextResponse } from "next/server";
import { headers } from "next/headers";
import { readSessionToken, revokeSession, getSession } from "@/lib/auth/session";
import { sessionCookieNames, type SessionKind } from "@/lib/auth/session-token";
import { enterContext } from "@/lib/db/tenant-context";
import { unregisterPushToken } from "@/lib/notifications/push-tokens";
import { resolveHost } from "@/lib/auth/context";
import { isProd } from "@/lib/env";
import { handleError } from "@/lib/api/errors";
import { requireCsrf } from "@/lib/api/csrf-guard";

export async function POST(request: Request) {
  try {
    await requireCsrf(request);
    const h = await headers();
    const ctx = resolveHost(h.get("host"));
    const logoutCtx = h.get("x-logout-context");
    const isAdmin = logoutCtx === "tenant-admin";

    let kind: SessionKind;
    if (ctx.mode === "platform") {
      const token = await readSessionToken("PLATFORM");
      if (token) await revokeSession(token);
      kind = "PLATFORM";
    } else if (isAdmin) {
      const token = await readSessionToken("TENANT");
      // NOT-002: the mobile app sends its Expo token so this device stops
      // receiving pushes for the account that is logging out.
      const pushToken = h.get("x-expo-push-token");
      if (token && pushToken) {
        const session = await getSession(token);
        if (session?.userType === "TENANT" && session.tenantId) {
          enterContext({ mode: "tenant-admin", tenantId: session.tenantId });
          await unregisterPushToken(session.userId, pushToken).catch(() => undefined);
        }
      }
      if (token) await revokeSession(token);
      kind = "TENANT";
    } else {
      const token = await readSessionToken("CLIENT");
      if (token) await revokeSession(token);
      kind = "CLIENT";
    }

    const res = NextResponse.json({ data: { ok: true }, error: null }, { status: 200 });
    // Clear the cookie under every name it may have (SEC-012 rename).
    for (const name of sessionCookieNames(kind)) {
      res.cookies.set({
        name,
        value: "",
        httpOnly: true,
        sameSite: "lax",
        secure: isProd,
        path: "/",
        expires: new Date(0),
        maxAge: 0,
      });
    }
    return res;
  } catch (e) {
    return handleError(e, request);
  }
}
