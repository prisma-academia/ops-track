import { describe, expect, it } from "vitest";
import { Prisma } from "@/lib/generated/prisma/client";
import { prismaErrorResponse } from "@/lib/api/errors";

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
  });
});
