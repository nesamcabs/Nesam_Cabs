// The office's phone checks (settings/security, set on the admin "Rules & Limits → Dispatch & security" view): location
// must be on, and Developer options must be off. The decision is here; components/DeviceGate.tsx reads the phone and acts.

export interface GateRules {
  requireLocation: boolean;
  /** 'always': the whole app waits for location. 'duty': only while the driver is on duty. */
  locationWhen: 'always' | 'duty';
  blockDeveloper: boolean;
  developerAction: 'block' | 'logout';
}

/** Both checks stay off until the office switches them on. */
export function gateRules(settings: unknown): GateRules {
  const d = (settings ?? {}) as Record<string, unknown>;
  return {
    requireLocation: d.requireLocation === true,
    locationWhen: d.locationCheck === 'duty' ? 'duty' : 'always',
    blockDeveloper: d.blockDeveloperOptions === true,
    developerAction: d.developerOptionsAction === 'logout' ? 'logout' : 'block',
  };
}

/** A ride the driver is on right now. An assigned ride not yet started is not one. */
export const rideRunning = (bookings: { status: string; subStatus?: string }[]): boolean =>
  bookings.some((b) => b.status === 'Ongoing' || (b.status === 'Assigned' && !!b.subStatus && b.subStatus !== 'Not Started'));

export type GateBlock = 'developer' | 'permission' | 'location';

export interface PhoneState {
  developerOn: boolean;
  permitted: boolean;
  locationOn: boolean;
}

export interface GateDecision {
  /** What the full-screen block is for; null leaves the app open. */
  block: GateBlock | null;
  logout: boolean;
  /** Ask Android to switch location on (its own one-tap dialog). Asked during a ride too, where nothing is blocked. */
  askLocation: boolean;
}

export function gateDecision(rules: GateRules, phone: PhoneState, ride: { running: boolean; onDuty: boolean }): GateDecision {
  const locationApplies = rules.requireLocation && (rules.locationWhen === 'always' || ride.onDuty || ride.running);
  const askLocation = locationApplies && phone.permitted && !phone.locationOn;
  // A ride in progress is never blocked or logged out: it has to be finished first.
  if (ride.running) return { block: null, logout: false, askLocation };
  if (rules.blockDeveloper && phone.developerOn) {
    const logout = rules.developerAction === 'logout';
    return { block: logout ? null : 'developer', logout, askLocation: false };
  }
  const block: GateBlock | null = !locationApplies ? null : !phone.permitted ? 'permission' : !phone.locationOn ? 'location' : null;
  return { block, logout: false, askLocation };
}
