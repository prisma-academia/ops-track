"use client";

import { RouteError } from "@/components/route-error";

export default function ConsoleError(props: { error: Error & { digest?: string }; unstable_retry?: () => void; reset?: () => void }) {
  return <RouteError {...props} homeHref="/dashboard" homeLabel="Go to console dashboard" />;
}
