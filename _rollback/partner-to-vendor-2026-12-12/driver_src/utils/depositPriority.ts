// The security deposit as the app reads it: what is required of this partner, what is still due, and when a new duty opens
// to one who has not paid. The server decides and refuses by the same rules (functions/src/domain/securityDeposit.ts).
export interface DepositPolicy {
  /** The common amount the office fixed; 0 when none. A partner's own amount replaces it. */
  common: number;
  priorityOn: boolean;
  minutes: number;
}
export interface HeldDeposit { amount: number; status: string; requiredAmount?: number }

export const NO_DEPOSIT_POLICY: DepositPolicy = { common: 0, priorityOn: false, minutes: 5 };
const whole = (v: unknown): number => (typeof v === 'number' && Number.isSafeInteger(v) && v > 0 ? v : 0);

export function depositPolicyOf(data: Record<string, unknown> | undefined, kind: 'driver' | 'vendor'): DepositPolicy {
  const minutes = whole(data?.priorityMinutes);
  return {
    common: data?.[`${kind}Required`] === true ? whole(data[`${kind}Amount`]) : 0,
    priorityOn: data?.priorityOn === true,
    minutes: minutes && minutes <= 120 ? minutes : NO_DEPOSIT_POLICY.minutes,
  };
}

export const requiredDeposit = (policy: DepositPolicy, deposit: HeldDeposit | null): number => deposit?.requiredAmount || policy.common;

export const depositDue = (policy: DepositPolicy, deposit: HeldDeposit | null): number =>
  Math.max(0, requiredDeposit(policy, deposit) - (deposit?.status === 'Active' ? deposit.amount : 0));

/** Whether a duty published at `publishedMs` is still only for those who paid. */
export const waitsForDeposit = (policy: DepositPolicy, publishedMs: number | undefined, now: number): boolean =>
  policy.priorityOn && !!publishedMs && now < publishedMs + policy.minutes * 60_000;
