"use client";

import { RouteError } from "@/components/route-error";

export default function FleetError(props: { error: Error & { digest?: string }; unstable_retry?: () => void; reset?: () => void }) {
  return <RouteError {...props} homeHref="/admin/fleet" homeLabel="Go to fleet dashboard" />;
}
