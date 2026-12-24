/**
 * UX-003: one navigation catalogue for the tenant workspace, organised in
 * lenses (`todov1/11` §3.2). Replaces the separate FLEET_NAV and station NAV
 * arrays that lived in the two module layouts. Pure: the layouts pass in what
 * the person and tenant have, and get back only the lenses and items they
 * may see.
 *
 * Adding a page: put it in the lens it belongs to, with the module that owns
 * the page and the permission its page guard checks. Hrefs are the new
 * canonical URLs (`lib/workspace/routes.ts`).
 */
import { PERMISSIONS } from "@/lib/auth/permissions";
import { LENS_ORDER, type LensId, type LensNav, type LensNavItem } from "./lens";

type ModuleGate = "FLEET" | "STATION" | "ANY";

export type NavDef = {
  key: string;
  title: string;
  href?: string;
  icon?: string;
  /** Module whose pages these are; a tenant without it never sees the item. */
  module: ModuleGate;
  /**
   * Permission the page guard checks. FLEET items check the person's fleet
   * permissions only (fleet nav must not inherit station grants such as
   * tenant.users:read); STATION and ANY items check the merged set.
   */
  permission?: string | null;
  /** Station feature switch from tenant settings (`enabledModules`). */
  feature?: string | null;
  ownerOnly?: boolean;
  /** Extra switch the layout decides (self-serve billing, AI). */
  flag?: "billing" | "ai";
  /**
   * Items that exist once per module until the areas are merged (users,
   * roles…). When only one of a pair is visible it shows `soloTitle`.
   */
  pair?: string;
  soloTitle?: string;
  /**
   * A merged Workspace page with a fleet and a station half: shown when the
   * person passes any of these gates (`module`, `permission` and `feature`
   * on the item itself are then ignored).
   */
  anyOf?: readonly NavGate[];
  children?: NavDef[];
};

/** What one module half of a page checks: module, station feature switch, permission. */
export type NavGate = { module: Exclude<ModuleGate, "ANY">; permission?: string | null; feature?: string | null };

export type WorkspaceModule = NavGate["module"];

type LensDef = { id: LensId; title: string; items: NavDef[] };

const P = PERMISSIONS;

/**
 * UX-003 follow-up: Workspace pages that used to exist once per module and
 * are now one page with a module tab. The gates are what each half's page
 * guard (and the old nav item) checked.
 */
export const MERGED_PAGES = {
  activity: [
    { module: "FLEET", permission: P.TENANT_FLEET_ACTIVITY_READ.key },
    { module: "STATION", feature: "operations", permission: P.TENANT_STATIONS_READ.key },
  ],
  notifications: [
    { module: "FLEET", permission: P.TENANT_FLEET_NOTIFICATIONS_READ.key },
    { module: "STATION", feature: "operations", permission: P.TENANT_NOTIFICATIONS_READ.key },
  ],
} as const satisfies Record<string, readonly NavGate[]>;

export type MergedPage = keyof typeof MERGED_PAGES;

/**
 * UX-003 follow-up: Command pages that serve both modules. The gates mirror
 * each page's own guard (app/admin/(workspace)/command/*), so fleet-only
 * staff with fleet grants see the items their pages already let them open.
 */
export const COMMAND_PAGES = {
  center: [
    { module: "FLEET", permission: P.TENANT_FLEET_TRANSPORTS_READ.key },
    { module: "FLEET", permission: P.TENANT_FLEET_REPORTS_READ.key },
    { module: "STATION", permission: P.TENANT_STATION_DAY_APPROVE.key },
  ],
  exceptions: [
    { module: "FLEET", permission: P.TENANT_FLEET_TRANSPORTS_READ.key },
    { module: "FLEET", permission: P.TENANT_FLEET_TRUCKS_READ.key },
    { module: "STATION", permission: P.TENANT_TICKETS_READ.key },
  ],
} as const satisfies Record<string, readonly NavGate[]>;

export const LENS_CATALOGUE: readonly LensDef[] = [
  {
    id: "command",
    title: "Command",
    items: [
      // UX-004: Today, Command Center and Exceptions live under (workspace), so
      // fleet-only tenants have them too; each page shows what the tenant runs.
      { key: "today", title: "Today", href: "/admin/command/today", icon: "InboxIcon", module: "ANY" },
      { key: "commandCenter", title: "Command Center", href: "/admin/command/center", icon: "Activity01Icon", module: "ANY", anyOf: COMMAND_PAGES.center },
      { key: "exceptions", title: "Exceptions", href: "/admin/command/exceptions", icon: "Ticket01Icon", module: "ANY", anyOf: COMMAND_PAGES.exceptions },
      { key: "approvals", title: "Approvals", href: "/admin/command/approvals", icon: "InboxIcon", module: "STATION", feature: "operations", permission: P.TENANT_STATION_DAY_APPROVE.key },
    ],
  },
  {
    id: "station",
    title: "Station",
    items: [
      { key: "stationOverview", title: "Overview", href: "/admin/station", icon: "DashboardSquare01Icon", module: "STATION" },
      { key: "stations", title: "Stations", href: "/admin/station/stations", icon: "FuelStationIcon", module: "STATION", feature: "stations", permission: P.TENANT_STATIONS_READ.key },
      {
        key: "stationDays",
        title: "Station Days",
        icon: "Invoice01Icon",
        module: "STATION",
        feature: "operations",
        children: [
          { key: "salesReports", title: "Daily Sales Submission", href: "/admin/station/sales-reports", icon: "Invoice01Icon", module: "STATION", feature: "operations", permission: P.TENANT_SALES_REPORTS_READ.key },
          { key: "dippings", title: "Dippings", href: "/admin/station/dippings", icon: "Activity02Icon", module: "STATION", feature: "operations", permission: P.TENANT_DIPPINGS_READ.key },
          { key: "stockMovements", title: "Stock Movements", href: "/admin/station/stock-movements", icon: "TableIcon", module: "STATION", feature: "operations", permission: P.TENANT_STATIONS_READ.key },
          { key: "openingBalances", title: "Opening balances", href: "/admin/station/opening-balances", icon: "Analytics01Icon", module: "STATION", feature: "operations", permission: P.TENANT_PROFIT_REPORTS_READ.key },
          { key: "measurementMode", title: "Dip vs meter", href: "/admin/station/measurement-mode", icon: "Activity02Icon", module: "STATION", feature: "operations", permission: P.TENANT_STATION_DAY_APPROVE.key },
        ],
      },
      { key: "waybills", title: "Receipts (Waybills)", href: "/admin/station/waybills", icon: "TruckDeliveryIcon", module: "STATION", feature: "operations", permission: P.TENANT_WAYBILLS_READ.key },
      // INV-003: stock moved between the tenant's stations; INV-004: days of cover and reorder suggestions.
      { key: "stockTransfers", title: "Transfers", href: "/admin/station/transfers", icon: "TankerTruckIcon", module: "STATION", feature: "operations", permission: P.TENANT_STATIONS_READ.key },
      { key: "daysOfCover", title: "Days of cover", href: "/admin/station/reorder", icon: "Analytics01Icon", module: "STATION", feature: "operations", permission: P.TENANT_STATIONS_READ.key },
      { key: "prices", title: "Price Control", href: "/admin/station/prices", icon: "AnalyticsUpIcon", module: "STATION", feature: "operations", permission: P.TENANT_PRICES_READ.key },
      { key: "clients", title: "Clients & Dispense", href: "/admin/station/clients", icon: "UserGroup02Icon", module: "STATION", feature: "operations", permission: P.TENANT_CLIENTS_READ.key },
      {
        key: "stationReports",
        title: "Reports",
        icon: "FileTextIcon",
        module: "STATION",
        feature: "operations",
        children: [
          { key: "salesPnl", title: "Daily Sales Profit Report", href: "/admin/station/sales-pnl", icon: "Analytics01Icon", module: "STATION", feature: "operations", permission: P.TENANT_SALES_REPORTS_READ.key },
          { key: "deliveryPnl", title: "Waybill Profit Report", href: "/admin/station/delivery-pnl", icon: "TruckDeliveryIcon", module: "STATION", feature: "operations", permission: P.TENANT_STOCK_REPORTS_READ.key },
          // STN-012: per-attendant short/over, share of shortages and speed, with reasons.
          { key: "scorecards", title: "Attendant scorecards", href: "/admin/station/scorecards", icon: "UserGroup02Icon", module: "STATION", feature: "operations", permission: P.TENANT_STATION_DAY_APPROVE.key },
          // STN-013: generator hours, fuel and power cost per litre sold, by month.
          { key: "powerReport", title: "Generator & power", href: "/admin/station/power-report", icon: "Activity01Icon", module: "STATION", feature: "operations", permission: P.TENANT_STATIONS_READ.key },
          // EXC-001 (US-4.4): cash shortages charged to staff, per person.
          // R2-2: day approvers and owners only (same as scorecards).
          { key: "staffReceivables", title: "Staff receivables", href: "/admin/station/staff-receivables", icon: "UserGroup02Icon", module: "STATION", feature: "operations", permission: P.TENANT_STATION_DAY_APPROVE.key },
          // Q26 follow-up: an attendant's own scorecard, nobody else's.
          { key: "myScorecard", title: "My scorecard", href: "/admin/station/my-card", icon: "UserAccountIcon", module: "STATION", feature: "operations", permission: P.TENANT_SHIFTS_READ.key },
        ],
      },
      // TENANT_TICKETS_READ is preferred; existing roles keep waybills access via the page fallback.
      { key: "tickets", title: "Tickets", href: "/admin/station/tickets", icon: "Ticket01Icon", module: "STATION", feature: "operations", permission: P.TENANT_WAYBILLS_READ.key },
    ],
  },
  {
    id: "fleet",
    title: "Fleet",
    items: [
      { key: "fleetOverview", title: "Overview", href: "/admin/fleet", icon: "DashboardSquare01Icon", module: "FLEET", permission: P.TENANT_FLEET_READ.key },
      { key: "dispatch", title: "Dispatch Board", href: "/admin/fleet/dispatch", icon: "Route01Icon", module: "FLEET", permission: P.TENANT_FLEET_TRANSPORTS_WRITE.key },
      { key: "orders", title: "Orders", href: "/admin/fleet/orders", icon: "ShoppingCart01Icon", module: "FLEET", permission: P.TENANT_FLEET_ORDERS_READ.key },
      { key: "transports", title: "Transports", href: "/admin/fleet/transports", icon: "TankerTruckIcon", module: "FLEET", permission: P.TENANT_FLEET_TRANSPORTS_READ.key },
      { key: "deliveries", title: "Sales Deliveries", href: "/admin/fleet/deliveries", icon: "ReceiptDollarIcon", module: "FLEET", permission: P.TENANT_FLEET_SALES_READ.key },
      {
        key: "fleetAssets",
        title: "Fleet",
        icon: "TruckIcon",
        module: "FLEET",
        children: [
          { key: "trucks", title: "Trucks", href: "/admin/fleet/trucks", icon: "TruckIcon", module: "FLEET", permission: P.TENANT_FLEET_TRUCKS_READ.key },
          { key: "drivers", title: "Drivers", href: "/admin/fleet/drivers", icon: "SteeringIcon", module: "FLEET", permission: P.TENANT_FLEET_DRIVERS_READ.key },
          // FLT-007 follow-up: every truck's and driver's documents, expired and expiring first.
          { key: "fleetCompliance", title: "Documents", href: "/admin/fleet/compliance", icon: "FileTextIcon", module: "FLEET", permission: P.TENANT_FLEET_TRUCKS_READ.key },
        ],
      },
      {
        key: "partners",
        title: "Partners",
        icon: "Building01Icon",
        module: "FLEET",
        children: [
          { key: "fleetClients", title: "B2B Clients", href: "/admin/fleet/customers", icon: "Contact01Icon", module: "FLEET", permission: P.TENANT_FLEET_CUSTOMERS_READ.key },
          { key: "parties", title: "Counterparties", href: "/admin/fleet/parties", icon: "UserGroupIcon", module: "FLEET", permission: P.TENANT_FLEET_CUSTOMERS_READ.key },
          { key: "suppliers", title: "Suppliers", href: "/admin/fleet/suppliers", icon: "DistributionIcon", module: "FLEET", permission: P.TENANT_FLEET_SUPPLIERS_READ.key },
          { key: "transporters", title: "Transporters", href: "/admin/fleet/transporters", icon: "Building02Icon", module: "FLEET", permission: P.TENANT_FLEET_TRUCKS_READ.key },
          { key: "depots", title: "Depots", href: "/admin/fleet/depots", icon: "Factory01Icon", module: "FLEET", permission: P.TENANT_FLEET_READ.key },
          // DM-007: places, lanes and rate cards (master data), and the review of free-text places on older trips.
          { key: "places", title: "Places & lanes", href: "/admin/fleet/places", icon: "MapPinIcon", module: "FLEET", permission: P.TENANT_FLEET_READ.key },
        ],
      },
      {
        key: "fleetReports",
        title: "Reports",
        icon: "Analytics01Icon",
        module: "FLEET",
        children: [
          { key: "fleetPnlReport", title: "Profit & Loss", href: "/admin/fleet/fleet-pnl-report", icon: "FileTextIcon", module: "FLEET", permission: P.TENANT_FLEET_REPORTS_READ.key },
          { key: "stationPerformance", title: "Station Performance", href: "/admin/fleet/station-performance", icon: "Store01Icon", module: "FLEET", permission: P.TENANT_FLEET_REPORTS_READ.key },
          { key: "transportReport", title: "Transport Report", href: "/admin/fleet/reports/transport", icon: "TruckDeliveryIcon", module: "FLEET", permission: P.TENANT_FLEET_REPORTS_READ.key },
          // FLT-008: paid-not-lifted product, supplier credit notes, stock in transit. FLT-009: turnaround, demurrage, losses per lane.
          { key: "exposure", title: "Depot stock & exposure", href: "/admin/fleet/exposure", icon: "Factory01Icon", module: "FLEET", permission: P.TENANT_FLEET_REPORTS_READ.key },
          { key: "laneAnalytics", title: "Lane analytics", href: "/admin/fleet/lane-analytics", icon: "Route01Icon", module: "FLEET", permission: P.TENANT_FLEET_REPORTS_READ.key },
        ],
      },
    ],
  },
  {
    id: "finance",
    title: "Finance",
    items: [
      {
        key: "ledgers",
        title: "Ledger",
        icon: "Wallet01Icon",
        module: "FLEET",
        children: [
          { key: "deliveriesLedger", title: "Deliveries Ledger", href: "/admin/finance/ledger/deliveries", icon: "ReceiptDollarIcon", module: "FLEET", permission: P.TENANT_FLEET_LEDGER_READ.key },
          { key: "transportsLedger", title: "Transport Ledger", href: "/admin/finance/ledger/transports", icon: "TruckDeliveryIcon", module: "FLEET", permission: P.TENANT_FLEET_LEDGER_READ.key },
          { key: "expensesLedger", title: "Expenses Ledger", href: "/admin/finance/ledger/expenses", icon: "Wallet02Icon", module: "FLEET", permission: P.TENANT_FLEET_LEDGER_READ.key },
        ],
      },
      { key: "payments", title: "Payments", href: "/admin/finance/payments", icon: "CreditCardIcon", module: "FLEET", permission: P.TENANT_FLEET_PAYMENTS_READ.key },
      { key: "fleetBankAccounts", title: "Fleet bank accounts", soloTitle: "Bank Accounts", pair: "bankAccounts", href: "/admin/finance/bank-accounts", icon: "BankIcon", module: "FLEET", permission: P.TENANT_FLEET_BANK_ACCOUNTS_READ.key },
      { key: "stationBankAccounts", title: "Station bank accounts", soloTitle: "Bank Accounts", pair: "bankAccounts", href: "/admin/station/bank-accounts", icon: "BankIcon", module: "STATION", feature: "operations", permission: P.TENANT_BANK_ACCOUNTS_READ.key },
      { key: "clientInvoices", title: "Invoices", href: "/admin/finance/invoices", icon: "Invoice01Icon", module: "STATION", feature: "operations", permission: P.TENANT_CLIENTS_READ.key },
      { key: "collections", title: "Collections", href: "/admin/finance/collections", icon: "Invoice02Icon", module: "STATION", feature: "operations", permission: P.TENANT_CLIENTS_READ.key },
      { key: "expenses", title: "Expenses", href: "/admin/finance/expenses", icon: "ReceiptDollarIcon", module: "STATION", feature: "operations", permission: P.TENANT_EXPENSES_READ.key },
      { key: "profitAndLoss", title: "Profit & Loss", href: "/admin/finance/profit-and-loss", icon: "Analytics01Icon", module: "STATION", feature: "operations", permission: P.TENANT_PROFIT_REPORTS_READ.key },
      { key: "monthEnd", title: "Periods & Close", href: "/admin/finance/close", icon: "Calculator01Icon", module: "STATION", feature: "operations", permission: P.TENANT_STATION_DAY_APPROVE.key },
      // DM-008: receivables / payables ageing (party_ageing read model). DM-009: the transporter fee variance report signed off before cut-over.
      { key: "ageing", title: "Receivables & payables", href: "/admin/finance/ageing", icon: "Wallet02Icon", module: "ANY", permission: P.TENANT_PROFIT_REPORTS_READ.key },
      { key: "feeVariance", title: "Fee variance sign-off", href: "/admin/finance/fee-variance", icon: "ShieldCheckIcon", module: "FLEET", ownerOnly: true },
      { key: "ownerDrawings", title: "Owner drawings", href: "/admin/finance/owner-drawings", icon: "Wallet02Icon", module: "STATION", feature: "operations", ownerOnly: true },
      // FIN-007/008/010: bank statement reconciliation, POS terminal register and settlements, accounting exports.
      { key: "bankReconciliation", title: "Bank reconciliation", href: "/admin/finance/bank-reconciliation", icon: "BankIcon", module: "ANY", permission: P.TENANT_BANK_ACCOUNTS_READ.key },
      { key: "posTerminals", title: "POS terminals", href: "/admin/finance/pos-terminals", icon: "CreditCardIcon", module: "STATION", feature: "operations", permission: P.TENANT_BANK_ACCOUNTS_READ.key },
      { key: "accountingExports", title: "Accounting exports", href: "/admin/finance/exports", icon: "FileSpreadsheetIcon", module: "ANY", permission: P.TENANT_PROFIT_REPORTS_READ.key },
      // FIN-011: VAT/WHT rules, tax report, NRS e-invoice settings and failure queue.
      { key: "tax", title: "Tax", href: "/admin/finance/tax", icon: "Calculator01Icon", module: "ANY", permission: P.TENANT_PROFIT_REPORTS_READ.key },
    ],
  },
  {
    id: "workspace",
    title: "Workspace",
    items: [
      {
        key: "usersAndRoles",
        title: "Users & Roles",
        icon: "UserGroupIcon",
        module: "ANY",
        children: [
          { key: "fleetUsers", title: "Fleet users", soloTitle: "Users", pair: "users", href: "/admin/fleet/users", icon: "UserAccountIcon", module: "FLEET", permission: P.TENANT_USERS_READ.key },
          { key: "stationUsers", title: "Station users", soloTitle: "Users", pair: "users", href: "/admin/station/users", icon: "UserAccountIcon", module: "STATION", feature: "users", permission: P.TENANT_STATION_USERS_READ.key },
          { key: "fleetRoles", title: "Fleet roles", soloTitle: "Roles & Permissions", pair: "roles", href: "/admin/fleet/role-templates", icon: "Shield01Icon", module: "FLEET", permission: P.TENANT_ROLES_READ.key },
          { key: "stationRoles", title: "Station roles", soloTitle: "Roles & Permissions", pair: "roles", href: "/admin/station/role-templates", icon: "Shield01Icon", module: "STATION", feature: "roles", permission: P.TENANT_STATION_ROLES_READ.key },
          // ID-007: people whose permissions differ from their role template (re-apply with a diff).
          { key: "fleetRoleDrift", title: "Fleet role drift", soloTitle: "Role drift", pair: "roleDrift", href: "/admin/workspace/role-drift?module=FLEET", icon: "Shield01Icon", module: "FLEET", permission: P.TENANT_USERS_READ.key },
          { key: "stationRoleDrift", title: "Station role drift", soloTitle: "Role drift", pair: "roleDrift", href: "/admin/workspace/role-drift?module=STATION", icon: "Shield01Icon", module: "STATION", feature: "users", permission: P.TENANT_STATION_USERS_READ.key },
          // ID-004: shared station phones and the PINs on them.
          { key: "stationKiosks", title: "Station kiosks", href: "/admin/station/kiosks", icon: "ShieldCheckIcon", module: "STATION", feature: "users", permission: P.TENANT_STATION_USERS_READ.key },
        ],
      },
      { key: "organizations", title: "Organisations", href: "/admin/workspace/organizations", icon: "FuelStationIcon", module: "FLEET", permission: P.TENANT_FLEET_ORGANIZATIONS_READ.key },
      // UX-003 follow-up: one page each, with a Fleet / Station tab when both apply.
      { key: "notifications", title: "Notifications", href: "/admin/workspace/notifications", icon: "Notification01Icon", module: "ANY", anyOf: MERGED_PAGES.notifications },
      { key: "activity", title: "Activity & Audit", href: "/admin/workspace/activity", icon: "Activity01Icon", module: "ANY", anyOf: MERGED_PAGES.activity },
      // PLAT-003: go-live checklist and spreadsheet imports.
      { key: "setup", title: "Setup & imports", href: "/admin/workspace/setup", icon: "TableIcon", module: "ANY", ownerOnly: true },
      // ARCH-014: outbound webhooks (signed events to the tenant's own systems).
      { key: "webhooks", title: "Webhooks", href: "/admin/workspace/webhooks", icon: "DistributionIcon", module: "ANY", ownerOnly: true },
      { key: "billing", title: "Billing", href: "/admin/workspace/billing", icon: "CreditCardIcon", module: "ANY", ownerOnly: true, flag: "billing" },
      { key: "ai", title: "AI assistant", href: "/admin/workspace/ai", icon: "AnalyticsUpIcon", module: "ANY", ownerOnly: true, flag: "ai" },
      // CON-009: ask OpsTrack support (every signed-in staff member).
      { key: "help", title: "Help & support", href: "/admin/workspace/help", icon: "InboxIcon", module: "ANY" },
      // Settings sits under (workspace), so station-only tenants reach it too.
      { key: "settings", title: "Settings", href: "/admin/workspace/settings", icon: "IconSettings", module: "ANY", permission: P.TENANT_FLEET_SETTINGS_READ.key },
    ],
  },
];

export type NavAccess = {
  isOwner: boolean;
  /** Merged station + fleet permissions (what `hasPermission` checks). */
  permissions: ReadonlySet<string>;
  /** The person's fleet permissions only. */
  fleetPermissions: ReadonlySet<string>;
  hasFleet: boolean;
  hasStation: boolean;
  /** Station feature switches (tenant settings + active modules, lower case). */
  enabledFeatures: readonly string[];
  flags: { billing: boolean; ai: boolean };
  /**
   * Q21: modules this workspace can't use yet, shown to owners as items in
   * the Workspace lens that open Billing: `locked` = not in the plan,
   * `available` = in the plan but not switched on (the owner turns it on there).
   */
  moduleOffers?: ReadonlyArray<{ module: WorkspaceModule; state: "locked" | "available" }>;
};

const MODULE_TITLES: Record<WorkspaceModule, string> = { FLEET: "Fleet", STATION: "Station" };

/** Q21: the owner's locked / switch-on items, appended at the end of the Workspace lens. */
function moduleOfferItems(access: NavAccess): NavDef[] {
  if (!access.isOwner || !access.moduleOffers?.length) return [];
  return access.moduleOffers.map(({ module, state }) =>
    state === "locked"
      ? { key: `moduleLocked${module}`, title: `${MODULE_TITLES[module]} (not in plan)`, href: `/admin/workspace/billing?upsell=${module}#modules`, icon: "LockIcon", module: "ANY" as const }
      : { key: `moduleOff${module}`, title: `Turn on ${MODULE_TITLES[module]}`, href: "/admin/workspace/billing#modules", icon: "LockIcon", module: "ANY" as const },
  );
}

function passesGate(gate: { module: ModuleGate; permission?: string | null; feature?: string | null }, access: NavAccess): boolean {
  if (gate.module === "FLEET" && !access.hasFleet) return false;
  if (gate.module === "STATION" && !access.hasStation) return false;
  if (gate.feature && !access.enabledFeatures.includes(gate.feature)) return false;
  if (!gate.permission || access.isOwner) return true;
  const set = gate.module === "FLEET" ? access.fleetPermissions : access.permissions;
  return set.has(gate.permission);
}

/** The module halves of a merged Workspace page this person may open, fleet first. */
export function mergedPageModules(page: MergedPage, access: NavAccess): WorkspaceModule[] {
  return MERGED_PAGES[page].filter((gate) => passesGate(gate, access)).map((gate) => gate.module);
}

function visible(def: NavDef, access: NavAccess): boolean {
  if (def.flag && !access.flags[def.flag]) return false;
  if (def.ownerOnly && !access.isOwner) return false;
  if (def.anyOf) return def.anyOf.some((gate) => passesGate(gate, access));
  return passesGate(def, access);
}

function filterItems(defs: NavDef[], access: NavAccess): NavDef[] {
  const out: NavDef[] = [];
  for (const def of defs) {
    if (!visible(def, access)) continue;
    if (def.children) {
      const children = filterItems(def.children, access);
      if (children.length === 0) continue;
      out.push({ ...def, children });
    } else {
      out.push(def);
    }
  }
  return out;
}

function countPairs(defs: NavDef[], acc: Map<string, number>) {
  for (const def of defs) {
    if (def.pair) acc.set(def.pair, (acc.get(def.pair) ?? 0) + 1);
    if (def.children) countPairs(def.children, acc);
  }
}

function toNav(defs: NavDef[], pairs: Map<string, number>): LensNavItem[] {
  return defs.map((def) => {
    const title = def.pair && def.soloTitle && pairs.get(def.pair) === 1 ? def.soloTitle : def.title;
    let children = def.children ? toNav(def.children, pairs) : undefined;
    // A group left with one child shows that page directly.
    if (children && children.length === 1) {
      const only = children[0]!;
      return { title: only.title, href: only.href, icon: only.icon ?? def.icon };
    }
    if (children && children.length === 0) children = undefined;
    return { title, href: def.href, icon: def.icon, children };
  });
}

function firstHref(items: LensNavItem[]): string | undefined {
  for (const item of items) {
    if (item.href) return item.href;
    const inner = item.children ? firstHref(item.children) : undefined;
    if (inner) return inner;
  }
  return undefined;
}

/** The lenses (and items) this person may see, in the IA order. Empty lenses are dropped. */
export function buildLenses(access: NavAccess, catalogue: readonly LensDef[] = LENS_CATALOGUE): LensNav[] {
  const offers = moduleOfferItems(access);
  const filtered = catalogue.map((lens) => ({ lens, items: lens.id === "workspace" ? [...filterItems(lens.items, access), ...offers] : filterItems(lens.items, access) }));
  const pairs = new Map<string, number>();
  for (const f of filtered) countPairs(f.items, pairs);
  const lenses: LensNav[] = [];
  for (const id of LENS_ORDER) {
    const f = filtered.find((x) => x.lens.id === id);
    if (!f || f.items.length === 0) continue;
    const items = toNav(f.items, pairs);
    const home = firstHref(items);
    if (!home) continue;
    lenses.push({ id, title: f.lens.title, home, items });
  }
  return lenses;
}
