import Icon from "../ui/Icon";
import MenuButton from "../ui/MenuButton";
import { brandLabel, isActiveStatus, isBlockedStatus, primaryBadge, groupOf, type Row } from "../../domain/customerDirectory";
import { refDate, refDateTime } from "../../domain/officeStage";
import { BrandMark, Chip, StatusChip, type Tone } from "./Parts";
import { money as inr } from "../../utils/displayFormat";
import { displayName } from "../../utils/displayFormat";

export const customerCodeOf = (c: { id: string; customerCode?: string }) => c.customerCode || `NSM-CU-${c.id.slice(0, 6).toUpperCase()}`;
export const emailOf = (c: { email?: string }) => (c.email && c.email !== "N/A" ? c.email : "");
/** "ne•••••@gmail.com" — shown until the number is revealed with a reason. */
export const maskEmail = (email: string) => {
  if (!email) return "";
  const at = email.lastIndexOf("@");
  return at < 1 ? "•••••" : `${email.slice(0, at > 2 ? 2 : 1)}•••••${email.slice(at)}`;
};
/** The server sends the masked form; a Master list read from an older server is masked here. */
export const maskedEmailOf = (c: { email?: string; emailMasked?: string }) => c.emailMasked || maskEmail(emailOf(c));

export interface TableActions {
  canReveal: boolean;
  canBook: boolean;
  canEdit: boolean;
  revealed: (id: string) => string | undefined;
  revealedEmail: (id: string) => string | undefined;
  onReveal: (r: Row) => void;
  onView: (r: Row) => void;
  onBook: (r: Row) => void;
  onRemind: (r: Row) => void;
  onStatement: (r: Row) => void;
  onEdit: (r: Row) => void;
  onToggleBlock: (r: Row) => void;
}

export function PhoneLine({ c, phone, canReveal, onReveal, size = "row" }: { c: Row["c"]; phone?: string; canReveal: boolean; onReveal: () => void; size?: "row" | "drawer" }) {
  const shown = phone || c.phoneMasked || "No number on file";
  return (
    <div className="flex items-center gap-2 flex-wrap">
      <span className={`font-bold ${size === "drawer" ? "text-sm" : ""} ${phone ? "text-emerald-700" : "text-slate-800"}`} aria-label={phone ? `Mobile ${phone}` : `Mobile number protected, ${shown}`}>{shown}</span>
      {(c.hasPhone !== false || !!maskedEmailOf(c)) && !phone && size === "row" && (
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
      <table className="cdx-table w-full min-w-[980px] text-left border-collapse">
        <thead>
          <tr className="cdx-thead text-[10px] leading-4 font-bold uppercase tracking-wider">
            {selecting && <th scope="col" className="py-3 pl-5 pr-2 w-8"><input type="checkbox" aria-label="Select all customers on this page" checked={allOnPage} onChange={(e) => onTogglePage(e.target.checked)} /></th>}
            <th scope="col" className="py-3 px-4">Customer</th>
            <th scope="col" className="py-3 px-4">Mobile</th>
            <th scope="col" className="py-3 px-4">Email</th>
            <th scope="col" className="py-3 px-4">Trips</th>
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
            const meta = [customerCodeOf(c), displayName(c.city), c.leadSource].filter(Boolean);
            const pref = c.preferredCab && c.preferredCab !== "Any Cab" ? `Pref: ${c.preferredCab}${c.preferredDriver ? ` • ${displayName(c.preferredDriver)}` : ""}` : "";
            const email = a.revealedEmail(c.id);
            const masked = maskedEmailOf(c);
            const brands = c.brands ?? [];
            const due = s.outstanding > 0.004;
            return (
              <tr key={c.id} className={`cd-row cd-row--${isBlockedStatus(c.status) ? "blocked" : s.outstanding > 0.004 ? "due" : derived.toLowerCase()}`}>
                {selecting && <td className="py-3.5 pl-5 pr-2 align-middle"><input type="checkbox" aria-label={`Select ${c.name}`} checked={selected.has(c.id)} onChange={() => onToggle(c.id)} /></td>}
                <td className={`${TD} cd-namecell`}>
                  {/* One width for every row, so the round marks and names stand in one line down the list. */}
                  <div className="cd-who">
                    <span className={`cd-avatar cd-avatar--${colourOf(c.id)}`} aria-hidden="true">{initialsOf(c.name || "")}</span>
                    <div className="min-w-0">
                      {/* Only what is unusual gets a tag: a new, active customer shows the name alone. */}
                      <p className="font-bold text-slate-900 break-words">
                        {displayName(c.name) || "Unnamed customer"}
                        {badge.label !== "New" && <span className="ml-1.5"><Chip tone={badge.tone as Tone}>{badge.label}</Chip></span>}
                        {!isActiveStatus(c.status) && <span className="ml-1.5"><StatusChip status={c.status} /></span>}
                      </p>
                      <p className="text-[11px] text-slate-400 mt-0.5 break-words">{meta.map((m, i) => <span key={i}>{i ? " • " : ""}<span className={i === 2 ? "text-slate-600 font-medium" : ""}>{m}</span></span>)}</p>
                      {pref && <p className="text-[11px] text-slate-400 truncate" title={pref}>{pref}</p>}
                    </div>
                  </div>
                </td>
                <td className={TD}>
                  <PhoneLine c={c} phone={phone} canReveal={a.canReveal} onReveal={() => a.onReveal(r)} />
                </td>
                <td className={TD}>
                  {email || masked
                    ? <span className="cdx-email" title={email}>{email || masked}</span>
                    : <span className="text-slate-300" aria-label="No email">—</span>}
                </td>
                <td className={TD}>
                  {s.completed > 0 || due ? (
                    <>
                      {s.completed > 0 && (
                        <p className="font-semibold text-slate-800 whitespace-nowrap" title={s.lastCompletedAt ? `Last trip: ${refDateTime(s.lastCompletedAt)}` : undefined}>
                          {s.completed} trip{s.completed === 1 ? "" : "s"} · {inr(s.spend)}
                        </p>
                      )}
                      {due && <p className="text-[11px] font-bold text-amber-700 mt-0.5 whitespace-nowrap">Due {inr(s.outstanding)}</p>}
                    </>
                  ) : <span className="text-slate-300" aria-label="No trips yet">—</span>}
                </td>
                <td className={TD}>
                  {brands.length ? (
                    <div className="flex items-center gap-1.5">
                      {brands.map((b) => <BrandMark key={b} name={brandLabel(b)} />)}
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
