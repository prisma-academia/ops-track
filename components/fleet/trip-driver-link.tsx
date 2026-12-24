"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { useConfirm } from "@/components/ds/confirm-dialog";
import { apiDelete, apiPost } from "@/lib/client/api";

type CheckIn = { id: string; stage: string; at: string; receivedAt: string; source: string; latitude: number | null; longitude: number | null; details: { loadingTicket?: string; seals?: string[]; note?: string; milestone?: string; photos?: Photo[] } | null };
/** FLT-011 follow-up: photos the driver took on the trip link (file references). */
type Photo = { label: string; url: string };
type Pod = { id: string; receiverName: string; receiverPhone: string | null; litresReceived: number | null; note: string | null; at: string; latitude: number | null; longitude: number | null; receiverCopy: string | null; signature: string | null; photos?: Photo[] };

export type TripDriverLinkProps = {
  transportId: string;
  inTransit: boolean;
  canWrite: boolean;
  driverPhone: string | null;
  liveLink: { id: string; expiresAt: string; sentVia: string | null; lastUsedAt: string | null } | null;
  checkIns: CheckIn[];
  pods: Pod[];
};

const STAGE: Record<string, string> = { AT_DEPOT: "At the depot", LOADED: "Loaded", DEPARTED: "Departed", ARRIVED: "Arrived" };
const when = (s: string) => new Date(s).toLocaleString("en-NG", { timeZone: "Africa/Lagos", dateStyle: "medium", timeStyle: "short" });
const mapLink = (lat: number, lng: number) => `https://www.openstreetmap.org/?mlat=${lat}&mlon=${lng}#map=15/${lat}/${lng}`;

/** FLT-011: send the driver a trip link (WhatsApp or copy) and see their check-ins and proofs of delivery. */
export function TripDriverLink(p: TripDriverLinkProps) {
  const router = useRouter();
  const [confirm, confirmDialog] = useConfirm();
  const [busy, setBusy] = useState(false);
  const [url, setUrl] = useState<string | null>(null);

  const create = async (send: boolean) => {
    if (p.liveLink && !(await confirm({ title: "Send a new trip link?", description: "The link the driver has now stops working.", confirmLabel: send ? "Send new link" : "Make new link" }))) return;
    setBusy(true);
    const res = await apiPost<{ url: string; sent: { ok: boolean; reason?: string } }>(`/api/tenant/fleet/transports/${p.transportId}/driver-link`, { send });
    setBusy(false);
    if (res.error || !res.data) return void toast.error(res.error?.message ?? "Could not make the link.");
    setUrl(res.data.url);
    if (res.data.sent.ok) toast.success("Sent to the driver on WhatsApp.");
    else if (send) toast.message(res.data.sent.reason ?? "Not sent. Copy the link instead.");
    if (!send) {
      try {
        await navigator.clipboard.writeText(res.data.url);
        toast.success("Link copied.");
      } catch {
        /* the link is shown below to copy by hand */
      }
    }
    router.refresh();
  };

  const revoke = async () => {
    if (!(await confirm({ title: "Stop the trip link?", description: "The driver can no longer check in with it.", confirmLabel: "Stop link", destructive: true }))) return;
    const res = await apiDelete(`/api/tenant/fleet/transports/${p.transportId}/driver-link`);
    if (res.error) return void toast.error(res.error.message);
    setUrl(null);
    toast.success("Link stopped.");
    router.refresh();
  };

  return (
    <Card>
      {confirmDialog}
      <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-2 pb-2">
        <div>
          <CardTitle className="text-base">Driver check-ins</CardTitle>
          <CardDescription>
            {p.liveLink
              ? `Trip link live until ${when(p.liveLink.expiresAt)}${p.liveLink.sentVia === "WHATSAPP" ? " · sent on WhatsApp" : ""}${p.liveLink.lastUsedAt ? ` · last opened ${when(p.liveLink.lastUsedAt)}` : " · not opened yet"}`
              : "The driver checks in and collects the proof of delivery from a link: no app or account needed."}
          </CardDescription>
        </div>
        {p.canWrite && p.inTransit && (
          <div className="flex flex-wrap gap-2">
            <Button size="sm" onClick={() => create(true)} disabled={busy || !p.driverPhone} title={p.driverPhone ? undefined : "The driver has no phone number on record"}>Send on WhatsApp</Button>
            <Button size="sm" variant="outline" onClick={() => create(false)} disabled={busy}>Copy link</Button>
            {p.liveLink && <Button size="sm" variant="ghost" onClick={revoke}>Stop link</Button>}
          </div>
        )}
      </CardHeader>
      <CardContent className="space-y-4">
        {url && (
          <div className="grid gap-1">
            <label className="text-sm font-medium" htmlFor="driver-link-url">Trip link</label>
            <Input id="driver-link-url" readOnly value={url} onFocus={(e) => e.currentTarget.select()} />
          </div>
        )}
        {p.checkIns.length === 0 ? (
          <p className="text-sm text-muted-foreground">No check-ins yet.</p>
        ) : (
          <ol className="space-y-2 text-sm">
            {p.checkIns.map((c) => (
              <li key={c.id} className="flex flex-wrap items-start justify-between gap-2 rounded-md border p-2">
                <div>
                  <span className="font-medium">{STAGE[c.stage] ?? c.stage}</span> <span className="text-muted-foreground">· {when(c.at)}</span>
                  {c.details?.loadingTicket && <div>Loading ticket {c.details.loadingTicket}</div>}
                  {c.details?.seals?.length ? <div>Seals: {c.details.seals.join(", ")}</div> : null}
                  {c.details?.note && <div className="text-muted-foreground">{c.details.note}</div>}
                  {c.details?.milestone && c.details.milestone !== "recorded" && <div className="text-muted-foreground">Trip timeline {c.details.milestone}</div>}
                  <PhotoLinks photos={c.details?.photos} />
                </div>
                <div className="flex items-center gap-2">
                  {c.source === "WHATSAPP" && <Badge variant="outline">By WhatsApp</Badge>}
                  {Math.abs(new Date(c.receivedAt).getTime() - new Date(c.at).getTime()) > 10 * 60_000 && <Badge variant="outline">Sent later</Badge>}
                  {c.latitude !== null && c.longitude !== null ? <a className="underline-offset-2 hover:underline" href={mapLink(c.latitude, c.longitude)} target="_blank" rel="noreferrer">Map</a> : <span className="text-muted-foreground">No location</span>}
                </div>
              </li>
            ))}
          </ol>
        )}
        {p.pods.length > 0 && (
          <div className="space-y-2">
            <p className="text-sm font-medium">Proof of delivery</p>
            {p.pods.map((d) => (
              <div key={d.id} className="flex flex-wrap items-start justify-between gap-3 rounded-md border p-2 text-sm">
                <div>
                  <span className="font-medium">{d.receiverName}</span>{d.receiverPhone ? <span className="text-muted-foreground"> · {d.receiverPhone}</span> : null}
                  <div className="text-muted-foreground">{when(d.at)}{d.litresReceived !== null ? ` · ${d.litresReceived.toLocaleString("en-NG")} L received` : ""}</div>
                  {d.note && <div className="text-muted-foreground">{d.note}</div>}
                  <PhotoLinks photos={d.photos} />
                  <div className="text-muted-foreground">Receiver copy: {d.receiverCopy === "SENT" ? "sent on WhatsApp" : d.receiverCopy === "SENT_SMS" ? "sent by SMS" : d.receiverCopy?.toLowerCase().replace(/^skipped: /, "not sent, ").replace(/^failed: /, "failed, ") ?? "pending"}</div>
                </div>
                {d.signature && (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={d.signature} alt={`Signature of ${d.receiverName}`} className="h-16 rounded border bg-white" />
                )}
              </div>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  );
}

/** The driver's photos as links (private files: they open through a short signed link for staff of this workspace). */
function PhotoLinks({ photos }: { photos?: Photo[] }) {
  if (!photos?.length) return null;
  return (
    <div className="flex flex-wrap gap-x-3">
      {photos.map((ph, i) => (
        <a key={i} className="underline-offset-2 hover:underline" href={ph.url} target="_blank" rel="noreferrer">
          Photo: {ph.label}
        </a>
      ))}
    </div>
  );
}
