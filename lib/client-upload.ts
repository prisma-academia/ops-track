const CSRF_COOKIE = "mt-csrf";
const CSRF_HEADER = "x-csrf-token";

type ApiResponse<T> = { data: T | null; error: { code: string; message: string } | null };

function readCookie(name: string): string | null {
  if (typeof document === "undefined") return null;
  const match = document.cookie
    .split("; ")
    .find((c) => c.startsWith(`${name}=`));
  return match ? decodeURIComponent(match.slice(name.length + 1)) : null;
}

async function ensureCsrf(): Promise<string> {
  const existing = readCookie(CSRF_COOKIE);
  if (existing) return existing;
  const res = await fetch("/api/auth/csrf", { method: "GET", credentials: "include" });
  const body = (await res.json()) as { data?: { csrfToken: string } };
  return body.data?.csrfToken ?? readCookie(CSRF_COOKIE) ?? "";
}

export type ServerUpload = { ok: true; publicUrl: string; key: string } | { ok: false; message: string };

/**
 * SEC-015: send a file to the server, which checks its size and real type and
 * stores it. `url` is the ticket URL from a "start upload" endpoint, or
 * /api/tenant/upload/direct?kind=receipt|logo. Never throws.
 */
export async function uploadThroughServer(url: string, file: File): Promise<ServerUpload> {
  try {
    const token = await ensureCsrf();
    const formData = new FormData();
    formData.append("file", file, file.name);
    const res = await fetch(url, { method: "POST", credentials: "include", headers: { [CSRF_HEADER]: token }, body: formData });
    const body = (await res.json().catch(() => null)) as ApiResponse<{ publicUrl?: string; key?: string }> | null;
    // Private uploads (KYC, D-65) return only a key.
    if (!res.ok || !body || body.error || !(body.data?.publicUrl || body.data?.key)) {
      return { ok: false, message: body?.error?.message ?? "Upload failed. Try again." };
    }
    return { ok: true, publicUrl: body.data.publicUrl ?? "", key: body.data.key ?? body.data.publicUrl ?? "" };
  } catch {
    return { ok: false, message: "Upload failed. Check your connection and try again." };
  }
}

/** Station screens: upload a receipt photo or PDF; returns its URL or throws with a readable message. */
export async function uploadClientFile(file: File): Promise<string> {
  const up = await uploadThroughServer("/api/tenant/upload/direct?kind=receipt", file);
  if (!up.ok) throw new Error(up.message);
  return up.publicUrl;
}
