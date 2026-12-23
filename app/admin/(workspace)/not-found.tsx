import { RouteNotFound } from "@/components/route-not-found";

export default function WorkspaceNotFound() {
  return <RouteNotFound homeHref="/admin/command/today" homeLabel="Go to your workspace" />;
}
