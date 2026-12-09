"use client";

import * as React from "react";
import NumberFlow from "@number-flow/react";
import { useInView } from "motion/react";

// prefix (no digits) · number · suffix, e.g. "₦1,234.50", "12,300 L", "-5%"
const PATTERN = /^([^\d-]*)(-?\d[\d,]*(?:\.\d+)?)([\s\S]*)$/;

/**
 * Counts a pre-formatted display string up from zero the first time it scrolls
 * into view, then tweens on later changes. Falls back to plain text when the
 * string has no leading number. NumberFlow honours prefers-reduced-motion.
 */
export function CountUp({
  value,
  className,
}: {
  /** Already-formatted text such as "₦1,234.50" or "12,300 L". */
  value: string;
  className?: string;
}) {
  const ref = React.useRef<HTMLSpanElement>(null);
  const inView = useInView(ref, { once: true });
  const match = PATTERN.exec(value);

  if (!match) {
    return <span className={className}>{value}</span>;
  }

  const [, prefix, rawNumber, suffix] = match;
  const target = Number(rawNumber.replace(/,/g, ""));
  if (!Number.isFinite(target)) {
    return <span className={className}>{value}</span>;
  }
  const decimals = rawNumber.includes(".") ? rawNumber.split(".")[1].length : 0;

  return (
    <span ref={ref} className={className} aria-label={value}>
      <NumberFlow
        value={inView ? target : 0}
        prefix={prefix}
        suffix={suffix}
        locales="en-US"
        format={{
          useGrouping: rawNumber.includes(","),
          minimumFractionDigits: decimals,
          maximumFractionDigits: decimals,
        }}
        transformTiming={{ duration: 700, easing: "cubic-bezier(0.22, 1, 0.36, 1)" }}
        spinTiming={{ duration: 700, easing: "cubic-bezier(0.22, 1, 0.36, 1)" }}
        opacityTiming={{ duration: 250, easing: "ease-out" }}
      />
    </span>
  );
}
