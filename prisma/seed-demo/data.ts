/**
 * D-04 demo seed: the fixed, hand-written part of the dataset (who, where,
 * what). Everything here is synthetic: people, companies, plates, phone
 * numbers and account numbers are made up; depots and suppliers are named
 * the way a Nigerian operator would write them on a waybill. E-mails all end
 * in `opstrack.test` (reserved for tests, never delivered).
 */
export const EMAIL_DOMAIN = "opstrack.test";

export const STATION_SLUG = "demo-arewa-petroleum";
export const FLEET_SLUG = "demo-sahel-haulage";
export const DEMO_SLUGS = [STATION_SLUG, FLEET_SLUG] as const;

export type Product = "PMS" | "AGO" | "DPK";
export const PRODUCTS: Product[] = ["PMS", "AGO", "DPK"];

export type Person = { first: string; last: string; other?: string };

// ── Arewa Petroleum (station chain) ─────────────────────────────────────────

export const STATION_COMPANY = {
  name: "Arewa Petroleum Ltd",
  emailHost: `arewa.${EMAIL_DOMAIN}`,
  address: "No. 14 Murtala Mohammed Way",
  city: "Kano",
  region: "Kano",
  rcNumber: "RC 1482267",
  tin: "21983746-0001",
};

export type StationSeed = {
  code: string;
  name: string;
  address: string;
  state: string;
  lga: string;
  lat: number;
  lng: number;
  /** Litres a normal day, per product, before the weekly and holiday swing. */
  demand: Record<Product, number>;
  /** Tank sizes (litres). */
  capacity: Record<Product, number>;
  /** Pumps per product; each pump has two nozzles except DPK (one). */
  pumps: Record<Product, number>;
  /** Pump-price offset over the Kano price (naira per litre): Abuja sells dearer. */
  priceOffset: number;
  /** Where the trucks load, by product. */
  supply: Record<Product, DepotCode[]>;
  manager: Person;
  cashier: Person;
  attendants: Person[];
};

export const STATIONS: StationSeed[] = [
  {
    code: "AP-KN-01",
    name: "Arewa Petroleum Zaria Road",
    address: "Km 4 Zaria Road, opposite Kano State Polytechnic, Kano",
    state: "Kano",
    lga: "Nassarawa",
    lat: 11.9708,
    lng: 8.5401,
    demand: { PMS: 12500, AGO: 3800, DPK: 900 },
    capacity: { PMS: 45000, AGO: 33000, DPK: 22000 },
    pumps: { PMS: 3, AGO: 1, DPK: 1 },
    priceOffset: 0,
    supply: { PMS: ["NNPC_KANO", "DANGOTE"], AGO: ["DANGOTE"], DPK: ["NNPC_KANO"] },
    manager: { first: "Abdullahi", last: "Garba", other: "Sule" },
    cashier: { first: "Hauwa", last: "Mohammed" },
    attendants: [
      { first: "Yusuf", last: "Abubakar" },
      { first: "Kabiru", last: "Musa" },
      { first: "Aminu", last: "Lawan" },
      { first: "Bashir", last: "Idris" },
    ],
  },
  {
    code: "AP-KN-02",
    name: "Arewa Petroleum Hotoro",
    address: "Maiduguri Road, by Hotoro roundabout, Kano",
    state: "Kano",
    lga: "Nassarawa",
    lat: 12.0011,
    lng: 8.5689,
    demand: { PMS: 9200, AGO: 2100, DPK: 650 },
    capacity: { PMS: 45000, AGO: 33000, DPK: 22000 },
    pumps: { PMS: 3, AGO: 1, DPK: 1 },
    priceOffset: 0,
    supply: { PMS: ["NNPC_KANO", "DANGOTE"], AGO: ["NNPC_KANO", "DANGOTE"], DPK: ["NNPC_KANO"] },
    manager: { first: "Zainab", last: "Usman" },
    cashier: { first: "Nura", last: "Sani" },
    attendants: [
      { first: "Umar", last: "Haruna" },
      { first: "Sadiq", last: "Bello" },
      { first: "Rabiu", last: "Tijjani" },
      { first: "Faruk", last: "Adamu" },
    ],
  },
  {
    code: "AP-KD-01",
    name: "Arewa Petroleum Kawo",
    address: "Ali Akilu Road, Kawo, Kaduna",
    state: "Kaduna",
    lga: "Kaduna North",
    lat: 10.5978,
    lng: 7.4486,
    demand: { PMS: 10400, AGO: 2700, DPK: 800 },
    capacity: { PMS: 45000, AGO: 33000, DPK: 22000 },
    pumps: { PMS: 3, AGO: 1, DPK: 1 },
    priceOffset: 6,
    supply: { PMS: ["NNPC_KADUNA", "DANGOTE"], AGO: ["NNPC_KADUNA"], DPK: ["NNPC_KADUNA"] },
    manager: { first: "Emmanuel", last: "Danjuma" },
    cashier: { first: "Grace", last: "Audu" },
    attendants: [
      { first: "Samuel", last: "Bitrus" },
      { first: "Ishaku", last: "Yakubu" },
      { first: "Habiba", last: "Shehu" },
      { first: "Daniel", last: "Gambo" },
    ],
  },
  {
    code: "AP-AB-01",
    name: "Arewa Petroleum Kubwa Expressway",
    address: "Plot 112 Kubwa Expressway, beside Gwarinpa second gate, Abuja",
    state: "FCT",
    lga: "Bwari",
    lat: 9.1179,
    lng: 7.3737,
    demand: { PMS: 14800, AGO: 3200, DPK: 500 },
    capacity: { PMS: 60000, AGO: 33000, DPK: 22000 },
    pumps: { PMS: 4, AGO: 1, DPK: 1 },
    priceOffset: 18,
    supply: { PMS: ["NNPC_SULEJA", "DANGOTE"], AGO: ["NNPC_SULEJA"], DPK: ["NNPC_SULEJA"] },
    manager: { first: "Chinedu", last: "Okeke" },
    cashier: { first: "Funmilayo", last: "Adebayo" },
    attendants: [
      { first: "Tunde", last: "Ogunleye" },
      { first: "Blessing", last: "Eze" },
      { first: "Ifeanyi", last: "Nwosu" },
      { first: "Mustapha", last: "Ali" },
    ],
  },
];

export const STATION_HQ_STAFF: Array<Person & { role: "owner" | "ops" | "accounts"; email: string }> = [
  { first: "Musa", last: "Danladi", other: "Garba", role: "owner", email: "owner" },
  { first: "Fatima", last: "Abdulkadir", role: "ops", email: "ops" },
  { first: "Olumide", last: "Bakare", role: "accounts", email: "accounts" },
];

export type DepotCode = "DANGOTE" | "NNPC_KANO" | "NNPC_KADUNA" | "NNPC_SULEJA";

export const DEPOTS: Record<DepotCode, { name: string; state: string; lga: string; lat: number; lng: number; supplier: string; supplierType: "DEPOT" | "LOCAL"; haulier: string; transitLossPct: [number, number]; transportPerLitre: Record<string, number> }> = {
  DANGOTE: {
    name: "Dangote Petroleum Refinery, Lekki",
    state: "Lagos",
    lga: "Ibeju-Lekki",
    lat: 6.4239,
    lng: 3.9772,
    supplier: "Dangote Petroleum Refinery",
    supplierType: "DEPOT",
    haulier: "Sahel Haulage Logistics",
    transitLossPct: [0.15, 0.45],
    transportPerLitre: { Kano: 46, Kaduna: 41, FCT: 36 },
  },
  NNPC_KANO: {
    name: "NNPC Kano Depot, Hotoro",
    state: "Kano",
    lga: "Nassarawa",
    lat: 12.0089,
    lng: 8.5855,
    supplier: "NNPC Ltd",
    supplierType: "DEPOT",
    haulier: "Gidan Mai Transport",
    transitLossPct: [0.03, 0.12],
    transportPerLitre: { Kano: 7 },
  },
  NNPC_KADUNA: {
    name: "NNPC Kaduna Depot (KRPC)",
    state: "Kaduna",
    lga: "Chikun",
    lat: 10.4367,
    lng: 7.4253,
    supplier: "NNPC Ltd",
    supplierType: "DEPOT",
    haulier: "Gidan Mai Transport",
    transitLossPct: [0.03, 0.12],
    transportPerLitre: { Kaduna: 8 },
  },
  NNPC_SULEJA: {
    name: "NNPC Suleja Depot",
    state: "Niger",
    lga: "Suleja",
    lat: 9.1806,
    lng: 7.1794,
    supplier: "NNPC Ltd",
    supplierType: "DEPOT",
    haulier: "Zuma Rock Haulage",
    transitLossPct: [0.04, 0.15],
    transportPerLitre: { FCT: 9 },
  },
};

export const TRUCK_PLATES_STATION = ["KAN 482 XA", "KAN 117 ZB", "KTG 903 KD", "KAD 214 GH", "ABJ 659 LM", "LSD 371 CE", "KJA 548 FF", "AAA 902 DS", "KMC 330 JN", "BWR 776 PQ"];
export const DRIVERS_STATION: Person[] = [
  { first: "Ibrahim", last: "Maikano" },
  { first: "Sunday", last: "Okon" },
  { first: "Garba", last: "Dankano" },
  { first: "Chukwudi", last: "Agu" },
  { first: "Shehu", last: "Abdullahi" },
  { first: "Moses", last: "Ayuba" },
];

export type ClientSeed = {
  key: string;
  company: string;
  contact: Person;
  kind: "haulage" | "school" | "hospital" | "logistics";
  billing: "POSTPAID" | "PREPAID";
  creditLimit: number;
  termsDays: number;
  /** How they pay their invoices. */
  payer: "prompt" | "slow" | "late";
  stations: string[];
  address: string;
  rcNumber: string;
  vehicles: Array<{ plate: string; makeModel: string; fuel: Product; tank: number; perFill: [number, number] }>;
  drivers: Person[];
  /** Fills per working day, roughly. */
  fillsPerDay: number;
};

export const CLIENTS: ClientSeed[] = [
  {
    key: "kanoline",
    company: "Kano Line Haulage Ltd",
    contact: { first: "Alhassan", last: "Dauda" },
    kind: "haulage",
    billing: "POSTPAID",
    creditLimit: 30_000_000,
    termsDays: 30,
    payer: "prompt",
    stations: ["AP-KN-01", "AP-KN-02"],
    address: "Plot 7 Challawa Industrial Estate, Kano",
    rcNumber: "RC 904512",
    vehicles: [
      { plate: "KAN 221 TR", makeModel: "MAN TGS 33.400", fuel: "AGO", tank: 600, perFill: [250, 480] },
      { plate: "KAN 388 TR", makeModel: "Mercedes-Benz Actros 3340", fuel: "AGO", tank: 600, perFill: [250, 480] },
      { plate: "KAN 412 TR", makeModel: "Howo Sinotruk A7", fuel: "AGO", tank: 400, perFill: [200, 380] },
      { plate: "KAN 563 TR", makeModel: "Iveco Trakker", fuel: "AGO", tank: 500, perFill: [220, 450] },
    ],
    drivers: [{ first: "Lawal", last: "Ringim" }, { first: "Danladi", last: "Wudil" }, { first: "Salisu", last: "Gwarzo" }],
    fillsPerDay: 2.2,
  },
  {
    key: "gurara",
    company: "Gurara Logistics Nigeria Ltd",
    contact: { first: "Patience", last: "Kure" },
    kind: "logistics",
    billing: "POSTPAID",
    creditLimit: 15_000_000,
    termsDays: 21,
    payer: "slow",
    stations: ["AP-KD-01", "AP-AB-01"],
    address: "12 Kachia Road, Kakuri, Kaduna",
    rcNumber: "RC 1205583",
    vehicles: [
      { plate: "KAD 731 LG", makeModel: "Mack Granite", fuel: "AGO", tank: 450, perFill: [180, 400] },
      { plate: "KAD 845 LG", makeModel: "Toyota Dyna", fuel: "AGO", tank: 100, perFill: [50, 95] },
      { plate: "KAD 902 LG", makeModel: "Toyota Hilux", fuel: "PMS", tank: 80, perFill: [40, 75] },
    ],
    drivers: [{ first: "Joseph", last: "Haruna" }, { first: "Peter", last: "Maigari" }],
    fillsPerDay: 1.3,
  },
  {
    key: "bayero",
    company: "Bayero Model Academy",
    contact: { first: "Maryam", last: "Sulaiman" },
    kind: "school",
    billing: "POSTPAID",
    creditLimit: 4_000_000,
    termsDays: 14,
    payer: "prompt",
    stations: ["AP-KN-01"],
    address: "Gwarzo Road, Kano",
    rcNumber: "RC 668120",
    vehicles: [
      { plate: "KAN 104 SC", makeModel: "Toyota Coaster", fuel: "AGO", tank: 95, perFill: [45, 90] },
      { plate: "KAN 105 SC", makeModel: "Toyota Hiace", fuel: "PMS", tank: 70, perFill: [35, 65] },
      { plate: "KAN 106 SC", makeModel: "Toyota Hiace", fuel: "PMS", tank: 70, perFill: [35, 65] },
    ],
    drivers: [{ first: "Auwalu", last: "Kabir" }, { first: "Isa", last: "Muhammad" }],
    fillsPerDay: 0.8,
  },
  {
    key: "crescent",
    company: "Crescent International School, Abuja",
    contact: { first: "Adaeze", last: "Okafor" },
    kind: "school",
    billing: "POSTPAID",
    creditLimit: 5_000_000,
    termsDays: 14,
    payer: "late",
    stations: ["AP-AB-01"],
    address: "Plot 1403 Cadastral Zone C07, Gwarinpa, Abuja",
    rcNumber: "RC 1098344",
    vehicles: [
      { plate: "ABJ 512 CS", makeModel: "Hyundai County", fuel: "AGO", tank: 100, perFill: [50, 95] },
      { plate: "ABJ 513 CS", makeModel: "Toyota Hiace", fuel: "PMS", tank: 70, perFill: [35, 65] },
      { plate: "ABJ 520 CS", makeModel: "Perkins 100 kVA generator", fuel: "AGO", tank: 250, perFill: [120, 240] },
    ],
    drivers: [{ first: "Kelechi", last: "Obi" }, { first: "Yakubu", last: "Ahmed" }],
    fillsPerDay: 0.9,
  },
  {
    key: "alnoor",
    company: "Al-Noor Specialist Hospital",
    contact: { first: "Dr. Halima", last: "Waziri" },
    kind: "hospital",
    billing: "PREPAID",
    creditLimit: 0,
    termsDays: 14,
    payer: "prompt",
    stations: ["AP-KD-01"],
    address: "Independence Way, Kaduna",
    rcNumber: "RC 774019",
    vehicles: [
      { plate: "KAD 118 AM", makeModel: "Toyota Hiace ambulance", fuel: "PMS", tank: 70, perFill: [30, 60] },
      { plate: "KAD 119 AM", makeModel: "Toyota Land Cruiser ambulance", fuel: "AGO", tank: 90, perFill: [40, 80] },
      { plate: "KAD 900 GN", makeModel: "Mikano 250 kVA generator", fuel: "AGO", tank: 400, perFill: [180, 380] },
    ],
    drivers: [{ first: "Bala", last: "Zaria" }],
    fillsPerDay: 0.9,
  },
  {
    key: "sharada",
    company: "Sharada Transport Services",
    contact: { first: "Mahmud", last: "Kurawa" },
    kind: "haulage",
    billing: "POSTPAID",
    creditLimit: 8_000_000,
    termsDays: 30,
    payer: "late",
    stations: ["AP-KN-02"],
    address: "Sharada Phase II, Kano",
    rcNumber: "RC 512887",
    vehicles: [
      { plate: "KAN 774 ST", makeModel: "Mercedes-Benz 911", fuel: "AGO", tank: 200, perFill: [90, 190] },
      { plate: "KAN 775 ST", makeModel: "DAF CF85", fuel: "AGO", tank: 400, perFill: [180, 360] },
    ],
    drivers: [{ first: "Hamisu", last: "Dala" }],
    fillsPerDay: 0.9,
  },
];

export const STATION_BANKS = [
  { bankName: "Jaiz Bank", bankCode: "301", accountNumber: "0012847361", label: "Collections" },
  { bankName: "Zenith Bank", bankCode: "057", accountNumber: "1014528893", label: "POS settlement" },
  { bankName: "Access Bank", bankCode: "044", accountNumber: "0729314465", label: "Transfers" },
];

// ── Sahel Haulage (fleet) ───────────────────────────────────────────────────

export const FLEET_COMPANY = {
  name: "Sahel Haulage Logistics Ltd",
  emailHost: `sahel.${EMAIL_DOMAIN}`,
  address: "Plot 32 Hadejia Road, Bompai Industrial Area",
  city: "Kano",
  region: "Kano",
  rcNumber: "RC 1356021",
  tin: "23104587-0001",
};

export const FLEET_STAFF: Array<Person & { role: "owner" | "ops" | "accounts" | "dispatch"; email: string }> = [
  { first: "Aisha", last: "Yakasai", other: "Bello", role: "owner", email: "owner" },
  { first: "Tunde", last: "Adeyemi", role: "ops", email: "ops" },
  { first: "Ngozi", last: "Eze", role: "accounts", email: "accounts" },
  { first: "Ibrahim", last: "Sani", role: "dispatch", email: "dispatch" },
];

export const TRANSPORTERS = [
  { key: "own", name: "Sahel Haulage (own fleet)", ownership: "COMPANY_OWNED" as const, contact: { first: "Tunde", last: "Adeyemi" }, state: "Kano", rc: "RC 1356021" },
  { key: "danjuma", name: "Danjuma & Sons Transport Ltd", ownership: "EXTERNAL" as const, contact: { first: "Danjuma", last: "Bawa" }, state: "Kaduna", rc: "RC 402267" },
  { key: "okafor", name: "Okafor Brothers Haulage", ownership: "EXTERNAL" as const, contact: { first: "Emeka", last: "Okafor" }, state: "Rivers", rc: "RC 733190" },
];

export type TruckSeed = { transporter: "own" | "danjuma" | "okafor"; plate: string; brand: string; model: string; capacity: number; base: LaneCode; driver: Person };

export const TRUCKS: TruckSeed[] = [
  { transporter: "own", plate: "KAN 301 SH", brand: "MAN", model: "TGS 33.480", capacity: 45000, base: "LEKKI_KANO", driver: { first: "Haruna", last: "Bichi" } },
  { transporter: "own", plate: "KAN 302 SH", brand: "MAN", model: "TGS 33.480", capacity: 45000, base: "LEKKI_KANO", driver: { first: "Sulaiman", last: "Gaya" } },
  { transporter: "own", plate: "KAN 303 SH", brand: "Mercedes-Benz", model: "Actros 3344", capacity: 45000, base: "LEKKI_KANO", driver: { first: "Muktar", last: "Dawakin" } },
  { transporter: "own", plate: "KAN 304 SH", brand: "Mack", model: "Granite GU813", capacity: 33000, base: "LEKKI_KADUNA", driver: { first: "Abdulrahman", last: "Kura" } },
  { transporter: "own", plate: "KAN 305 SH", brand: "Howo", model: "Sinotruk A7 6x4", capacity: 33000, base: "LEKKI_KADUNA", driver: { first: "Nasiru", last: "Tofa" } },
  { transporter: "own", plate: "KAN 306 SH", brand: "Iveco", model: "Stralis 440", capacity: 40000, base: "LEKKI_ABUJA", driver: { first: "Yahaya", last: "Rano" } },
  { transporter: "own", plate: "KAN 307 SH", brand: "MAN", model: "TGA 26.440", capacity: 33000, base: "PH_ABUJA", driver: { first: "Gabriel", last: "Ochai" } },
  { transporter: "own", plate: "KAN 308 SH", brand: "Mercedes-Benz", model: "Axor 3340", capacity: 33000, base: "PH_ABUJA", driver: { first: "Victor", last: "Effiong" } },
  { transporter: "danjuma", plate: "KAD 615 DJ", brand: "Howo", model: "Sinotruk A7", capacity: 33000, base: "LEKKI_KADUNA", driver: { first: "Markus", last: "Doka" } },
  { transporter: "danjuma", plate: "KAD 616 DJ", brand: "DAF", model: "XF105", capacity: 45000, base: "LEKKI_KANO", driver: { first: "Ishaya", last: "Kaura" } },
  { transporter: "danjuma", plate: "KAD 618 DJ", brand: "Mack", model: "Granite", capacity: 33000, base: "LEKKI_ABUJA", driver: { first: "Joshua", last: "Zango" } },
  { transporter: "okafor", plate: "PHC 228 OK", brand: "Mercedes-Benz", model: "Actros 2640", capacity: 33000, base: "PH_ABUJA", driver: { first: "Obinna", last: "Ude" } },
  { transporter: "okafor", plate: "PHC 229 OK", brand: "MAN", model: "TGS 33.400", capacity: 40000, base: "PH_ABUJA", driver: { first: "Ikenna", last: "Chukwu" } },
  { transporter: "okafor", plate: "PHC 233 OK", brand: "Iveco", model: "Trakker 380", capacity: 33000, base: "PH_KANO", driver: { first: "Uche", last: "Nnamdi" } },
];

export type LaneCode = "LEKKI_KANO" | "LEKKI_KADUNA" | "LEKKI_ABUJA" | "PH_ABUJA" | "PH_KANO";
export type PlaceCode = "LEKKI" | "ELEME" | "KANO" | "KADUNA" | "ABUJA";

export const PLACES: Record<PlaceCode, { name: string; kind: "DEPOT" | "CUSTOMER_SITE"; state: string; lat: number; lng: number; aliases: string[] }> = {
  LEKKI: { name: "Dangote Petroleum Refinery, Lekki", kind: "DEPOT", state: "Lagos", lat: 6.4239, lng: 3.9772, aliases: ["Dangote Lekki", "Dangote Refinery"] },
  ELEME: { name: "Port Harcourt Refinery, Alesa-Eleme", kind: "DEPOT", state: "Rivers", lat: 4.7924, lng: 7.1311, aliases: ["PHRC Eleme", "Port Harcourt depot"] },
  KANO: { name: "Kano (Bompai / Hotoro)", kind: "CUSTOMER_SITE", state: "Kano", lat: 12.0022, lng: 8.5919, aliases: ["Kano"] },
  KADUNA: { name: "Kaduna (Kakuri / Kawo)", kind: "CUSTOMER_SITE", state: "Kaduna", lat: 10.5105, lng: 7.4165, aliases: ["Kaduna"] },
  ABUJA: { name: "Abuja (Idu / Kubwa)", kind: "CUSTOMER_SITE", state: "FCT", lat: 9.0765, lng: 7.3986, aliases: ["Abuja", "FCT"] },
};

export const LANES: Record<LaneCode, { from: PlaceCode; to: PlaceCode; km: number; transitH: number; freeH: number; demurragePerDay: number; ratePerLitre: number; supplier: "dangote" | "phrc" }> = {
  LEKKI_KANO: { from: "LEKKI", to: "KANO", km: 1085, transitH: 52, freeH: 24, demurragePerDay: 150_000, ratePerLitre: 48, supplier: "dangote" },
  LEKKI_KADUNA: { from: "LEKKI", to: "KADUNA", km: 870, transitH: 42, freeH: 24, demurragePerDay: 140_000, ratePerLitre: 43, supplier: "dangote" },
  LEKKI_ABUJA: { from: "LEKKI", to: "ABUJA", km: 760, transitH: 36, freeH: 24, demurragePerDay: 130_000, ratePerLitre: 39, supplier: "dangote" },
  PH_ABUJA: { from: "ELEME", to: "ABUJA", km: 640, transitH: 30, freeH: 24, demurragePerDay: 120_000, ratePerLitre: 36, supplier: "phrc" },
  PH_KANO: { from: "ELEME", to: "KANO", km: 1010, transitH: 48, freeH: 24, demurragePerDay: 150_000, ratePerLitre: 46, supplier: "phrc" },
};

export const FLEET_SUPPLIERS = {
  dangote: { name: "Dangote Petroleum Refinery", type: "DEPOT" as const, state: "Lagos", contact: { first: "Segun", last: "Afolabi" } },
  phrc: { name: "Port Harcourt Refining Company", type: "DEPOT" as const, state: "Rivers", contact: { first: "Ibiene", last: "Briggs" } },
};

/** Fleet buyers: the stations and distributors the haulier sells delivered product to. */
export const FLEET_CUSTOMERS: Array<{ name: string; place: PlaceCode; contact: Person; address: string; payer: "prompt" | "slow" | "late" }> = [
  { name: "Al-Ameen Filling Stations Ltd", place: "KANO", contact: { first: "Sani", last: "Ameen" }, address: "Kofar Ruwa, Kano", payer: "prompt" },
  { name: "Tofa Oil & Gas Ltd", place: "KANO", contact: { first: "Bello", last: "Tofa" }, address: "Kano-Katsina Road, Kano", payer: "slow" },
  { name: "Zaria Road Mega Station", place: "KADUNA", contact: { first: "Rakiya", last: "Ibrahim" }, address: "Nnamdi Azikiwe Expressway, Kaduna", payer: "prompt" },
  { name: "Kakuri Energy Ventures", place: "KADUNA", contact: { first: "Stephen", last: "Gado" }, address: "Kakuri Industrial Area, Kaduna", payer: "late" },
  { name: "Gwarinpa Energy Ltd", place: "ABUJA", contact: { first: "Oluwaseun", last: "Ajayi" }, address: "3rd Avenue, Gwarinpa, Abuja", payer: "prompt" },
  { name: "Idu Industrial Fuels", place: "ABUJA", contact: { first: "Chiamaka", last: "Ibe" }, address: "Idu Industrial Layout, Abuja", payer: "slow" },
];

export const FLEET_BANKS = [
  { bankName: "Guaranty Trust Bank", bankCode: "058", accountNumber: "0236719842", label: "Operations" },
  { bankName: "First Bank of Nigeria", bankCode: "011", accountNumber: "3091827746", label: "Collections" },
];

// ── Calendar ────────────────────────────────────────────────────────────────

/**
 * Nigerian public holidays (federal). Islamic dates follow the moon and are
 * set by the government each year; these are the expected dates.
 */
export const HOLIDAYS: Record<string, string> = {
  "2026-01-01": "New Year's Day",
  "2026-03-20": "Eid-el-Fitr",
  "2026-03-21": "Eid-el-Fitr holiday",
  "2026-04-03": "Good Friday",
  "2026-04-06": "Easter Monday",
  "2026-05-01": "Workers' Day",
  "2026-05-27": "Eid-el-Kabir",
  "2026-05-28": "Eid-el-Kabir holiday",
  "2026-06-12": "Democracy Day",
  "2026-08-26": "Eid-el-Maulud",
  "2026-10-01": "Independence Day",
  "2026-12-25": "Christmas Day",
  "2026-12-26": "Boxing Day",
  "2027-01-01": "New Year's Day",
  "2027-03-10": "Eid-el-Fitr",
  "2027-03-11": "Eid-el-Fitr holiday",
  "2027-03-26": "Good Friday",
  "2027-03-29": "Easter Monday",
  "2027-05-01": "Workers' Day",
  "2027-05-17": "Eid-el-Kabir",
  "2027-05-18": "Eid-el-Kabir holiday",
  "2027-06-12": "Democracy Day",
  "2027-08-15": "Eid-el-Maulud",
  "2027-10-01": "Independence Day",
  "2027-12-25": "Christmas Day",
  "2027-12-26": "Boxing Day",
};

/** Kano pump prices on the first seeded day, naira per litre. */
export const START_PRICE: Record<Product, number> = { PMS: 905, AGO: 1180, DPK: 1320 };

/**
 * Price moves over the window: [fraction of the window, naira change]. PMS
 * drifts from about ₦905 to about ₦1,030 with a December festive spike, the
 * way depot prices moved through 2026; AGO and DPK follow more gently.
 */
export const PRICE_MOVES: Record<Product, Array<[number, number]>> = {
  PMS: [[0.14, 20], [0.33, 35], [0.47, -15], [0.66, 40], [0.82, 55], [0.93, -10]],
  AGO: [[0.2, 25], [0.45, 30], [0.7, -20], [0.85, 45]],
  DPK: [[0.25, 30], [0.55, 40], [0.88, 30]],
};

/** Landed margin under the pump price (naira per litre), before transport. */
export const DEPOT_DISCOUNT: Record<Product, number> = { PMS: 62, AGO: 85, DPK: 95 };
