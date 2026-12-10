import { useState, type ReactNode } from "react";
import Icon from "../ui/Icon";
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

const dayFmt = new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", day: "2-digit", month: "short", year: "numeric" });
const timeFmt = new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", hour: "numeric", minute: "2-digit", hour12: true });

/** Who viewed customer numbers and emails: how many people, how many times each, and every reason, newest first. Master sees every entry, anyone else only their own. */
export function AuditLedger({ views, error, onRetry }: { views: NumberViews | null; error: string | null; onRetry: () => void }) {
  // Closed until asked for, so the list is not followed by a second table.
  const [open, setOpen] = useState(false);
  return (
    <section className={`${CARD} overflow-hidden`} aria-labelledby="cd-ledger-title">
      <div className="cd-ledger-bar px-5 py-2.5">
        <div className="flex items-center gap-2.5">
          <span className="cd-ledger-icon" aria-hidden="true"><Icon name="shield-alert" size={16} /></span>
          <h2 id="cd-ledger-title" className="text-xs leading-4 font-bold text-slate-900">Number &amp; email views{views ? ` · ${views.people?.length ? `${views.people.length} ${views.people.length === 1 ? "person" : "people"} · ` : ""}${views.total} ${views.total === 1 ? "time" : "times"}` : ""}</h2>
        </div>
        <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="px-3 py-1.5 rounded-lg bg-white border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50">{open ? "Hide" : "Show"}</button>
      </div>
      {open && <>
      {!!views?.people?.length && (
        <div className="cdr-scroll">
          <table className="cdr cdr--log">
            <thead>
              <tr className="cdr-cols">
                <th scope="col" className="cdr-first">Person</th>
                <th scope="col">Role</th>
                <th scope="col">Times viewed</th>
                <th scope="col">Customers</th>
                <th scope="col" className="cdr-start">Last viewed</th>
              </tr>
            </thead>
            <tbody>
              {views.people.map((p) => (
                <tr key={`${p.name}-${p.role}`}>
                  <td className="cdr-first"><span className="cdr-title">{p.name}</span></td>
                  <td>{p.role || "—"}</td>
                  <td><strong>{p.times}</strong></td>
                  <td>{p.customers}</td>
                  <td className="cdr-start">{p.lastAtMs ? `${dayFmt.format(new Date(p.lastAtMs))} · ${timeFmt.format(new Date(p.lastAtMs)).toLowerCase()}` : "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <div className="cdr-scroll cdr-scroll--log">
        <table className="cdr cdr--log">
          <thead>
            <tr className="cdr-cols">
              <th scope="col" className="cdr-first">Viewed by</th>
              <th scope="col">Role</th>
              <th scope="col" className="cdr-start">Customer</th>
              <th scope="col">Customer ID</th>
              <th scope="col" className="cdr-start cdr-wrap">Mandatory reason given</th>
              <th scope="col" className="cdr-start">Date</th>
              <th scope="col">Time</th>
            </tr>
          </thead>
          <tbody>
            {error ? (
              <tr><td colSpan={7} className="cdr-empty" role="alert">The view log could not be loaded. <button type="button" className="font-semibold text-crimson-800 underline" onClick={onRetry}>Retry</button></td></tr>
            ) : !views ? (
              <tr><td colSpan={7} className="cdr-empty">Loading the view log…</td></tr>
            ) : views.entries.length === 0 ? (
              <tr><td colSpan={7} className="cdr-empty">No customer numbers have been viewed yet.</td></tr>
            ) : views.entries.map((e) => (
              <tr key={e.id}>
                <td className="cdr-first"><span className="cdr-title">{e.viewedBy}</span></td>
                <td>{e.viewedByRole || "—"}</td>
                <td className="cdr-start">{displayName(e.customer)}</td>
                <td>{e.customerCode ? <span className="cdr-code">{e.customerCode}</span> : "—"}</td>
                <td className="cdr-start cdr-wrap">{e.reason}</td>
                <td className="cdr-start">{e.atMs ? dayFmt.format(new Date(e.atMs)) : "—"}</td>
                <td>{e.atMs ? timeFmt.format(new Date(e.atMs)).toLowerCase() : "—"}</td>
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
