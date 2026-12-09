"use client";

import * as React from "react";
import { AnimatePresence, motion, useInView, useReducedMotion } from "motion/react";
import { CheckCircle2 } from "lucide-react";

import { cn } from "@/lib/utils";
import { CountUp } from "@/components/motion/count-up";
import type { LandingStats } from "@/components/landing-page/hero";
import {
  PRODUCT_FEATURES,
  featureStatValue,
  type ProductFeature,
} from "@/components/landing-page/product-features";

const INTERVAL_MS = 5000;

const Features = ({ stats }: { stats?: LandingStats }) => {
  const [active, setActive] = React.useState(0);
  const [paused, setPaused] = React.useState(false);
  const sectionRef = React.useRef<HTMLDivElement>(null);
  const inView = useInView(sectionRef, { amount: 0.3 });
  const reduce = useReducedMotion();
  const running = inView && !paused && !reduce;

  // Auto-advance; the progress bar's animation end drives the switch so the
  // bar and the tab change never drift apart.
  const next = React.useCallback(
    () => setActive((i) => (i + 1) % PRODUCT_FEATURES.length),
    [],
  );

  const feature = PRODUCT_FEATURES[active];

  return (
    <div ref={sectionRef} className="mx-auto w-full max-w-7xl px-4 py-20 sm:px-16">
      <h2 className="max-w-2xl text-pretty font-medium text-4xl/snug tracking-tight">
        Everything your fleet and stations need, in one workspace
      </h2>
      <p className="mt-3 max-w-xl text-muted-foreground">
        Dispatch, waybills, station sales, tank stock and payments, all connected.
      </p>

      <div
        className="mt-8 grid w-full items-stretch gap-8 md:mt-12 md:grid-cols-[minmax(0,4fr)_minmax(0,6fr)]"
        onMouseEnter={() => setPaused(true)}
        onMouseLeave={() => setPaused(false)}
      >
        {/* Tabs */}
        <div role="tablist" aria-orientation="vertical" className="flex flex-col gap-1">
          {PRODUCT_FEATURES.map((item, index) => {
            const isActive = index === active;
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                role="tab"
                type="button"
                aria-selected={isActive}
                onClick={() => setActive(index)}
                className={cn(
                  "group relative overflow-hidden rounded-2xl px-4 py-3.5 text-left outline-none transition-colors focus-visible:ring-[3px] focus-visible:ring-ring/50",
                  isActive ? "bg-muted/70" : "hover:bg-muted/40",
                )}
              >
                <div className="flex items-center gap-3">
                  <span
                    className={cn(
                      "flex size-9 shrink-0 items-center justify-center rounded-xl ring-1 transition-colors",
                      isActive ? item.tone.chip : "bg-muted text-muted-foreground ring-transparent",
                    )}
                  >
                    <Icon className="size-[18px]" />
                  </span>
                  <span
                    className={cn(
                      "text-base font-semibold tracking-tight transition-colors",
                      isActive ? "text-foreground" : "text-muted-foreground",
                    )}
                  >
                    {item.title}
                  </span>
                </div>

                <AnimatePresence initial={false}>
                  {isActive && (
                    <motion.p
                      key="desc"
                      initial={{ height: 0, opacity: 0 }}
                      animate={{ height: "auto", opacity: 1 }}
                      exit={{ height: 0, opacity: 0 }}
                      transition={{ duration: 0.3, ease: [0.22, 1, 0.36, 1] }}
                      className="overflow-hidden ps-12 text-sm leading-relaxed text-muted-foreground"
                    >
                      <span className="block pt-2">{item.description}</span>
                    </motion.p>
                  )}
                </AnimatePresence>

                {/* auto-switch progress */}
                {isActive && (
                  <div className="absolute inset-x-4 bottom-0 h-0.5 overflow-hidden rounded-full bg-border/60">
                    <motion.div
                      key={`${active}-${running}`}
                      className={cn("h-full origin-left rounded-full", item.tone.bar)}
                      initial={{ scaleX: 0 }}
                      animate={{ scaleX: running ? 1 : 0 }}
                      transition={{ duration: INTERVAL_MS / 1000, ease: "linear" }}
                      onAnimationComplete={() => {
                        if (running) next();
                      }}
                    />
                  </div>
                )}
              </button>
            );
          })}
        </div>

        {/* Preview */}
        <div className="relative min-h-[360px]">
          <AnimatePresence mode="wait">
            <motion.div
              key={feature.id}
              initial={reduce ? false : { opacity: 0, y: 12, scale: 0.98 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={reduce ? undefined : { opacity: 0, y: -8 }}
              transition={{ duration: 0.35, ease: [0.22, 1, 0.36, 1] }}
              className="h-full"
            >
              <FeaturePreview feature={feature} stats={stats} />
            </motion.div>
          </AnimatePresence>
        </div>
      </div>
    </div>
  );
};

function FeaturePreview({ feature, stats }: { feature: ProductFeature; stats?: LandingStats }) {
  const Icon = feature.icon;
  const stat = featureStatValue(feature, stats);

  return (
    <div className="flex h-full flex-col overflow-hidden rounded-2xl border bg-card shadow-sm">
      {/* window chrome */}
      <div className="flex items-center gap-1.5 border-b bg-muted/40 px-4 py-2.5">
        <span className="size-2.5 rounded-full bg-rose-400/70" />
        <span className="size-2.5 rounded-full bg-amber-400/70" />
        <span className="size-2.5 rounded-full bg-emerald-400/70" />
        <span className="ms-3 truncate text-xs text-muted-foreground">OpsTrack / {feature.title}</span>
      </div>

      <div className="flex flex-1 flex-col gap-5 p-5">
        <div className="flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <span className={cn("flex size-11 items-center justify-center rounded-xl ring-1", feature.tone.chip)}>
              <Icon className="size-5" />
            </span>
            <div>
              <p className="text-base font-semibold tracking-tight">{feature.title}</p>
              <p className="text-xs text-muted-foreground">{feature.highlight}</p>
            </div>
          </div>
          {stat !== null && (
            <div className="text-right">
              <p className={cn("font-mono text-2xl font-bold tabular-nums", feature.tone.text)}>
                <CountUp value={stat.toLocaleString()} />
              </p>
              <p className="text-[11px] text-muted-foreground">{feature.stat?.label}</p>
            </div>
          )}
        </div>

        <ul className="space-y-2.5">
          {feature.bullets.map((bullet, i) => (
            <motion.li
              key={bullet}
              initial={{ opacity: 0, x: -10 }}
              animate={{ opacity: 1, x: 0 }}
              transition={{ delay: 0.12 + i * 0.1, duration: 0.35, ease: [0.22, 1, 0.36, 1] }}
              className="flex items-center gap-3 rounded-xl border bg-background px-3.5 py-3 text-sm font-medium"
            >
              <CheckCircle2 className={cn("size-4 shrink-0", feature.tone.text)} />
              {bullet}
            </motion.li>
          ))}
        </ul>

        {/* abstract activity bars */}
        <div className="mt-auto flex h-16 items-end gap-1.5">
          {[38, 62, 48, 80, 56, 92, 70, 100, 64, 84].map((h, i) => (
            <motion.span
              key={i}
              className={cn("flex-1 rounded-t-md opacity-80", feature.tone.bar)}
              initial={{ height: 0 }}
              animate={{ height: `${h}%` }}
              transition={{ delay: 0.25 + i * 0.04, duration: 0.5, ease: [0.22, 1, 0.36, 1] }}
            />
          ))}
        </div>
      </div>
    </div>
  );
}

export default Features;
