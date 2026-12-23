"use client";

import * as React from "react";
import { ChevronLeft, ChevronRight, Columns2, Minus, Plus, RotateCw, Scan, TextSearch } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";

/**
 * UX-002 EvidenceViewer (11 §5.2 "Evidence"): look properly at a photo of a
 * totaliser, dip stick, seal or waybill before approving. Zoom (buttons,
 * + / - keys, wheel), rotate (R), pan by dragging or scrolling, step through
 * several photos (arrow keys), and put two side by side (before/after, e.g.
 * opening and closing reading). Every control is a labelled button.
 */
export type EvidenceImage = {
  src: string;
  label: string;
  caption?: string;
  /**
   * UX-002 OCR overlays: what a reader (OCR or a person) found on the photo,
   * as boxes in fractions of the image (0 to 1 from the top left). Shown on
   * the photo with "Show readings", and always listed as text under it.
   */
  regions?: EvidenceRegion[];
};

export type EvidenceRegion = {
  x: number;
  y: number;
  w: number;
  h: number;
  /** What the box is ("Closing totaliser"). */
  label: string;
  /** What was read there ("1 204 556.4"). */
  value?: string;
  /** 0 to 1; below LOW_CONFIDENCE the box is marked for a closer look. */
  confidence?: number;
};

export const LOW_CONFIDENCE = 0.8;
const clamp01 = (n: number) => Math.min(1, Math.max(0, Number.isFinite(n) ? n : 0));

const ZOOMS = [0.5, 0.75, 1, 1.5, 2, 3, 4] as const;

export function EvidenceViewer({
  images,
  open,
  onOpenChange,
  startIndex = 0,
  title = "Evidence",
}: {
  images: EvidenceImage[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
  startIndex?: number;
  title?: string;
}) {
  const [index, setIndex] = React.useState(startIndex);
  const [zoomStep, setZoomStep] = React.useState(2);
  const [rotation, setRotation] = React.useState(0);
  const [compare, setCompare] = React.useState(false);
  const [showRegions, setShowRegions] = React.useState(true);
  const [openedAt, setOpenedAt] = React.useState<{ open: boolean; start: number }>({ open, start: startIndex });

  // Reopening (or opening on another photo) starts fresh.
  if (openedAt.open !== open || openedAt.start !== startIndex) {
    setOpenedAt({ open, start: startIndex });
    if (open) {
      setIndex(startIndex);
      setZoomStep(2);
      setRotation(0);
      setCompare(false);
    }
  }

  const count = images.length;
  const current = images[Math.min(index, count - 1)];
  const other = count > 1 ? images[(index + 1) % count] : null;
  const zoom = ZOOMS[zoomStep];
  const hasRegions = images.some((i) => (i.regions?.length ?? 0) > 0);

  const step = (d: number) => {
    setIndex((i) => (i + d + count) % count);
    setRotation(0);
  };
  const zoomBy = (d: number) => setZoomStep((z) => Math.min(ZOOMS.length - 1, Math.max(0, z + d)));
  const reset = () => {
    setZoomStep(2);
    setRotation(0);
  };

  function onKeyDown(e: React.KeyboardEvent) {
    if (e.target instanceof HTMLButtonElement && (e.key === " " || e.key === "Enter")) return;
    if (e.key === "ArrowRight" && count > 1) step(1);
    else if (e.key === "ArrowLeft" && count > 1) step(-1);
    else if (e.key === "+" || e.key === "=") zoomBy(1);
    else if (e.key === "-") zoomBy(-1);
    else if (e.key.toLowerCase() === "r") setRotation((r) => (r + 90) % 360);
    else if (e.key === "0") reset();
    else return;
    e.preventDefault();
  }

  if (!current) return null;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex h-[92vh] max-w-[min(96vw,1200px)] flex-col gap-3 p-4 sm:max-w-[min(96vw,1200px)]" onKeyDown={onKeyDown}>
        <DialogHeader className="pr-8">
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>
            {compare && other ? `${current.label} and ${other.label}, side by side` : current.label}
            {count > 1 ? ` (${index + 1} of ${count})` : ""}. Arrow keys change photo, + and − zoom, R rotates.
          </DialogDescription>
        </DialogHeader>

        <div role="toolbar" aria-label="Photo controls" className="flex flex-wrap items-center gap-1">
          <Button type="button" variant="outline" size="icon" onClick={() => zoomBy(-1)} disabled={zoomStep === 0} aria-label="Zoom out">
            <Minus className="size-4" aria-hidden="true" />
          </Button>
          <span className="w-14 text-center text-sm tabular-nums" aria-live="polite">
            {Math.round(zoom * 100)}%
          </span>
          <Button type="button" variant="outline" size="icon" onClick={() => zoomBy(1)} disabled={zoomStep === ZOOMS.length - 1} aria-label="Zoom in">
            <Plus className="size-4" aria-hidden="true" />
          </Button>
          <Button type="button" variant="outline" size="icon" onClick={() => setRotation((r) => (r + 90) % 360)} aria-label="Rotate 90 degrees">
            <RotateCw className="size-4" aria-hidden="true" />
          </Button>
          <Button type="button" variant="outline" size="sm" onClick={reset}>
            <Scan className="size-4" aria-hidden="true" />
            Fit
          </Button>
          {hasRegions ? (
            <Button type="button" variant={showRegions ? "default" : "outline"} size="sm" onClick={() => setShowRegions((s) => !s)} aria-pressed={showRegions}>
              <TextSearch className="size-4" aria-hidden="true" />
              Show readings
            </Button>
          ) : null}
          {count > 1 ? (
            <>
              <Button type="button" variant={compare ? "default" : "outline"} size="sm" onClick={() => setCompare((c) => !c)} aria-pressed={compare}>
                <Columns2 className="size-4" aria-hidden="true" />
                Side by side
              </Button>
              <div className="ml-auto flex gap-1">
                <Button type="button" variant="outline" size="icon" onClick={() => step(-1)} aria-label="Previous photo">
                  <ChevronLeft className="size-4" aria-hidden="true" />
                </Button>
                <Button type="button" variant="outline" size="icon" onClick={() => step(1)} aria-label="Next photo">
                  <ChevronRight className="size-4" aria-hidden="true" />
                </Button>
              </div>
            </>
          ) : null}
        </div>

        <div className={cn("grid min-h-0 flex-1 gap-3", compare && other ? "grid-cols-1 md:grid-cols-2" : "grid-cols-1")}>
          <Pane image={current} zoom={zoom} rotation={rotation} onWheelZoom={zoomBy} showRegions={showRegions} />
          {compare && other ? <Pane image={other} zoom={zoom} rotation={0} onWheelZoom={zoomBy} showRegions={showRegions} /> : null}
        </div>
      </DialogContent>
    </Dialog>
  );
}

function Pane({ image, zoom, rotation, onWheelZoom, showRegions }: { image: EvidenceImage; zoom: number; rotation: number; onWheelZoom: (d: number) => void; showRegions: boolean }) {
  const regions = image.regions ?? [];
  const ref = React.useRef<HTMLDivElement>(null);
  const drag = React.useRef<{ x: number; y: number; left: number; top: number } | null>(null);

  return (
    <figure className="flex min-h-0 flex-col gap-1">
      <div
        ref={ref}
        className="relative min-h-0 flex-1 cursor-grab overflow-auto rounded-lg border bg-muted/40 active:cursor-grabbing"
        tabIndex={0}
        aria-label={`${image.label}, scroll or drag to pan`}
        onWheel={(e) => {
          if (!e.ctrlKey && !e.metaKey) return;
          e.preventDefault();
          onWheelZoom(e.deltaY < 0 ? 1 : -1);
        }}
        onPointerDown={(e) => {
          const el = ref.current;
          if (!el) return;
          drag.current = { x: e.clientX, y: e.clientY, left: el.scrollLeft, top: el.scrollTop };
          el.setPointerCapture(e.pointerId);
        }}
        onPointerMove={(e) => {
          const el = ref.current;
          const d = drag.current;
          if (!el || !d) return;
          el.scrollLeft = d.left - (e.clientX - d.x);
          el.scrollTop = d.top - (e.clientY - d.y);
        }}
        onPointerUp={() => {
          drag.current = null;
        }}
      >
        <div className="flex min-h-full min-w-full items-center justify-center p-2" style={{ width: `${Math.max(100, zoom * 100)}%` }}>
          {regions.length === 0 ? (
            // eslint-disable-next-line @next/next/no-img-element -- private, short-lived evidence links can't go through the image optimiser
            <img
              src={image.src}
              alt={image.label}
              draggable={false}
              className="max-h-full select-none transition-transform duration-[var(--duration-base)] ease-standard"
              style={{ transform: `rotate(${rotation}deg) scale(${Math.min(zoom, 1)})`, width: zoom > 1 ? "100%" : undefined }}
            />
          ) : (
            // The boxes sit in the same transformed box as the photo, so they turn and scale with it.
            <div
              className="relative max-h-full transition-transform duration-[var(--duration-base)] ease-standard"
              style={{ transform: `rotate(${rotation}deg) scale(${Math.min(zoom, 1)})`, width: zoom > 1 ? "100%" : undefined }}
            >
              {/* eslint-disable-next-line @next/next/no-img-element -- private, short-lived evidence links can't go through the image optimiser */}
              <img src={image.src} alt={image.label} draggable={false} className="block max-h-full w-full select-none" />
              {showRegions
                ? regions.map((r, i) => {
                    const low = r.confidence !== undefined && r.confidence < LOW_CONFIDENCE;
                    return (
                      <span
                        key={i}
                        aria-hidden="true"
                        className={cn("pointer-events-none absolute rounded-sm border-2", low ? "border-amber-500 bg-amber-500/10" : "border-sky-500 bg-sky-500/10")}
                        style={{ left: `${clamp01(r.x) * 100}%`, top: `${clamp01(r.y) * 100}%`, width: `${clamp01(r.w) * 100}%`, height: `${clamp01(r.h) * 100}%` }}
                      >
                        <span className={cn("absolute -top-6 left-0 whitespace-nowrap rounded px-1 text-xs font-medium text-white", low ? "bg-amber-600" : "bg-sky-700")}>
                          {i + 1}. {r.value ?? r.label}
                        </span>
                      </span>
                    );
                  })
                : null}
            </div>
          )}
        </div>
      </div>
      <figcaption className="text-xs text-muted-foreground">
        {image.label}
        {image.caption ? ` · ${image.caption}` : ""}
        {regions.length > 0 ? (
          <ol className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-foreground" aria-label={`Readings on ${image.label}`}>
            {regions.map((r, i) => {
              const low = r.confidence !== undefined && r.confidence < LOW_CONFIDENCE;
              return (
                <li key={i}>
                  {i + 1}. {r.label}
                  {r.value ? <>: <span className="font-mono tabular-nums">{r.value}</span></> : null}
                  {r.confidence !== undefined ? <span className={cn("ml-1", low ? "text-amber-700 dark:text-amber-400" : "text-muted-foreground")}>({Math.round(r.confidence * 100)}%{low ? ", check" : ""})</span> : null}
                </li>
              );
            })}
          </ol>
        ) : null}
      </figcaption>
    </figure>
  );
}
