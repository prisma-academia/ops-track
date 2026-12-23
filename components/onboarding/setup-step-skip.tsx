"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { apiPost } from "@/lib/client/api";
import { Button } from "@/components/ui/button";

/** PLAT-003: skip a setup step for now, or bring it back (owner only; POST /api/tenant/onboarding). */
export function SetupStepSkip({ step, skipped }: { step: string; skipped: boolean }) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  async function run() {
    setPending(true);
    const res = await apiPost("/api/tenant/onboarding", { step, skipped: !skipped });
    setPending(false);
    if (res.error) {
      toast.error(res.error.message);
      return;
    }
    router.refresh();
  }
  return (
    <Button type="button" variant="ghost" size="sm" onClick={run} disabled={pending} aria-busy={pending}>
      {skipped ? "Resume" : "Skip for now"}
    </Button>
  );
}
