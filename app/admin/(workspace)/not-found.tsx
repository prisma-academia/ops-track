import { RouteNotFound } from "@/components/route-not-found";

export default function WorkspaceNotFound() {
  return <RouteNotFound homeHref="/admin" homeLabel="Go to your workspace" />;
}
