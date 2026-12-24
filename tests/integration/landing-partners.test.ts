import { describe, expect, it } from "vitest";
import { loadLandingPartnerLogos } from "@/lib/landing/partner-logos";
import { asPlatform, makeTenant, prisma } from "./helpers";

describe("PLAT-004 landing partner logos are opt-in", () => {
  it("lists only workspaces whose owner consented", async () => {
    const yes = await makeTenant("Consenting Fuels");
    const no = await makeTenant("Private Fuels");
    await asPlatform(() =>
      Promise.all([
        prisma.tenant.update({ where: { id: yes.id }, data: { status: "ACTIVE", settingsJson: { logoKey: "https://cdn.example.com/yes.png", showOnLanding: true } } }),
        prisma.tenant.update({ where: { id: no.id }, data: { status: "ACTIVE", settingsJson: { logoKey: "https://cdn.example.com/no.png" } } }),
      ]),
    );
    const logos = await asPlatform(() => loadLandingPartnerLogos());
    const names = logos.map((l) => l.name);
    expect(names).toContain("Consenting Fuels");
    expect(names).not.toContain("Private Fuels");
  });
});
