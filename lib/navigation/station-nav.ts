import { PERMISSIONS } from "@/lib/auth/permissions";
import type { ModuleKey } from "@/lib/tenant/settings";

export interface NavItemConfig {
  href?: string;
  key: string;
  title: string;
  module: ModuleKey | null;
  icon?: string;
  permission: string | null;
  children?: { href: string; key: string; title: string; module: ModuleKey | null; permission: string | null; icon?: string }[];
}

// `module: null` = always shown (Overview, Settings).
export const STATION_NAV: NavItemConfig[] = [
  { href: "/admin/station", key: "overview", title: "Overview", module: null, icon: "DashboardSquare01Icon", permission: null },
  // {
  //   key: "analytics",
  //   title: "Analytics",
  //   module: null,
  //   icon: "IconFileText",
  //   permission: null,
  //   children: [
  //     { href: "/admin/station/commercial", key: "commercial", title: "Commercial", module: null, icon: "IconReportAnalytics", permission: null },
  //     { href: "/admin/station/inventory", key: "inventory", title: "Inventory", module: null, icon: "IconTruck", permission: null },
  //     { href: "/admin/station/operations", key: "operations", title: "Operations", module: null, icon: "IconTruck", permission: null },
  //   ],
  // },
  { href: "/admin/station/stations", key: "stations", title: "Stations", module: "stations" as ModuleKey, icon: "FuelStationIcon", permission: PERMISSIONS.TENANT_STATIONS_READ.key },
  { href: "/admin/station/waybills", key: "waybills", title: "Waybills", module: "operations" as ModuleKey, icon: "TruckDeliveryIcon", permission: PERMISSIONS.TENANT_WAYBILLS_READ.key },
  { href: "/admin/station/prices", key: "prices", title: "Price Control", module: "operations" as ModuleKey, icon: "AnalyticsUpIcon", permission: PERMISSIONS.TENANT_PRICES_READ.key },
  {
    key: "reports",
    title: "Reports",
    module: "operations" as ModuleKey,
    icon: "FileTextIcon",
    permission: null,
    children: [
      { href: "/admin/station/sales-reports", key: "salesReports", title: "Daily Sales Submission", module: "operations" as ModuleKey, icon: "Invoice01Icon", permission: PERMISSIONS.TENANT_SALES_REPORTS_READ.key },
      { href: "/admin/station/sales-pnl", key: "salesPnl", title: "Daily Sales Profit Report", module: "operations" as ModuleKey, icon: "Analytics01Icon", permission: PERMISSIONS.TENANT_SALES_REPORTS_READ.key },
      { href: "/admin/station/delivery-pnl", key: "deliveryPnl", title: "Waybill Profit Report", module: "operations" as ModuleKey, icon: "TruckDeliveryIcon", permission: PERMISSIONS.TENANT_STOCK_REPORTS_READ.key },
    ],
  },
  {
    key: "monitoring",
    title: "Monitoring",
    module: "operations" as ModuleKey,
    icon: "Activity01Icon",
    permission: null,
    children: [
      { href: "/admin/station/dippings", key: "dippings", title: "Dippings", module: "operations" as ModuleKey, icon: "Activity02Icon", permission: PERMISSIONS.TENANT_DIPPINGS_READ.key },
      { href: "/admin/station/stock-movements", key: "stockMovements", title: "Stock Movements", module: "operations" as ModuleKey, icon: "TableIcon", permission: PERMISSIONS.TENANT_STATIONS_READ.key },
      { href: "/admin/station/activity", key: "activity", title: "Activity", module: "operations" as ModuleKey, icon: "Activity01Icon", permission: PERMISSIONS.TENANT_STATIONS_READ.key },
    ],
  },
  {
    key: "finance",
    title: "Finance",
    module: "operations" as ModuleKey,
    icon: "Wallet02Icon",
    permission: null,
    children: [
      { href: "/admin/station/expenses", key: "expenses", title: "Expenses", module: "operations" as ModuleKey, icon: "ReceiptDollarIcon", permission: PERMISSIONS.TENANT_EXPENSES_READ.key },
      { href: "/admin/station/payroll", key: "payroll", title: "Payroll", module: "operations" as ModuleKey, icon: "Wallet01Icon", permission: PERMISSIONS.TENANT_EXPENSES_READ.key },
      { href: "/admin/station/bank-accounts", key: "bankAccounts", title: "Bank Accounts", module: "operations" as ModuleKey, icon: "BankIcon", permission: PERMISSIONS.TENANT_BANK_ACCOUNTS_READ.key },
    ],
  },
  {
    key: "alertsAndNotifications",
    title: "Alert & Notification",
    module: "operations" as ModuleKey,
    icon: "Notification01Icon",
    permission: null,
    children: [
      { href: "/admin/station/notifications", key: "notifications", title: "Notifications", module: "operations" as ModuleKey, icon: "Notification01Icon", permission: PERMISSIONS.TENANT_NOTIFICATIONS_READ.key },
      { href: "/admin/station/tickets", key: "tickets", title: "Tickets", module: "operations" as ModuleKey, icon: "Ticket01Icon", permission: PERMISSIONS.TENANT_WAYBILLS_READ.key },
      // TENANT_TICKETS_READ is preferred; owners always see this. Existing roles keep waybills access via page fallback.
    ],
  },
  {
    key: "management",
    title: "Management",
    module: null,
    icon: "UserGroupIcon",
    permission: null,
    children: [
      { href: "/admin/station/users", key: "users", title: "Users", module: "users" as ModuleKey, icon: "UserAccountIcon", permission: PERMISSIONS.TENANT_STATION_USERS_READ.key },
      { href: "/admin/station/role-templates", key: "roles", title: "Roles & Permissions", module: "roles" as ModuleKey, icon: "Shield01Icon", permission: PERMISSIONS.TENANT_STATION_ROLES_READ.key },
      { href: "/admin/station/clients", key: "clients", title: "Clients", module: "operations" as ModuleKey, icon: "UserGroup02Icon", permission: PERMISSIONS.TENANT_CLIENTS_READ.key },
    ],
  },
  // { href: "/admin/station/table-demo", key: "tableDemo", title: "Table Demo", module: null, icon: "IconTable", permission: null },
];
