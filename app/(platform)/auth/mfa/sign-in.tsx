"use client";

import { MfaCodeForm } from "@/components/auth/mfa-code-form";

export function MfaSignIn() {
  return <MfaCodeForm onVerified={(r) => window.location.assign(r.redirect)} />;
}
