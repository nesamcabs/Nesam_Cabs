import Icon from "../ui/Icon";
import MenuButton from "../ui/MenuButton";
import { brandLabel, isActiveStatus, isBlockedStatus, primaryBadge, groupOf, statusLabel, type Row } from "../../domain/customerDirectory";
import { refDate, refDateTime } from "../../domain/officeStage";
import { BrandMark } from "./Parts";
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


/** City, lead source and preferred cab get a column of their own only when some customer has one. */
export interface ExtraColumns { city: boolean; source: boolean; cab: boolean }
export const extraColumnsOf = (rows: Row[]): ExtraColumns => ({
  city: rows.some((r) => !!r.c.city),
  source: rows.some((r) => !!r.c.leadSource),
  cab: rows.some((r) => !!r.c.preferredCab && r.c.preferredCab !== "Any Cab"),
});

const Dash = ({ label }: { label: string }) => <span className="cdr-none" aria-label={label}>—</span>;

export function CustomerTable({ rows, extra, selecting, selected, onToggle, onTogglePage, a }: { rows: Row[]; extra: ExtraColumns; /** The tick-box column shows only while the user is selecting. */ selecting: boolean; selected: ReadonlySet<string>; onToggle: (id: string) => void; onTogglePage: (on: boolean) => void; a: TableActions }) {
  const allOnPage = rows.length > 0 && rows.every((r) => selected.has(r.c.id));
  const idSpan = 2 + Number(extra.city) + Number(extra.source) + Number(extra.cab);
  return (
    <div className="cdr-scroll" tabIndex={0} role="region" aria-label="Customers table, scrolls horizontally on small screens">
      <table className={`cdr${selecting ? " cdr--selecting" : ""}`}>
        <thead>
          {/* Two heading lines: what the columns are about, then each column. */}
          <tr className="cdr-groups">
            {selecting && <th scope="col" rowSpan={2} className="cdr-pick"><input type="checkbox" aria-label="Select all customers on this page" checked={allOnPage} onChange={(e) => onTogglePage(e.target.checked)} /></th>}
            <th scope="colgroup" colSpan={idSpan} className="cdr-group cdr-first"><span>Customer</span></th>
            <th scope="colgroup" colSpan={2} className="cdr-group cdr-start"><span>Contact</span></th>
            <th scope="colgroup" colSpan={4} className="cdr-group cdr-start"><span>Trips and payments</span></th>
            <th scope="colgroup" colSpan={3} className="cdr-group cdr-start"><span>Account</span></th>
            <th scope="col" rowSpan={2} className="cdr-acts cdr-start">Actions</th>
          </tr>
          <tr className="cdr-cols">
            <th scope="col" className="cdr-name">Name</th>
            <th scope="col">Customer ID</th>
            {extra.city && <th scope="col">City</th>}
            {extra.source && <th scope="col">Lead source</th>}
            {extra.cab && <th scope="col">Preferred cab</th>}
            <th scope="col" className="cdr-start">Mobile</th>
            <th scope="col">Email</th>
            <th scope="col" className="cdr-start cdr-num">Trips</th>
            <th scope="col" className="cdr-num">Total spend</th>
            <th scope="col" className="cdr-num">Due</th>
            <th scope="col">Last trip</th>
            <th scope="col" className="cdr-start">Type</th>
            <th scope="col">Status</th>
            <th scope="col">Brands</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const { c, s } = r;
            const badge = primaryBadge(r);
            const derived = groupOf(s.completed);
            const phone = a.revealed(c.id);
            const cab = c.preferredCab && c.preferredCab !== "Any Cab" ? c.preferredCab : "";
            const email = a.revealedEmail(c.id);
            const masked = maskedEmailOf(c);
            const brands = c.brands ?? [];
            const due = s.outstanding > 0.004;
            const state = isBlockedStatus(c.status) ? "blocked" : isActiveStatus(c.status) ? "active" : "other";
            return (
              <tr key={c.id} className={`cd-row cd-row--${state === "blocked" ? "blocked" : due ? "due" : derived.toLowerCase()}`}>
                {selecting && <td className="cdr-pick"><input type="checkbox" aria-label={`Select ${c.name}`} checked={selected.has(c.id)} onChange={() => onToggle(c.id)} /></td>}
                <td className="cdr-name">
                  <div className="cdr-who">
                    <span className="cdr-title">{displayName(c.name) || "Unnamed customer"}</span>
                  </div>
                </td>
                <td><span className="cdr-code">{customerCodeOf(c)}</span></td>
                {extra.city && <td>{c.city ? displayName(c.city) : <Dash label="No city" />}</td>}
                {extra.source && <td>{c.leadSource || <Dash label="No lead source" />}</td>}
                {extra.cab && <td title={c.preferredDriver ? `Preferred driver: ${displayName(c.preferredDriver)}` : undefined}>{cab || <Dash label="No preference" />}</td>}
                <td className="cdr-start">
                  <PhoneLine c={c} phone={phone} canReveal={a.canReveal} onReveal={() => a.onReveal(r)} />
                </td>
                <td>
                  {email || masked
                    ? <span className="cdx-email" title={email}>{email || masked}</span>
                    : <Dash label="No email" />}
                </td>
                <td className="cdr-start cdr-num">{s.completed > 0 ? <strong>{s.completed}</strong> : <Dash label="No trips yet" />}</td>
                <td className="cdr-num">{s.completed > 0 ? <strong>{inr(s.spend)}</strong> : <Dash label="Nothing spent yet" />}</td>
                <td className="cdr-num">{due ? <strong className="cdr-due">{inr(s.outstanding)}</strong> : <Dash label="Nothing due" />}</td>
                <td title={s.lastCompletedAt ? refDateTime(s.lastCompletedAt) : undefined}>{s.lastCompletedAt ? refDate(s.lastCompletedAt) : <Dash label="No completed trip" />}</td>
                <td className="cdr-start"><span className={`cdr-type cdr-type--${badge.tone}`}>{badge.label}</span></td>
                <td><span className={`cdr-state cdr-state--${state}`}>{statusLabel(c.status)}</span></td>
                <td>
                  {brands.length ? (
                    <div className="cdr-brands">
                      {brands.map((b) => <BrandMark key={b} name={brandLabel(b)} />)}
                    </div>
                  ) : <Dash label="No brand" />}
                </td>
                <td className="cdr-acts cdr-start">
                  {/* A fixed place for each button, so they stay in line down the list. */}
                  <div className="cdr-actions">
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
