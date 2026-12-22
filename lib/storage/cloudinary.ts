import crypto from "node:crypto";

/**
 * SEC-015: server-side Cloudinary upload. The browser never receives a
 * signature (the old one signed only a timestamp, so for its lifetime anyone
 * holding it could upload any file of any size to the account). The server
 * checks size and the file's bytes first, then signs folder + timestamp here.
 */
export function cloudinaryConfigured(): boolean {
  return Boolean(process.env.CLOUDINARY_CLOUD_NAME && process.env.CLOUDINARY_API_KEY && process.env.CLOUDINARY_API_SECRET);
}

export function cloudinarySignature(params: Record<string, string>, secret: string): string {
  const toSign = Object.keys(params)
    .sort()
    .map((k) => `${k}=${params[k]}`)
    .join("&");
  return crypto.createHash("sha1").update(toSign + secret).digest("hex");
}

export async function uploadToCloudinary(input: { body: Uint8Array; contentType: string; folder: string }): Promise<{ publicUrl: string; key: string }> {
  const cloud = process.env.CLOUDINARY_CLOUD_NAME!;
  const params = { folder: input.folder, timestamp: String(Math.floor(Date.now() / 1000)) };
  const form = new FormData();
  form.append("file", new Blob([new Uint8Array(input.body)], { type: input.contentType }));
  form.append("api_key", process.env.CLOUDINARY_API_KEY!);
  form.append("folder", params.folder);
  form.append("timestamp", params.timestamp);
  form.append("signature", cloudinarySignature(params, process.env.CLOUDINARY_API_SECRET!));
  const resource = input.contentType === "application/pdf" ? "auto" : "image";
  const res = await fetch(`https://api.cloudinary.com/v1_1/${encodeURIComponent(cloud)}/${resource}/upload`, { method: "POST", body: form });
  const json = (await res.json().catch(() => null)) as { secure_url?: string } | null;
  if (!res.ok || !json?.secure_url) throw new Error(`cloudinary_upload_failed:${res.status}`);
  return { publicUrl: json.secure_url, key: json.secure_url };
}
