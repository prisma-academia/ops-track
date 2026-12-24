"use client";

import { useState } from "react";
import { Download, Share2, Copy, Mail, MessageCircle } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { apiPost } from "@/lib/client/api";
import type { DocumentKind } from "@/lib/documents/tokens";

type ShareResult = { url: string; verifyUrl: string; expiresAt: string; message: string; channel: string; sentTo: string | null };

/**
 * UX-010: download a document as a server PDF (with its QR verification
 * code), or share a signed link that works for 7 days: copy it, e-mail it,
 * or send it on WhatsApp through the workspace's WhatsApp connection.
 */
export function DocumentActions({ kind, id, period, label = "PDF" }: { kind: DocumentKind; id: string; period?: { from: string; to: string }; label?: string }) {
  const qs = period ? `?from=${period.from}&to=${period.to}` : "";
  const base = `/api/tenant/documents/${kind}/${encodeURIComponent(id)}`;
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [link, setLink] = useState<ShareResult | null>(null);
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");

  async function share(channel: "link" | "email" | "whatsapp") {
    setBusy(channel);
    const res = await apiPost<ShareResult>(`${base}/share${qs}`, { channel, recipient: channel === "email" ? email : channel === "whatsapp" ? phone : undefined });
    setBusy(null);
    if (res.error || !res.data) {
      toast.error(res.error?.message ?? "Couldn't share the document.");
      return;
    }
    setLink(res.data);
    if (channel === "link") {
      await navigator.clipboard?.writeText(res.data.url).catch(() => undefined);
      toast.success("Link copied. It works for 7 days.");
    } else toast.success(channel === "email" ? `Sent to ${res.data.sentTo}.` : "Sent on WhatsApp.");
  }

  return (
    <div className="flex flex-wrap items-center gap-2 print:hidden">
      <Button asChild variant="outline" size="sm">
        <a href={`${base}${qs}`} download>
          <Download aria-hidden="true" className="size-4" />
          {label}
        </a>
      </Button>
      <Button variant="outline" size="sm" onClick={() => setOpen(true)}>
        <Share2 aria-hidden="true" className="size-4" />
        Share
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Share this document</DialogTitle>
            <DialogDescription>Anyone with the link can download the PDF for 7 days. The QR code on it shows whether it is genuine.</DialogDescription>
          </DialogHeader>
          <div className="grid gap-4">
            <Button variant="secondary" onClick={() => share("link")} disabled={!!busy}>
              <Copy aria-hidden="true" className="size-4" />
              {busy === "link" ? "Making link…" : "Copy a share link"}
            </Button>
            {link ? (
              <p className="break-all rounded-md bg-muted p-2 text-xs" aria-live="polite">
                {link.url}
              </p>
            ) : null}
            <form
              className="flex gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                void share("email");
              }}
            >
              <Input type="email" required placeholder="name@example.com" aria-label="E-mail address" value={email} onChange={(e) => setEmail(e.target.value)} />
              <Button type="submit" variant="outline" disabled={!!busy}>
                <Mail aria-hidden="true" className="size-4" />
                {busy === "email" ? "Sending…" : "E-mail"}
              </Button>
            </form>
            <form
              className="flex gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                void share("whatsapp");
              }}
            >
              <Input type="tel" required placeholder="0803 000 0000" aria-label="WhatsApp number" value={phone} onChange={(e) => setPhone(e.target.value)} />
              <Button type="submit" variant="outline" disabled={!!busy}>
                <MessageCircle aria-hidden="true" className="size-4" />
                {busy === "whatsapp" ? "Sending…" : "WhatsApp"}
              </Button>
            </form>
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setOpen(false)}>
              Done
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
