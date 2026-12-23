// UX-003: Settings lives in the shared Workspace (every tenant, station-only
// ones included). The page itself still sits in app/admin/(fleet)/settings
// until that folder moves here; `/admin/settings` redirects to this URL.
export { default } from "@/app/admin/(fleet)/settings/page";
