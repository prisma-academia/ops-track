import Link from "next/link";
import type { PublicLegalDocument } from "@/lib/platform/legal-public";

const longDate = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-NG", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });

/**
 * PLAT-004: /terms and /privacy on the marketing site: which version
 * applies, its link, and any version already published for a later date.
 */
export function LegalDocumentPage({ d }: { d: PublicLegalDocument }) {
  return (
    <main className="mx-auto flex min-h-[60vh] max-w-2xl flex-col gap-4 px-6 py-16">
      <h1 className="text-3xl font-semibold tracking-tight">{d.label}</h1>
      {d.current ? (
        <p className="text-muted-foreground">
          Version {d.current.version}, in force since {longDate(d.current.effectiveFrom)}.
          {d.current.note ? ` ${d.current.note}` : ""}
        </p>
      ) : (
        <p className="text-muted-foreground">The {d.label.toLowerCase()} has not been published here yet.</p>
      )}
      {d.current?.url ? (
        <p>
          <a className="font-medium underline underline-offset-4" href={d.current.url} rel="noopener">
            Read version {d.current.version}
          </a>
        </p>
      ) : (
        <p className="text-muted-foreground">To get a copy, ask us through the demo form and we will send it to you.</p>
      )}
      {d.upcoming ? (
        <p className="text-sm text-muted-foreground">
          Version {d.upcoming.version} takes effect on {longDate(d.upcoming.effectiveFrom)}.
          {d.upcoming.url ? (
            <>
              {" "}
              <a className="underline underline-offset-4" href={d.upcoming.url} rel="noopener">
                Read it now
              </a>
              .
            </>
          ) : null}
        </p>
      ) : null}
      <p className="pt-4 text-sm">
        <Link href="/" className="underline underline-offset-4">Back to the home page</Link>
        {" · "}
        <Link href="/demo" className="underline underline-offset-4">Book a demo</Link>
      </p>
    </main>
  );
}
