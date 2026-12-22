import type { Metadata } from "next";
import { HandoffExchange } from "./exchange";

export const metadata: Metadata = { title: "Signing you in", robots: { index: false } };

/** DOM-005 / SS-003: lands a sign-in carried over from another host (see lib/auth/handoff.ts). */
export default function HandoffPage() {
  return (
    <main className="flex min-h-svh items-center justify-center bg-background p-6">
      <HandoffExchange />
    </main>
  );
}
