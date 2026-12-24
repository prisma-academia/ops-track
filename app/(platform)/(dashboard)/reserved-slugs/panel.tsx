"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { apiDelete, apiPost } from "@/lib/client/api";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

type Row = { slug: string; reason: string; createdAt: string };

export function ReservedSlugsPanel({ rows, canWrite }: { rows: Row[]; canWrite: boolean }) {
  const router = useRouter();
  const [slug, setSlug] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function add(e: React.FormEvent) {
    e.preventDefault();
    setBusy("add");
    setError(null);
    const res = await apiPost<{ slug: Row }>("/api/platform/reserved-slugs", { slug, reason });
    setBusy(null);
    if (res.error) return setError(res.error.message);
    toast.success(`${slug} is now reserved.`);
    setSlug("");
    setReason("");
    router.refresh();
  }

  async function remove(s: string) {
    if (!window.confirm(`Release ${s}? Anyone could then take this address.`)) return;
    setBusy(s);
    const res = await apiDelete<{ removed: string }>(`/api/platform/reserved-slugs/${encodeURIComponent(s)}`);
    setBusy(null);
    if (res.error) return toast.error(res.error.message);
    toast.success(`${s} released.`);
    router.refresh();
  }

  return (
    <div className="flex flex-col gap-6">
      {canWrite ? (
        <Card className="shadow-xs">
          <CardHeader>
            <CardTitle className="text-base">Reserve an address</CardTitle>
          </CardHeader>
          <CardContent>
            <form className="flex flex-col gap-3 sm:flex-row sm:items-end" onSubmit={add}>
              <div className="flex flex-1 flex-col gap-1.5">
                <Label htmlFor="reserved-slug">Address</Label>
                <Input
                  id="reserved-slug"
                  value={slug}
                  onChange={(e) => setSlug(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, ""))}
                  placeholder="acme-energy"
                  maxLength={32}
                  required
                />
              </div>
              <div className="flex flex-[2] flex-col gap-1.5">
                <Label htmlFor="reserved-reason">Reason</Label>
                <Input
                  id="reserved-reason"
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder="Brand name; held for Acme Energy's onboarding"
                  maxLength={200}
                  required
                />
              </div>
              <Button type="submit" disabled={busy !== null || slug.length < 3 || reason.trim().length < 3}>
                {busy === "add" ? "Saving…" : "Reserve"}
              </Button>
            </form>
            {error ? (
              <p role="alert" className="mt-2 text-sm text-destructive">
                {error}
              </p>
            ) : null}
          </CardContent>
        </Card>
      ) : null}

      <div className="overflow-x-auto rounded-lg border">
        <table className="w-full text-sm">
          <thead className="bg-muted/50 text-left">
            <tr>
              <th className="px-3 py-2 font-medium">Address</th>
              <th className="px-3 py-2 font-medium">Reason</th>
              <th className="px-3 py-2 font-medium">Since</th>
              {canWrite ? <th className="px-3 py-2" aria-label="Actions" /> : null}
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 ? (
              <tr>
                <td colSpan={canWrite ? 4 : 3} className="px-3 py-6 text-center text-muted-foreground">
                  No addresses reserved yet. The built-in names (www, api, admin and the like) are always reserved.
                </td>
              </tr>
            ) : (
              rows.map((r) => (
                <tr key={r.slug} className="border-t">
                  <td className="px-3 py-2 font-mono">{r.slug}</td>
                  <td className="px-3 py-2">{r.reason}</td>
                  <td className="px-3 py-2 text-muted-foreground">
                    {new Date(r.createdAt).toLocaleDateString("en-NG", { dateStyle: "medium" })}
                  </td>
                  {canWrite ? (
                    <td className="px-3 py-2 text-right">
                      <Button variant="outline" size="sm" disabled={busy !== null} onClick={() => remove(r.slug)}>
                        {busy === r.slug ? "Releasing…" : "Release"}
                      </Button>
                    </td>
                  ) : null}
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
