"use client";

import * as React from "react";

import { cn } from "@/lib/utils";

/**
 * Briefly highlights its content when `value` changes after the first render
 * (the Dosely "flash" effect). Re-keys the element so the CSS animation restarts.
 */
export function FlashOnChange({
  value,
  className,
  children,
}: {
  value: string | number;
  className?: string;
  children: React.ReactNode;
}) {
  const first = React.useRef(true);
  const [tick, setTick] = React.useState(0);

  React.useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    setTick((t) => t + 1);
  }, [value]);

  return (
    <span key={tick} className={cn(tick > 0 && "animate-value-flash", className)}>
      {children}
    </span>
  );
}
