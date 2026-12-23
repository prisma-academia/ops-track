// Pure helpers for the client portal dashboard (UX-008). Used by the server
// sections and the client islands alike.

export type ProductType = "PMS" | "AGO" | "DPK" | "LPG";

export type FuelOrderLike = {
  liters: number | string | null;
  totalAmount?: number | string | null;
  productType?: string | null;
  createdAt: string;
};

export type VehicleFormState = {
  plateNumber: string;
  makeModel: string;
  fuelType: ProductType;
  tankCapacity: number;
  dailyLimitLiters: string;
};

export type DriverFormState = { fullName: string; phone: string; licenseNumber: string };

export const EMPTY_VEHICLE_FORM: VehicleFormState = {
  plateNumber: "",
  makeModel: "",
  fuelType: "AGO",
  tankCapacity: 70,
  dailyLimitLiters: "",
};

export const EMPTY_DRIVER_FORM: DriverFormState = { fullName: "", phone: "", licenseNumber: "" };

export const QUICK_DEPOSITS = ["20000", "50000", "100000", "250000"] as const;

export const MIN_DEPOSIT = 100;

/** Grouped number, fixed locale so the server and the browser print the same text. */
export function grouped(value: number, opts?: Intl.NumberFormatOptions) {
  return value.toLocaleString("en-NG", opts);
}

/** ₦ with two decimals (up to three, as before), for table amounts. */
export const nairaAmount = (value: number | string) => `₦${grouped(Number(value), { minimumFractionDigits: 2 })}`;

/** ₦ rounded to whole naira, for headline figures. */
export const nairaWhole = (value: number) =>
  `₦${grouped(value, { minimumFractionDigits: 0, maximumFractionDigits: 0 })}`;

export function orderTotals(orders: FuelOrderLike[] | null | undefined) {
  const list = orders ?? [];
  const litres = (o: FuelOrderLike) => Number(o.liters) || 0;
  return {
    volume: list.reduce((acc, o) => acc + litres(o), 0),
    spend: list.reduce((acc, o) => acc + (Number(o.totalAmount) || 0), 0),
    pms: list.filter((o) => o.productType === "PMS").reduce((acc, o) => acc + litres(o), 0),
    ago: list.filter((o) => o.productType === "AGO").reduce((acc, o) => acc + litres(o), 0),
  };
}

export {
  weeklyActivity,
  weekChange,
  EMPTY_WEEKLY_ACTIVITY,
  type FillLike,
  type WeekTotals,
  type WeekChange,
  type WeeklyActivity,
} from "@/lib/client-portal/weekly";

/** Prepaid clients see their deposit, postpaid clients their debt. */
export function balanceAmount(client: { billingModel: string; depositBalance: number | string; outstandingDebt: number | string }) {
  return client.billingModel === "PREPAID" ? Number(client.depositBalance) : Number(client.outstandingDebt);
}

export function depositError(amountText: string) {
  const amount = Number(amountText);
  return !amount || amount < MIN_DEPOSIT ? "Minimum deposit amount is ₦100." : null;
}

export function vehiclePayload(form: VehicleFormState) {
  return {
    plateNumber: form.plateNumber.trim().toUpperCase(),
    makeModel: form.makeModel.trim() || undefined,
    fuelType: form.fuelType,
    tankCapacity: Number(form.tankCapacity),
    dailyLimitLiters: form.dailyLimitLiters ? Number(form.dailyLimitLiters) : undefined,
  };
}

export function driverPayload(form: DriverFormState) {
  return {
    fullName: form.fullName.trim(),
    phone: form.phone.trim(),
    licenseNumber: form.licenseNumber.trim() || undefined,
  };
}

/** Put a newly saved row first, replacing any copy already in the list. */
export function prependUnique<T extends { id: string }>(list: T[], row: T) {
  return [row, ...list.filter((r) => r.id !== row.id)];
}
