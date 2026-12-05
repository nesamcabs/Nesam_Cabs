// Which phones a Driver ID or partner ID stays signed in on. Pure: devices.ts reads and writes.
//   • The newest sign-in wins: over the limit, the oldest sign-in is logged out.
//   • A logged-out sign-in stays logged out; signing in again with an OTP is a new sign-in.
//   • The on/off switches (one for drivers, one for partners) are about the limit only. A phone logged out or blocked by hand stays so.

export type DeviceRole = 'driver' | 'vendor';
export interface DeviceRules { driverOn: boolean; vendorOn: boolean; driverLimit: number; vendorLimit: number; vendorLogout: boolean }
export const DEVICE_RULE_DEFAULTS: DeviceRules = { driverOn: false, vendorOn: false, driverLimit: 1, vendorLimit: 2, vendorLogout: true };
export const MAX_DEVICE_LIMIT = 10;
const KEEP_ENDED = 40;

export interface DeviceEntry {
  id: string; name: string; platform: string; appVersion: string;
  /** When this sign-in was made (the token's auth_time, seconds). */
  authTime: number;
  firstAt: number; lastAt: number; pushToken: string;
}
export type EndedWhy = 'new-login' | 'office' | 'vendor';
export interface EndedEntry { id: string; name: string; authTime: number; at: number; why: EndedWhy; by: string }
export interface DeviceState { devices: DeviceEntry[]; ended: EndedEntry[]; blocked: string[]; limit?: number | null; off?: boolean }

export const validLimit = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= MAX_DEVICE_LIMIT;

export function deviceRulesOf(d: Record<string, unknown> | undefined): DeviceRules {
  return {
    // A rule saved with the earlier single switch (`on`) applies to both until it is saved again.
    driverOn: typeof d?.driverOn === 'boolean' ? d.driverOn : d?.on === true,
    vendorOn: typeof d?.vendorOn === 'boolean' ? d.vendorOn : d?.on === true,
    driverLimit: validLimit(d?.driverLimit) ? (d!.driverLimit as number) : DEVICE_RULE_DEFAULTS.driverLimit,
    vendorLimit: validLimit(d?.vendorLimit) ? (d!.vendorLimit as number) : DEVICE_RULE_DEFAULTS.vendorLimit,
    vendorLogout: d?.vendorLogout !== false,
  };
}

export function deviceStateOf(d: Record<string, any> | undefined): DeviceState {
  return {
    devices: Array.isArray(d?.devices) ? d!.devices : [],
    ended: Array.isArray(d?.ended) ? d!.ended : [],
    blocked: Array.isArray(d?.blocked) ? d!.blocked : [],
    limit: validLimit(d?.limit) ? d!.limit : null,
    off: d?.off === true,
  };
}

/** One person's own number wins over the office-wide one. */
export const limitOf = (rules: DeviceRules, role: DeviceRole, state: DeviceState): number =>
  state.limit ?? (role === 'driver' ? rules.driverLimit : rules.vendorLimit);
export const limitOnFor = (rules: DeviceRules, role: DeviceRole): boolean => (role === 'driver' ? rules.driverOn : rules.vendorOn);
export const limitApplies = (rules: DeviceRules, role: DeviceRole, state: DeviceState): boolean => limitOnFor(rules, role) && state.off !== true;

const endedFrom = (d: DeviceEntry, why: EndedWhy, by: string, at: number): EndedEntry => ({ id: d.id, name: d.name, authTime: d.authTime, at, why, by });
const addEnded = (old: EndedEntry[], more: EndedEntry[]) => [...more, ...old].slice(0, KEEP_ENDED);

export interface RegisterPlan {
  result: 'ok' | 'ended' | 'blocked' | 'busy';
  devices: DeviceEntry[];
  ended: EndedEntry[];
  newDevice: boolean;
  /** Other phones this sign-in logged out. */
  loggedOut: DeviceEntry[];
}

export function planRegister(
  state: DeviceState,
  incoming: Omit<DeviceEntry, 'firstAt' | 'lastAt'>,
  o: { on: boolean; limit: number; busy: boolean; now: number },
): RegisterPlan {
  const unchanged = (result: RegisterPlan['result']): RegisterPlan => ({ result, devices: state.devices, ended: state.ended, newDevice: false, loggedOut: [] });
  if (state.blocked.includes(incoming.id)) return unchanged('blocked');
  if (state.ended.some((e) => e.id === incoming.id && e.authTime >= incoming.authTime)) return unchanged('ended');

  const before = state.devices.find((d) => d.id === incoming.id);
  const entry: DeviceEntry = { ...incoming, firstAt: before?.firstAt ?? o.now, lastAt: o.now };
  const all = [entry, ...state.devices.filter((d) => d.id !== incoming.id)].sort((a, b) => b.authTime - a.authTime);
  const cap = o.on ? o.limit : MAX_DEVICE_LIMIT;
  const done = (devices: DeviceEntry[], extra: Partial<RegisterPlan> = {}): RegisterPlan => ({ result: 'ok', devices, ended: state.ended, newDevice: !before, loggedOut: [], ...extra });
  if (all.length <= cap) return done(all);
  // Switched off, the list is only a record: the oldest line is forgotten, nobody is logged out.
  if (!o.on) return done(all.slice(0, cap));
  // A running trip is never moved to another phone, and no phone is logged out in the middle of one.
  if (o.busy) return before ? done(all) : unchanged('busy');
  const keep = all.slice(0, cap);
  const out = all.slice(cap);
  const ended = addEnded(state.ended, out.map((d) => endedFrom(d, 'new-login', '', o.now)));
  if (!keep.includes(entry)) return { result: 'ended', devices: keep, ended, newDevice: false, loggedOut: [] };
  return done(keep, { ended, loggedOut: out });
}

/** Logs out one phone, or every phone. `keepAuthTime` spares the caller's own sign-in. */
export function planLogout(
  state: DeviceState,
  o: { deviceId?: string; keepAuthTime?: number; why: EndedWhy; by: string; now: number },
): { devices: DeviceEntry[]; ended: EndedEntry[]; removed: DeviceEntry[] } {
  const hit = (d: DeviceEntry) => (o.deviceId ? d.id === o.deviceId : d.authTime !== o.keepAuthTime);
  const removed = state.devices.filter(hit);
  return { devices: state.devices.filter((d) => !hit(d)), ended: addEnded(state.ended, removed.map((d) => endedFrom(d, o.why, o.by, o.now))), removed };
}
