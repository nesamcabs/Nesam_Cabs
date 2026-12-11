// A hill station the office adds itself (saved in hillStation.stations). The server accepts only what passes these same
// checks (functions/src/domain/hillStations.ts stationOf) and drops the rest silently, so they are checked here first.
import type { HillState, HillStation } from "./hillStations";

export interface NewHillStation { name: string; tamil: string; state: HillState; pincodes: string }

/** A place chosen from the lists as a new station. A different place with a name already used gets its pincode added. */
export function placeAsHillStation(place: { name: string; tamil: string; state: HillState; pincodes: string[] }, existing: readonly HillStation[]): NewHillStation {
  const same = existing.find((s) => s.name.toLowerCase() === place.name.toLowerCase());
  const other = same && place.pincodes.some((p) => !same.pincodes.includes(p));
  return { name: other ? `${place.name} · ${place.pincodes[0]}` : place.name, tamil: place.tamil, state: place.state, pincodes: place.pincodes.join(", ") };
}

/** The station to save, or why it cannot be saved. */
export function newHillStation(input: NewHillStation, existing: readonly HillStation[]): { station: HillStation } | { problem: string } {
  const name = input.name.trim().replace(/\s+/g, " ").slice(0, 80);
  if (!name) return { problem: "Enter the hill station name." };
  if (existing.some((s) => s.name.toLowerCase() === name.toLowerCase())) return { problem: `${name} is already in the list.` };
  const typed = input.pincodes.split(/[\s,;]+/).filter(Boolean);
  if (!typed.length) return { problem: "Enter at least one pincode." };
  const wrong = typed.filter((p) => !/^[1-9]\d{5}$/.test(p));
  if (wrong.length) return { problem: `Not a 6-digit pincode: ${wrong.join(", ")}` };
  const pincodes = [...new Set(typed)];
  if (pincodes.length > 60) return { problem: "A hill station can have at most 60 pincodes." };
  // The id never repeats one already used, or it would replace that station.
  const base = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 34) || "hill";
  let id = base.length < 2 ? `hill-${base}` : base;
  for (let n = 2; existing.some((s) => s.id === id); n += 1) id = `${base}-${n}`;
  return { station: { id, name, tamil: input.tamil.trim().slice(0, 80), state: input.state, pincodes } };
}
