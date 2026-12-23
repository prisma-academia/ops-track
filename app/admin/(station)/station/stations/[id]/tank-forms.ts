// Pure form rules for the tank and pump dialogs on the station page (UX-008).
import { z } from "zod";

const optionalReading = z.preprocess((value) => {
  if (value === "" || value === undefined || value === null) return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}, z.number().nonnegative().nullable());

function tankSchema(stockTooHighMessage: string) {
  return z
    .object({
      name: z.string().min(1, "Please enter a tank name").max(50),
      productType: z.enum(["PMS", "AGO", "DPK", "LPG"]),
      capacity: z.coerce.number().positive("Capacity must be positive"),
      currentLiters: optionalReading.optional(),
      waterLevel: optionalReading.optional(),
      temperature: optionalReading.optional(),
    })
    .refine((data) => !(data.currentLiters != null && data.currentLiters > data.capacity), {
      message: stockTooHighMessage,
      path: ["currentLiters"],
    });
}

export const AddTankSchema = tankSchema("Initial stock cannot exceed tank capacity");
export const EditTankSchema = tankSchema("Stock cannot exceed tank capacity");

export const AddPumpSchema = z.object({
  name: z.string().min(1, "Please enter a pump name").max(50),
  tankId: z.string().min(1, "Please select a tank"),
  nozzles: z.array(z.object({ name: z.string().min(1) })).min(1),
});

export const PRODUCT_OPTIONS = [
  { value: "PMS", label: "PMS (Petrol)" },
  { value: "AGO", label: "AGO (Diesel)" },
  { value: "DPK", label: "DPK (Kerosene)" },
  { value: "LPG", label: "LPG (Gas)" },
] as const;

export type TankFormInput = z.input<typeof AddTankSchema>;

/** The inputs hold strings until zod coerces them on submit. */
export const EMPTY_TANK_VALUES: TankFormInput = {
  name: "",
  productType: "PMS",
  capacity: "",
  currentLiters: "",
  waterLevel: null,
  temperature: null,
};

export const EMPTY_PUMP_VALUES = { name: "", tankId: "", nozzles: [{ name: "Nozzle A" }] };

/** "Nozzle A", "Nozzle B", ... for the chosen count. */
export function nozzleNames(count: number) {
  return Array.from({ length: count }, (_, i) => ({ name: `Nozzle ${String.fromCharCode(65 + i)}` }));
}

export function nextTankName(existingTanks: number) {
  return `TANK ${existingTanks + 1}`;
}

export function nextPumpName(existingPumps: number) {
  return `PUMP ${existingPumps + 1}`;
}

export type TankForRecords = {
  id: string;
  _count?: { dippings?: number; waybillDippings?: number; pumps?: number; stockMovements?: number };
  stockMovements?: unknown[];
  dippingSessions?: unknown[];
};

/**
 * Product type and stock are locked once a tank has operational records. The
 * opening balance counts as one stock movement, so more than one locks it.
 */
export function tankHasRecords(tank: TankForRecords, pumps: { tankId: string }[] | undefined) {
  return Boolean(
    (tank._count?.dippings ?? 0) > 0 ||
      (tank._count?.waybillDippings ?? 0) > 0 ||
      (tank._count?.pumps ?? 0) > 0 ||
      (tank._count?.stockMovements ?? 0) > 1 ||
      (tank.stockMovements && tank.stockMovements.length > 0) ||
      (tank.dippingSessions && tank.dippingSessions.length > 0) ||
      pumps?.some((p) => p.tankId === tank.id),
  );
}

/** Error text when the new capacity is below the stock already in the tank, else null. */
export function capacityBelowStockError(capacity: number, currentLiters: unknown) {
  const stock = Number(currentLiters || 0);
  return capacity < stock ? `Tank capacity cannot be reduced below current stock (${stock.toLocaleString()} L).` : null;
}

/** Locked fields are left out so the server keeps them. */
export function editTankPayload(
  values: { name: string; productType: string; capacity: number; currentLiters?: number | null; waterLevel?: number | null; temperature?: number | null },
  hasRecords: boolean,
) {
  const payload: Record<string, unknown> = {
    name: values.name,
    waterLevel: values.waterLevel,
    temperature: values.temperature,
    capacity: values.capacity,
  };
  if (!hasRecords) {
    payload.productType = values.productType;
    payload.currentLiters = values.currentLiters;
  }
  return payload;
}
