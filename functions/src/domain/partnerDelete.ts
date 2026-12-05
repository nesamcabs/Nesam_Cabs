// What stands in the way of deleting a Driver ID, and whether its records must be kept. Pure: partnerDelete.ts reads the facts.

export interface DeleteFacts {
  /** Booking codes of duties still assigned or running. */
  liveBookings: string[];
  openShifts: number;
  wallet: { available: number; pending: number; reserved: number };
  openPenalties: number;
  /** Registration numbers of vehicle records still paired with the driver. */
  vehicles: string[];
  /** Trips, local duties, money entries, penalties, payouts and ratings ever recorded against the ID. */
  history: number;
}

export const FINISHED_BOOKING = ['Completed', 'Cancelled', 'Rejected'];
export const OPEN_PENALTY = ['Pending', 'Acknowledged', 'Disputed'];

const rupees = (n: number) => `₹${Math.abs(n).toLocaleString('en-IN')}`;

/** One line for each thing the office has to settle first. Empty = the ID can be deleted. */
export function deleteBlockers(f: DeleteFacts): string[] {
  const out: string[] = [];
  if (f.liveBookings.length) out.push(`Duty still open: ${f.liveBookings.slice(0, 4).join(', ')}${f.liveBookings.length > 4 ? ` and ${f.liveBookings.length - 4} more` : ''}. Reassign it or wait for it to end.`);
  if (f.openShifts) out.push('A local duty is still scheduled or running. End it in Local Duties.');
  if (f.wallet.available > 0) out.push(`Wallet balance ${rupees(f.wallet.available)} is to be paid to the driver.`);
  if (f.wallet.available < 0) out.push(`The driver owes ${rupees(f.wallet.available)}.`);
  if (f.wallet.pending) out.push(`${rupees(f.wallet.pending)} of earnings is still pending.`);
  if (f.wallet.reserved) out.push(`A payout of ${rupees(f.wallet.reserved)} is still in progress.`);
  if (f.openPenalties) out.push(`${f.openPenalties} penalt${f.openPenalties === 1 ? 'y is' : 'ies are'} still open. Settle or waive in Penalties.`);
  if (f.vehicles.length) out.push(`Vehicle ${f.vehicles.join(', ')} is still paired. Remove the vehicle, or set its Assigned driver to Unassigned.`);
  return out;
}

/** An ID that never did anything is erased. Otherwise its records stay and the ID is closed. */
export const deleteModeOf = (f: Pick<DeleteFacts, 'history'>): 'erase' | 'close' => (f.history > 0 ? 'close' : 'erase');
