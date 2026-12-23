"use client";

import { MfaCodeForm } from "@/components/auth/mfa-code-form";

export function WorkspaceMfaSignIn() {
  return <MfaCodeForm loginPath="/admin/auth/login" onVerified={(r) => window.location.assign(r.redirect)} />;
}
