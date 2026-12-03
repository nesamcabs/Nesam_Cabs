/**
 * Who is shown which duty (settings/duty_visibility), set on the "Rules & Limits" page. The server holds to it
 * (functions/src/domain/dutyVisibility.ts and domain/cabTier.ts); the driver and Nesam Partner apps list by it
 * (their utils/dutyVisibility.ts). Change the four together. Pure.
 */
export const PANELS = [
  { id: "partner", label: "NESAM Partner" },
  { id: "owner", label: "NESAM Driver" },
  { id: "fleet", label: "Fleet Driver" },
] as const;
export type PanelId = (typeof PANELS)[number]["id"];
export type DriverPanelId = Exclude<PanelId, "partner">;

export const DUTY_ROWS = [
  { id: "local_now", group: "Local and Rental", label: "Local · Ride now", hint: "Wanted at once; it rings", type: "local" },
  { id: "local_later", group: "Local and Rental", label: "Local · Scheduled", hint: "Booked for later, such as an hour from now", type: "local" },
  { id: "rental_now", group: "Local and Rental", label: "Rental · Ride now", hint: "Wanted at once; it rings", type: "rental" },
  { id: "rental_later", group: "Local and Rental", label: "Rental · Scheduled", hint: "An hourly package booked for later", type: "rental" },
  { id: "one_way", group: "Bookings", label: "One Way", hint: "Outstation drop", type: "one_way" },
  { id: "round_trip", group: "Bookings", label: "Round Trip", hint: "Outstation, there and back", type: "round_trip" },
  { id: "multicity", group: "Bookings", label: "Multicity", hint: "A tour through several cities", type: "multicity" },
  { id: "airport", group: "Bookings", label: "Airport", hint: "Airport pickup and drop", type: "airport" },
] as const;
export type DutyRowId = (typeof DUTY_ROWS)[number]["id"];

/** Lowest first. */
export const CABS = [
  { id: "hatchback", label: "Hatchback" },
  { id: "sedan", label: "Sedan" },
  { id: "ertiga", label: "Ertiga SUV" },
  { id: "carens", label: "Carens MUV" },
  { id: "innova", label: "Innova" },
  { id: "crysta", label: "Innova Crysta" },
] as const;

/** Every vehicle-and-lower-category pair that can be switched. */
export const CAB_PAIRS: string[] = CABS.flatMap((vehicle, i) => CABS.slice(0, i).map((duty) => `${vehicle.id}_${duty.id}`));

export interface VisibilityForm {
  show: Record<PanelId, Record<DutyRowId, boolean>>;
  cab: Record<DriverPanelId, Record<string, boolean>>;
  viewAbove: boolean;
}

type Stored = { show?: Partial<Record<PanelId, Record<string, unknown>>>; cab?: Partial<Record<DriverPanelId, Record<string, unknown>>>; viewAbove?: unknown } | null | undefined;

/** The usual rule: everything on, except immediate Local and Rental for Nesam Partners. */
export const usualShows = (panel: PanelId, row: DutyRowId): boolean => !(panel === "partner" && (row === "local_now" || row === "rental_now"));

/** What is in force: every switch, the saved one else the usual one (as the server decides it). */
export function formOf(stored: Stored): VisibilityForm {
  const show = Object.fromEntries(PANELS.map((p) => [p.id, Object.fromEntries(DUTY_ROWS.map((r) => {
    const saved = stored?.show?.[p.id]?.[r.id];
    return [r.id, typeof saved === "boolean" ? saved : usualShows(p.id, r.id)];
  }))])) as VisibilityForm["show"];
  const cab = Object.fromEntries((["owner", "fleet"] as const).map((p) => [p, Object.fromEntries(CAB_PAIRS.map((k) => [k, stored?.cab?.[p]?.[k] !== false]))])) as VisibilityForm["cab"];
  return { show, cab, viewAbove: stored?.viewAbove === true };
}

/** How many switches differ between two forms. */
export function changeCount(a: VisibilityForm, b: VisibilityForm): number {
  let n = a.viewAbove === b.viewAbove ? 0 : 1;
  for (const p of PANELS) for (const r of DUTY_ROWS) if (a.show[p.id][r.id] !== b.show[p.id][r.id]) n++;
  for (const p of ["owner", "fleet"] as const) for (const k of CAB_PAIRS) if (a.cab[p][k] !== b.cab[p][k]) n++;
  return n;
}
