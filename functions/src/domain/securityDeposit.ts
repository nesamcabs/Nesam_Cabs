// The refundable security deposit of a Nesam partner or an owner driver.
//   • What is required: this one partner's own amount (partner_deposits.requiredAmount, set by the office) when there is
//     one, else the common amount of the policy (settings/security_deposit).
//   • Paid first: with the policy's priority switch on, a partner who has paid sees and takes a new duty at once; one who
//     has not gets it only after the office's number of minutes. Nobody is kept from the duty after that.
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' ? (v as Record<string, unknown>) : {});
const whole = (v: unknown): number => (typeof v === 'number' && Number.isSafeInteger(v) && v > 0 ? v : 0);

export type DepositKind = 'driver' | 'vendor';

export const PRIORITY_MINUTES_DEFAULT = 5;
export const PRIORITY_MINUTES_MAX = 120;

export function requiredDepositOf(kind: DepositKind, policy: unknown, deposit: unknown): number {
  const own = whole(obj(deposit).requiredAmount);
  if (own) return own;
  const p = obj(policy);
  return p[`${kind}Required`] === true ? whole(p[`${kind}Amount`]) : 0;
}

/** What is still to be paid: only an Active deposit counts as held. */
export function depositDueOf(kind: DepositKind, policy: unknown, deposit: unknown): number {
  const d = obj(deposit);
  const held = d.status === 'Active' && typeof d.amount === 'number' ? d.amount : 0;
  return Math.max(0, requiredDepositOf(kind, policy, deposit) - held);
}

export function depositPriorityOf(policy: unknown): { on: boolean; minutes: number } {
  const p = obj(policy);
  const minutes = whole(p.priorityMinutes);
  return { on: p.priorityOn === true, minutes: minutes && minutes <= PRIORITY_MINUTES_MAX ? minutes : PRIORITY_MINUTES_DEFAULT };
}

/** When a duty published at `publishedMs` opens to partners who have not paid; 0 when nobody has to wait. */
export function depositOpensAt(policy: unknown, publishedMs: number): number {
  const { on, minutes } = depositPriorityOf(policy);
  return on && publishedMs > 0 ? publishedMs + minutes * 60000 : 0;
}
