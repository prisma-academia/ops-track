"use client";

import { useSyncExternalStore } from "react";

const noSubscribe = () => () => {};

/**
 * The viewer's own short date (their locale and clock zone), as these tables
 * showed before they moved to the server. The server prints the ISO day and
 * the browser swaps in its own format right after hydration.
 */
export function LocalDate({ value }: { value: string }) {
  const text = useSyncExternalStore(
    noSubscribe,
    () => new Date(value).toLocaleDateString(),
    () => value.slice(0, 10),
  );
  return <>{text}</>;
}
