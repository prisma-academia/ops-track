"use client";

import { RouteError } from "@/components/route-error";

export default function WorkspaceError(props: { error: Error & { digest?: string }; unstable_retry?: () => void; reset?: () => void }) {
  return <RouteError {...props} homeHref="/admin/command/today" homeLabel="Go to your workspace" />;
}
