import { RouteNotFound } from "@/components/route-not-found";

export default function StationNotFound() {
  return <RouteNotFound homeHref="/admin/station" homeLabel="Go to station dashboard" />;
}
