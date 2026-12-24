"use client";

import { useEffect, useState } from "react";
import { apiGet, apiPut } from "@/lib/client/api";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";

/** NOT-003 (US-15.1): the signed-in user's notification preferences. */

type ChannelPrefs = { email: boolean; push: boolean; sms?: boolean; whatsapp?: boolean };
type Channel = keyof ChannelPrefs;
type Prefs = {
  announcements: ChannelPrefs;
  alerts: ChannelPrefs;
  quietHours: { start: string; end: string } | null;
};

const ROWS: Array<{ key: "announcements" | "alerts"; title: string; hint: string }> = [
  { key: "announcements", title: "Announcements", hint: "Messages your colleagues send to the team." },
  { key: "alerts", title: "Alerts", hint: "System notices such as billing and expiring documents." },
];

export function NotificationPreferences() {
  const [prefs, setPrefs] = useState<Prefs | null>(null);
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    let live = true;
    void apiGet<Prefs>("/api/tenant/users/me/notification-preferences").then((res) => {
      if (!live) return;
      if (res.data) setPrefs(res.data);
      else setStatus({ ok: false, text: res.error?.message ?? "Couldn't load your preferences." });
    });
    return () => {
      live = false;
    };
  }, []);

  /** NOT-004: SMS and WhatsApp follow the push switch until set on their own. */
  const on = (p: ChannelPrefs, channel: Channel) => p[channel] ?? p.push;
  const COLUMNS: Array<{ channel: Channel; label: string }> = [
    { channel: "email", label: "E-mail" },
    { channel: "push", label: "Push" },
    { channel: "sms", label: "SMS" },
    { channel: "whatsapp", label: "WhatsApp" },
  ];

  const set = (key: "announcements" | "alerts", channel: Channel, value: boolean) =>
    setPrefs((p) => (p ? { ...p, [key]: { ...p[key], [channel]: value } } : p));

  async function save() {
    if (!prefs) return;
    setSaving(true);
    setStatus(null);
    const res = await apiPut<Prefs>("/api/tenant/users/me/notification-preferences", prefs);
    setSaving(false);
    setStatus(res.error ? { ok: false, text: res.error.message } : { ok: true, text: "Preferences saved." });
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Notifications</CardTitle>
        <CardDescription>Everything always lands in your in-app inbox. Choose what else reaches you by e-mail, phone push, SMS and WhatsApp.</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-6">
        {!prefs ? (
          <p className="text-sm text-muted-foreground">{status?.text ?? "Loading…"}</p>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left text-muted-foreground">
                    <th className="pb-2 font-medium">Kind</th>
                    {COLUMNS.map((c) => (
                      <th key={c.channel} className="pb-2 pr-4 font-medium">{c.label}</th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {ROWS.map((r) => (
                    <tr key={r.key}>
                      <td className="py-3 pr-4">
                        <p className="font-medium">{r.title}</p>
                        <p className="text-xs text-muted-foreground">{r.hint}</p>
                      </td>
                      {COLUMNS.map((c) => (
                        <td key={c.channel} className="py-3 pr-4">
                          <Switch
                            aria-label={`${r.title} by ${c.label}`}
                            checked={on(prefs[r.key], c.channel)}
                            onCheckedChange={(v) => set(r.key, c.channel, v)}
                          />
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="flex flex-col gap-3">
              <div className="flex items-center gap-3">
                <Switch
                  id="quiet-hours"
                  checked={!!prefs.quietHours}
                  onCheckedChange={(v) => setPrefs((p) => (p ? { ...p, quietHours: v ? { start: "22:00", end: "06:00" } : null } : p))}
                />
                <Label htmlFor="quiet-hours">Quiet hours</Label>
              </div>
              {prefs.quietHours ? (
                <div className="flex flex-wrap items-end gap-3">
                  <div className="flex flex-col gap-1">
                    <Label htmlFor="quiet-start" className="text-xs">From</Label>
                    <Input id="quiet-start" type="time" className="w-32" value={prefs.quietHours.start}
                      onChange={(e) => setPrefs((p) => (p && p.quietHours ? { ...p, quietHours: { ...p.quietHours, start: e.target.value } } : p))} />
                  </div>
                  <div className="flex flex-col gap-1">
                    <Label htmlFor="quiet-end" className="text-xs">Until</Label>
                    <Input id="quiet-end" type="time" className="w-32" value={prefs.quietHours.end}
                      onChange={(e) => setPrefs((p) => (p && p.quietHours ? { ...p, quietHours: { ...p.quietHours, end: e.target.value } } : p))} />
                  </div>
                </div>
              ) : null}
              <p className="text-xs text-muted-foreground">
                During quiet hours announcement pushes, SMS and WhatsApp messages are held back; they stay in your inbox. Alerts still come through, so nothing urgent is missed.
              </p>
            </div>

            <div className="flex items-center gap-3">
              <Button size="sm" onClick={() => void save()} disabled={saving}>
                {saving ? "Saving…" : "Save preferences"}
              </Button>
              {status ? (
                <p role="status" className={status.ok ? "text-sm text-muted-foreground" : "text-sm text-destructive"}>
                  {status.text}
                </p>
              ) : null}
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}
