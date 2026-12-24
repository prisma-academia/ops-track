"use client";

import * as React from "react";
import { Camera, Loader2, RotateCcw, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { CAPTURE_QUALITY, fitWithin, formatBytes, jpegName } from "@/lib/ui/image";

/**
 * UX-002 CameraCapture (11 §5.2 "Evidence"): opens the back camera on phones
 * (`capture="environment"`), falls back to the file picker on desktops, and
 * shrinks the photo to 1,600 px JPEG before it is handed to the form. If the
 * browser can't decode the image (some HEIC files), the original is passed on
 * unchanged and the server's checks decide.
 */
async function compress(file: File): Promise<File> {
  if (typeof createImageBitmap !== "function") return file;
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  } catch {
    return file;
  }
  const { width, height } = fitWithin(bitmap.width, bitmap.height);
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    bitmap.close();
    return file;
  }
  ctx.drawImage(bitmap, 0, 0, width, height);
  bitmap.close();
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", CAPTURE_QUALITY));
  if (!blob || blob.size >= file.size) return file;
  return new File([blob], jpegName(file.name), { type: "image/jpeg", lastModified: Date.now() });
}

export function CameraCapture({
  label,
  hint,
  value,
  onChange,
  disabled,
  required,
  className,
}: {
  /** What to photograph ("Pump 3 totaliser"). */
  label: string;
  hint?: string;
  value: File | null;
  onChange: (file: File | null) => void;
  disabled?: boolean;
  required?: boolean;
  className?: string;
}) {
  const inputRef = React.useRef<HTMLInputElement>(null);
  const [busy, setBusy] = React.useState(false);
  const hintId = React.useId();
  const preview = React.useMemo(() => (value ? URL.createObjectURL(value) : null), [value]);
  React.useEffect(() => () => {
    if (preview) URL.revokeObjectURL(preview);
  }, [preview]);

  async function onPick(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setBusy(true);
    try {
      onChange(await compress(file));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className={cn("grid gap-2", className)}>
      <span className="text-sm font-medium">
        {label}
        {required ? <span className="ml-1 text-xs font-normal text-muted-foreground">(required)</span> : null}
      </span>
      <input
        ref={inputRef}
        type="file"
        accept="image/*"
        capture="environment"
        className="sr-only"
        tabIndex={-1}
        aria-hidden="true"
        onChange={onPick}
        disabled={disabled}
      />
      {value && preview ? (
        <div className="flex items-center gap-3 rounded-lg border p-2">
          {/* eslint-disable-next-line @next/next/no-img-element -- a local blob preview, not an optimisable asset */}
          <img src={preview} alt={`Photo: ${label}`} className="size-20 rounded-md object-cover" />
          <div className="min-w-0 flex-1 text-sm">
            <p className="truncate font-medium">{value.name}</p>
            <p className="text-xs text-muted-foreground">{formatBytes(value.size)}</p>
          </div>
          <Button type="button" variant="outline" size="sm" onClick={() => inputRef.current?.click()} disabled={disabled || busy}>
            <RotateCcw className="size-4" aria-hidden="true" />
            Retake
          </Button>
          <Button type="button" variant="ghost" size="icon" onClick={() => onChange(null)} disabled={disabled || busy} aria-label={`Remove photo: ${label}`}>
            <X className="size-4" aria-hidden="true" />
          </Button>
        </div>
      ) : (
        <Button
          type="button"
          variant="outline"
          className="min-h-12 justify-start gap-2"
          onClick={() => inputRef.current?.click()}
          disabled={disabled || busy}
          aria-describedby={hint ? hintId : undefined}
        >
          {busy ? <Loader2 className="size-5 animate-spin" aria-hidden="true" /> : <Camera className="size-5" aria-hidden="true" />}
          {busy ? "Preparing photo…" : `Take photo: ${label}`}
        </Button>
      )}
      {hint ? (
        <p id={hintId} className="text-xs text-muted-foreground">
          {hint}
        </p>
      ) : null}
    </div>
  );
}
