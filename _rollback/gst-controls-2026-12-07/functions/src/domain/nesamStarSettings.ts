// What the office can set for the NESAM Star and for extra money complaints (settings/nesamStar). Pure, so the server
// and the tests use one implementation. Anything missing or out of range falls back to the default.

export interface StarWeights { customer: number; onTime: number; completion: number; activity: number }
export interface NesamStarSettings {
  version: number;
  /** Drivers and partners see their star in their app. The office always sees it. */
  showInApps: boolean;
  weights: { driver: StarWeights; vendor: StarWeights };
  workDays: number;
  ratingDays: number;
  /** Duty outcomes needed before a star is shown, and records needed before on-time counts. */
  minRecords: number;
  dutyTarget: number;
  levels: { diamond: number; gold: number; silver: number };
  complaints: { notifyDriver: boolean; notifyVendor: boolean; showOnCard: boolean };
}

export const DEFAULT_STAR_SETTINGS: NesamStarSettings = {
  version: 0,
  showInApps: true,
  weights: {
    driver: { customer: 40, onTime: 25, completion: 25, activity: 10 },
    vendor: { customer: 30, onTime: 25, completion: 35, activity: 10 },
  },
  workDays: 30,
  ratingDays: 90,
  minRecords: 5,
  dutyTarget: 20,
  levels: { diamond: 4.8, gold: 4.5, silver: 4 },
  complaints: { notifyDriver: true, notifyVendor: true, showOnCard: true },
};

const LIMITS = { workDays: [7, 90], ratingDays: [30, 365], minRecords: [1, 50], dutyTarget: [1, 500] } as const;
const KEYS = ['customer', 'onTime', 'completion', 'activity'] as const;

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const whole = (v: unknown, [min, max]: readonly [number, number]) => typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max;

const weightsOk = (w: Record<string, unknown>) => KEYS.every((k) => whole(w[k], [0, 100])) && KEYS.reduce((s, k) => s + (w[k] as number), 0) === 100;
const levelsOk = (l: Record<string, unknown>) => {
  const { diamond, gold, silver } = l as { diamond: number; gold: number; silver: number };
  return [diamond, gold, silver].every((n) => typeof n === 'number' && n >= 1 && n <= 5) && diamond > gold && gold > silver;
};

/** Strict check of what the office saves. */
export function validateStarSettings(raw: unknown): { ok: true; value: Omit<NesamStarSettings, 'version'> } | { ok: false; error: string } {
  const r = obj(raw), w = obj(r.weights), c = obj(r.complaints);
  const bad = (error: string) => ({ ok: false as const, error });
  if (typeof r.showInApps !== 'boolean') return bad('Choose whether drivers and partners see their star.');
  if (!weightsOk(obj(w.driver))) return bad('Driver marks: four whole numbers adding up to 100.');
  if (!weightsOk(obj(w.vendor))) return bad('Nesam Partner marks: four whole numbers adding up to 100.');
  const names = { workDays: 'Work counted: 7 to 90 days.', ratingDays: 'Ratings counted: 30 to 365 days.', minRecords: 'Duties before a star: 1 to 50.', dutyTarget: 'Duties for full marks: 1 to 500.' };
  for (const k of Object.keys(LIMITS) as (keyof typeof LIMITS)[]) if (!whole(r[k], LIMITS[k])) return bad(names[k]);
  if (!levelsOk(obj(r.levels))) return bad('Levels: between 1 and 5, Diamond above Gold above Silver.');
  if (['notifyDriver', 'notifyVendor', 'showOnCard'].some((k) => typeof c[k] !== 'boolean')) return bad('Complaint notices: choose on or off.');
  const { version: _v, ...value } = starSettingsOf(raw);
  void _v;
  return { ok: true, value };
}

/** The stored settings with the defaults for anything missing or wrong (never throws). */
export function starSettingsOf(raw: unknown): NesamStarSettings {
  const r = obj(raw), w = obj(r.weights), c = obj(r.complaints), l = obj(r.levels), d = DEFAULT_STAR_SETTINGS;
  const weights = (v: unknown, def: StarWeights): StarWeights => {
    const x = obj(v);
    return weightsOk(x) ? { customer: x.customer as number, onTime: x.onTime as number, completion: x.completion as number, activity: x.activity as number } : { ...def };
  };
  const num = (k: keyof typeof LIMITS) => (whole(r[k], LIMITS[k]) ? (r[k] as number) : d[k]);
  const flag = (v: unknown, def: boolean) => (typeof v === 'boolean' ? v : def);
  return {
    version: Number.isInteger(r.version) ? (r.version as number) : 0,
    showInApps: flag(r.showInApps, d.showInApps),
    weights: { driver: weights(w.driver, d.weights.driver), vendor: weights(w.vendor, d.weights.vendor) },
    workDays: num('workDays'),
    ratingDays: num('ratingDays'),
    minRecords: num('minRecords'),
    dutyTarget: num('dutyTarget'),
    levels: levelsOk(l) ? { diamond: l.diamond as number, gold: l.gold as number, silver: l.silver as number } : { ...d.levels },
    complaints: { notifyDriver: flag(c.notifyDriver, d.complaints.notifyDriver), notifyVendor: flag(c.notifyVendor, d.complaints.notifyVendor), showOnCard: flag(c.showOnCard, d.complaints.showOnCard) },
  };
}
