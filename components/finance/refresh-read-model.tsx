"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { apiPost } from "@/lib/client/api";
import { Button } from "@/components/ui/button";

/** DM-008: re-project a read model now (POST `url`), then reload the page. */
export function RefreshReadModel({ url, label = "Refresh now", done = "Updated." }: { url: string; label?: string; done?: string }) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  async function run() {
    setPending(true);
    const res = await apiPost(url, {});
    setPending(false);
    if (res.error) {
      toast.error(res.error.message);
      return;
    }
    toast.success(done);
    router.refresh();
  }
  return (
    <Button type="button" variant="outline" size="sm" onClick={run} disabled={pending} aria-busy={pending}>
      {pending ? "Updating…" : label}
    </Button>
  );
}
