import { beforeEach, describe, expect, it, vi } from "vitest";

const actor = { kind: "tenant" as const, tenantId: "t-upload", userId: "u1", isOwner: false, permissions: new Set<string>() };
vi.mock("@/lib/api/csrf-guard", () => ({ requireCsrf: vi.fn(async () => undefined) }));
vi.mock("@/lib/auth/guards", async (orig) => ({
  ...(await orig<typeof import("@/lib/auth/guards")>()),
  requireTenantActor: vi.fn(async () => actor),
}));
vi.mock("@/lib/storage/store", async (orig) => ({
  ...(await orig<typeof import("@/lib/storage/store")>()),
  storageConfigured: () => true,
  storeUpload: vi.fn(async (i: { kind: string; contentType: string }) => ({ publicUrl: `https://files.example.com/${i.kind}.${i.contentType.split("/")[1]}`, key: `k/${i.kind}` })),
}));

import { POST } from "@/app/api/tenant/upload/direct/route";
import { storeUpload } from "@/lib/storage/store";
import { PERMISSIONS } from "@/lib/auth/permissions";

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]);
const PDF = new TextEncoder().encode("%PDF-1.7\n%âãÏÓ\n");
const HTML = new TextEncoder().encode("<html><script>alert(1)</script></html>");

function upload(bytes: Uint8Array, name: string, type: string, kind?: string) {
  const form = new FormData();
  form.append("file", new File([bytes as BlobPart], name, { type }));
  const q = kind ? `?kind=${kind}` : "";
  return POST(new Request(`http://acme.opstrack.test/api/tenant/upload/direct${q}`, { method: "POST", headers: { host: "acme.opstrack.test" }, body: form }));
}
const code = async (r: Response) => ((await r.json()) as { error?: { code: string } }).error?.code;

beforeEach(() => {
  actor.permissions = new Set();
  vi.mocked(storeUpload).mockClear();
});

describe("SEC-015 server-side uploads", () => {
  it("stores a receipt by its real type and returns url + key", async () => {
    const r = await upload(PDF, "receipt.png", "image/png"); // label lies; bytes say PDF
    expect(r.status).toBe(200);
    expect(((await r.json()) as { data: unknown }).data).toEqual({ publicUrl: "https://files.example.com/receipt.pdf", key: "k/receipt" });
    expect(vi.mocked(storeUpload).mock.calls[0][0]).toMatchObject({ kind: "receipt", contentType: "application/pdf", tenantId: "t-upload" });
  });

  it("refuses a file whose bytes are not an allowed type, whatever its name", async () => {
    const r = await upload(HTML, "photo.jpg", "image/jpeg");
    expect(r.status).toBe(400);
    expect(await code(r)).toBe("invalid_type");
    expect(storeUpload).not.toHaveBeenCalled();
  });

  it("logos: branding managers only, images only", async () => {
    expect((await upload(PNG, "logo.png", "image/png", "logo")).status).toBe(403);
    actor.permissions = new Set([PERMISSIONS.TENANT_FLEET_SETTINGS_WRITE.key]);
    const pdf = await upload(PDF, "logo.pdf", "application/pdf", "logo");
    expect(await code(pdf)).toBe("invalid_type");
    expect((await upload(PNG, "logo.png", "image/png", "logo")).status).toBe(200);
    expect((await upload(PNG, "x.png", "image/png", "exe")).status).toBe(400);
  });

  it("refuses a body over the limit before storing", async () => {
    actor.permissions = new Set([PERMISSIONS.TENANT_FLEET_SETTINGS_WRITE.key]);
    const big = new Uint8Array(3 * 1024 * 1024);
    big.set(PNG);
    // A real client declares the length; the route refuses before reading the body.
    const form = new FormData();
    form.append("file", new File([big as BlobPart], "big.png", { type: "image/png" }));
    const packed = new Response(form);
    const blob = await packed.blob();
    const r = await POST(
      new Request("http://acme.opstrack.test/api/tenant/upload/direct?kind=logo", {
        method: "POST",
        headers: { host: "acme.opstrack.test", "content-type": packed.headers.get("content-type")!, "content-length": String(blob.size) },
        body: blob,
      }),
    );
    expect(r.status).toBe(413);
    expect(storeUpload).not.toHaveBeenCalled();
  });
});
