"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { UserX, UserCheck } from "lucide-react";
import { apiDelete, apiPatch } from "@/lib/client/api";
import { Button } from "@/components/ui/button";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";

/** ID-006: offboard (deactivate) or restore a platform staff account. */
export function StaffAccess({ userId, active, isSelf, mfaOn = false }: { userId: string; active: boolean; isSelf: boolean; mfaOn?: boolean }) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const endpoint = `/api/platform/users/${userId}`;

  async function run() {
    setPending(true);
    setError(null);
    const res = active ? await apiDelete(endpoint) : await apiPatch(endpoint, { status: "ACTIVE" });
    setPending(false);
    if (res.error) {
      setError(res.error.message);
      return;
    }
    router.refresh();
  }

  async function resetMfa() {
    setPending(true);
    setError(null);
    const res = await apiDelete(`${endpoint}/mfa`);
    setPending(false);
    if (res.error) {
      setError(res.error.message);
      return;
    }
    router.refresh();
  }

  if (isSelf) return <p className="mt-4 text-sm text-muted-foreground">This is your account. Another admin can deactivate it.</p>;

  return (
    <div className="mt-4 flex flex-col gap-3">
      <p className="text-sm text-muted-foreground">
        {active
          ? "Deactivating signs them out everywhere and cancels any password-reset link. Their audit history and everything they created stay."
          : "This account is deactivated. Restoring it unlocks the account and asks for a new password at the next sign-in."}
      </p>
      <AlertDialog>
        <AlertDialogTrigger asChild>
          <Button variant={active ? "destructive" : "outline"} size="sm" className="w-fit gap-2" disabled={pending}>
            {active ? <UserX className="size-4" aria-hidden /> : <UserCheck className="size-4" aria-hidden />}
            {active ? "Deactivate account" : "Restore account"}
          </Button>
        </AlertDialogTrigger>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{active ? "Deactivate this account?" : "Restore this account?"}</AlertDialogTitle>
            <AlertDialogDescription>
              {active
                ? "They are signed out now and cannot sign in again until an admin restores the account."
                : "They will be able to sign in again after setting a new password."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={run}>{active ? "Deactivate" : "Restore"}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      {mfaOn && active ? (
        <AlertDialog>
          <AlertDialogTrigger asChild>
            <Button variant="outline" size="sm" className="w-fit" disabled={pending}>
              Reset two-step sign-in
            </Button>
          </AlertDialogTrigger>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Reset their authenticator?</AlertDialogTitle>
              <AlertDialogDescription>
                For a lost or replaced phone. They are signed out and sign in with their password only until they set up two-step sign-in again.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>Cancel</AlertDialogCancel>
              <AlertDialogAction onClick={resetMfa}>Reset</AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      ) : null}
      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}
    </div>
  );
}
