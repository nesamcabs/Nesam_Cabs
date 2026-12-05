// Agent booking: a separate account that books trips for its own customers. Pure.
// The office switch is settings/updates.agent.on (admin sidebar Updates → Agent Booking); off until saved on.

/** An invite link works for this long. Only submitting the form has to happen inside it. */
export const AGENT_INVITE_HOURS = 12;
export const AGENT_ID_KINDS = ['Aadhaar', 'PAN'] as const;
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
  idKind: (typeof AGENT_ID_KINDS)[number];
  upi: string;
  idPhoto: string;
  selfie: string;
}

/** The checked form, or the sentence to show. Photos must be files this account uploaded to its own folder. */
export function agentApplicationOf(raw: unknown, uid: string): { value: AgentApplication } | { problem: string } {
  const r = obj(raw);
  const name = clean(r.name, 60);
  const business = clean(r.business, 80);
  const address = clean(r.address, 200);
  const upi = clean(r.upi, 60);
  const idKind = AGENT_ID_KINDS.find((k) => k === r.idKind);
  const own = (v: unknown): string => {
    const p = typeof v === 'string' ? v : '';
    return p.startsWith(`agents/${uid}/`) && /^agents\/[^/]+\/[A-Za-z0-9._-]{1,80}$/.test(p) ? p : '';
  };
  if (name.length < 3) return { problem: 'Enter your full name.' };
  if (business.length < 2) return { problem: 'Enter your office or shop name.' };
  if (address.length < 10) return { problem: 'Enter the full address.' };
  if (!idKind) return { problem: 'Choose Aadhaar or PAN.' };
  if (!/^[A-Za-z0-9._-]{2,}@[A-Za-z]{2,}$/.test(upi)) return { problem: 'Enter a valid UPI ID, like name@bank.' };
  const idPhoto = own(r.idPhoto);
  const selfie = own(r.selfie);
  if (!idPhoto) return { problem: `Add the ${idKind} photo.` };
  if (!selfie) return { problem: 'Add your selfie.' };
  return { value: { name, business, address, idKind, upi, idPhoto, selfie } };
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
