"use client";

import { useEffect, useRef, useState } from "react";
import { QrCode, X } from "lucide-react";
import { Button } from "@/components/ui/button";

/** The browser's built-in QR reader (Chrome/Edge on Android and desktop; not yet in Safari/Firefox). */
type Detector = { detect(source: HTMLVideoElement): Promise<Array<{ rawValue: string }>> };
type DetectorCtor = new (opts: { formats: string[] }) => Detector;
const detectorCtor = (): DetectorCtor | null =>
  typeof window !== "undefined" && "BarcodeDetector" in window ? ((window as unknown as { BarcodeDetector: DetectorCtor }).BarcodeDetector) : null;

/**
 * COM-002 (W5 step 1): read the driver's rotating QR with the device camera
 * and hand back the 6-digit code. Where the browser has no QR reader the
 * button explains that the code can be typed instead.
 */
export function QrScanButton({ onCode }: { onCode: (code: string) => void }) {
  const [open, setOpen] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const videoRef = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    const Ctor = detectorCtor();
    if (!open || message || !Ctor) return;
    let stream: MediaStream | null = null;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let stopped = false;
    const stop = () => {
      stopped = true;
      if (timer) clearTimeout(timer);
      stream?.getTracks().forEach((t) => t.stop());
    };
    (async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" } });
      } catch {
        setMessage("The camera is blocked or not available. Allow camera access, or type the code.");
        return;
      }
      if (stopped || !videoRef.current) return stop();
      videoRef.current.srcObject = stream;
      await videoRef.current.play().catch(() => undefined);
      const detector = new Ctor({ formats: ["qr_code"] });
      const tick = async () => {
        if (stopped || !videoRef.current) return;
        try {
          const found = await detector.detect(videoRef.current);
          const code = found.map((f) => f.rawValue.replace(/\D/g, "")).find((v) => /^\d{6}$/.test(v));
          if (code) {
            onCode(code);
            setOpen(false);
            return;
          }
        } catch {
          // A frame that can't be read yet: try the next one.
        }
        timer = setTimeout(tick, 250);
      };
      void tick();
    })();
    return stop;
  }, [open, message, onCode]);

  return (
    <>
      <Button type="button" variant="outline" onClick={() => {
          const supported = !!detectorCtor() && !!navigator.mediaDevices?.getUserMedia;
          setMessage(supported ? null : "This browser can't read QR codes. Type the 6 digits shown under the driver's QR instead.");
          setOpen(true);
        }} className="gap-1.5 shrink-0">
        <QrCode className="size-4" />
        Scan QR
      </Button>
      {open ? (
        <div role="dialog" aria-modal="true" aria-label="Scan the driver's QR code" className="fixed inset-0 z-50 flex items-center justify-center bg-background/80 p-4 backdrop-blur-sm">
          <div className="w-full max-w-sm space-y-3 rounded-xl border bg-card p-4 shadow-xl">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold">Scan the driver&apos;s QR</h3>
              <Button type="button" size="icon" variant="ghost" aria-label="Close" onClick={() => setOpen(false)}>
                <X className="size-4" />
              </Button>
            </div>
            {message ? (
              <p role="status" className="text-sm text-muted-foreground">{message}</p>
            ) : (
              <>
                <video ref={videoRef} muted playsInline className="aspect-square w-full rounded-lg bg-black object-cover" />
                <p className="text-xs text-muted-foreground">Hold the driver&apos;s phone in the frame. The code changes every 30 seconds and works once.</p>
              </>
            )}
          </div>
        </div>
      ) : null}
    </>
  );
}
