// Whether a new Nesam Partner is asked for a vehicle while signing up (settings/vendor_signup, written by the office).
// On unless `askVehicle` is false. Off: the wizard goes from Documents straight to the Agreement and the application is
// marked `fleet.vehicleSkipped`, so no vehicle papers are due. Pure.
export function asksVehicleAtSignup(settings: unknown): boolean {
  return (settings as { askVehicle?: unknown } | null | undefined)?.askVehicle !== false;
}
