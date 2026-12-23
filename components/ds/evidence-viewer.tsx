"use client";

import * as React from "react";
import { ChevronLeft, ChevronRight, Columns2, Minus, Plus, RotateCw, Scan } from "lucide-react";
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
export type EvidenceImage = { src: string; label: string; caption?: string };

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
          <Pane image={current} zoom={zoom} rotation={rotation} onWheelZoom={zoomBy} />
          {compare && other ? <Pane image={other} zoom={zoom} rotation={0} onWheelZoom={zoomBy} /> : null}
        </div>
      </DialogContent>
    </Dialog>
  );
}

function Pane({ image, zoom, rotation, onWheelZoom }: { image: EvidenceImage; zoom: number; rotation: number; onWheelZoom: (d: number) => void }) {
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
          {/* eslint-disable-next-line @next/next/no-img-element -- private, short-lived evidence links can't go through the image optimiser */}
          <img
            src={image.src}
            alt={image.label}
            draggable={false}
            className="max-h-full select-none transition-transform duration-[var(--duration-base)] ease-standard"
            style={{ transform: `rotate(${rotation}deg) scale(${Math.min(zoom, 1)})`, width: zoom > 1 ? "100%" : undefined }}
          />
        </div>
      </div>
      <figcaption className="text-xs text-muted-foreground">
        {image.label}
        {image.caption ? ` · ${image.caption}` : ""}
      </figcaption>
    </figure>
  );
}
