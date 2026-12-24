import { describe, expect, it } from "vitest";
import { keyBelongsTo } from "@/lib/storage/s3";

describe("D-65 object key ownership", () => {
  const k = "tenants/acme-fuels-t1/kyc/0123456789abcdef.pdf";
  it("accepts a key issued for this tenant and kind", () => expect(keyBelongsTo(k, "t1", "kyc")).toBe(true));
  it("refuses another tenant, another kind, traversal and links", () => {
    expect(keyBelongsTo(k, "t2", "kyc")).toBe(false);
    expect(keyBelongsTo(k.replace("-t1/", "-xt1/"), "xt1", "kyc")).toBe(true);
    expect(keyBelongsTo(k, "1", "kyc")).toBe(false);
    expect(keyBelongsTo(k, "t1", "logo")).toBe(false);
    expect(keyBelongsTo("tenants/acme-fuels-t1/kyc/../../x/0123456789abcdef.pdf", "t1", "kyc")).toBe(false);
    expect(keyBelongsTo("https://cdn.example.com/tenants/acme-fuels-t1/kyc/0123456789abcdef.pdf", "t1", "kyc")).toBe(false);
  });
});
