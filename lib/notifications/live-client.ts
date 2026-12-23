/**
 * NOT-006 follow-up (browser side): the header bell owns the one EventSource
 * per tab and re-broadcasts each `update` hint as a window event, so screens
 * can react without opening a second stream. Pure browser helpers; no server
 * imports.
 */
export const LIVE_UPDATE_EVENT = "opstrack:live-update";

export type LiveUpdateHint = { kind: "station_day" | "trip"; id: string; status: string | null };

export function parseLiveUpdate(data: string): LiveUpdateHint | null {
  try {
    const u = JSON.parse(data) as Partial<LiveUpdateHint>;
    if ((u.kind !== "station_day" && u.kind !== "trip") || typeof u.id !== "string") return null;
    return { kind: u.kind, id: u.id, status: typeof u.status === "string" ? u.status : null };
  } catch {
    return null;
  }
}

export function emitLiveUpdate(hint: LiveUpdateHint) {
  window.dispatchEvent(new CustomEvent<LiveUpdateHint>(LIVE_UPDATE_EVENT, { detail: hint }));
}
