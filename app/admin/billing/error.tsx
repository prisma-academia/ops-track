"use client";

import { RouteError } from "@/components/route-error";

export default function BillingError(props: { error: Error & { digest?: string }; unstable_retry?: () => void; reset?: () => void }) {
  return <RouteError {...props} homeHref="/admin" homeLabel="Back to workspace" />;
}
