"use client";

import { useState } from "react";
import { toast } from "sonner";
import { apiPost, apiPut } from "@/lib/client/api";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { StatusBadge, useConfirm } from "@/components/ds";

type Schedule = { enabled: boolean; recipients: string[]; format: "xlsx" | "csv"; sendOnDay: number; lastSentPeriod: string | null; lastSentAt: string | null; lastError: string | null };

/** FIN-010: the monthly e-mail of the books to the accountant (owner sets it up; others see it). */
export function ExportSchedule({ initial, canEdit, lastMonth }: { initial: Schedule; canEdit: boolean; lastMonth: string }) {
  const [schedule, setSchedule] = useState(initial);
  const [recipients, setRecipients] = useState(initial.recipients.join(", "));
  const [enabled, setEnabled] = useState(initial.enabled);
  const [format, setFormat] = useState<Schedule["format"]>(initial.format);
  const [day, setDay] = useState(String(initial.sendOnDay));
  const [period, setPeriod] = useState(lastMonth);
  const [busy, setBusy] = useState<"save" | "send" | null>(null);
  const [confirm, confirmDialog] = useConfirm();

  async function save(e: React.FormEvent) {
    e.preventDefault();
    const list = recipients.split(/[,;\s]+/).map((r) => r.trim()).filter(Boolean);
    setBusy("save");
    const res = await apiPut<{ schedule: Schedule }>("/api/tenant/finance/exports/schedule", { enabled, recipients: list, format, sendOnDay: Number(day) });
    setBusy(null);
    if (res.error || !res.data) return toast.error(res.error?.message ?? "Couldn't save.");
    setSchedule(res.data.schedule);
    setRecipients(res.data.schedule.recipients.join(", "));
    toast.success(res.data.schedule.enabled ? `Saved. Last month's books go out on day ${res.data.schedule.sendOnDay} of each month.` : "Saved. The monthly e-mail is off.");
  }

  async function sendNow() {
    const ok = await confirm({
      title: `E-mail the books for ${period}?`,
      description: `The journal, trial balance and chart of accounts for ${period} go to ${schedule.recipients.join(", ")}. The monthly e-mail carries on as set.`,
      confirmLabel: "Send now",
    });
    if (!ok) return;
    setBusy("send");
    const res = await apiPost<{ files: string[] }>("/api/tenant/finance/exports/schedule/send", { period });
    setBusy(null);
    if (res.error) return toast.error(res.error.message);
    toast.success(res.data?.files.length ? `Sent with ${res.data.files.length} file${res.data.files.length === 1 ? "" : "s"}.` : "Sent (the files were too large to attach; the e-mail says where to download them).");
  }

  return (
    <section className="flex flex-col gap-3 rounded-xl border bg-card p-4">
      {confirmDialog}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-semibold">Monthly e-mail to your accountant</h2>
        <StatusBadge tone={schedule.enabled ? "success" : "neutral"}>{schedule.enabled ? "On" : "Off"}</StatusBadge>
      </div>
      <p className="text-sm text-muted-foreground">
        Each month, last month&apos;s journal, trial balance and chart of accounts are e-mailed to the addresses below.
        {schedule.lastSentPeriod ? ` Last sent: ${schedule.lastSentPeriod}${schedule.lastSentAt ? ` on ${schedule.lastSentAt.slice(0, 10)}` : ""}.` : ""}
      </p>
      {schedule.lastError ? <p className="text-sm text-destructive">The last attempt failed: {schedule.lastError}. It is tried again the next day.</p> : null}
      {canEdit ? (
        <form onSubmit={save} className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1.5 sm:col-span-2">
            <Label htmlFor="exp-to">Send to (up to 5, separated by commas)</Label>
            <Input id="exp-to" value={recipients} onChange={(e) => setRecipients(e.target.value)} placeholder="accountant@example.com" />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="exp-format">Files</Label>
            <select id="exp-format" value={format} onChange={(e) => setFormat(e.target.value as Schedule["format"])} className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm">
              <option value="xlsx">One Excel workbook</option>
              <option value="csv">Three CSV files</option>
            </select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="exp-day">Day of the month</Label>
            <Input id="exp-day" type="number" min={1} max={28} value={day} onChange={(e) => setDay(e.target.value)} />
          </div>
          <label className="flex items-center gap-2 text-sm sm:col-span-2">
            <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} className="size-4" />
            Send every month
          </label>
          <div className="flex flex-wrap items-end gap-2 sm:col-span-2">
            <Button type="submit" disabled={busy === "save"}>{busy === "save" ? "Saving…" : "Save"}</Button>
            {schedule.recipients.length ? (
              <>
                <Label htmlFor="exp-period" className="sr-only">Month to send</Label>
                <Input id="exp-period" type="month" value={period} onChange={(e) => setPeriod(e.target.value)} className="w-40" />
                <Button type="button" variant="outline" disabled={busy === "send" || !period} onClick={sendNow}>{busy === "send" ? "Sending…" : "Send now"}</Button>
              </>
            ) : null}
          </div>
        </form>
      ) : (
        <p className="text-sm">{schedule.recipients.length ? `Goes to ${schedule.recipients.join(", ")} on day ${schedule.sendOnDay}.` : "Not set up. The business owner can set it up here."}</p>
      )}
    </section>
  );
}
