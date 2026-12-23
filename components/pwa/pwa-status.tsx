"use client";

import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { CloudOff, RefreshCw, Trash2, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useConfirm } from "@/components/ds/confirm-dialog";
import { OUTBOX_EVENT, flushOutbox, listOutbox, outboxSupported, removeOutbox, type OutboxItem } from "@/lib/client/outbox";

/**
 * UX-012: registers the service worker, shows an offline banner, and the
 * device's outbox (writes waiting for the network). Queued items send
 * themselves when the connection returns and every 30 s while online;
 * failed or day-old items wait for a person to send or discard them.
 */
function subscribeOnline(cb: () => void) {
  window.addEventListener("online", cb);
  window.addEventListener("offline", cb);
  return () => {
    window.removeEventListener("online", cb);
    window.removeEventListener("offline", cb);
  };
}

export function PwaStatus() {
  const online = useSyncExternalStore(subscribeOnline, () => navigator.onLine, () => true);
  const [items, setItems] = useState<OutboxItem[]>([]);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [confirm, confirmDialog] = useConfirm();

  const refresh = useCallback(async () => {
    if (!outboxSupported()) return;
    setItems(await listOutbox().catch(() => []));
  }, []);

  useEffect(() => {
    // Production only: a worker caching dev builds gets in the way of hot reload.
    if (process.env.NODE_ENV === "production" && "serviceWorker" in navigator) {
      navigator.serviceWorker.register("/sw.js", { scope: "/", updateViaCache: "none" }).catch(() => undefined);
    }
    const goOnline = () => void flushOutbox().then(refresh);
    window.addEventListener("online", goOnline);
    window.addEventListener(OUTBOX_EVENT, refresh);
    const first = setTimeout(() => void refresh(), 0);
    const timer = setInterval(() => {
      if (navigator.onLine) void flushOutbox();
    }, 30_000);
    return () => {
      window.removeEventListener("online", goOnline);
      window.removeEventListener(OUTBOX_EVENT, refresh);
      clearTimeout(first);
      clearInterval(timer);
    };
  }, [refresh]);

  const waiting = items.filter((i) => i.state === "queued" || i.state === "sending").length;
  const attention = items.filter((i) => i.state === "failed" || i.state === "held");
  if (online && items.length === 0) return null;

  const sendNow = async (includeHeld = false) => {
    setBusy(true);
    await flushOutbox({ includeHeld });
    setBusy(false);
  };

  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-16 z-50 flex justify-center px-3 md:bottom-4 print:hidden">
      {confirmDialog}
      <div role="status" aria-live="polite" className="pointer-events-auto w-full max-w-lg rounded-lg border bg-background shadow-lg">
        <div className="flex items-center gap-3 p-3 text-sm">
          {!online ? <CloudOff aria-hidden="true" className="size-5 shrink-0 text-warning-soft-foreground" /> : <Upload aria-hidden="true" className="size-5 shrink-0 text-info-soft-foreground" />}
          <p className="min-w-0 flex-1">
            {!online ? "You're offline. " : ""}
            {waiting ? `${waiting} waiting to send. ` : ""}
            {attention.length ? `${attention.length} need${attention.length === 1 ? "s" : ""} a look.` : !waiting && !online ? "Changes you queue are kept on this device." : ""}
          </p>
          {items.length ? (
            <Button size="sm" variant="ghost" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
              {open ? "Hide" : "Show"}
            </Button>
          ) : null}
          {online && waiting ? (
            <Button size="sm" variant="outline" onClick={() => sendNow()} disabled={busy}>
              <RefreshCw aria-hidden="true" className="size-4" />
              Send now
            </Button>
          ) : null}
        </div>
        {open && items.length ? (
          <ul className="max-h-64 divide-y overflow-y-auto border-t text-sm">
            {items.map((i) => (
              <li key={i.id} className="flex items-start gap-2 p-3">
                <div className="min-w-0 flex-1">
                  <p className="font-medium">{i.label}</p>
                  <p className="text-xs text-muted-foreground">
                    {new Date(i.createdAt).toLocaleString("en-NG")} · {i.state === "queued" ? "waiting" : i.state === "sending" ? "sending" : i.state === "held" ? "held" : "refused"}
                    {i.lastError ? ` · ${i.lastError}` : ""}
                  </p>
                </div>
                {i.state === "held" && online ? (
                  <Button size="sm" variant="outline" onClick={() => sendNow(true)} disabled={busy}>
                    Send
                  </Button>
                ) : null}
                {i.state !== "sending" ? (
                  <Button
                    size="sm"
                    variant="ghost"
                    aria-label={`Discard ${i.label}`}
                    onClick={async () => {
                      const ok = await confirm({
                        title: "Discard this queued item?",
                        description: "The server may not have it yet. Discard it only if you have checked it was recorded, or it should not be.",
                        confirmLabel: "Discard",
                        destructive: true,
                      });
                      if (ok) await removeOutbox(i.id);
                    }}
                  >
                    <Trash2 aria-hidden="true" className="size-4" />
                  </Button>
                ) : null}
              </li>
            ))}
          </ul>
        ) : null}
      </div>
    </div>
  );
}
