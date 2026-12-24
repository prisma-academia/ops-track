import { z } from "zod";

/**
 * STN-013 / ARCH-011: the station power log (generator runs, refuels and
 * hour-meter readings), online and as the `generator.log` / `generator.stop`
 * sync commands.
 */
export const GENERATOR_RUN_REASONS = ["GRID_OUTAGE", "SCHEDULED", "TEST", "MAINTENANCE", "OTHER"] as const;

const meter = z.coerce.number().min(0).max(10_000_000);
const at = z.coerce.date();
const text = (max: number) => z.string().trim().max(max).optional().nullable();

export const GeneratorLogInput = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("RUN"),
    generatorId: z.string().min(1),
    startedAt: at.optional(),
    /** Leave out to start a run that is going now; give it to log a finished run. */
    endedAt: at.optional().nullable(),
    hourMeterStart: meter.optional().nullable(),
    hourMeterEnd: meter.optional().nullable(),
    reason: z.enum(GENERATOR_RUN_REASONS).optional(),
    meterResetReason: text(300),
    note: text(500),
  }),
  z.object({
    kind: z.literal("REFUEL"),
    generatorId: z.string().min(1),
    at: at.optional(),
    litres: z.coerce.number().positive().max(100_000),
    unitPrice: z.coerce.number().positive().max(1_000_000).optional().nullable(),
    amount: z.coerce.number().min(0).max(1_000_000_000).optional().nullable(),
    hourMeter: meter.optional().nullable(),
    expenseId: z.string().min(1).optional().nullable(),
    meterResetReason: text(300),
    note: text(500),
  }),
  z.object({
    kind: z.literal("READING"),
    generatorId: z.string().min(1),
    at: at.optional(),
    hourMeter: meter,
    meterResetReason: text(300),
    note: text(500),
  }),
]);
export type GeneratorLogBody = z.infer<typeof GeneratorLogInput>;

/** Stop a run that is going (closing hour meter optional). */
export const StopRunInput = z.object({
  endedAt: at.optional(),
  hourMeterEnd: meter.optional().nullable(),
  note: text(500),
});
export type StopRun = z.infer<typeof StopRunInput>;
