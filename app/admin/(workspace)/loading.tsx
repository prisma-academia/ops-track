import { PageSkeleton } from "@/components/page-skeleton";

/** UX-009: fallback for Workspace pages without their own skeleton. */
export default function Loading() {
  return <PageSkeleton />;
}
