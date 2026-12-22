import { PageSkeleton } from "@/components/page-skeleton";

/** UX-009: fallback for pages in this module without their own skeleton. */
export default function Loading() {
  return <PageSkeleton />;
}
