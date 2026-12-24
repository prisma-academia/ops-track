# 11 — UX, Information Architecture, Design System & Accessibility

> **Status:** Draft v1 · **Depends on:** `02` personas/surfaces, `05` stories, `07` workflows, `12` AI UX patterns · **Feeds:** `18`, `19` (`UX-*`, `A11Y-*`)
> **Evidence:** read-only frontend audit, 2026-12-22. Counts come from grep or scripts. Bundle sizes and contrast values are **estimates** (no `node_modules`, no analyzer run).

---

## 1. Frontend as-is (numbers that drive the plan)

| Fact | Value | Why it matters |
|---|---|---|
| UI code in `"use client"` files | **78.5%** (275 files, ~78.5k lines) | Heavy JS, business logic in the browser |
| Pattern | server `page.tsx` reads Prisma (111 files) → passes **all rows** to a giant client "Manager" (28 managers, 17.5k lines) | Unbounded payloads; untestable UI logic |
| Unbounded `findMany` in pages/layouts | **132 of 166** without `take` | Slows down as tenants grow |
| Server Actions / `useOptimistic` / `revalidateTag` / `'use cache'` | **0** | Every write is `apiPost` + `router.refresh()` (68 calls) |
| API client error handling | `lib/client/api.ts:40,59` `await res.json()` without try/catch/timeout | Stuck spinners; **double dispense risk** on retry (`dispense-terminal.tsx:150-169`, no idempotency key) |
| `use-paginated-query` | no AbortController (`hooks/use-paginated-query.ts:67-99`) | Stale results overwrite newer filters |
| Client zod schemas | 33 inline, **0** shared with server | Client and server validation drift |
| `any` | 371 | Type safety gaps in money screens (`OutgoingPaymentForm.tsx` has 34) |
| Duplicated areas | 3 activity tables (2,756 lines), 3 user areas (2,238), 3 role-template areas (1,157) | Fleet vs Station feel like two products |
| Dead code | ~45 modules / ~3,700 lines (heuristic; re-check before deleting) | Noise; bundle weight |
| `error.tsx` | Fleet module: **0** (70 pages) | Errors fall out of the shell |
| Raw palette classes | 2,245 across 152 files; brand colours (#e76a2f, #000e2d) appear **nowhere**; tenant `primaryColor` never applied | No coherent visual identity |
| Tiny text `text-[9–11px]` | 541 uses | Unreadable on phones and in sunlight |
| "₦" hard-coded / `toLocaleString` | 263 / 537 | Tenant currency/timezone settings ignored; hydration mismatches (server UTC vs browser WAT) |
| i18n | 4 files touch next-intl; `en.json` is 68 lines | Localisation is cosmetic |
| `constant/nigerian-locations.json` | **1.27 MB** imported by 10 client forms | Large client bundles (estimate) |
| PWA / offline / idempotency on web | none | Field screens (dispense, waybill create) fail on weak networks |

---

## 2. UX principles for the revamp

1. **Today first.** Every role lands on a **task inbox** of what needs action, not a menu of tables.
2. **One workspace, many lenses.** Fleet and Station are lenses on one tenant, not two products. Shared admin lives once.
3. **Exceptions over data.** Green items are collapsed; amber and red items are expanded with an "Explain" action (🤖).
4. **Evidence beside numbers.** Every computed figure links to its source rows, photos and audit trail.
5. **Field-grade on phones.** 44 px targets, ≥ 12 px text (16 px for inputs), sunlight-readable light "field" theme, offline-tolerant writes, camera-first capture.
6. **Fast and calm.** Server-rendered, streamed tiles, skeletons that match the layout, optimistic UI only where safe.
7. **Accessible by construction.** Design-system components carry the a11y semantics, so feature code can't forget them.
8. **Speak the user's language.** Plain words, Nigerian units and formats, en/pcm/ha first, AI help in the user's language.

---

## 3. Target information architecture

### 3.1 Surfaces (from `02` §4)

| Surface | Users | Shell | Form factor |
|---|---|---|---|
| **Platform Console** | PA-1 | Console shell | Desktop |
| **Command Center** | EX-1, EX-3 | Workspace shell, "Command" lens | Phone + desktop |
| **Back Office** (Finance & Ops) | EX-2, EX-3, ST-1 | Workspace shell, module lenses | Desktop-first |
| **Station App** | ST-1, ST-2, ST-3 | Expo app (existing) + PWA fallback | Phone, kiosk, offline |
| **Fleet Desk** | FL-1, FL-2 | Workspace shell, "Fleet" lens | Desktop + tablet |
| **Driver** | FL-3 | WhatsApp + lightweight PWA | Low-end Android |
| **Partner Portal** | FL-4, CL-3 | Partner shell | Phone + desktop |
| **Client Portal** | CL-1, CL-2 | Client shell (new) | Phone-first |

### 3.2 Workspace navigation (tenant)

```
[Tenant logo] [Lens: Command | Station | Fleet | Finance] [Scope chip: Org ▸ Station ▸ All]   [⌘K Search] [Inbox 7] [🔔] [Avatar]

Command
  Today (inbox) · Brief · Ask OpsTrack · Exceptions · Approvals · Reports
Station
  Station Days · Tanks & Stock · Receipts · Prices · Tenders & Cash · Clients & Dispense · Equipment & Compliance
Fleet
  Dispatch Board · Orders · Trips · Deliveries · Settlements · Fleet (Trucks, Drivers, Documents) · Partners (Suppliers, Transporters, Depots, Lanes)
Finance
  Ledger · Receivables · Payables · Bank & Reconciliation · Invoices · Expenses · Periods & Close · Tax
Workspace (shared, once)
  Users & Roles · Devices · Organisations & Stations · Policies · Notifications · Integrations · Billing (subscription) · Activity & Audit · Settings
```

- **Routes:** `/admin/command/*`, `/admin/station/*`, `/admin/fleet/*` (fleet moves off the `/admin` root), `/admin/finance/*`, `/admin/workspace/*`. Redirect old paths (301) for bookmarks and the mobile app's deep links.
- **Scope chip** (Org ▸ Station ▸ All) is URL-backed (`?scope=station:abc`), server-validated, and replaces the client-written `active-station-id` cookie (currently set without `SameSite/Secure/max-age`, `app-sidebar.tsx:156`).
- **Settings are reachable by every tenant.** Today `/admin/settings` sits under `(fleet)` and is unreachable for station-only tenants.
- Lens visibility is derived from entitlements and permissions. One permission catalogue (`10` §2.2) replaces the `fleetPermissions`/`stationPermissions` split in the UI.
- Mobile: the sidebar closes on navigation; bottom tab bar on phones (Today · Search · Inbox · More); `aria-current` on active items.

### 3.3 Role homes ("Today")

| Role | Home shows |
|---|---|
| EX-1 Owner | Brief card (🤖 AX-1), portfolio KPIs (litres, ₦ sales, margin, variance %, cash position, receivables, trucks in transit), top exceptions, approvals awaiting me |
| EX-2 Finance | Days awaiting approval, unmatched bank lines, overdue invoices, settlements to approve, period-close checklist |
| EX-3 Area/Ops | Station league table (on-time submission, variance, short/over), exceptions by SLA, risk radar (🤖 AX-6) |
| ST-1 Station manager | Today's Station Day status stepper, tanks (stock, days of cover), receipts expected, price changes scheduled, open exceptions |
| FL-1 Dispatch | Dispatch board (orders to lift × available trucks), trips at risk (late/at depot too long), expiring documents |
| FL-2 Procurement | Orders by stage with counts, depot stock & exposure, supplier credits pending |
| PA-1 Platform | Tenants by health, trials ending, failed jobs/deliveries, security digest |

### 3.4 Search & command (⌘K)
- Today ⌘K searches **nav pages only** (`nav-search-command.tsx`). Target: **entity search** (plate numbers, waybill/order/trip/invoice numbers, clients, drivers, stations, exceptions) via Postgres trigram/full-text, plus **actions** ("New expense", "Open day at Kano Rd", "Record receipt").
- 🤖 Natural-language filters ("PMS variance at Kano stations last week over 200 L") are turned into URL-state filters (needs the server DataTable, §5.3).

---

## 4. Key screen designs (wireframe-level)

### 4.1 Station Day board (ST-1/ST-2/EX-3), the core of W1
```
┌ Kano Rd · Tue 14 Jan 2027 · Status: Closing ●──●──◐──○──○  (Open · Operate · Close · Review · Locked) ┐
│ Tanks                    Opening   Receipts   Meter sales   Closing dip   Book     Variance          │
│ PMS-1  [cm→L]            18,000    0          4,200         13,780        13,800   −20 L (0.48%) ✓   │
│ AGO-1                     9,500    33,000     2,100         40,240        40,400   −160 L (0.4%) ⚠   │
│ Tenders                   Expected ₦4,410,000 · Collected ₦4,350,000 · Short ₦60,000 ⚠ [Explain 🤖] │
│   Cash 1.2m ✓counted · POS 2.1m (3 batches, 2 auto-matched ✓, 1 needs eye ⚠) · Transfers 1.05m ✓     │
│ Attendants  Sani: −₦40k ⚠ · Musa: −₦20k · Ada: ₦0 ✓                                                    │
│ Exceptions (2)  · Missing items (0)                       [Submit day]  (reviewer: [Verify all ✓])   │
└────────────────────────────────────────────────────────────────────────────────────────────────────┘
```
- Status uses **icon + text + colour**. Variance shows litres and %. The tolerance is visible on hover/tap.
- Capture is done in the Station App; the web board is for review, with bulk actions and keyboard shortcuts (`j/k` to move, `v` to verify, `r` to return).

### 4.2 Reconciliation & review
Split view: list (left) → evidence viewer with OCR fields highlighted (right) → match candidates (bank/POS lines) with confidence → actions. 🤖 Approval Copilot chips ("receipt date ≠ day", "RRN seen on 12 Jan at Zaria Rd").

### 4.3 Dispatch board (FL-1)
Columns: Orders to lift (litres remaining) | Suggested trucks (🤖 ranked with reasons) | Trips in progress (state, ETA, demurrage clock) | Exceptions. Drag order → truck (with a keyboard alternative: "Assign" menu).

### 4.4 Command Center (EX-1)
Mobile-first stacked cards: Brief → KPIs (sparklines) → Exceptions → Approvals → Trips. "Ask OpsTrack" input pinned at the bottom on phones. Every number is a link.

### 4.5 Client portal v2 (CL-1)
Shell with URL-routed sections: Overview · Fuel (authorisations, fills) · Vehicles & Drivers · Statements & Invoices · Payments (DVA details, Paystack) · Users · Assistant (🤖 AU-5). Accessible dialogs; paginated ledger; downloadable PDFs.

### 4.6 Fuel dispense terminal (ST-3)
Big-target flow: Scan QR → confirm vehicle photo/plate + driver → litres keypad (`inputMode="decimal"`) → server price & limits shown → Dispense → receipt sent. Idempotency key per attempt; offline rules per `07` W5.

---

## 5. Design system ("Forecourt DS")

### 5.1 Brand & tokens
- **Brand:** orange `#e76a2f` (accent fill) and navy `#000e2d` (primary text/surfaces), from `note.txt`; secondary `#da7545`.
- **Contrast rules (estimates; verify with tooling):** white on `#e76a2f` ≈ 3.2:1, so **don't use it for text**. Navy on orange ≈ 5.9:1 is OK. Use a darker orange (~`#b54a1a`, ≈ 5.3:1 on white) for links/text.
- **Semantic tokens:** `--success`, `--warning`, `--danger`, `--info`, `--neutral`, each with `fg/bg/border` pairs meeting 4.5:1 for text and 3:1 for UI.
- **Tenant theming:** apply the tenant `primaryColor` as an accent token only after a contrast check (auto-pick an accessible foreground); the brand remains for platform surfaces.
- **Themes:** Light (default), **Field** (high-contrast light for sunlight), Dark (opt-in). Today `defaultTheme="dark"` is forced (`app/layout.tsx:46`).
- **Type scale:** 12 / 14 / 16 / 18 / 20 / 24 / 30 / 36. **No text below 12 px**; inputs 16 px on mobile (prevents iOS zoom); tabular numerals for money and litres.
- **Spacing/radius/elevation** tokens; motion tokens with `prefers-reduced-motion` alternatives.

### 5.2 Component inventory (one of each)

| Need | Keep/Build | Replace/remove |
|---|---|---|
| Card | shadcn `ui/card` | `components/shell.tsx` Card (13 users) |
| Table | **`DataTable` v2**: server pagination/sort/filter in URL state, saved views, row-link pattern (real `<a>`), `aria-sort`, labelled search, sticky header, virtualisation, streaming CSV/XLSX export of the **full** result | legacy `components/data-table.tsx` (27), raw `<table>` (14 files) |
| Forms | RHF + shared zod (`packages/domain-contracts`), shadcn `Field` with `aria-describedby`, required indicator with text, draft autosave for long forms | `components/form-field.tsx`, ad-hoc `useState` forms (12) |
| Number/money/litres | `MoneyInput`, `LitresInput` (`inputMode="decimal"`, locale formatting, Decimal strings) | `NumberInput` (`type="text"`, no `inputMode`), raw `type="number"` (19) |
| Status | `StatusBadge` (icon + label + colour, from the lifecycle enums in `06`) | colour-only dots |
| Feedback | toast (sonner), `AlertDialog` for confirmations, inline banners | `alert()` (~15), `confirm()` (8), hand-rolled `fixed inset-0` modals (4 files) |
| Empty/error/loading | `EmptyState` (with CTA), `ErrorState` (with requestId), layout-matched skeletons | 121 ad-hoc "No … found" strings |
| Evidence | `EvidenceViewer` (zoom, rotate, OCR overlays, before/after), `CameraCapture` (`capture="environment"`, compression) | `accept="image/*"` only |
| Money display | `<Money value currency />`, `<Litres />`, `<BusinessDate />` from `lib/format` | 263 hard-coded "₦", "Liters/Litres/L" variants |
| Icons | **lucide** only | hugeicons (48 files), tabler (0 uses, remove) |
| Maps | MapLibre (self-hosted worker & styles) | leaflet + react-leaflet (dead file), unpkg worker |
| Combobox | cmdk-based | `@base-ui/react` (single use) |
| Charts | Recharts with a DS wrapper (accessible summaries, table fallback, patterns + colour), lazy-loaded | dead chart files |
| AI | `AiSuggestion`, `ExplainButton`, `CopilotPanel`, `ConfidenceField`, `SourcesList` (`12` §7) | — |

Documented in Storybook (or Ladle) with a11y and visual tests; tokens exported to Figma (Figma MCP / Code Connect, `17`).

### 5.3 Formatting layer (`lib/format`)
- `Intl.NumberFormat`/`DateTimeFormat` + `date-fns-tz`, driven by tenant/user locale, currency (**NGN** default) and timezone (**Africa/Lagos** default).
- Business dates always come from the server (`BusinessDate` strings), so there are no client-side day-boundary computations. This fixes the `formatHumanReadableDateOnly` UTC slice bug and SSR/CSR hydration mismatches (`lib/utils.ts:19-86`).
- One unit vocabulary: "L" in tables, "litres" in prose (en-NG spelling).

---

## 6. Frontend architecture changes

| Change | Detail |
|---|---|
| **Server-first pages** | RSC fetch via query handlers with pagination; client islands for interaction only; split the 25 largest files (start with `OutgoingPaymentForm` 1,715, `transport-details-manager` 1,563, `sales-report-details` 1,351, `deliveries-details-manager` 1,337, `client-portal-dashboard` 1,235, `station-details-manager` 1,200) |
| **Mutations** | Server Actions via `defineAction` for web forms (`08` §4), `useOptimistic`/`useTransition` for safe updates, `revalidateTag` per entity; keep `/api/v1` for mobile |
| **Client data** | Where client fetching remains (filters, infinite lists): TanStack Query (abort, dedupe, retry, cache) instead of `use-paginated-query` |
| **API client hardening** | try/catch, timeout (AbortSignal), typed `ApiError` with requestId, retry with backoff for idempotent calls, **`Idempotency-Key` on every POST** |
| **Route states** | `error.tsx` + `not-found.tsx` inside every module shell; detail-page skeletons; streaming with `Suspense` per tile (fleet overview currently blocks on 15 queries) |
| **Bundle hygiene** | Move `nigerian-locations.json` (1.27 MB) behind `/api/geo/states/:id` (states+LGAs list ~20 KB inline); break the `components/tables` barrel (recharts + dnd-kit in every table route); lazy-load charts, dnd-kit and maps; bundle analyzer budget in CI (`14` §5) |
| **Layouts** | Parallelise the 5–7 sequential Prisma calls in module layouts (`Promise.all` + cache) |
| **Metadata** | `title` on every page (only 10 of 152 today), breadcrumbs on detail pages |
| **Dead code** | Remove after verification: `inventory-alerts-manager`, `invitation-modal` (or revive in F3), `ledger-table-shell`, `comp-331/543/545`, `print-delivery-invoice`, `leaflet-map`, dead charts, legacy `AppShell`, starter SVGs in `public/` |
| **Documents** | Server-generated PDFs (invoice, waybill, receipt, statement) via a worker job with a QR verification URL and signed share links (WhatsApp/email). Replaces three print mechanisms and HTML-as-`.xls` export |
| **Real-time** | SSE endpoint fed by Redis pub/sub for inbox counts, day status and trip updates; fix the platform bell calling the tenant inbox API (`header-v2.tsx:80-89`) |
| **PWA** | `app/manifest.ts`, service worker (shell + reference data cache), offline banner, outbox queue for field screens (dispense, receipt, expense) for the web fallback of the Station App |

---

## 7. Accessibility plan (WCAG 2.2 AA)

### 7.1 Findings to fix (from audit, severity-ordered)

| # | Issue | WCAG | Fix |
|---|---|---|---|
| A1 | Clickable table rows via `onClick` + `router.push` (32 tables) | 2.1.1, 4.1.2 | Row-link pattern: real `<Link>` in the primary cell, stretched-link styling, keyboard focus |
| A2 | Hand-rolled modals without dialog role, focus trap, Escape, focus return; "✕" without label | 2.1.2, 2.4.3, 4.1.2 | Radix Dialog/AlertDialog only; lint rule banning `fixed inset-0` modals |
| A3 | Sort headers are clickable `<div>`; no `aria-sort` | 2.1.1, 1.3.1 | `<button>` in `<th>` + `aria-sort` |
| A4 | Search fields with placeholder only | 1.3.1, 3.3.2 | Visible or `sr-only` label |
| A5 | 25 of 96 icon buttons without accessible name | 4.1.2 | Required `label` prop on `IconButton` (type-enforced) |
| A6 | Contrast failures (teal primary with white ≈ 3.6:1; emerald-600 small text ≈ 3.8:1) | 1.4.3 | New tokens; contrast tests on tokens in CI |
| A7 | Errors not linked to fields (`aria-describedby` used once) | 3.3.1, 1.3.1 | `Field` component wires `aria-describedby`/`aria-invalid` |
| A8 | Weak focus ring (~22% opacity) | 2.4.7, 1.4.11 | 2 px solid focus ring token with ≥ 3:1 contrast |
| A9 | No skip link; sticky header may obscure focus | 2.4.1, 2.4.11 | Skip link; `scroll-padding-top` |
| A10 | Page titles missing (142 pages) | 2.4.2 | Metadata per page |
| A11 | No reduced-motion handling; infinite `animate-ping` | 2.2.2, 2.3.3 | `motion-safe:` variants; stop infinite animations |
| A12 | Colour-only status dots and charts | 1.4.1 | `StatusBadge`; chart patterns + labels |
| A13 | Tabs without tab semantics (client portal) | 4.1.2 | Radix Tabs + URL state |
| A14 | Avatar menu trigger without name | 4.1.2 | Label "Account menu" |
| A15 | Small targets (`xs` 24 px; 173 small-button uses) | 2.5.8 | Field screens: 44 px minimum; back office: 32 px minimum |

### 7.2 Process
- **Automated:** `eslint-plugin-jsx-a11y`, axe in Playwright e2e for every journey (`16` QA-007), Storybook a11y addon, token contrast tests.
- **Manual:** keyboard-only and screen-reader passes (NVDA + Chrome, TalkBack on Android for Station App flows) per phase; a usability test with real attendants at a forecourt (sunlight, gloves, noise).
- **Definition of done:** no new axe violations; keyboard path documented for each new screen.
- Tooling: `impeccable` (audit/harden), `redesign-existing-projects`, Playwright/Chrome DevTools MCP (`17`).

---

## 8. Localisation & language
- Extract strings with next-intl across all surfaces (today ~1% coverage). Message IDs per feature; ICU plurals; DomainError codes → localised messages.
- **Locales:** `en-NG` (default), `pcm` (Nigerian Pidgin), `ha` (Hausa) in Phase 2–3; `yo`, `ig` next. **Per-user locale** (today only per tenant).
- AI-assisted translation with human review by native speakers; glossary of domain terms (dip, waybill, AGO, DPK, PMS, LPG, demurrage) in `02` §6.
- Numbers/currency per locale but **always ₦/NGN**; dates in the station timezone.
- Voice input (AU-8) after the STT decision (`20` Q-08).

---

## 9. Research & validation plan
1. **Contextual inquiry** (2 weeks, Phase 1): 4 stations (urban/rural, 2 tenants), 2 fleet desks, 1 finance team. Shadow a full day close and a truck discharge.
2. **Prototype tests** of Station Day board, reconciliation view, dispatch board, client fuel authorisation (Figma via MCP `17`, then coded prototypes).
3. **Pilot** with one tenant (dual-run, `08` §13), measuring time-to-submit, review time, error rates and SUS score.
4. **Ongoing:** in-app feedback on AI suggestions; quarterly UX review against the north-star metrics.

## 10. UX success metrics
| Metric | Baseline (to measure) | Target |
|---|---|---|
| Time to submit a station day | ~? (shadowing) | < 30 min after close |
| Reviewer time per station-day | ? | < 5 min (with auto-match) |
| Tasks completed on phone (exec) | ? | ≥ 60% of exec sessions on mobile succeed without desktop |
| SUS score (station managers) | ? | ≥ 75 |
| axe violations on key journeys | many | 0 serious/critical |
| Support tickets per 100 users/month | ? | −50% after revamp |
