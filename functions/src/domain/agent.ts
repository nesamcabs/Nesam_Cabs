// Agent booking: a separate account that books trips for its own customers. Pure.
// The office switch is settings/updates.agent.on (admin sidebar Updates → Agent Booking); off until saved on.

/** An invite link works for this long. Only submitting the form has to happen inside it. */
export const AGENT_INVITE_HOURS = 12;
export type AgentStatus = 'PENDING' | 'APPROVED' | 'REJECTED' | 'SUSPENDED';
export type AgentAction = 'approve' | 'reject' | 'suspend' | 'reactivate';

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' ? (v as Record<string, unknown>) : {});
const clean = (v: unknown, max: number): string => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '');

export const agentBookingOn = (settings: unknown): boolean => obj(obj(settings).agent).on === true;

/** Accepts a bare code or a pasted link ("…/?agent=CODE"). */
export function agentTokenOf(input: unknown): string {
  if (typeof input !== 'string') return '';
  const s = input.trim();
  const m = /[?&#]agent=([A-Za-z0-9_-]+)/.exec(s);
  const t = m ? m[1]! : s;
  return /^[A-Za-z0-9_-]{20,64}$/.test(t) ? t : '';
}

export type InviteState = 'open' | 'expired' | 'used' | 'cancelled' | 'invalid';

export function inviteStateOf(invite: { status?: unknown; expiresAtMs?: number } | null, nowMs: number): InviteState {
  if (!invite) return 'invalid';
  if (invite.status === 'Used') return 'used';
  if (invite.status !== 'Issued') return 'cancelled';
  return (invite.expiresAtMs ?? 0) > nowMs ? 'open' : 'expired';
}

export interface AgentApplication {
  name: string;
  business: string;
  address: string;
  upi: string;
  /** Contact e-mail, lower case. */
  email: string;
  /** Ten characters, upper case. Used for TDS and to stop one person holding two agent accounts. */
  panNumber: string;
  aadhaarFront: string;
  aadhaarBack: string;
  panPhoto: string;
  selfie: string;
  termsVersion: string;
}

/** A PAN written with spaces or small letters, as the ten upper-case characters; '' when it is not a PAN. */
export function panNumberOf(v: unknown): string {
  const s = typeof v === 'string' ? v.replace(/\s+/g, '').toUpperCase() : '';
  return /^[A-Z]{5}[0-9]{4}[A-Z]$/.test(s) ? s : '';
}

/** The checked form, or the sentence to show. Photos must be files this account uploaded to its own folder. */
export function agentApplicationOf(raw: unknown, uid: string): { value: AgentApplication } | { problem: string } {
  const r = obj(raw);
  const name = clean(r.name, 60);
  const business = clean(r.business, 80);
  const address = clean(r.address, 200);
  const upi = clean(r.upi, 60);
  const own = (v: unknown): string => {
    const p = typeof v === 'string' ? v : '';
    return p.startsWith(`agents/${uid}/`) && /^agents\/[^/]+\/[A-Za-z0-9._-]{1,80}$/.test(p) ? p : '';
  };
  if (name.length < 3) return { problem: 'Enter your full name.' };
  if (business.length < 2) return { problem: 'Enter your travels name.' };
  if (address.length < 10) return { problem: 'Enter the full address.' };
  if (upi && !/^[A-Za-z0-9._-]{2,}@[A-Za-z]{2,}$/.test(upi)) return { problem: 'Enter a valid UPI ID, like name@bank.' };
  const email = clean(r.email, 100).toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return { problem: 'Enter a valid e-mail address, like name@example.com.' };
  const panNumber = panNumberOf(r.panNumber);
  if (!panNumber) return { problem: 'Enter a valid PAN number, like ABCDE1234F.' };
  const aadhaarFront = own(r.aadhaarFront);
  const aadhaarBack = own(r.aadhaarBack);
  const panPhoto = own(r.panPhoto);
  const selfie = own(r.selfie);
  if (!aadhaarFront) return { problem: 'Add the front of your Aadhaar card.' };
  if (!aadhaarBack) return { problem: 'Add the back of your Aadhaar card.' };
  if (!panPhoto) return { problem: 'Add the front of your PAN card.' };
  if (!selfie) return { problem: 'Add your selfie.' };
  if (r.termsVersion !== AGENT_TERMS_VERSION) return { problem: 'Read and accept the agent terms.' };
  return {
    value: {
      name, business, address, upi, email, panNumber, aadhaarFront, aadhaarBack, panPhoto, selfie,
      termsVersion: AGENT_TERMS_VERSION,
    },
  };
}

const MOVES: Record<AgentAction, { from: AgentStatus; to: AgentStatus; needsReason: boolean }> = {
  approve: { from: 'PENDING', to: 'APPROVED', needsReason: false },
  reject: { from: 'PENDING', to: 'REJECTED', needsReason: true },
  suspend: { from: 'APPROVED', to: 'SUSPENDED', needsReason: true },
  reactivate: { from: 'SUSPENDED', to: 'APPROVED', needsReason: false },
};

export function agentMove(action: unknown): (typeof MOVES)[AgentAction] | null {
  return typeof action === 'string' && Object.prototype.hasOwnProperty.call(MOVES, action) ? MOVES[action as AgentAction] : null;
}

export const agentCode = (n: number): string => `NAG-${String(n).padStart(4, '0')}`;

// ── Booking rules and money ──────────────────────────────────────────────
// The margin is what the customer's quoted fare leaves after the driver payout, both excluding GST. NESAM keeps
// `companyPercent` of the margin and the rest is the agent's. Charges added at the end of a trip are not shared.

export interface AgentRules {
  on: boolean;
  /** 'fare': the customer pays the NESAM fare. 'extra': the agent may add up to `maxExtra` rupees. */
  priceRule: 'fare' | 'extra';
  maxExtra: number;
  /** NESAM's percent of the margin; null until the office saves it, and no booking is taken before that. */
  companyPercent: number | null;
  /** The lowest driver payout an agent may set, as a percent of the NESAM fare excluding GST. */
  minPayoutPercent: number;
  /** Security deposit an agent must hold before booking; 0 means none. */
  deposit: number;
  /** Taken from the agent's wallet when the agent cancels after a driver was assigned. */
  cancelCharge: number;
  fixed: boolean;
  bid: boolean;
  /** TDS the office takes off an agent withdrawal; 0 means none. */
  tdsPercent: number;
}

const whole = (v: unknown, def: number, min: number, max: number): number => (typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max ? v : def);

export function agentRulesOf(settings: unknown): AgentRules {
  const r = obj(obj(settings).agent);
  const pct = r.companyPercent;
  return {
    on: r.on === true,
    priceRule: r.priceRule === 'extra' ? 'extra' : 'fare',
    maxExtra: whole(r.maxExtra, 0, 0, 100000),
    companyPercent: typeof pct === 'number' && pct >= 0 && pct <= 100 ? pct : null,
    minPayoutPercent: whole(r.minPayoutPercent, 80, 1, 100),
    deposit: whole(r.deposit, 0, 0, 1000000),
    cancelCharge: whole(r.cancelCharge, 0, 0, 100000),
    fixed: r.fixed !== false,
    bid: r.bid !== false,
    tdsPercent: typeof r.tdsPercent === 'number' && r.tdsPercent > 0 && r.tdsPercent <= 30 ? Math.round(r.tdsPercent * 100) / 100 : 0,
  };
}

const paise = (n: number): number => Math.round((Number.isFinite(n) ? n : 0) * 100);

/** What the agent fixes for a booking: the cash the customer pays, the km it covers, the rate beyond it, and the bidding range. */
export interface AgentOffer { fare: number; kmLimit: number; extraKmRate: number; bidStart: number; bidClose: number }

const isWhole = (v: unknown, min: number, max: number): v is number => typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max;

/**
 * The agent's own fare and bidding range. The fare has no floor (the agent never sees the NESAM fare); the highest bid must
 * leave a margin, so it cannot pass the fare without GST (`maxBid`, known once the fare is priced).
 */
export function agentOfferOf(raw: unknown, maxBid: number): { value: AgentOffer } | { problem: string } {
  const r = obj(raw);
  if (!isWhole(r.fare, 1, 1000000)) return { problem: 'Enter the fare the customer pays, in whole rupees.' };
  if (!isWhole(r.kmLimit, 1, 5000)) return { problem: 'Enter the km limit, in whole km.' };
  if (!isWhole(r.extraKmRate, 1, 1000)) return { problem: 'Enter the extra km rate, in whole rupees per km.' };
  if (!isWhole(r.bidStart, 1, 1000000)) return { problem: 'Enter the starting bid, in whole rupees.' };
  if (!isWhole(r.bidClose, 1, 1000000)) return { problem: 'Enter the closing bid, in whole rupees.' };
  if (r.bidStart > r.bidClose) return { problem: 'The starting bid cannot be more than the closing bid.' };
  if (r.bidClose > maxBid) return { problem: `The closing bid can be at most ₹${Math.max(0, maxBid)}, the fare without GST.` };
  return { value: { fare: r.fare, kmLimit: r.kmLimit, extraKmRate: r.extraKmRate, bidStart: r.bidStart, bidClose: r.bidClose } };
}

export function agentSplit(args: { quotedTaxable: number; finalTaxable: number; payout: number; companyPercent: number }): { margin: number; company: number; agent: number } {
  // A fare reduced after booking reduces the margin; a fare that grew (extra km, extra days) does not add to it.
  const margin = Math.max(0, Math.min(paise(args.quotedTaxable), paise(args.finalTaxable)) - paise(args.payout));
  const percent = Math.min(100, Math.max(0, args.companyPercent));
  const company = Math.min(margin, Math.round((margin * percent) / 100));
  return { margin: margin / 100, company: company / 100, agent: (margin - company) / 100 };
}

export interface AgentLedgerEntry {
  type: 'share' | 'cancel_charge' | 'payout' | 'adjustment';
  direction: 'credit' | 'debit';
  amount: number;
  status: 'pending' | 'available' | 'reserved' | 'completed' | 'cancelled';
}

export function agentWalletTotals(entries: Partial<AgentLedgerEntry>[]): { available: number; pending: number; reserved: number; paidOut: number; earned: number } {
  let available = 0, pending = 0, reserved = 0, paidOut = 0, earned = 0;
  for (const e of entries) {
    const amount = paise(Number(e.amount));
    if (!amount || e.status === 'cancelled') continue;
    if (e.direction === 'credit') {
      if (e.status === 'pending') pending += amount;
      else available += amount;
      if (e.type === 'share') earned += amount;
    } else if (e.direction === 'debit') {
      available -= amount;
      if (e.type === 'payout') {
        if (e.status === 'reserved') reserved += amount;
        else paidOut += amount;
      }
    }
  }
  return { available: available / 100, pending: pending / 100, reserved: reserved / 100, paidOut: paidOut / 100, earned: earned / 100 };
}

/** What to record on a withdrawal: the wallet is debited the whole amount, the office transfers `payableAmount`. */
export function agentTds(percent: number, amount: number): { tdsPercent: number; tdsAmount: number; payableAmount: number } | Record<string, never> {
  if (!(percent > 0) || !(amount > 0)) return {};
  const tdsAmount = Math.round((amount * percent) / 100);
  return { tdsPercent: percent, tdsAmount, payableAmount: Math.round((amount - tdsAmount) * 100) / 100 };
}

/** The text an applicant accepts. Raise the version when it changes. */
export const AGENT_TERMS_VERSION = '2026-12-06';
