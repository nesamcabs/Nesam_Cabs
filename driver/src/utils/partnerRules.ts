// The office's partner rules the Driver app shows or applies (settings/operations.partnerRules, set on the admin "Rules &
// Limits" page). The server holds the full list and enforces it (functions/src/domain/partnerRules.ts); keep the keys,
// defaults and limits the same. A missing or out-of-range value falls back to the default.

/** [default, smallest, largest, whole numbers only] */
const LIMITS = {
  ringNearKm: [5, 1, 30, false],
  ringOthersAfterSeconds: [120, 0, 600, true],
  requestScreenSeconds: [30, 15, 90, true],
  minPayout: [500, 100, 10000, true],
  withdrawOn: [1, 0, 1, true],
  withdrawHoldHours: [5, 0, 72, true],
  topupMin: [100, 1, 10000, true],
  topupMax: [100000, 10000, 100000, true],
  phoneRevealHours: [8, 1, 48, true],
  maxHeldOrders: [2, 1, 2, true],
  expiryWarningDays: [30, 7, 90, true],
} as const;

export type DriverRules = Record<keyof typeof LIMITS, number>;

export function driverRulesOf(ops: unknown): DriverRules {
  const saved = ((ops as { partnerRules?: unknown } | null | undefined)?.partnerRules ?? {}) as Record<string, unknown>;
  return Object.fromEntries(Object.entries(LIMITS).map(([key, [def, min, max, whole]]) => {
    const v = saved[key];
    const ok = typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max && (!whole || Number.isInteger(v));
    return [key, ok ? v : def];
  })) as DriverRules;
}

let current = driverRulesOf(undefined);
/** The rules in force. DriverData keeps them up to date and redraws the screens when they change. */
export const partnerRules = (): DriverRules => current;
export const setPartnerRules = (ops: unknown) => {
  current = driverRulesOf(ops);
};
