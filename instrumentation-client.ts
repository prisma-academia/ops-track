import { emitNavigationStart } from "@/lib/navigation-progress";

export function onRouterTransitionStart(url: string) {
  emitNavigationStart(url);
}
