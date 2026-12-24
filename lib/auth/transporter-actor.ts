/**
 * FLT-012 (US-10.3): who is signed in to the transporter portal. Every login is
 * a TransporterMember of one transporter company in one workspace; it only
 * ever sees that transporter's trucks, trips, settlements and offers.
 *
 * Roles follow the client portal pattern (COM-003): ADMIN does everything,
 * people included; OPERATIONS answers trip offers; FINANCE disputes
 * settlements and reads statements; VIEWER reads.
 */
export const TRANSPORTER_ROLES = ["ADMIN", "OPERATIONS", "FINANCE", "VIEWER"] as const;
export type TransporterRole = (typeof TRANSPORTER_ROLES)[number];

export const TRANSPORTER_CAPABILITIES = {
  /** Accept or decline a trip offer (choosing the truck and driver). */
  offers: ["ADMIN", "OPERATIONS"],
  /** Dispute a settlement (waiting for approval, or approved: Q20). */
  disputes: ["ADMIN", "FINANCE"],
  /** Invite people, change roles, switch logins off. */
  users: ["ADMIN"],
} as const satisfies Record<string, readonly TransporterRole[]>;
export type TransporterCapability = keyof typeof TRANSPORTER_CAPABILITIES;

export const TRANSPORTER_ROLE_LABEL: Record<TransporterRole, string> = { ADMIN: "Admin", OPERATIONS: "Operations", FINANCE: "Finance", VIEWER: "Viewer" };

export type TransporterActor = {
  kind: "transporter";
  /** The session's user id: the TransporterMember id. */
  userId: string;
  tenantId: string;
  transporterId: string;
  role: TransporterRole;
};

export function transporterCan(actor: Pick<TransporterActor, "role">, capability: TransporterCapability): boolean {
  return (TRANSPORTER_CAPABILITIES[capability] as readonly TransporterRole[]).includes(actor.role);
}
