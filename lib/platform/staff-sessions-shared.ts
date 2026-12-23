/** CON-001: a live console session as shown on the settings page (client-safe, no database). */
export type StaffSessionRow = {
  /** Opaque handle for signing the session out (never the session id). */
  handle: string;
  userId: string;
  name: string;
  email: string | null;
  isOwner: boolean;
  issuedAt: string;
  lastSeenAt: string | null;
  expiresAt: string;
  twoStep: boolean;
  ip: string | null;
  device: string;
  current: boolean;
};
