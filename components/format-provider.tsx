"use client";

import { createContext, useContext, useMemo, type ReactNode } from "react";
import { DEFAULT_FORMAT_PREFS, formatterFor, type FormatPrefs, type Formatter } from "@/lib/format";

const FormatContext = createContext<FormatPrefs>(DEFAULT_FORMAT_PREFS);

/**
 * UX-007: hands the tenant's currency and time zone to client components.
 * Mounted by the tenant admin and client portal layouts with the prefs read
 * on the server, so the browser formats exactly as the server did.
 */
export function FormatProvider({ prefs, children }: { prefs: FormatPrefs; children: ReactNode }) {
  const value = useMemo(() => ({ currency: prefs.currency, timeZone: prefs.timeZone }), [prefs.currency, prefs.timeZone]);
  return <FormatContext.Provider value={value}>{children}</FormatContext.Provider>;
}

/** Formatters bound to the tenant's currency and time zone (defaults outside a provider). */
export function useFormat(): Formatter {
  const prefs = useContext(FormatContext);
  return useMemo(() => formatterFor(prefs), [prefs]);
}
