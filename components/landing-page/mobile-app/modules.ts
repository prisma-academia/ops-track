/** Modules on the mobile app's home screen (ops-track-mobile/app/(tabs)/index.tsx). */
export type MobileModule = {
  title: string;
  subtitle: string;
  description: string;
  icon: string;
  /** Tile tint used in the app, at low opacity. */
  tint: string;
};

export const MOBILE_MODULES: MobileModule[] = [
  {
    title: "Waybill",
    subtitle: "Manage waybills",
    description: "Receive a truck at the station and record the delivery against its waybill.",
    icon: "/assets/icons/mobile/tank-truck.png",
    tint: "#f59e0b15",
  },
  {
    title: "Dipping",
    subtitle: "Record tank levels",
    description: "Enter opening and closing dips for each tank while you are standing next to it.",
    icon: "/assets/icons/mobile/dip-metre.png",
    tint: "#3b82f615",
  },
  {
    title: "Expenses",
    subtitle: "Log and manage expenses",
    description: "Log station spending when it happens, so the ledger balance stays current.",
    icon: "/assets/icons/mobile/sales.png",
    tint: "#10b98115",
  },
  {
    title: "Sales Report",
    subtitle: "Daily Sales Report",
    description: "Prepare the day's sales report on your phone and review earlier ones.",
    icon: "/assets/icons/mobile/report.png",
    tint: "#8b5cf615",
  },
];
