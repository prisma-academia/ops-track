"use client";

import { useState } from "react";
import { Input } from "@/components/ui/input";
import { DocumentActions } from "./document-actions";

const iso = (d: Date) => d.toISOString().slice(0, 10);

/** UX-010: a client's account statement for a chosen period, as a PDF or a share link. */
export function StatementActions({ clientId }: { clientId: string }) {
  const today = new Date();
  const start = new Date(today);
  start.setUTCDate(start.getUTCDate() - 29);
  const [from, setFrom] = useState(iso(start));
  const [to, setTo] = useState(iso(today));
  const valid = !!from && !!to && from <= to;
  return (
    <div className="flex flex-wrap items-center gap-2 print:hidden" role="group" aria-label="Account statement">
      <span className="text-sm text-muted-foreground">Statement</span>
      <Input type="date" aria-label="Statement from" value={from} max={to} onChange={(e) => setFrom(e.target.value)} className="h-8 w-36" />
      <Input type="date" aria-label="Statement to" value={to} min={from} onChange={(e) => setTo(e.target.value)} className="h-8 w-36" />
      {valid ? <DocumentActions kind="statement" id={clientId} period={{ from, to }} label="PDF" /> : null}
    </div>
  );
}
