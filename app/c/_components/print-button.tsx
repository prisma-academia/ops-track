"use client";

import { Button } from "@/components/ui/button";

/** Browser print of the page; the server PDF is a separate download (COM-004). */
export function PrintButton({ label = "Print or save as PDF" }: { label?: string }) {
  return (
    <Button type="button" variant="outline" size="sm" className="print:hidden" onClick={() => window.print()}>
      {label}
    </Button>
  );
}
