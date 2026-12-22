import { describe, expect, it } from "vitest";
import { cloudinarySignature } from "@/lib/storage/cloudinary";

describe("SEC-015 Cloudinary signing", () => {
  it("signs sorted params joined with & plus the secret (Cloudinary's documented example)", () => {
    // https://cloudinary.com/documentation/authentication_signatures: eager, public_id, timestamp with secret "abcd".
    expect(
      cloudinarySignature({ timestamp: "1315060510", public_id: "sample_image", eager: "w_400,h_300,c_pad|w_260,h_200,c_crop" }, "abcd"),
    ).toBe("bfd09f95f331f558cbd1320e67aa8d488770583e");
  });
});
