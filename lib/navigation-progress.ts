export const NAVIGATION_START_EVENT = "opstrack:navigation-start";

export type NavigationStartDetail = {
  url: string;
};

export function emitNavigationStart(url: string) {
  if (typeof window === "undefined") return;
  window.dispatchEvent(
    new CustomEvent<NavigationStartDetail>(NAVIGATION_START_EVENT, {
      detail: { url },
    }),
  );
}
