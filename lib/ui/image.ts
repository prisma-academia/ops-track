/**
 * UX-002 CameraCapture: photo sizing before upload. Phone cameras take 4,000 px
 * images of 4-8 MB; evidence (pump totalisers, dips, waybills) reads fine at
 * 1,600 px as JPEG, around 300 KB, which matters on forecourt data plans.
 */
export const CAPTURE_MAX_SIDE = 1600;
export const CAPTURE_QUALITY = 0.8;

/** Scale (w, h) down to fit `max` on the long side; never up. */
export function fitWithin(width: number, height: number, max = CAPTURE_MAX_SIDE): { width: number; height: number } {
  if (width <= 0 || height <= 0) return { width: 0, height: 0 };
  const scale = Math.min(1, max / Math.max(width, height));
  return { width: Math.round(width * scale), height: Math.round(height * scale) };
}

/** "pump-3.heic" → "pump-3.jpg" (the compressed file is always JPEG). */
export function jpegName(name: string): string {
  const base = name.replace(/\.[^./\\]+$/, "") || "photo";
  return `${base}.jpg`;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
