"use client";

import * as React from "react";
import Link from "next/link";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { PLAN_LIMIT_EVENT } from "@/lib/client/api";

/**
 * SS-005: whenever any API call answers `plan_limit_reached`, offer the way
 * out in place: owners go straight to Billing; other users are told who can
 * change the plan. Mounted once per tenant layout.
 */
export function PlanLimitDialog({ canManageBilling }: { canManageBilling: boolean }) {
  const [message, setMessage] = React.useState<string | null>(null);

  React.useEffect(() => {
    const onLimit = (e: Event) => setMessage((e as CustomEvent<{ message: string }>).detail.message);
    window.addEventListener(PLAN_LIMIT_EVENT, onLimit);
    return () => window.removeEventListener(PLAN_LIMIT_EVENT, onLimit);
  }, []);

  return (
    <AlertDialog open={message !== null} onOpenChange={(open) => !open && setMessage(null)}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>You’ve reached your plan’s limit</AlertDialogTitle>
          <AlertDialogDescription>
            {message}
            {canManageBilling ? null : " Ask your workspace owner to upgrade the plan or add more."}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Not now</AlertDialogCancel>
          {canManageBilling ? (
            <AlertDialogAction asChild>
              <Link href="/admin/workspace/billing">Open billing</Link>
            </AlertDialogAction>
          ) : null}
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
