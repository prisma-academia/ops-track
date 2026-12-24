"use client";

import { RouteError } from "@/components/route-error";

export default function ClientPortalError(props: { error: Error & { digest?: string }; unstable_retry?: () => void; reset?: () => void }) {
  return <RouteError {...props} homeHref="/c" homeLabel="Go to my account" />;
}
