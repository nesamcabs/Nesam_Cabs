// The office's partner rules the Vendor app shows or applies (settings/operations.partnerRules, set on the admin "Rules &
// Limits" page). The server holds the full list and enforces it (functions/src/domain/partnerRules.ts); keep the keys,
// defaults and limits the same. A missing or out-of-range value falls back to the default.

/** [default, smallest, largest]; whole numbers only. */
const LIMITS = {
  expiryWarningDays: [30, 7, 90],
  minPayout: [500, 100, 10000],
  withdrawOn: [1, 0, 1],
  withdrawHoldHours: [5, 0, 72],
  topupMin: [100, 1, 10000],
  topupMax: [100000, 10000, 100000],
} as const;

export type VendorRules = Record<keyof typeof LIMITS, number>;

export function vendorRulesOf(ops: unknown): VendorRules {
  const saved = ((ops as { partnerRules?: unknown } | null | undefined)?.partnerRules ?? {}) as Record<string, unknown>;
  return Object.fromEntries(Object.entries(LIMITS).map(([key, [def, min, max]]) => {
    const v = saved[key];
    const ok = typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max;
    return [key, ok ? v : def];
  })) as VendorRules;
}

let current = vendorRulesOf(undefined);
/** The rules in force. They arrive with the operations settings, which redraws the screens when they change. */
export const partnerRules = (): VendorRules => current;
export const setPartnerRules = (ops: unknown) => {
  current = vendorRulesOf(ops);
};
