import { CircleAlert, CircleCheck, CircleDashed } from "lucide-react";
import { requirePlatformPage } from "@/lib/auth/page-guards";
import { PERMISSIONS, hasPermission } from "@/lib/auth/permissions";
import { backupsOverview, DRILL_INTERVAL_DAYS, type FreshnessStatus } from "@/lib/ops/backups";
import { PageHeader } from "@/components/shell";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { DrillForm } from "./drill-form";
import { PARTITION_MONTHS_AHEAD, PARTITION_ROW_THRESHOLD, partitionStatus } from "@/lib/maintenance/partitions";

export const dynamic = "force-dynamic";

/** OPS-008: is the newest database backup recent, and when did we last prove we can restore it? */

const when = (d: Date | string) => new Date(d).toLocaleString("en-NG", { timeZone: "Africa/Lagos", dateStyle: "medium", timeStyle: "short" });
const day = (d: Date | string) => new Date(d).toLocaleDateString("en-NG", { timeZone: "Africa/Lagos", dateStyle: "medium" });

function bytes(n: number): string {
  if (n < 1024) return `${n} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let v = n / 1024;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v.toFixed(v < 10 ? 1 : 0)} ${units[i]}`;
}

const FRESHNESS: Record<FreshnessStatus, { label: string; tone: "ok" | "bad" | "off"; hint: string }> = {
  fresh: { label: "Recent", tone: "ok", hint: "The newest backup is within the allowed age." },
  stale: { label: "Too old", tone: "bad", hint: "No backup has landed within the allowed age. Check Dokploy's backup schedule and its notifications." },
  too_small: { label: "Too small", tone: "bad", hint: "The newest file is smaller than expected: the dump probably failed or is empty." },
  missing: { label: "None found", tone: "bad", hint: "The bucket has no backup files under this prefix." },
  error: { label: "Can't check", tone: "bad", hint: "The backup bucket could not be listed with the configured key." },
  unconfigured: { label: "Not set up", tone: "off", hint: "Set BACKUP_S3_BUCKET (and a read-only key) so the worker can check backups." },
};

function Tone({ tone, label }: { tone: "ok" | "bad" | "off"; label: string }) {
  const Icon = tone === "ok" ? CircleCheck : tone === "bad" ? CircleAlert : CircleDashed;
  const color = tone === "ok" ? "text-emerald-600 dark:text-emerald-400" : tone === "bad" ? "text-red-600 dark:text-red-400" : "text-muted-foreground";
  return (
    <span className="inline-flex items-center gap-1.5 text-sm font-medium">
      <Icon className={`size-4 ${color}`} aria-hidden />
      {label}
    </span>
  );
}

export default async function BackupsPage() {
  const actor = await requirePlatformPage(PERMISSIONS.PLATFORM_ACTIVITY_READ.key);
  const canWrite = hasPermission(actor, PERMISSIONS.PLATFORM_SETTINGS_WRITE.key);
  const [o, tables] = await Promise.all([backupsOverview(), partitionStatus()]);
  const f = o.freshness;
  const fr = FRESHNESS[f.status];

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Backups" />
      <p className="-mt-4 text-sm text-muted-foreground">
        Dokploy backs up the database every night to object storage. The worker checks the newest file every morning at 09:00 (Lagos) and pages
        on-call if it is missing, older than {f.maxAgeHours} hours or empty. A restore drill is due every {DRILL_INTERVAL_DAYS} days; the runbook is
        in <span className="font-mono text-xs">docs/runbooks/backup-restore.md</span>.
      </p>

      <div className="grid gap-3 md:grid-cols-3">
        <div className="rounded-lg border border-border p-4">
          <p className="text-sm text-muted-foreground">Newest backup</p>
          <div className="mt-1"><Tone tone={fr.tone} label={fr.label} /></div>
          <p className="mt-1 text-xs text-muted-foreground">{f.error ?? fr.hint}</p>
        </div>
        <div className="rounded-lg border border-border p-4">
          <p className="text-sm text-muted-foreground">Taken</p>
          {f.latest ? (
            <>
              <p className="text-2xl font-semibold tabular-nums">{f.latest.ageHours} h ago</p>
              <p className="truncate text-xs text-muted-foreground" title={f.latest.key}>
                {when(f.latest.takenAt)} · {bytes(f.latest.size)} · {f.objectsSeen.toLocaleString("en-NG")} files kept
              </p>
            </>
          ) : (
            <p className="text-2xl font-semibold">—</p>
          )}
        </div>
        <div className="rounded-lg border border-border p-4">
          <p className="text-sm text-muted-foreground">Restore drill (production)</p>
          <div className="mt-1">
            <Tone tone={o.drillOverdue ? "bad" : "ok"} label={o.drillOverdue ? (o.lastPassedDrill ? "Overdue" : "Never run") : `Next due ${day(o.drillDueAt!)}`} />
          </div>
          <p className="mt-1 text-xs text-muted-foreground">
            {o.lastPassedDrill
              ? `Last passed ${day(o.lastPassedDrill.finishedAt)}: restored in ${o.lastPassedDrill.rtoMinutes} min (target ${o.targetRtoMinutes}).`
              : "No passing production drill recorded yet."}
          </p>
        </div>
      </div>

      <Card className="py-0 shadow-xs">
        <CardHeader className="px-4 pt-4">
          <CardTitle className="text-base">Drill log</CardTitle>
        </CardHeader>
        <CardContent className="px-0">
          {o.drills.length === 0 ? (
            <p className="px-4 pb-4 text-sm text-muted-foreground">No drills recorded.</p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Started</TableHead>
                  <TableHead>Environment</TableHead>
                  <TableHead>Backup</TableHead>
                  <TableHead className="text-right">RTO</TableHead>
                  <TableHead>Checks</TableHead>
                  <TableHead>Result</TableHead>
                  <TableHead>By</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {o.drills.map((d) => (
                  <TableRow key={d.id}>
                    <TableCell className="whitespace-nowrap text-sm">{when(d.startedAt)}</TableCell>
                    <TableCell className="capitalize">{d.environment}</TableCell>
                    <TableCell>
                      <p className="max-w-64 truncate font-mono text-xs" title={d.backupKey}>{d.backupKey}</p>
                      {d.backupTakenAt ? <p className="text-xs text-muted-foreground">taken {when(d.backupTakenAt)}</p> : null}
                      {d.notes ? <p className="max-w-64 truncate text-xs text-muted-foreground" title={d.notes}>{d.notes}</p> : null}
                    </TableCell>
                    <TableCell className={`text-right tabular-nums ${d.rtoMinutes > o.targetRtoMinutes ? "text-red-600 dark:text-red-400" : ""}`}>{d.rtoMinutes} min</TableCell>
                    <TableCell className="text-xs">
                      migrations {d.migrateStatusOk ? "ok" : "failed"} · smoke {d.smokeOk ? "ok" : "failed"} · row counts {d.rowCountsOk ? "ok" : "off"}
                    </TableCell>
                    <TableCell><Tone tone={d.passed ? "ok" : "bad"} label={d.passed ? "Passed" : "Failed"} /></TableCell>
                    <TableCell className="text-sm">{d.recordedBy ?? "—"}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      {canWrite ? <DrillForm suggestedKey={f.latest?.key ?? ""} suggestedTakenAt={f.latest?.takenAt ?? null} /> : null}

      {/* DM-010: growth of the append-only tables and their monthly partitions. */}
      <Card className="py-0 shadow-xs">
        <CardHeader className="px-4 pt-4">
          <CardTitle className="text-base">Large tables and partitions</CardTitle>
          <p className="text-sm text-muted-foreground">
            A table is converted to monthly partitions once it passes about {(PARTITION_ROW_THRESHOLD / 1_000_000).toFixed(0)} million rows (runbook: docs/runbooks/partitioning.md).
            Every night at 04:15 the worker adds this month&apos;s and the next {PARTITION_MONTHS_AHEAD} months&apos; partitions to converted tables. Row counts are the planner&apos;s estimate.
          </p>
        </CardHeader>
        <CardContent className="px-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Table</TableHead>
                <TableHead className="text-right">Rows (est.)</TableHead>
                <TableHead className="text-right">Size</TableHead>
                <TableHead>Partitioned</TableHead>
                <TableHead>Notes</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {tables.map((t) => (
                <TableRow key={t.table}>
                  <TableCell>
                    <p className="text-sm">{t.label}</p>
                    <p className="font-mono text-xs text-muted-foreground">{t.table}{t.key ? ` · by ${t.key}` : ""}</p>
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{t.exists ? (t.estimatedRows < 0 ? "not analysed" : t.estimatedRows.toLocaleString("en-NG")) : "—"}</TableCell>
                  <TableCell className="text-right tabular-nums">{t.exists ? bytes(t.totalBytes) : "—"}</TableCell>
                  <TableCell>
                    {t.partitioned ? (
                      <Tone tone="ok" label={`Yes, ${t.partitions} months`} />
                    ) : t.overThreshold ? (
                      <Tone tone="bad" label="Time to convert" />
                    ) : (
                      <Tone tone="off" label="Not yet needed" />
                    )}
                  </TableCell>
                  <TableCell className="max-w-md text-xs text-muted-foreground">{t.partitioned && t.newestBound ? `Newest: ${t.newestBound}` : t.note ?? ""}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  );
}
