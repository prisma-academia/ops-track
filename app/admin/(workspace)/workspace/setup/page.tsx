import Link from "next/link";
import { CheckCircle2, Circle, CircleSlash } from "lucide-react";
import { requireTenantPage } from "@/lib/auth/page-guards";
import { hasPermission } from "@/lib/auth/permissions";
import { onboardingChecklist } from "@/lib/onboarding/checklist";
import { columnsOf, IMPORT_ENTITIES, IMPORT_META } from "@/lib/onboarding/imports";
import { PageHeader } from "@/components/shell";
import { SetupStepSkip } from "@/components/onboarding/setup-step-skip";
import { ImportPanel, type ImportOption } from "@/components/onboarding/import-panel";

export const metadata = { title: "Set up your workspace" };

const STATUS_LABEL = { done: "Done", skipped: "Skipped", todo: "To do" } as const;

/**
 * PLAT-003 (US-17.1 / US-17.2, W10): the setup wizard. One page with the
 * go-live checklist (worked out from the data; owners can skip and resume
 * steps) and the spreadsheet imports (template, preview with errors, apply
 * all-or-nothing). Each step links to where it is done by hand.
 */
export default async function SetupPage({ searchParams }: { searchParams: Promise<{ import?: string }> }) {
  const actor = await requireTenantPage();
  const [checklist, params] = await Promise.all([onboardingChecklist(actor.tenantId), searchParams]);
  const modules = new Set(checklist.modules);

  const imports: ImportOption[] = IMPORT_ENTITIES.filter((e) => modules.has(IMPORT_META[e].module)).map((e) => ({
    entity: e,
    label: IMPORT_META[e].label,
    description: IMPORT_META[e].description,
    after: IMPORT_META[e].after ? IMPORT_META[IMPORT_META[e].after!].label : null,
    allowed: hasPermission(actor, IMPORT_META[e].permission),
    columns: columnsOf(e).map((c) => ({ name: c.name, required: c.required, help: c.help })),
  }));
  const initial = imports.find((i) => i.entity === params.import)?.entity ?? imports.find((i) => i.allowed)?.entity ?? null;

  return (
    <div className="flex flex-col gap-8">
      <PageHeader title="Set up your workspace" />

      <section aria-labelledby="setup-checklist" className="flex flex-col gap-4">
        <div className="flex flex-col gap-2">
          <h2 id="setup-checklist" className="text-base font-medium">
            Go-live checklist
          </h2>
          <p className="text-sm text-muted-foreground">
            {checklist.progress.finished} of {checklist.progress.total} steps done or skipped. Steps tick themselves once the data is in place.
            {checklist.next ? (
              <>
                {" "}
                Next: <Link href={checklist.next.href} className="font-medium text-foreground underline underline-offset-4">{checklist.next.title}</Link>.
              </>
            ) : null}
          </p>
          <div
            className="h-1.5 w-full max-w-xl overflow-hidden rounded-full bg-muted"
            role="progressbar"
            aria-label="Setup progress"
            aria-valuemin={0}
            aria-valuemax={checklist.progress.total}
            aria-valuenow={checklist.progress.finished}
          >
            <div className="h-full rounded-full bg-primary" style={{ width: `${checklist.progress.percent}%` }} />
          </div>
        </div>

        <ol className="divide-y rounded-lg border bg-card">
          {checklist.steps.map((s, i) => {
            const isNext = checklist.next?.key === s.key;
            const Icon = s.status === "done" ? CheckCircle2 : s.status === "skipped" ? CircleSlash : Circle;
            return (
              <li key={s.key} className={`flex flex-wrap items-center gap-3 px-4 py-3 ${isNext ? "bg-primary/5" : ""}`}>
                <Icon className={`size-5 shrink-0 ${s.status === "done" ? "text-primary" : "text-muted-foreground"}`} aria-hidden />
                <div className="flex min-w-0 flex-1 flex-col">
                  <span className="text-sm font-medium">
                    {i + 1}. {s.title}
                    {s.count !== null && s.count > 0 ? <span className="ml-2 text-xs font-normal text-muted-foreground">({s.count})</span> : null}
                  </span>
                  <span className="text-xs text-muted-foreground">{STATUS_LABEL[s.status]}</span>
                </div>
                <div className="flex flex-wrap items-center gap-2 text-sm">
                  {s.imports.filter((e) => imports.some((o) => o.entity === e && o.allowed)).length ? (
                    <Link href={`?import=${s.imports.find((e) => imports.some((o) => o.entity === e && o.allowed))}#imports`} className="rounded-md border px-3 py-1.5 hover:bg-muted">
                      Import
                    </Link>
                  ) : null}
                  {s.status !== "done" ? (
                    <Link href={s.href} className="rounded-md border px-3 py-1.5 hover:bg-muted">
                      Open
                    </Link>
                  ) : null}
                  {actor.isOwner && s.status !== "done" ? <SetupStepSkip step={s.key} skipped={s.status === "skipped"} /> : null}
                </div>
              </li>
            );
          })}
        </ol>
      </section>

      <section id="imports" aria-labelledby="setup-imports" className="flex flex-col gap-4 scroll-mt-20">
        <div className="flex flex-col gap-1">
          <h2 id="setup-imports" className="text-base font-medium">
            Import from a spreadsheet
          </h2>
          <p className="text-sm text-muted-foreground">
            Download a template, fill it in, then in Excel choose File, Save as, &quot;CSV UTF-8&quot;. Preview shows what every row will do before
            anything is saved. Rows are matched on their natural key, so importing the same file again changes nothing.
          </p>
        </div>
        {imports.length && initial ? (
          <ImportPanel key={initial} options={imports} initial={initial} />
        ) : (
          <p className="text-sm text-muted-foreground">You don&apos;t have permission to import stations, fleet or customers.</p>
        )}
      </section>
    </div>
  );
}
