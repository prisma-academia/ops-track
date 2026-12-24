"use client";

import { RouteError } from "@/components/route-error";

export default function StationError(props: { error: Error & { digest?: string }; unstable_retry?: () => void; reset?: () => void }) {
  return <RouteError {...props} homeHref="/admin/station" homeLabel="Go to station dashboard" />;
}
