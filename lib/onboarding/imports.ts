import { z } from "zod";
import { prisma } from "@/lib/db/client";
import { DomainError } from "@/lib/api/domain-error";
import { StockMovementService } from "@/lib/inventory/stock-movement-service";
import { PERMISSIONS, type PermissionKey } from "@/lib/auth/permissions";

/**
 * PLAT-003 (US-17.2): spreadsheet imports. Download a template, fill it in
 * (Excel: "Save as CSV"), preview every row with its errors, then apply.
 *
 * Imports are idempotent: each row is matched on a natural key (station
 * code, station + tank name, transporter name, truck plate, driver phone),
 * so a row already in the system is updated or left alone, never doubled.
 * Nothing is written if any row has an error.
 */
export const IMPORT_ENTITIES = ["stations", "tanks", "pumps", "transporters", "trucks", "drivers", "customers"] as const;
export type ImportEntity = (typeof IMPORT_ENTITIES)[number];
export const MAX_ROWS = 2000;

/**
 * What each import needs and how the setup screen shows it, in the order
 * they should be run (stations before tanks before pumps; transporters
 * before trucks and drivers).
 */
export const IMPORT_META: Record<ImportEntity, { label: string; description: string; module: "STATION" | "FLEET"; permission: PermissionKey; after: ImportEntity | null }> = {
  stations: { label: "Stations", description: "Code, name and location of each station.", module: "STATION", permission: PERMISSIONS.TENANT_STATIONS_WRITE.key, after: null },
  tanks: { label: "Tanks", description: "Tanks per station with product, capacity and today's litres.", module: "STATION", permission: PERMISSIONS.TENANT_STATIONS_WRITE.key, after: "stations" },
  pumps: { label: "Pumps and nozzles", description: "Pumps per station, the tank each draws from, and its nozzles.", module: "STATION", permission: PERMISSIONS.TENANT_STATIONS_WRITE.key, after: "tanks" },
  transporters: { label: "Transporters", description: "Haulage companies, your own fleet included.", module: "FLEET", permission: PERMISSIONS.TENANT_FLEET_WRITE.key, after: null },
  trucks: { label: "Trucks", description: "Plate, transporter and tank capacity.", module: "FLEET", permission: PERMISSIONS.TENANT_FLEET_WRITE.key, after: "transporters" },
  drivers: { label: "Drivers", description: "Name, transporter, phone and licence.", module: "FLEET", permission: PERMISSIONS.TENANT_FLEET_WRITE.key, after: "transporters" },
  customers: { label: "Customers", description: "Who you deliver to: contact details (balances go in Opening balances).", module: "FLEET", permission: PERMISSIONS.TENANT_FLEET_CUSTOMERS_WRITE.key, after: null },
};

type Column = { name: string; required: boolean; example: string; help: string };
export type RowResult = { line: number; key: string; action: "create" | "update" | "unchanged" | "error"; errors: string[]; changes: string[] };

/** RFC 4180 CSV: quoted fields, doubled quotes, commas and newlines inside quotes. Also `;` when the header uses it. */
export function parseCsv(text: string): string[][] {
  const src = text.replace(/^\uFEFF/, "");
  const firstLine = src.split(/\r?\n/, 1)[0] ?? "";
  const sep = (firstLine.match(/;/g)?.length ?? 0) > (firstLine.match(/,/g)?.length ?? 0) ? ";" : ",";
  const rows: string[][] = [];
  let row: string[] = [], field = "", quoted = false;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (quoted) {
      if (c === '"' && src[i + 1] === '"') { field += '"'; i++; }
      else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"' && field === "") quoted = true;
    else if (c === sep) { row.push(field); field = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && src[i + 1] === "\n") i++;
      row.push(field); rows.push(row); row = []; field = "";
    } else field += c;
  }
  if (field !== "" || row.length) { row.push(field); rows.push(row); }
  return rows.filter((r) => r.some((f) => f.trim() !== ""));
}

const csvCell = (v: string) => (/[",\n;]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
const num = (label: string) => z.string().trim().transform((v, ctx) => { const n = Number(v.replace(/,/g, "")); if (!v || !Number.isFinite(n) || n < 0) { ctx.addIssue({ code: "custom", message: `${label} must be a number.` }); return z.NEVER; } return n; });
const optText = z.string().trim().transform((v) => v || undefined);
const product = z.string().trim().toUpperCase().pipe(z.enum(["PMS", "AGO", "DPK", "LPG"], { message: "Product must be PMS, AGO, DPK or LPG." }));
const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, " ");
const plateKey = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, "");
const phoneKey = (s: string) => { const d = s.replace(/\D/g, ""); return d.startsWith("234") ? `0${d.slice(3)}` : d; };
/** "A/B", "A / B", "A|B" → ["A", "B"]. */
const nozzleNames = (s: string) => s.split(/[/|]/).map((n) => n.trim()).filter(Boolean);

type Spec = {
  columns: Column[];
  row: z.ZodType<Record<string, unknown>>;
  key: (r: Record<string, unknown>) => string;
};

const SPECS: Record<ImportEntity, Spec> = {
  stations: {
    columns: [
      { name: "code", required: true, example: "KAN-01", help: "Your short code for the station; unique." },
      { name: "name", required: true, example: "Zaria Road", help: "Station name." },
      { name: "state", required: false, example: "Kano", help: "State." },
      { name: "lga", required: false, example: "Nassarawa", help: "Local government area." },
      { name: "address", required: false, example: "12 Zaria Road", help: "Street address." },
    ],
    row: z.object({ code: z.string().trim().min(1, "Code is required.").max(40), name: z.string().trim().min(2, "Name is required.").max(120), state: optText, lga: optText, address: optText }),
    key: (r) => norm(String(r.code)),
  },
  tanks: {
    columns: [
      { name: "station_code", required: true, example: "KAN-01", help: "Code of a station already set up (or in the stations import)." },
      { name: "tank_name", required: true, example: "PMS Tank 1", help: "Unique within the station." },
      { name: "product", required: true, example: "PMS", help: "PMS, AGO, DPK or LPG." },
      { name: "capacity_litres", required: true, example: "33000", help: "Safe fill capacity in litres." },
      { name: "opening_litres", required: false, example: "12500", help: "Litres in the tank today (new tanks only; recorded through the stock ledger)." },
    ],
    row: z.object({ station_code: z.string().trim().min(1, "Station code is required."), tank_name: z.string().trim().min(1, "Tank name is required.").max(80), product, capacity_litres: num("Capacity"), opening_litres: z.string().trim().transform((v, ctx) => { if (!v) return undefined; const n = Number(v.replace(/,/g, "")); if (!Number.isFinite(n) || n < 0) { ctx.addIssue({ code: "custom", message: "Opening litres must be a number." }); return z.NEVER; } return n; }) }),
    key: (r) => `${norm(String(r.station_code))}/${norm(String(r.tank_name))}`,
  },
  pumps: {
    columns: [
      { name: "station_code", required: true, example: "KAN-01", help: "Code of a station already set up (or in the stations import)." },
      { name: "pump_name", required: true, example: "Pump 1", help: "Unique within the station." },
      { name: "tank_name", required: true, example: "PMS Tank 1", help: "The tank this pump draws from (in the same station)." },
      { name: "nozzles", required: true, example: "A/B", help: "Nozzle names separated by /. Nozzles are added, never removed." },
    ],
    row: z.object({
      station_code: z.string().trim().min(1, "Station code is required."),
      pump_name: z.string().trim().min(1, "Pump name is required.").max(80),
      tank_name: z.string().trim().min(1, "Tank name is required."),
      nozzles: z.string().trim().transform((v, ctx) => {
        const names = nozzleNames(v);
        if (!names.length) { ctx.addIssue({ code: "custom", message: "Give at least one nozzle name (e.g. A/B)." }); return z.NEVER; }
        if (names.length > 12) { ctx.addIssue({ code: "custom", message: "At most 12 nozzles per pump." }); return z.NEVER; }
        if (new Set(names.map(norm)).size !== names.length) { ctx.addIssue({ code: "custom", message: "Nozzle names repeat." }); return z.NEVER; }
        return names.join("/");
      }),
    }),
    key: (r) => `${norm(String(r.station_code))}/${norm(String(r.pump_name))}`,
  },
  transporters: {
    columns: [
      { name: "name", required: true, example: "Own fleet", help: "Transporter (haulage company) name; unique." },
      { name: "phone", required: false, example: "08031234567", help: "Office phone." },
      { name: "email", required: false, example: "ops@haulage.example.com", help: "Email." },
      { name: "contact_person", required: false, example: "Sani Bello", help: "Who you deal with." },
    ],
    row: z.object({ name: z.string().trim().min(2, "Name is required.").max(120), phone: optText, email: z.string().trim().transform((v) => v || undefined).pipe(z.email("Email isn't valid.").optional()), contact_person: optText }),
    key: (r) => norm(String(r.name)),
  },
  trucks: {
    columns: [
      { name: "plate_number", required: true, example: "KAN-123-XY", help: "Plate number; unique." },
      { name: "transporter", required: true, example: "Own fleet", help: "Name of a transporter already set up (or in the transporters import)." },
      { name: "capacity_litres", required: true, example: "45000", help: "Tank capacity in litres." },
      { name: "truck_number", required: false, example: "T-07", help: "Your fleet number." },
      { name: "brand", required: false, example: "MAN", help: "Make." },
    ],
    row: z.object({ plate_number: z.string().trim().min(3, "Plate number is required.").max(20), transporter: z.string().trim().min(1, "Transporter is required."), capacity_litres: num("Capacity"), truck_number: optText, brand: optText }),
    key: (r) => plateKey(String(r.plate_number)),
  },
  drivers: {
    columns: [
      { name: "first_name", required: true, example: "Musa", help: "First name." },
      { name: "last_name", required: true, example: "Abdullahi", help: "Last name." },
      { name: "transporter", required: true, example: "Own fleet", help: "Name of a transporter already set up (or in the transporters import)." },
      { name: "phone", required: false, example: "08039876543", help: "Matched on this when given; otherwise on name and transporter." },
      { name: "licence_number", required: false, example: "KAN12345AA01", help: "Driver's licence number." },
      { name: "licence_expiry", required: false, example: "2027-06-30", help: "YYYY-MM-DD." },
    ],
    row: z.object({ first_name: z.string().trim().min(1, "First name is required."), last_name: z.string().trim().min(1, "Last name is required."), transporter: z.string().trim().min(1, "Transporter is required."), phone: optText, licence_number: optText, licence_expiry: z.string().trim().transform((v, ctx) => { if (!v) return undefined; if (!/^\d{4}-\d{2}-\d{2}$/.test(v) || Number.isNaN(Date.parse(v))) { ctx.addIssue({ code: "custom", message: "Licence expiry must be YYYY-MM-DD." }); return z.NEVER; } return v; }) }),
    key: (r) => (r.phone ? `tel:${phoneKey(String(r.phone))}` : `${norm(String(r.first_name))} ${norm(String(r.last_name))}@${norm(String(r.transporter))}`),
  },
  customers: {
    columns: [
      { name: "name", required: true, example: "Northern Haulage Ltd", help: "Customer name; unique." },
      { name: "email", required: false, example: "accounts@customer.example.com", help: "Email." },
      { name: "phone", required: false, example: "08031112222", help: "Office phone." },
      { name: "address", required: false, example: "5 Bank Road", help: "Street address." },
      { name: "state", required: false, example: "Kaduna", help: "State." },
      { name: "lga", required: false, example: "Kaduna North", help: "Local government area." },
      { name: "contact_person", required: false, example: "Amina Yusuf", help: "Who you deal with." },
      { name: "contact_phone", required: false, example: "08035556666", help: "Their phone." },
    ],
    row: z.object({ name: z.string().trim().min(2, "Name is required.").max(160), email: z.string().trim().transform((v) => v || undefined).pipe(z.email("Email isn't valid.").optional()), phone: optText, address: optText, state: optText, lga: optText, contact_person: optText, contact_phone: optText }),
    key: (r) => norm(String(r.name)),
  },
};

export function templateCsv(entity: ImportEntity): string {
  const cols = SPECS[entity].columns;
  return [cols.map((c) => c.name).join(","), cols.map((c) => csvCell(c.example)).join(",")].join("\r\n") + "\r\n";
}
export const columnsOf = (entity: ImportEntity) => SPECS[entity].columns;

/** Rows as objects keyed by template column; unknown or missing required columns are a file-level error. */
function readRows(entity: ImportEntity, csv: string) {
  const rows = parseCsv(csv);
  if (rows.length < 2) throw new DomainError(400, "validation_error", "The file has no rows under the header.");
  if (rows.length - 1 > MAX_ROWS) throw new DomainError(400, "validation_error", `Import at most ${MAX_ROWS} rows at a time.`);
  const header = rows[0].map((h) => h.trim().toLowerCase().replace(/\s+/g, "_"));
  const cols = SPECS[entity].columns;
  const missing = cols.filter((c) => c.required && !header.includes(c.name)).map((c) => c.name);
  if (missing.length) throw new DomainError(400, "validation_error", `Missing column${missing.length > 1 ? "s" : ""}: ${missing.join(", ")}. Start from the template.`);
  return rows.slice(1).map((cells, i) => ({ line: i + 2, raw: Object.fromEntries(cols.map((c) => [c.name, cells[header.indexOf(c.name)] ?? ""])) }));
}

type Existing = Map<string, Record<string, unknown> & { id: string }>;

/** What is already in the system, by the same keys the rows use. */
async function loadExisting(entity: ImportEntity, tenantId: string): Promise<{ byKey: Existing; refs: Map<string, string> }> {
  switch (entity) {
    case "stations": {
      const rows = await prisma.station.findMany({ where: { tenantId }, select: { id: true, code: true, name: true, state: true, lga: true, location: true } });
      return { byKey: new Map(rows.map((r) => [norm(r.code), { ...r, address: r.location }])), refs: new Map() };
    }
    case "tanks": {
      const [stations, tanks] = await Promise.all([
        prisma.station.findMany({ where: { tenantId }, select: { id: true, code: true } }),
        prisma.tank.findMany({ where: { tenantId }, select: { id: true, name: true, productType: true, capacity: true, station: { select: { code: true } } } }),
      ]);
      return { byKey: new Map(tanks.map((t) => [`${norm(t.station.code)}/${norm(t.name)}`, { id: t.id, product: t.productType, capacity_litres: Number(t.capacity) }])), refs: new Map(stations.map((s) => [norm(s.code), s.id])) };
    }
    case "pumps": {
      const [stations, tanks, pumps] = await Promise.all([
        prisma.station.findMany({ where: { tenantId }, select: { id: true, code: true } }),
        prisma.tank.findMany({ where: { tenantId }, select: { id: true, name: true, station: { select: { code: true } } } }),
        prisma.pump.findMany({ where: { tenantId }, select: { id: true, name: true, tankId: true, station: { select: { code: true } }, tank: { select: { name: true } }, nozzles: { select: { name: true } } } }),
      ]);
      const refs = new Map<string, string>(stations.map((s) => [norm(s.code), s.id]));
      for (const t of tanks) refs.set(`tank:${norm(t.station.code)}/${norm(t.name)}`, t.id);
      return {
        byKey: new Map(pumps.map((p) => [`${norm(p.station.code)}/${norm(p.name)}`, { id: p.id, tank_name: norm(p.tank.name), nozzles: p.nozzles.map((n) => n.name).join("/") }])),
        refs,
      };
    }
    case "customers": {
      const rows = await prisma.customer.findMany({ where: { tenantId }, select: { id: true, name: true, email: true, phone: true, address: true, state: true, lga: true, contactPerson: true, contactPhone: true } });
      return {
        byKey: new Map(rows.map((r) => [norm(r.name), { id: r.id, email: r.email ?? undefined, phone: r.phone ?? undefined, address: r.address ?? undefined, state: r.state ?? undefined, lga: r.lga ?? undefined, contact_person: r.contactPerson ?? undefined, contact_phone: r.contactPhone ?? undefined }])),
        refs: new Map(),
      };
    }
    case "transporters": {
      const rows = await prisma.transporter.findMany({ where: { tenantId }, select: { id: true, name: true, phone: true, email: true, contactPerson: true } });
      return { byKey: new Map(rows.map((r) => [norm(r.name), { id: r.id, phone: r.phone ?? undefined, email: r.email ?? undefined, contact_person: r.contactPerson ?? undefined }])), refs: new Map() };
    }
    case "trucks": {
      const [transporters, trucks] = await Promise.all([
        prisma.transporter.findMany({ where: { tenantId }, select: { id: true, name: true } }),
        prisma.truck.findMany({ where: { tenantId }, select: { id: true, name: true, plateNumber: true, capacityLiters: true, truckNumber: true, truckBrand: true, transporterId: true } }),
      ]);
      return { byKey: new Map(trucks.map((t) => [plateKey(t.plateNumber ?? t.name), { id: t.id, capacity_litres: Number(t.capacityLiters), truck_number: t.truckNumber ?? undefined, brand: t.truckBrand ?? undefined, transporterId: t.transporterId }])), refs: new Map(transporters.map((t) => [norm(t.name), t.id])) };
    }
    case "drivers": {
      const [transporters, drivers] = await Promise.all([
        prisma.transporter.findMany({ where: { tenantId }, select: { id: true, name: true } }),
        prisma.driver.findMany({ where: { tenantId }, select: { id: true, firstName: true, lastName: true, phone: true, licenseNumber: true, licenseExpiryDate: true, transporterId: true, transporter: { select: { name: true } } } }),
      ]);
      const byKey: Existing = new Map();
      for (const d of drivers) {
        const v = { id: d.id, licence_number: d.licenseNumber ?? undefined, licence_expiry: d.licenseExpiryDate?.toISOString().slice(0, 10), transporterId: d.transporterId };
        if (d.phone) byKey.set(`tel:${phoneKey(d.phone)}`, v);
        byKey.set(`${norm(d.firstName)} ${norm(d.lastName)}@${norm(d.transporter.name)}`, v);
      }
      return { byKey, refs: new Map(transporters.map((t) => [norm(t.name), t.id])) };
    }
  }
}

/** Fields compared to decide update vs unchanged. */
const COMPARED: Record<ImportEntity, string[]> = {
  stations: ["name", "state", "lga", "address"],
  tanks: ["product", "capacity_litres"],
  pumps: [], // compared in pumpChanges (tank moved, nozzles added)
  transporters: ["phone", "email", "contact_person"],
  trucks: ["capacity_litres", "truck_number", "brand"],
  drivers: ["licence_number", "licence_expiry"],
  customers: ["email", "phone", "address", "state", "lga", "contact_person", "contact_phone"],
};

/** Nozzle names in the file that the pump doesn't have yet. */
function missingNozzles(fileNozzles: string, existing: string): string[] {
  const have = new Set(nozzleNames(existing).map(norm));
  return nozzleNames(fileNozzles).filter((n) => !have.has(norm(n)));
}

function pumpChanges(data: Record<string, unknown>, existing: Record<string, unknown>): string[] {
  const changes: string[] = [];
  if (norm(String(data.tank_name)) !== existing.tank_name) changes.push("tank_name");
  if (missingNozzles(String(data.nozzles), String(existing.nozzles ?? "")).length) changes.push("nozzles");
  return changes;
}

/** Work out what every row would do. `pendingRefs` are keys created earlier in the same batch (e.g. stations before tanks). */
export async function previewImport(tenantId: string, entity: ImportEntity, csv: string) {
  const rows = readRows(entity, csv);
  const spec = SPECS[entity];
  const { byKey, refs } = await loadExisting(entity, tenantId);
  const seen = new Set<string>();
  const results: (RowResult & { data?: Record<string, unknown> })[] = rows.map(({ line, raw }) => {
    const parsed = spec.row.safeParse(raw);
    if (!parsed.success) return { line, key: "", action: "error", errors: parsed.error.issues.map((i) => i.message), changes: [] };
    const data = parsed.data;
    const key = spec.key(data);
    const errors: string[] = [];
    if (seen.has(key)) errors.push("This row repeats an earlier row in the file.");
    seen.add(key);
    const refName = entity === "tanks" || entity === "pumps" ? norm(String(data.station_code)) : entity === "trucks" || entity === "drivers" ? norm(String(data.transporter)) : null;
    if (refName !== null && !refs.has(refName)) errors.push(entity === "tanks" || entity === "pumps" ? `No station with code "${data.station_code}". Import stations first.` : `No transporter called "${data.transporter}". Import transporters first.`);
    else if (entity === "pumps" && !refs.has(`tank:${norm(String(data.station_code))}/${norm(String(data.tank_name))}`)) errors.push(`Station "${data.station_code}" has no tank called "${data.tank_name}". Import tanks first.`);
    if (entity === "tanks" && data.opening_litres !== undefined && Number(data.opening_litres) > Number(data.capacity_litres)) errors.push("Opening litres are more than the capacity.");
    if (errors.length) return { line, key, action: "error", errors, changes: [] };
    const existing = byKey.get(key);
    if (!existing) return { line, key, action: "create", errors: [], changes: [], data };
    const changes = entity === "pumps" ? pumpChanges(data, existing) : COMPARED[entity].filter((f) => data[f] !== undefined && String(data[f]) !== String(existing[f] ?? ""));
    return { line, key, action: changes.length ? "update" : "unchanged", errors: [], changes, data: { ...data, id: existing.id, existingNozzles: existing.nozzles } };
  });
  const count = (a: RowResult["action"]) => results.filter((r) => r.action === a).length;
  return { entity, rows: results, summary: { create: count("create"), update: count("update"), unchanged: count("unchanged"), error: count("error") }, refs };
}

/** Apply a previewed file. Refused while any row has an error; safe to run again. */
export async function applyImport(input: { tenantId: string; entity: ImportEntity; csv: string; userId: string }) {
  const preview = await previewImport(input.tenantId, input.entity, input.csv);
  if (preview.summary.error) throw new DomainError(400, "import_has_errors", `${preview.summary.error} row${preview.summary.error > 1 ? "s have" : " has"} errors. Fix them and preview again.`);
  const { tenantId, entity } = input;
  const todo = preview.rows.filter((r) => r.action === "create" || r.action === "update");
  await prisma.$transaction(async (tx) => {
    const orgId = entity === "stations" ? (await tx.organization.findFirst({ where: { tenantId }, orderBy: { createdAt: "asc" }, select: { id: true } }))?.id : null;
    if (entity === "stations" && !orgId) throw new DomainError(409, "organization_required", "Set up your organisation before importing stations.");
    for (const r of todo) {
      const d = r.data!;
      const id = d.id as string | undefined;
      switch (entity) {
        case "stations": {
          const data = { name: String(d.name), state: (d.state as string) ?? null, lga: (d.lga as string) ?? null, location: (d.address as string) ?? null };
          if (id) await tx.station.update({ where: { id }, data });
          else await tx.station.create({ data: { ...data, tenantId, organizationId: orgId!, code: String(d.code).trim() } });
          break;
        }
        case "tanks": {
          const data = { productType: d.product as "PMS", capacity: Number(d.capacity_litres) };
          if (id) await tx.tank.update({ where: { id }, data });
          else {
            const tank = await tx.tank.create({ data: { ...data, tenantId, stationId: preview.refs.get(norm(String(d.station_code)))!, name: String(d.tank_name).trim(), currentLiters: 0 } });
            if (d.opening_litres) await StockMovementService.setTankLevel(tx as never, { tankId: tank.id, target: Number(d.opening_litres), referenceType: "Import", referenceId: tank.id, recordedById: input.userId });
          }
          break;
        }
        case "pumps": {
          const stationKey = norm(String(d.station_code));
          const tankId = preview.refs.get(`tank:${stationKey}/${norm(String(d.tank_name))}`)!;
          if (id) {
            await tx.pump.update({ where: { id }, data: { tankId } });
            const add = missingNozzles(String(d.nozzles), String(d.existingNozzles ?? ""));
            if (add.length) await tx.nozzle.createMany({ data: add.map((name) => ({ tenantId, pumpId: id, name })) });
          } else {
            await tx.pump.create({
              data: { tenantId, stationId: preview.refs.get(stationKey)!, tankId, name: String(d.pump_name).trim(), nozzles: { create: nozzleNames(String(d.nozzles)).map((name) => ({ tenantId, name })) } },
            });
          }
          break;
        }
        case "customers": {
          const data = { email: (d.email as string) ?? null, phone: (d.phone as string) ?? null, address: (d.address as string) ?? null, state: (d.state as string) ?? null, lga: (d.lga as string) ?? null, contactPerson: (d.contact_person as string) ?? null, contactPhone: (d.contact_phone as string) ?? null };
          // An update only changes the cells that were filled in (blank keeps what is there).
          if (id) await tx.customer.update({ where: { id }, data: Object.fromEntries(Object.entries(data).filter(([, v]) => v !== null)) });
          else await tx.customer.create({ data: { ...data, tenantId, name: String(d.name).trim() } });
          break;
        }
        case "transporters": {
          const data = { phone: (d.phone as string) ?? null, email: (d.email as string) ?? null, contactPerson: (d.contact_person as string) ?? null };
          if (id) await tx.transporter.update({ where: { id }, data });
          else await tx.transporter.create({ data: { ...data, tenantId, name: String(d.name).trim() } });
          break;
        }
        case "trucks": {
          const data = { capacityLiters: Number(d.capacity_litres), truckNumber: (d.truck_number as string) ?? null, truckBrand: (d.brand as string) ?? null };
          if (id) await tx.truck.update({ where: { id }, data });
          else await tx.truck.create({ data: { ...data, tenantId, transporterId: preview.refs.get(norm(String(d.transporter)))!, name: String(d.plate_number).trim(), plateNumber: String(d.plate_number).trim() } });
          break;
        }
        case "drivers": {
          const data = { licenseNumber: (d.licence_number as string) ?? null, licenseExpiryDate: d.licence_expiry ? new Date(`${d.licence_expiry}T00:00:00Z`) : null };
          if (id) await tx.driver.update({ where: { id }, data });
          else await tx.driver.create({ data: { ...data, tenantId, transporterId: preview.refs.get(norm(String(d.transporter)))!, firstName: String(d.first_name), lastName: String(d.last_name), phone: (d.phone as string) ?? null } });
          break;
        }
      }
    }
  }, { timeout: 60_000 });
  return preview.summary;
}
