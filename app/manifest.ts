import type { MetadataRoute } from "next";

/**
 * UX-012 (`todov1/11` §6): the web app manifest, so field staff can add the
 * workspace to a phone's home screen and open it full screen. It opens the
 * role home ("Today"); the service worker (public/sw.js) keeps the shell and
 * an offline page available on a bad network.
 */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "OpsTrack",
    short_name: "OpsTrack",
    description: "Fuel station and fleet operations: station days, dispensing, receipts and trips.",
    start_url: "/admin/command/today",
    scope: "/",
    display: "standalone",
    orientation: "portrait",
    background_color: "#ffffff",
    theme_color: "#0f172a",
    icons: [
      { src: "/assets/images/opstrack-icon.png", sizes: "494x502", type: "image/png", purpose: "any" },
      { src: "/assets/images/favicon.png", sizes: "any", type: "image/png", purpose: "any" },
    ],
    shortcuts: [
      { name: "Today", url: "/admin/command/today" },
      { name: "Dispense", url: "/admin/station/clients/dispense" },
    ],
  };
}
