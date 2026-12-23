"use client";

import { useEffect, useState } from "react";
import { apiGet } from "@/lib/client/api";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import type { TenantWallStatus } from "@/lib/db/tenant-walls";

/** ARCH-012: which pilot tables have row level security on, which composite tenant FKs are validated, and whether the policies bind the app's role. */
export function TenantWallsCard() {
  const [data, setData] = useState<TenantWallStatus | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    void apiGet<TenantWallStatus>("/api/platform/operations/tenant-walls").then((r) => {
      if (!live) return;
      if (r.error) setError(r.error.message);
      else setData(r.data);
    });
    return () => {
      live = false;
    };
  }, []);

  return (
    <Card>
      <CardHeader>
        <CardTitle>Database tenant walls</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4 text-sm">
        {error ? <p className="text-destructive">{error}</p> : null}
        {!data && !error ? <p className="text-muted-foreground">Loading…</p> : null}
        {data ? (
          <>
            <div role="status" className="rounded-lg border p-3">
              <p>
                App database role <span className="font-mono">{data.role.role}</span>:{" "}
                {data.role.policiesBind ? (
                  <Badge variant="secondary">policies apply</Badge>
                ) : (
                  <Badge variant="destructive">policies do not apply</Badge>
                )}
              </p>
              {!data.role.policiesBind ? (
                <p className="mt-1 text-xs text-muted-foreground">
                  {data.role.superuser ? "The role is a superuser. " : ""}
                  {data.role.bypassRls ? "The role has BYPASSRLS. " : ""}
                  {data.role.ownsRlsTables ? "The role owns tables without FORCE ROW LEVEL SECURITY. " : ""}
                  Row level security is inert until the app runs as a role without these (see the role split in the runbooks). The app-level tenant guard still applies.
                </p>
              ) : null}
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left">
                <caption className="sr-only">Row level security per table</caption>
                <thead className="text-xs text-muted-foreground">
                  <tr>
                    <th scope="col" className="py-1 pr-3 font-medium">Context</th>
                    <th scope="col" className="py-1 pr-3 font-medium">Table</th>
                    <th scope="col" className="py-1 pr-3 font-medium">Row level security</th>
                    <th scope="col" className="py-1 font-medium">Policies</th>
                  </tr>
                </thead>
                <tbody>
                  {data.rlsTables.map((t) => (
                    <tr key={t.table} className="border-t">
                      <td className="py-1 pr-3">{t.context.replace(/_/g, " ")}</td>
                      <td className="py-1 pr-3 font-mono text-xs">{t.table}</td>
                      <td className="py-1 pr-3">{!t.exists ? "table missing" : t.rlsEnabled ? (t.rlsForced ? "on (forced)" : "on") : "off"}</td>
                      <td className="py-1 tabular-nums">{t.policies}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left">
                <caption className="sr-only">Composite tenant foreign keys</caption>
                <thead className="text-xs text-muted-foreground">
                  <tr>
                    <th scope="col" className="py-1 pr-3 font-medium">Relation</th>
                    <th scope="col" className="py-1 font-medium">Foreign key</th>
                  </tr>
                </thead>
                <tbody>
                  {data.compositeFks.map((f) => (
                    <tr key={f.constraint} className="border-t">
                      <td className="py-1 pr-3 font-mono text-xs">
                        {f.table}.{f.column} → {f.parentTable}
                      </td>
                      <td className="py-1">{!f.exists ? "missing" : f.validated ? "validated" : "new rows only (NOT VALID)"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="text-xs text-muted-foreground">Validated relations are left out of the nightly cross-workspace integrity scan: the database already refuses them.</p>
          </>
        ) : null}
      </CardContent>
    </Card>
  );
}
