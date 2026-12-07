"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  NAVIGATION_START_EVENT,
  type NavigationStartDetail,
} from "@/lib/navigation-progress";

type Phase = "idle" | "loading" | "done";

function currentPath() {
  return window.location.pathname + window.location.search;
}

function pathFromHref(href: string) {
  const url = new URL(href, window.location.href);
  return url.pathname + url.search;
}

export function TopLoadingBar() {
  const [phase, setPhase] = useState<Phase>("idle");
  const [run, setRun] = useState(0);
  const phaseRef = useRef<Phase>("idle");
  const startedAt = useRef(0);
  const startPath = useRef("");
  const sawMarker = useRef(false);
  const absentSince = useRef(0);

  useEffect(() => {
    phaseRef.current = phase;
  }, [phase]);

  useLayoutEffect(() => {
    const begin = () => {
      startedAt.current = performance.now();
      startPath.current = currentPath();
      sawMarker.current = !!document.querySelector("[data-page-loading]");
      absentSince.current = 0;
      if (phaseRef.current !== "loading") {
        setRun((n) => n + 1);
        setPhase("loading");
      }
    };

    if (document.querySelector("[data-page-loading]")) begin();

    const onStart = (event: Event) => {
      const url = (event as CustomEvent<NavigationStartDetail>).detail?.url;
      if (!url) return;
      try {
        const next = new URL(url, window.location.href);
        if (next.origin !== window.location.origin) return;
        if (pathFromHref(url) === currentPath()) return;
      } catch {
        return;
      }
      begin();
    };

    window.addEventListener(NAVIGATION_START_EVENT, onStart);
    return () => window.removeEventListener(NAVIGATION_START_EVENT, onStart);
  }, []);

  useEffect(() => {
    if (phase !== "loading") return;

    let frame = 0;
    const tick = () => {
      const pending = !!document.querySelector("[data-page-loading]");
      const elapsed = performance.now() - startedAt.current;
      const moved = currentPath() !== startPath.current;

      if (pending) {
        sawMarker.current = true;
        absentSince.current = 0;
      } else if (!absentSince.current) {
        absentSince.current = performance.now();
      }

      const absentFor = absentSince.current
        ? performance.now() - absentSince.current
        : 0;
      const pageReady = sawMarker.current && absentFor > 180 && elapsed > 320;
      const navigatedWithoutFallback =
        !sawMarker.current && moved && absentFor > 180 && elapsed > 320;
      const nothingChanged = !sawMarker.current && !moved && elapsed > 700;

      if (!pending && (pageReady || navigatedWithoutFallback || nothingChanged)) {
        setPhase("done");
        return;
      }

      frame = requestAnimationFrame(tick);
    };

    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [phase]);

  useEffect(() => {
    if (phase !== "done") return;
    const timeout = window.setTimeout(() => {
      setPhase((current) => (current === "done" ? "idle" : current));
    }, 380);
    return () => window.clearTimeout(timeout);
  }, [phase]);

  if (phase === "idle") return null;

  return (
    <div
      className="top-loading-bar pointer-events-none fixed inset-x-0 top-0 z-[100] h-[3px] overflow-hidden"
      data-state={phase}
      role="progressbar"
      aria-label="Loading page"
      aria-valuemin={0}
      aria-valuemax={100}
    >
      <div key={run} className="top-loading-bar__fill" />
    </div>
  );
}
