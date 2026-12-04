import { useState, type ReactNode } from "react";
import Icon, { type IconName } from "../ui/Icon";
import type { Kpis } from "../../domain/customerDirectory";
import { isActiveStatus, isBlockedStatus, statusLabel } from "../../domain/customerDirectory";
import type { NumberViews } from "../../services/customerDirectoryService";
import { BrandLogo } from "../booking/BrandLogo";
import { money as inr } from "../../utils/displayFormat";
import { displayName } from "../../utils/displayFormat";

export const CARD = "bg-white rounded-[16px] border border-slate-200/90 shadow-xs";

const TONES = {
  amber: "font-bold bg-amber-50 text-amber-800 border border-amber-200",
  blue: "font-bold bg-blue-50 text-blue-700 border border-blue-200",
  green: "font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200",
  red: "font-bold bg-red-50 text-red-700 border border-red-200",
  slate: "font-medium bg-slate-100 text-slate-600",
  sky: "font-bold bg-sky-50 text-sky-700 border border-sky-200",
  plain: "font-semibold bg-emerald-50 text-emerald-700",
} as const;
export type Tone = keyof typeof TONES;

export const Chip = ({ tone, children }: { tone: Tone; children: ReactNode }) => (
  <span className={`px-2 py-0.5 rounded-full text-[10px] leading-4 whitespace-nowrap ${TONES[tone]}`}>{children}</span>
);

export const StatusChip = ({ status }: { status: string }) =>
  isBlockedStatus(status) ? <Chip tone="red">Blocked</Chip> : isActiveStatus(status) ? <Chip tone="plain">Active</Chip> : <Chip tone="slate">{statusLabel(status)}</Chip>;

/** Each brand's chip carries that brand's own colour (the colour sits in customersDirectory.css). */
const BRAND_TONE: Record<string, string> = { "Nesam Cabs": "nesam", "People Taxi": "people", "One Way Car Rentals": "oneway" };

export const BrandChip = ({ children }: { children: ReactNode }) => (
  <span className={`cd-brand cd-brand--${(typeof children === "string" && BRAND_TONE[children]) || "other"}`}>{typeof children === "string" && <BrandLogo brand={children} size={14} />}{children}</span>
);

/** In the list a brand is its logo alone; the name shows on hover. A brand without a logo keeps its named chip. */
export const BrandMark = ({ name }: { name: string }) =>
  BRAND_TONE[name]
    ? <span className="cd-brandmark" role="img" aria-label={name} title={name}><BrandLogo brand={name} size={20} /></span>
    : <BrandChip>{name}</BrandChip>;

function Figure({ label, icon, value, note, alert }: { label: string; icon: IconName; value: string; note?: string; alert?: boolean }) {
  return (
    <div className={`cdx-fig${alert ? " cdx-fig--alert" : ""}`}>
      <span className="cdx-fig__icon" aria-hidden="true"><Icon name={icon} size={18} /></span>
      <div className="min-w-0">
        <p className="cdx-fig__label">{label}</p>
        <p className="cdx-fig__value">{value}{note && <span className="cdx-fig__note">{note}</span>}</p>
      </div>
    </div>
  );
}

/** The four totals, in one line at the head of the list sheet. They come from every customer the signed-in user may see, never from the list filters. */
export function SummaryStrip({ k, loading }: { k: Kpis; loading: boolean }) {
  const dash = (v: string) => (loading ? "—" : v);
  return (
    <div className="cdx-summary" role="group" aria-label="Summary">
      <Figure label="Total customers" icon="users" value={dash(String(k.total))} />
      <Figure label="Repeat / VIP (3+ trips)" icon="crown" value={dash(String(k.vip))} />
      <Figure label="Corporate / GST" icon="building-2" value={dash(String(k.corporate))} />
      <Figure label="Pending credit due" icon="indian-rupee" value={dash(inr(k.due))} alert={!loading && k.due > 0.004}
        note={!loading && k.dueAccounts ? `${k.dueAccounts} due account${k.dueAccounts === 1 ? "" : "s"}` : undefined} />
    </div>
  );
}

const fmtTime = (ms: number) =>
  ms ? new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", day: "2-digit", month: "short", hour: "numeric", minute: "2-digit", hour12: true }).format(new Date(ms)) : "—";

/** "Recent Customer Number Views (Mandatory Reason Audit Log)" — newest first. Master sees every entry, anyone else only their own. */
export function AuditLedger({ views, error, onRetry }: { views: NumberViews | null; error: string | null; onRetry: () => void }) {
  // Closed until asked for, so the list is not followed by a second table.
  const [open, setOpen] = useState(false);
  return (
    <section className={`${CARD} overflow-hidden`} aria-labelledby="cd-ledger-title">
      <div className="cd-ledger-bar px-5 py-2.5">
        <div className="flex items-center gap-2.5">
          <span className="cd-ledger-icon" aria-hidden="true"><Icon name="shield-alert" size={16} /></span>
          <h2 id="cd-ledger-title" className="text-xs leading-4 font-bold text-slate-900">Customer number views{views ? ` (${views.total})` : ""}</h2>
        </div>
        <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="px-3 py-1.5 rounded-lg bg-white border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50">{open ? "Hide" : "Show"}</button>
      </div>
      {open && <>
      <div className="overflow-x-auto">
        <table className="w-full text-left border-collapse text-xs min-w-[640px]">
          <thead>
            <tr className="border-b border-slate-100 bg-slate-50/70 text-[10px] leading-4 font-bold uppercase tracking-wider text-slate-400">
              <th scope="col" className="py-2.5 px-5">Viewed by</th>
              <th scope="col" className="py-2.5 px-4">Customer</th>
              <th scope="col" className="py-2.5 px-4">Mandatory reason given</th>
              <th scope="col" className="py-2.5 px-5 text-right">Time</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {error ? (
              <tr><td colSpan={4} className="py-6 px-5 text-center text-slate-500" role="alert">The view log could not be loaded. <button type="button" className="font-semibold text-crimson-800 underline" onClick={onRetry}>Retry</button></td></tr>
            ) : !views ? (
              <tr><td colSpan={4} className="py-6 px-5 text-center text-slate-400">Loading the view log…</td></tr>
            ) : views.entries.length === 0 ? (
              <tr><td colSpan={4} className="py-6 px-5 text-center text-slate-400">No customer numbers have been viewed yet.</td></tr>
            ) : views.entries.map((e) => (
              <tr key={e.id}>
                <td className="py-2.5 px-5 font-semibold text-slate-900">{e.viewedBy}{e.viewedByRole ? <span className="font-normal text-slate-400"> · {e.viewedByRole}</span> : null}</td>
                <td className="py-2.5 px-4 font-medium text-crimson-800">{displayName(e.customer)}{e.customerCode ? ` (${e.customerCode})` : ""}</td>
                <td className="py-2.5 px-4 text-slate-700">{e.reason}</td>
                <td className="py-2.5 px-5 text-right text-[11px] text-slate-500 font-semibold whitespace-nowrap">{fmtTime(e.atMs)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {views?.scope === "own" && <p className="px-5 py-2 text-[11px] text-slate-500 border-t border-slate-100">You can see your own views here. The Master account sees every view.</p>}
      </>}
    </section>
  );
}

export const FIELD_LABEL = "block text-[10px] leading-4 font-bold uppercase tracking-wider text-slate-500 mb-1";
export const FIELD = "w-full h-9 px-3 border border-slate-200 rounded-[12px] text-xs bg-white focus:outline-none focus:border-crimson-800 disabled:bg-slate-50 disabled:text-slate-500";
export const BTN_PRIMARY = "bg-crimson-800 hover:bg-crimson-900 text-white font-semibold disabled:opacity-60 disabled:cursor-not-allowed";
/** Page / dialog action: 40px tall, balanced padding, keyboard focus ring (pair with BTN_PRIMARY, or use BTN_SECONDARY). */
export const BTN_ACTION = "inline-flex items-center justify-center gap-2 h-10 px-4 rounded-[12px] text-[13px] leading-5 font-semibold shadow-xs transition-[background-color,box-shadow,transform] active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-crimson-800";
export const BTN_SECONDARY = `${BTN_ACTION} bg-white text-slate-700 border border-slate-200 hover:bg-slate-50 hover:border-slate-300 disabled:opacity-60 disabled:cursor-not-allowed`;
