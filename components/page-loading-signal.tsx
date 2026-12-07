/** Present only while a route `loading.tsx` fallback is on screen. */
export function PageLoadingSignal() {
  return <div data-page-loading="" hidden aria-hidden />;
}
