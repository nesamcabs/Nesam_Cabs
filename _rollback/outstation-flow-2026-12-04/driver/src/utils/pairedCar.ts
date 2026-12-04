// What to show for a vendor driver's car. It comes from the vehicle record their vendor paired (vehicles/{id}), never from
// the driver's own profile: a vendor driver registers no vehicle, so that is blank and would read as a Sedan by default.
export interface PairedCar {
  number: string;
  category: string;
  /** Make and model together. */
  model: string;
  seats: number;
  fuel: string;
}

const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '');

export function pairedCarOf(record: object): PairedCar {
  const r = record as Record<string, unknown>;
  return {
    number: text(r.vehicleNumber) || text(r.number),
    category: text(r.category),
    model: [text(r.make), text(r.model)].filter(Boolean).join(' '),
    seats: Number(r.seatingCapacity ?? r.seats) || 0,
    fuel: text(r.fuelType) || text(r.fuel),
  };
}
