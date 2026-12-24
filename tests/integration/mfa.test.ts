import { describe, expect, it } from "vitest";
import { checkMfa, confirmMfaSetup, disableMfa, requireStepUp, startMfaSetup, STEP_UP_MS } from "@/lib/auth/mfa";
import { base32Decode, hotp, stepAt } from "@/lib/auth/totp";
import { asPlatform, prisma, uniq } from "./helpers";

const codeAt = (secret: string, t: Date) => hotp(base32Decode(secret), stepAt(t));

describe("ID-005 platform MFA", () => {
  it("enrols, signs in once per code, uses recovery codes once, and gates step-up", async () => {
    const user = await asPlatform(() => prisma.platformUser.create({ data: { email: `${uniq("m")}@example.com`, passwordHash: "x" } }));
    const sessionId = uniq("h:");
    await asPlatform(() =>
      prisma.session.create({ data: { id: sessionId, userId: user.id, userType: "PLATFORM", expiresAt: new Date(Date.now() + 3_600_000) } }),
    );

    // No MFA yet: step-up passes.
    await asPlatform(() => requireStepUp(user.id, { mfaAt: null }));

    const { secret, uri, qrDataUrl } = await asPlatform(() => startMfaSetup(user.id));
    expect(uri).toContain(`secret=${secret}`);
    expect(qrDataUrl.startsWith("data:image/png;base64,")).toBe(true);
    // The seed is stored sealed and is not returned by default reads.
    const plain = await asPlatform(() => prisma.platformUser.findUniqueOrThrow({ where: { id: user.id } }));
    expect((plain as Record<string, unknown>).mfaSecretEnc).toBeUndefined();

    const t0 = new Date("2026-12-22T10:00:00Z");
    await expect(asPlatform(() => confirmMfaSetup(user.id, "000000", sessionId, t0))).rejects.toMatchObject({ code: "mfa_invalid" });
    const { recoveryCodes } = await asPlatform(() => confirmMfaSetup(user.id, codeAt(secret, t0), sessionId, t0));
    expect(recoveryCodes).toHaveLength(10);
    expect((await asPlatform(() => prisma.session.findUniqueOrThrow({ where: { id: sessionId } }))).mfaAt).toEqual(t0);

    // The enrolment code cannot be reused; the next step's code works once.
    expect(await asPlatform(() => checkMfa(user.id, { code: codeAt(secret, t0) }, t0))).toBeNull();
    const t1 = new Date(t0.getTime() + 60_000);
    expect(await asPlatform(() => checkMfa(user.id, { code: codeAt(secret, t1) }, t1))).toBe("totp");
    expect(await asPlatform(() => checkMfa(user.id, { code: codeAt(secret, t1) }, t1))).toBeNull();

    // Recovery codes: any formatting, single use.
    const rc = recoveryCodes[0];
    expect(await asPlatform(() => checkMfa(user.id, { recoveryCode: rc.toUpperCase().replace("-", " ") }))).toBe("recovery");
    expect(await asPlatform(() => checkMfa(user.id, { recoveryCode: rc }))).toBeNull();

    // Step-up: fresh within 10 minutes, stale after.
    await asPlatform(() => requireStepUp(user.id, { mfaAt: t1 }, new Date(t1.getTime() + STEP_UP_MS)));
    await expect(asPlatform(() => requireStepUp(user.id, { mfaAt: t1 }, new Date(t1.getTime() + STEP_UP_MS + 1)))).rejects.toMatchObject({
      code: "step_up_required",
    });
    await expect(asPlatform(() => requireStepUp(user.id, { mfaAt: null }))).rejects.toMatchObject({ code: "step_up_required" });

    await expect(asPlatform(() => startMfaSetup(user.id))).rejects.toMatchObject({ code: "mfa_already_enabled" });
    await asPlatform(() => disableMfa(user.id));
    await asPlatform(() => requireStepUp(user.id, { mfaAt: null }));
    await asPlatform(() => prisma.session.deleteMany({ where: { userId: user.id } }));
  });
});
