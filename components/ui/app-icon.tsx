import type { LucideIcon, LucideProps } from "lucide-react";

/**
 * UX-011: one icon set (lucide). `AppIcon` renders a lucide icon passed as a
 * value, for places that pick the icon at runtime (nav items, stat cards).
 * Elsewhere, render the lucide component directly.
 */
export type AppIconType = LucideIcon;

export function AppIcon({ icon: Icon, size = 24, strokeWidth = 1.75, ...rest }: { icon: LucideIcon } & Omit<LucideProps, "ref">) {
  return <Icon size={size} strokeWidth={strokeWidth} aria-hidden="true" focusable="false" {...rest} />;
}
