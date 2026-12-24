"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { UserX, UserCheck } from "lucide-react";
import { apiDelete, apiGet, apiPatch } from "@/lib/client/api";
import { useConfirm } from "@/components/ds/confirm-dialog";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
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

type OpenWork = { tickets: number; dsrs: number; candidates: Array<{ id: string; name: string; isOwner: boolean }> };
const UNASSIGNED = "__none";

/** ID-006: offboard (deactivate) or restore a platform staff account; open tickets and data requests go to a chosen colleague (follow-up). */
export function StaffAccess({ userId, active, isSelf, mfaOn = false }: { userId: string; active: boolean; isSelf: boolean; mfaOn?: boolean }) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const endpoint = `/api/platform/users/${userId}`;
  const [work, setWork] = useState<OpenWork | null>(null);
  const [handOverTo, setHandOverTo] = useState(UNASSIGNED);
  const [confirm, dialog] = useConfirm();

  useEffect(() => {
    if (!active || isSelf) return;
    let live = true;
    void apiGet<OpenWork>(`/api/platform/users/${userId}/open-work`).then((res) => {
      if (live && res.data) setWork(res.data);
    });
    return () => {
      live = false;
    };
  }, [active, isSelf, userId]);

  async function deactivate() {
    const to = handOverTo !== UNASSIGNED ? work?.candidates.find((c) => c.id === handOverTo) : null;
    const open = (work?.tickets ?? 0) + (work?.dsrs ?? 0);
    const ok = await confirm({
      title: "Deactivate this account?",
      description: `They are signed out now and cannot sign in again until an admin restores the account.${open ? (to ? ` Their open work goes to ${to.name}.` : " Their open work becomes unassigned.") : ""}`,
      confirmLabel: "Deactivate",
      destructive: true,
    });
    if (!ok) return;
    setPending(true);
    setError(null);
    const res = await apiDelete(handOverTo !== UNASSIGNED ? `${endpoint}?handOverTo=${encodeURIComponent(handOverTo)}` : endpoint);
    setPending(false);
    if (res.error) {
      setError(res.error.message);
      return;
    }
    router.refresh();
  }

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
      {dialog}
      <p className="text-sm text-muted-foreground">
        {active
          ? "Deactivating signs them out everywhere and cancels any password-reset link. Their audit history and everything they created stay."
          : "This account is deactivated. Restoring it unlocks the account and asks for a new password at the next sign-in."}
      </p>
      {active && work && work.tickets + work.dsrs > 0 ? (
        <div className="flex flex-col gap-2 rounded-md border border-border/60 p-3 text-sm">
          <p>
            They hold {work.tickets} open support {work.tickets === 1 ? "ticket" : "tickets"} and {work.dsrs} open data {work.dsrs === 1 ? "request" : "requests"}.
          </p>
          <Label>Hand their open work to</Label>
          <Select value={handOverTo} onValueChange={setHandOverTo}>
            <SelectTrigger className="sm:w-72">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={UNASSIGNED}>No one (leave unassigned)</SelectItem>
              {work.candidates.map((c) => (
                <SelectItem key={c.id} value={c.id}>
                  {c.name}
                  {c.isOwner ? " (owner)" : ""}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      ) : null}
      {active ? (
        <Button variant="destructive" size="sm" className="w-fit gap-2" disabled={pending} onClick={() => void deactivate()}>
          <UserX className="size-4" aria-hidden />
          Deactivate account
        </Button>
      ) : (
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
      )}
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
