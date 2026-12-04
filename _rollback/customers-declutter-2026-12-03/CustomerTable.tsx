import Icon from "../ui/Icon";
import MenuButton from "../ui/MenuButton";
import { brandLabel, inr, isBlockedStatus, primaryBadge, groupOf, type Row } from "../../domain/customerDirectory";
import { refDate, refDateTime } from "../../domain/officeStage";
import { BrandChip, Chip, StatusChip, type Tone } from "./Parts";

export const customerCodeOf = (c: { id: string; customerCode?: string }) => c.customerCode || `NSM-CU-${c.id.slice(0, 6).toUpperCase()}`;
export const emailOf = (c: { email?: string }) => (c.email && c.email !== "N/A" ? c.email : "");

export interface TableActions {
  canReveal: boolean;
  canBook: boolean;
  canEdit: boolean;
  revealed: (id: string) => string | undefined;
  onReveal: (r: Row) => void;
  onView: (r: Row) => void;
  onBook: (r: Row) => void;
  onRemind: (r: Row) => void;
  onStatement: (r: Row) => void;
  onEdit: (r: Row) => void;
  onToggleBlock: (r: Row) => void;
}

export function PhoneLine({ c, phone, canReveal, onReveal, size = "row" }: { c: Row["c"]; phone?: string; canReveal: boolean; onReveal: () => void; size?: "row" | "drawer" }) {
  const shown = phone ?? (c.phoneMasked || "No number on file");
  return (
    <div className="flex items-center gap-2">
      <span className={`font-bold ${size === "drawer" ? "text-sm" : ""} ${phone ? "text-emerald-700" : "text-slate-800"}`} aria-label={phone ? `Mobile ${phone}` : `Mobile number protected, ${shown}`}>{shown}</span>
      {c.hasPhone !== false && !phone && size === "row" && (
        <button type="button" onClick={onReveal} disabled={!canReveal} title={canReveal ? "View number (a reason is required)" : "Your Staff ID does not include viewing full numbers"}
          aria-label={`View number of ${c.name || "this customer"}`} className="cd-eye">
          <Icon name="eye" size={14} />
        </button>
      )}
      {phone && <span className="text-[10px] font-semibold text-emerald-600">(Logged)</span>}
    </div>
  );
}

const TD = "py-3.5 px-4 align-middle";

/** The first letters of the first two words of the name, for the round mark beside it. */
const initialsOf = (name: string) => (name.trim().split(/\s+/).slice(0, 2).map((w) => [...w][0] ?? "").join("") || "?").toUpperCase();
/** One of eight colours, always the same for the same customer. */
const colourOf = (id: string) => [...id].reduce((n, ch) => (n * 31 + ch.charCodeAt(0)) % 997, 0) % 8;

export function CustomerTable({ rows, selecting, selected, onToggle, onTogglePage, a }: { rows: Row[]; /** The tick-box column shows only while the user is selecting. */ selecting: boolean; selected: ReadonlySet<string>; onToggle: (id: string) => void; onTogglePage: (on: boolean) => void; a: TableActions }) {
  const allOnPage = rows.length > 0 && rows.every((r) => selected.has(r.c.id));
  return (
    <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="Customers table, scrolls horizontally on small screens">
      <table className="w-full min-w-[980px] text-left border-collapse">
        <thead>
          <tr className="cd-thead text-[10px] leading-4 font-bold uppercase tracking-wider">
            {selecting && <th scope="col" className="py-3 pl-5 pr-2 w-8"><input type="checkbox" aria-label="Select all customers on this page" checked={allOnPage} onChange={(e) => onTogglePage(e.target.checked)} /></th>}
            <th scope="col" className="py-3 px-4">Customer</th>
            <th scope="col" className="py-3 px-4">Mobile</th>
            <th scope="col" className="py-3 px-4">Trips</th>
            <th scope="col" className="py-3 px-4">Status</th>
            <th scope="col" className="py-3 px-4">Brands</th>
            <th scope="col" className="py-3 px-5 text-right">Actions</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100 text-xs leading-4">
          {rows.map((r) => {
            const { c, s } = r;
            const badge = primaryBadge(r);
            const derived = groupOf(s.completed);
            const phone = a.revealed(c.id);
            const meta = [customerCodeOf(c), c.city, c.leadSource].filter(Boolean);
            const pref = c.preferredCab && c.preferredCab !== "Any Cab" ? `Pref: ${c.preferredCab}${c.preferredDriver ? ` • ${c.preferredDriver}` : ""}` : emailOf(c);
            const brands = c.brands ?? [];
            const showGroup = derived !== "New" && (c.isVip || c.isCorporate);
            const due = s.outstanding > 0.004;
            return (
              <tr key={c.id} className={`cd-row cd-row--${isBlockedStatus(c.status) ? "blocked" : s.outstanding > 0.004 ? "due" : derived.toLowerCase()}`}>
                {selecting && <td className="py-3.5 pl-5 pr-2 align-middle"><input type="checkbox" aria-label={`Select ${c.name}`} checked={selected.has(c.id)} onChange={() => onToggle(c.id)} /></td>}
                <td className={`${TD} cd-namecell`}>
                  {/* One width for every row, so the round marks, names and group tags each stand in one line down the list. */}
                  <div className="cd-who">
                    <span className={`cd-avatar cd-avatar--${colourOf(c.id)}`} aria-hidden="true">{initialsOf(c.name || "")}</span>
                    <div className="min-w-0">
                      <p className="font-bold text-slate-900 break-words">{c.name || "Unnamed customer"}</p>
                      <p className="text-[11px] text-slate-400 mt-0.5 break-words">{meta.map((m, i) => <span key={i}>{i ? " • " : ""}<span className={i === 2 ? "text-slate-600 font-medium" : ""}>{m}</span></span>)}</p>
                    </div>
                    <Chip tone={badge.tone as Tone}>{badge.label}</Chip>
                  </div>
                </td>
                <td className={TD}>
                  <PhoneLine c={c} phone={phone} canReveal={a.canReveal} onReveal={() => a.onReveal(r)} />
                  {pref && <p className="text-[11px] text-slate-400 mt-0.5 truncate max-w-[210px]" title={pref}>{pref}</p>}
                </td>
                <td className={TD}>
                  {s.completed > 0 || due ? (
                    <>
                      <div className="flex items-center gap-2">
                        <p className={`cd-trips ${s.completed > 0 ? "cd-trips--some" : ""}`}>{s.completed} trip{s.completed === 1 ? "" : "s"}</p>
                        {due && <span className="px-1.5 py-0.5 rounded text-[10px] leading-4 font-bold bg-amber-50 text-amber-800 border border-amber-200">Due {inr(s.outstanding)}</span>}
                      </div>
                      {s.completed > 0 && <p className="text-[11px] text-slate-500 mt-0.5 whitespace-nowrap" title={s.lastCompletedAt ? `Last trip: ${refDateTime(s.lastCompletedAt)}` : undefined}>Spent {inr(s.spend)}{s.lastCompletedAt ? ` · ${refDate(s.lastCompletedAt)}` : ""}</p>}
                    </>
                  ) : <p className="text-[11px] text-slate-400">No trips yet</p>}
                </td>
                <td className={TD}><StatusChip status={c.status} /></td>
                <td className={TD}>
                  {brands.length || showGroup ? (
                    <div className="flex items-center gap-1.5 flex-wrap">
                      {brands.map((b) => <BrandChip key={b}>{brandLabel(b)}</BrandChip>)}
                      {showGroup && <BrandChip>{derived}</BrandChip>}
                    </div>
                  ) : <span className="text-slate-300" aria-label="No brand">—</span>}
                </td>
                <td className="py-3.5 px-5 align-middle text-right">
                  {/* A fixed place for each button, so they stay in line down the list. */}
                  <div className="cd-actions">
                    {a.canBook && !isBlockedStatus(c.status) ? <button type="button" onClick={() => a.onBook(r)} className="cd-act cd-act--book">+ Book</button> : <span aria-hidden="true" />}
                    <button type="button" onClick={() => a.onView(r)} className="cd-act cd-act--view">View</button>
                    <MenuButton iconOnly label={`More actions for ${c.name}`} items={[
                      // Copies the message for the user to send; nothing is sent from here.
                      ...(due ? [{ label: "Copy payment reminder", icon: "copy" as const, onSelect: () => a.onRemind(r) }] : []),
                      { label: "Account statement", icon: "file-text", onSelect: () => a.onStatement(r) },
                      ...(a.canEdit ? [
                        { label: "Edit customer", icon: "pencil" as const, onSelect: () => a.onEdit(r) },
                        { label: isBlockedStatus(c.status) ? "Unblock customer" : "Block customer", icon: isBlockedStatus(c.status) ? "circle-check" as const : "ban" as const, danger: !isBlockedStatus(c.status), onSelect: () => a.onToggleBlock(r) },
                      ] : []),
                    ]} />
                  </div>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
