"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { apiPost, newIdempotencyKey } from "@/lib/client/api";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";

export type ImportOption = {
  entity: string;
  label: string;
  description: string;
  /** Label of the import that must run first (e.g. Stations before Tanks). */
  after: string | null;
  allowed: boolean;
  columns: { name: string; required: boolean; help: string }[];
};

type Row = { line: number; key: string; action: "create" | "update" | "unchanged" | "error"; errors: string[]; changes: string[] };
type Preview = { entity: string; rows: Row[]; summary: Record<Row["action"], number>; allowed: boolean };

/** Largest file the API accepts (body limit on the import routes). */
const MAX_BYTES = 2_000_000;

const ACTION_LABEL: Record<Row["action"], string> = { create: "New", update: "Update", unchanged: "No change", error: "Error" };

/**
 * PLAT-003 (US-17.2): download a template, choose the filled-in CSV,
 * preview every row (create / update / no change / error), then import.
 * The import is all rows or none and is refused while any row has an error.
 */
export function ImportPanel({ options, initial }: { options: ImportOption[]; initial: string }) {
  const router = useRouter();
  const [entity, setEntity] = useState(initial);
  const [fileName, setFileName] = useState<string | null>(null);
  const [csv, setCsv] = useState<string | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<"preview" | "apply" | null>(null);
  const [applyKey, setApplyKey] = useState(newIdempotencyKey);
  const fileInput = useRef<HTMLInputElement>(null);
  const option = options.find((o) => o.entity === entity)!;

  function reset(next?: string) {
    if (next) setEntity(next);
    setCsv(null);
    setFileName(null);
    setPreview(null);
    setError(null);
    setApplyKey(newIdempotencyKey());
    if (fileInput.current) fileInput.current.value = "";
  }

  async function choose(file: File | undefined) {
    setPreview(null);
    setError(null);
    if (!file) return;
    if (file.size > MAX_BYTES) {
      setError("That file is too large. Import at most 2,000 rows at a time.");
      return;
    }
    if (/\.xlsx?$/i.test(file.name)) {
      setError('That is an Excel workbook. In Excel choose File, Save as, "CSV UTF-8", then choose the .csv file here.');
      return;
    }
    const text = await file.text();
    setFileName(file.name);
    setCsv(text);
    await runPreview(text);
  }

  async function runPreview(text = csv) {
    if (!text) return;
    setPending("preview");
    const res = await apiPost<Preview>(`/api/tenant/imports/${entity}/preview`, { csv: text }, { idempotencyKey: false });
    setPending(null);
    if (res.error) {
      setError(res.error.message);
      setPreview(null);
      return;
    }
    setError(null);
    setPreview(res.data);
  }

  async function apply() {
    if (!csv) return;
    setPending("apply");
    const res = await apiPost<Record<Row["action"], number>>(`/api/tenant/imports/${entity}`, { csv }, { idempotencyKey: applyKey });
    setPending(null);
    if (res.error) {
      setError(res.error.message);
      return;
    }
    const s = res.data!;
    toast.success(`${option.label}: ${s.create} added, ${s.update} updated, ${s.unchanged} already up to date.`);
    reset();
    router.refresh();
  }

  const toWrite = preview ? preview.summary.create + preview.summary.update : 0;
  const canApply = !!preview && preview.allowed && preview.summary.error === 0 && toWrite > 0 && pending === null;

  return (
    <div className="flex flex-col gap-4 rounded-lg border bg-card p-4">
      <div role="tablist" aria-label="What to import" className="flex flex-wrap gap-2">
        {options.map((o) => (
          <button
            key={o.entity}
            type="button"
            role="tab"
            aria-selected={o.entity === entity}
            disabled={!o.allowed}
            title={o.allowed ? undefined : "You don't have permission to import these."}
            onClick={() => reset(o.entity)}
            className={`rounded-md border px-3 py-1.5 text-sm disabled:cursor-not-allowed disabled:opacity-50 ${o.entity === entity ? "bg-primary text-primary-foreground" : "bg-background hover:bg-muted"}`}
          >
            {o.label}
          </button>
        ))}
      </div>

      <div className="flex flex-col gap-1">
        <p className="text-sm">{option.description}</p>
        {option.after ? <p className="text-xs text-muted-foreground">Import {option.after} first: rows refer to them by name or code.</p> : null}
      </div>

      <details className="text-sm">
        <summary className="cursor-pointer text-muted-foreground">Columns in this template</summary>
        <ul className="mt-2 grid gap-1 sm:grid-cols-2">
          {option.columns.map((c) => (
            <li key={c.name}>
              <code className="font-mono text-xs">{c.name}</code>
              {c.required ? <span className="ml-1 text-xs text-destructive">required</span> : null}
              <span className="block text-xs text-muted-foreground">{c.help}</span>
            </li>
          ))}
        </ul>
      </details>

      <div className="flex flex-wrap items-center gap-3">
        <Button asChild variant="outline" size="sm">
          <a href={`/api/tenant/imports/${entity}/template`} download>
            Download template
          </a>
        </Button>
        <label className="inline-flex cursor-pointer items-center gap-2 text-sm">
          <span className="rounded-md border bg-background px-3 py-1.5 hover:bg-muted">{fileName ? "Choose another file" : "Choose CSV file"}</span>
          <input
            ref={fileInput}
            type="file"
            accept=".csv,text/csv"
            className="sr-only"
            onChange={(e) => void choose(e.target.files?.[0])}
            disabled={pending !== null}
          />
          {fileName ? <span className="text-muted-foreground">{fileName}</span> : null}
        </label>
        {csv ? (
          <Button type="button" variant="ghost" size="sm" onClick={() => void runPreview()} disabled={pending !== null}>
            Check again
          </Button>
        ) : null}
      </div>

      {pending === "preview" ? <p className="text-sm text-muted-foreground" aria-live="polite">Checking the file…</p> : null}
      {error ? (
        <p role="alert" className="rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm text-destructive">
          {error}
        </p>
      ) : null}

      {preview ? (
        <div className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center gap-2 text-sm" aria-live="polite">
            <Badge variant="secondary">{preview.summary.create} new</Badge>
            <Badge variant="secondary">{preview.summary.update} to update</Badge>
            <Badge variant="outline">{preview.summary.unchanged} no change</Badge>
            {preview.summary.error ? <Badge variant="destructive">{preview.summary.error} with errors</Badge> : null}
          </div>
          {preview.summary.error ? (
            <p className="text-sm text-muted-foreground">Fix the rows with errors in your spreadsheet, save it as CSV again and choose it here. Nothing is saved until every row is valid.</p>
          ) : toWrite === 0 ? (
            <p className="text-sm text-muted-foreground">Everything in this file is already in OpsTrack.</p>
          ) : null}

          <div className="max-h-96 overflow-auto rounded-md border">
            <table className="w-full text-sm">
              <caption className="sr-only">What each row of the file will do</caption>
              <thead className="sticky top-0 bg-muted text-left text-xs text-muted-foreground">
                <tr>
                  <th scope="col" className="px-3 py-2 font-medium">Row</th>
                  <th scope="col" className="px-3 py-2 font-medium">Matched on</th>
                  <th scope="col" className="px-3 py-2 font-medium">Result</th>
                  <th scope="col" className="px-3 py-2 font-medium">Details</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {[...preview.rows]
                  .sort((a, b) => Number(b.action === "error") - Number(a.action === "error") || a.line - b.line)
                  .map((r) => (
                    <tr key={r.line} className={r.action === "error" ? "bg-destructive/5" : undefined}>
                      <td className="px-3 py-2 tabular-nums">{r.line}</td>
                      <td className="px-3 py-2 font-mono text-xs">{r.key || "—"}</td>
                      <td className="px-3 py-2">
                        <span className={r.action === "error" ? "font-medium text-destructive" : undefined}>{ACTION_LABEL[r.action]}</span>
                      </td>
                      <td className="px-3 py-2 text-xs text-muted-foreground">
                        {r.errors.length ? r.errors.join(" ") : r.changes.length ? `Changes: ${r.changes.join(", ")}` : ""}
                      </td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <Button type="button" onClick={() => void apply()} disabled={!canApply} aria-busy={pending === "apply"}>
              {pending === "apply" ? "Importing…" : `Import ${toWrite} row${toWrite === 1 ? "" : "s"}`}
            </Button>
            <Button type="button" variant="ghost" onClick={() => reset()} disabled={pending !== null}>
              Cancel
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
