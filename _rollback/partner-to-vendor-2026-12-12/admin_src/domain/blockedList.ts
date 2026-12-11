// The Blocked List: every driver and partner ID that is, or once was, held by the office (suspended, permanently blocked,
// held for a dispute or marked inactive), read from the account fields and history the Profile already keeps.
import { accountOf, type Account, type HistoryEntry, type Raw } from "./partners";
import { toDate } from "../utils/time";

export const BLOCK_STATES = ["Suspended", "Permanent block", "Dispute hold", "Inactive"] as const satisfies readonly Account[];
export type BlockState = (typeof BLOCK_STATES)[number];
export type BlockKind = "driver" | "fleet" | "vendor";
export const KIND_NAME: Record<BlockKind, string> = { driver: "Nesam Driver", fleet: "Fleet Driver", vendor: "Nesam Partner" };

export interface BlockedRow {
  key: string; id: string; kind: BlockKind; name: string; phone: string;
  /** Held now, or earlier (the history shows a hold but the ID is active again). */
  now: boolean;
  state: Account;
  since: Date | null;
  until: Date | null;
  reason: string;
  by: string;
  history: { action: string; to: string; reason: string; remarks: string; by: string; at: Date | null }[];
}

const str = (v: unknown) => (typeof v === "string" ? v : "");
const isBlock = (a: string): a is BlockState => (BLOCK_STATES as readonly string[]).includes(a);

/** The held IDs (now) and the IDs that were held earlier, newest first. */
export function blockedRows(drivers: Raw[], vendors: Raw[]): BlockedRow[] {
  const rows: BlockedRow[] = [];
  const add = (r: Raw, kind: BlockKind) => {
    const state = accountOf(kind === "vendor" ? "vendor" : kind === "fleet" ? "vendor-driver" : "driver", r);
    const history = (Array.isArray(r.statusHistory) ? (r.statusHistory as HistoryEntry[]) : []).map((h) => ({
      action: str(h.action), to: str(h.to), reason: str(h.reason), remarks: str(h.remarks), by: str(h.byName), at: toDate(h.at as never),
    })).sort((a, b) => (a.at?.getTime() ?? 0) - (b.at?.getTime() ?? 0));
    const now = isBlock(state);
    const everHeld = history.some((h) => isBlock(h.to));
    if (!now && !everHeld) return;
    const last = [...history].reverse().find((h) => (now ? h.to === state : isBlock(h.to)));
    rows.push({
      key: `${kind}_${r.id}`, id: r.id, kind, name: str(r.companyName) || str(r.name) || "No name", phone: str(r.phone), now, state,
      since: last?.at ?? null, until: toDate(r.holdUntil as never), reason: last?.reason || str(r.suspensionReason), by: last?.by ?? "", history,
    });
  };
  for (const d of drivers) add(d, str(d.vendorId) ? "fleet" : "driver");
  for (const v of vendors) add(v, "vendor");
  return rows.sort((a, b) => (b.since?.getTime() ?? 0) - (a.since?.getTime() ?? 0));
}
