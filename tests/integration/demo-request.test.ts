import { afterEach, describe, expect, it, vi } from "vitest";
import { POST } from "@/app/api/demo/route";
import { asPlatform, prisma, uniq } from "./helpers";

let ipSeq = 0;
function demo(body: Record<string, unknown>) {
  return new Request("https://opstrack.test/api/demo", {
    method: "POST",
    headers: { "content-type": "application/json", "x-forwarded-for": `198.51.100.${++ipSeq}` },
    body: JSON.stringify({ companyName: "Acme Fuels", contactName: "Ada", interestedIn: ["STATION"], ...body }),
  });
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("PLAT-002 demo request", () => {
  it("keeps the station and truck counts the form asks for", async () => {
    const email = `${uniq("lead")}@example.com`;
    const res = await POST(demo({ email, stationCount: 4, truckCount: 12 }));
    expect(res.status).toBe(201);
    const row = await asPlatform(() => prisma.demoRequest.findFirst({ where: { email } }));
    expect(row).toMatchObject({ stationCount: 4, truckCount: 12 });
  });

  it("requires a passing captcha once Turnstile is configured", async () => {
    vi.stubEnv("TURNSTILE_SECRET_KEY", "test-secret");
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ success: false, "error-codes": ["invalid-input-response"] })));
    const email = `${uniq("bot")}@example.com`;

    const missing = await POST(demo({ email }));
    expect(missing.status).toBe(400);
    const bad = await POST(demo({ email, captchaToken: "x" }));
    expect(bad.status).toBe(400);
    expect(await asPlatform(() => prisma.demoRequest.count({ where: { email } }))).toBe(0);
  });
});
