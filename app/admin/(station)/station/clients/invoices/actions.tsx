"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { apiPost } from "@/lib/client/api";
import { Button } from "@/components/ui/button";

export function DraftNowButton() {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  return (
    <Button variant="outline" size="sm" disabled={pending} onClick={async () => {
      setPending(true);
      const res = await apiPost<{ drafted: number }>("/api/tenant/clients/invoices/run", {});
      setPending(false);
      if (res.error) { toast.error(res.error.message); return; }
      toast.success(res.data?.drafted ? `${res.data.drafted} draft invoice(s) created` : "Nothing due yet");
      router.refresh();
    }}>
      {pending ? "Checking…" : "Draft due invoices now"}
    </Button>
  );
}

export function InvoiceActions({ id, status, isOwner }: { id: string; status: string; isOwner: boolean }) {
  const router = useRouter();
  const [pending, setPending] = useState<string | null>(null);
  async function run(action: "issue" | "cancel" | "write_off") {
    let reason: string | undefined;
    if (action !== "issue") {
      const r = prompt(action === "cancel" ? "Why is this invoice being cancelled?" : "Why is this invoice being written off?");
      if (r === null) return;
      if (!r.trim()) { toast.error("A reason is required."); return; }
      reason = r.trim();
    }
    setPending(action);
    const res = await apiPost(`/api/tenant/clients/invoices/${id}`, { action, reason });
    setPending(null);
    if (res.error) { toast.error(res.error.message); return; }
    router.refresh();
  }
  return (
    <div className="flex flex-wrap gap-2 print:hidden">
      <Button variant="outline" size="sm" onClick={() => window.print()}>Print / save PDF</Button>
      {status === "DRAFT" ? <Button size="sm" disabled={!!pending} onClick={() => run("issue")}>{pending === "issue" ? "Issuing…" : "Issue invoice"}</Button> : null}
      {["DRAFT", "ISSUED", "UNPAID"].includes(status) ? <Button variant="outline" size="sm" disabled={!!pending} onClick={() => run("cancel")}>Cancel</Button> : null}
      {status === "OVERDUE" && isOwner ? <Button variant="outline" size="sm" disabled={!!pending} onClick={() => run("write_off")}>Write off</Button> : null}
    </div>
  );
}
