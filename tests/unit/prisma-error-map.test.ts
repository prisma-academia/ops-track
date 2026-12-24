import { describe, expect, it } from "vitest";
import { Prisma } from "@/lib/generated/prisma/client";
import { knownErrorResponse, prismaErrorResponse } from "@/lib/api/errors";
import { statusForCode } from "@/lib/api/error-catalogue";
import { InvalidTransitionError } from "@/lib/billing/lifecycle";
import { MoneyParseError } from "@/lib/shared/money";
import { TemplateRenderError } from "@/lib/shared/message-template";

const known = (code: string) => new Prisma.PrismaClientKnownRequestError("x", { code, clientVersion: "7" });

describe("ARCH-002 Prisma error mapping", () => {
  it("maps unique/not-found/fk/serialization", () => {
    expect(prismaErrorResponse(known("P2002"))?.status).toBe(409);
    expect(prismaErrorResponse(known("P2025"))?.status).toBe(404);
    expect(prismaErrorResponse(known("P2003"))?.code).toBe("in_use");
    expect(prismaErrorResponse(known("P2034"))?.code).toBe("retry");
  });
  it("leaves everything else to the 500 path", () => {
    expect(prismaErrorResponse(known("P1001"))).toBeNull();
    expect(prismaErrorResponse(new Error("x"))).toBeNull();
    expect(knownErrorResponse(new Error("x"))).toBeNull();
  });
  it("maps the typed library errors to 4xx", () => {
    expect(knownErrorResponse(new InvalidTransitionError("CANCELLED", "OWNER_CANCEL"))?.status).toBe(409);
    expect(knownErrorResponse(new MoneyParseError("bad"))?.code).toBe("invalid_amount");
    expect(knownErrorResponse(new TemplateRenderError("missing_variable", "name"))?.status).toBe(400);
  });
  it("uses the catalogue status for every mapped code", () => {
    const all = [known("P2002"), known("P2025"), known("P2003"), known("P2034"), new InvalidTransitionError("CANCELLED", "OWNER_CANCEL"), new MoneyParseError("bad"), new TemplateRenderError("unknown_variable", "x")];
    for (const e of all) {
      const m = knownErrorResponse(e)!;
      expect(statusForCode(m.code)).toBe(m.status);
    }
  });
});
