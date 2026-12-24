/* global __VU, __ITER */
/**
 * PERF-002: thin HTTP helpers. Requests go to BASE_URL with the api. Host
 * header and the mobile-app headers (bearer token + x-tenant-slug), the way
 * the Station App talks to the server. Every request carries two tags:
 *   name  the route template, so URLs with ids group into one series
 *   kind  read | write | sync | webhook, which the budgets are keyed on
 */
import http from "k6/http";
import { check, fail } from "k6";
import { API_HOST, BASE_URL, MAX_TENANTS, PASSWORD } from "./config.js";

function headers(session, extra) {
  const h = { "content-type": "application/json", host: API_HOST, "x-mobile-app": "1" };
  if (session) {
    h["x-tenant-slug"] = session.slug;
    if (session.token) h.authorization = `Bearer ${session.token}`;
  }
  return Object.assign(h, extra || {});
}

function params(session, name, kind, extra) {
  return Object.assign({ headers: headers(session), tags: { name, kind } }, extra || {});
}

/** The response envelope's data, or null when the body is not the usual { data, error }. */
export function dataOf(res) {
  try {
    const body = res.json();
    return body && typeof body === "object" ? body.data : null;
  } catch {
    return null;
  }
}

export function get(session, path, name, kind = "read", extra) {
  const res = http.get(`${BASE_URL}${path}`, params(session, name, kind, extra));
  check(res, { [`${name} 2xx`]: (r) => r.status >= 200 && r.status < 300 });
  return res;
}

export function post(session, path, body, name, kind = "write", extra) {
  const res = http.post(`${BASE_URL}${path}`, JSON.stringify(body || {}), params(session, name, kind, extra));
  if (!extra || !extra.responseCallback) check(res, { [`${name} 2xx`]: (r) => r.status >= 200 && r.status < 300 });
  return res;
}

/** Raw POST with caller-supplied headers (webhooks: signed body, no session). */
export function postRaw(path, rawBody, extraHeaders, name, kind) {
  return http.post(`${BASE_URL}${path}`, rawBody, { headers: headers(null, extraHeaders), tags: { name, kind } });
}

/** Sign in one synthetic owner (setup only: login is rate limited per address and email). */
export function login(tenant) {
  if (!PASSWORD) fail("Set PERF_PASSWORD to the PERF_SEED_PASSWORD used by seed-scale.");
  const session = { slug: tenant.slug, token: null };
  const res = post(session, "/api/auth/login", { email: tenant.ownerEmail, password: PASSWORD }, "/api/auth/login", "auth");
  const data = dataOf(res);
  if (res.status !== 200 || !data || !data.token) fail(`Login failed for ${tenant.slug}: HTTP ${res.status}.`);
  return { slug: tenant.slug, token: data.token, stations: tenant.stations.map((s) => s.id) };
}

/** setup(): one session per tenant in the manifest (capped by MAX_TENANTS). */
export function loginAll(manifest) {
  const tenants = manifest.tenants.slice(0, Math.min(manifest.tenants.length, MAX_TENANTS));
  return tenants.map(login);
}

/** Every station across the sessions, as { session, stationId }, in a stable order. */
export function allStations(sessions) {
  const out = [];
  for (const s of sessions) for (const id of s.stations) out.push({ session: s, stationId: id });
  return out;
}

/** The session this VU works for (VUs spread across tenants). */
export function sessionForVu(sessions) {
  return sessions[(__VU - 1) % sessions.length];
}

/** A command id unique to this VU and iteration (sync wants 8-64 of [A-Za-z0-9_-]). */
export function commandId(tag, n) {
  return `k6-${tag}-${__VU}-${__ITER}-${n}-${Date.now().toString(36)}`;
}

/** YYYY-MM-DD, `days` before today (UTC is close enough for a date range). */
export function isoDaysAgo(days) {
  return new Date(Date.now() - days * 86400000).toISOString().slice(0, 10);
}
