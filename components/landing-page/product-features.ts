import {
  Truck,
  FileText,
  Fuel,
  Gauge,
  Wallet,
  LayoutDashboard,
  type LucideIcon,
} from "lucide-react";

import type { LandingStats } from "@/components/landing-page/hero";

/**
 * Single source of truth for what OpsTrack does.
 * Drives both the "Build scalable interfaces" feature tabs and the
 * "Success Stories" section, so the two always tell the same story.
 */
export type ProductFeature = {
  id: string;
  icon: LucideIcon;
  /** Tailwind classes for the icon chip / accent. */
  tone: { chip: string; bar: string; text: string };
  title: string;
  description: string;
  /** Concrete capabilities shown in the preview and used as story outcomes. */
  bullets: string[];
  /** Real platform number to feature, when we have one. */
  stat?: { key: keyof LandingStats; label: string };
  /** Shown when there is no live number for the module. */
  highlight: string;
  /** Outcome-style sentence used by Success Stories. */
  outcome: string;
};

export const PRODUCT_FEATURES: ProductFeature[] = [
  {
    id: "fleet",
    icon: Truck,
    tone: { chip: "bg-sky-500/10 text-sky-500 ring-sky-500/20", bar: "bg-sky-500", text: "text-sky-500" },
    title: "Fleet & Dispatch",
    description:
      "Manage trucks, drivers and transporters in one place, and dispatch loads without re-entering the trip.",
    bullets: ["Truck & driver registry", "One-time and contracted transporters", "Trip dispatch in a few clicks"],
    stat: { key: "trucks", label: "Trucks managed" },
    highlight: "Dispatch to delivery",
    outcome:
      "Dispatchers assign trucks and drivers once, and the same trip follows the load from depot to station.",
  },
  {
    id: "waybills",
    icon: FileText,
    tone: { chip: "bg-violet-500/10 text-violet-500 ring-violet-500/20", bar: "bg-violet-500", text: "text-violet-500" },
    title: "Waybills & Deliveries",
    description:
      "Every waybill is allocated to stations, tracked through arrival and reconciled against what was received.",
    bullets: ["Multi-station allocations", "Arrival verification & photos", "Allocated vs received variance"],
    stat: { key: "transports", label: "Trips tracked" },
    highlight: "Variance caught early",
    outcome:
      "Shortages show up the moment a delivery is confirmed, not at month end, because allocated and received volumes sit side by side.",
  },
  {
    id: "stations",
    icon: Fuel,
    tone: { chip: "bg-emerald-500/10 text-emerald-500 ring-emerald-500/20", bar: "bg-emerald-500", text: "text-emerald-500" },
    title: "Station Sales",
    description:
      "Record daily sales, payments and expenses per station, with approvals and a live ledger for each outlet.",
    bullets: ["PMS, AGO, DPK & LPG sales logs", "POS and transfer payments", "Expenses with approvals"],
    stat: { key: "stations", label: "Stations on the platform" },
    highlight: "Ledger per station",
    outcome:
      "Managers log sales and payments at the pump and owners see revenue, expenses and shortfalls per station straight away.",
  },
  {
    id: "tanks",
    icon: Gauge,
    tone: { chip: "bg-amber-500/10 text-amber-500 ring-amber-500/20", bar: "bg-amber-500", text: "text-amber-500" },
    title: "Tank Dipping & Stock",
    description:
      "Follow tank levels, dipping readings and stock movements so every litre is accounted for.",
    bullets: ["Opening & closing dippings", "Low-stock and critical alerts", "Stock movement history"],
    stat: { key: "tanks", label: "Tanks monitored" },
    highlight: "Every litre accounted for",
    outcome:
      "Tank levels and dipping history are always current, so reorders happen before a station runs dry.",
  },
  {
    id: "finance",
    icon: Wallet,
    tone: { chip: "bg-rose-500/10 text-rose-500 ring-rose-500/20", bar: "bg-rose-500", text: "text-rose-500" },
    title: "Payments & Payroll",
    description:
      "Bank accounts, client payments and staff payroll live next to operations, not in a separate spreadsheet.",
    bullets: ["Bank account tracking", "Client payment records", "Payroll periods & staff"],
    highlight: "Money next to operations",
    outcome:
      "Finance sees payments, expenses and payroll in the same workspace that runs fleet and stations.",
  },
  {
    id: "insights",
    icon: LayoutDashboard,
    tone: { chip: "bg-indigo-500/10 text-indigo-500 ring-indigo-500/20", bar: "bg-indigo-500", text: "text-indigo-500" },
    title: "Dashboards & Map",
    description:
      "Live dashboards, sales heatmaps and a station map with stock health give owners the whole picture at a glance.",
    bullets: ["Sales heatmap & peak hours", "Station map with stock health", "Role-based access"],
    highlight: "Whole business at a glance",
    outcome:
      "Owners open one dashboard to see sales, peak trading hours and which stations need stock, on a map.",
  },
];

export function featureStatValue(feature: ProductFeature, stats?: LandingStats): number | null {
  if (!feature.stat || !stats) return null;
  const value = stats[feature.stat.key];
  return typeof value === "number" ? value : null;
}
