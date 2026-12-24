import { RouteNotFound } from "@/components/route-not-found";

export default function FleetNotFound() {
  return <RouteNotFound homeHref="/admin/fleet" homeLabel="Go to fleet dashboard" />;
}
