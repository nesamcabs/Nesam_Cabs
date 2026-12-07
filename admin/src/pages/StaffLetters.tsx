import { useEffect, useMemo, useState } from "react";
import { auth } from "../services/firebase";
import { subscribeSettings } from "../services/adminFirestoreService";
import { companyFromSettings } from "../services/invoiceService";
import { StaffActionError, subscribeStaffAccounts, type StaffAccount } from "../services/staffService";
import { approveLetter, createLetter, deleteLetter, subscribeStaffLetters, updateLetter, type StaffLetter } from "../services/staffLetterService";
import { downloadLetterPdf, previewLetterPdf, type LetterPdfInput } from "../services/staffLetterPdf";
import {
  LETTERS, LETTER_BY_ID, LETTER_GROUPS, blankValues, fmtDate, inr, letterProblems, nextRefNo, paySlipFigures, refYear,
  type Company, type LetterDef, type LetterField, type Values,
} from "../domain/staffLetters";
import { ConfirmDialog, ErrorBanner, Modal, Toast, useToast } from "../components/Feedback";
import { Button, Icon, InfoTip } from "../components/ui";
import { DateField } from "../components/DateTimePicker";
import LetterheadDialog from "../components/LetterheadDialog";
import { displayName } from "../utils/displayFormat";
import { formatDateTime12 } from "../utils/time";
import "../styles/staffPage.css";
import "../styles/staffLetters.css";

type Filter = "all" | "draft" | "approved";

const errText = (e: unknown) => (e instanceof StaffActionError ? e.message : (e as { code?: string })?.code === "permission-denied"
  ? "Only the owner account can do this, and the letters rule must be published first."
  : "That did not work. Check your connection and try again.");

const BLANK_COMPANY: Company = { name: "", address: "", phone: "", email: "" };

export default function StaffLetters() {
  const [letters, setLetters] = useState<StaffLetter[] | null>(null);
  const [accounts, setAccounts] = useState<StaffAccount[]>([]);
  const [company, setCompany] = useState<Company>(BLANK_COMPANY);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [retry, setRetry] = useState(0);
  const { toast, show } = useToast(7000);

  const [filter, setFilter] = useState<Filter>("all");
  const [typeFilter, setTypeFilter] = useState("all");
  const [search, setSearch] = useState("");
  const [pickOpen, setPickOpen] = useState(false);
  const [headOpen, setHeadOpen] = useState(false);
  const [editing, setEditing] = useState<{ def: LetterDef; letter: StaffLetter | null } | null>(null);
  const [approving, setApproving] = useState<StaffLetter | null>(null);
  const [removing, setRemoving] = useState<StaffLetter | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setLoadError(null);
    const unsubs = [
      subscribeStaffLetters(setLetters, setLoadError),
      subscribeStaffAccounts(setAccounts, () => undefined),
      subscribeSettings((d) => { const c = companyFromSettings(d ?? {}); setCompany({ name: c.name, address: c.address, phone: c.phone, email: c.email, gstin: c.gstin, website: typeof d?.website === "string" ? d.website.trim() : "" }); }),
    ];
    return () => unsubs.forEach((u) => u());
  }, [retry]);

  const me = auth.currentUser;
  const ownerName = displayName(accounts.find((a) => a.uid === me?.uid)?.name) || me?.displayName || me?.email || "Owner";
  const staffIds = useMemo(() => accounts.filter((a) => a.role === "admin" && a.profile), [accounts]);

  const list = letters ?? [];
  const drafts = list.filter((l) => l.status === "draft").length;
  const approvedCount = list.length - drafts;
  const shown = useMemo(() => {
    const q = search.toLowerCase().trim();
    return list.filter((l) => (filter === "all" || l.status === filter) && (typeFilter === "all" || l.type === typeFilter)
      && (!q || [l.name, l.refNo, l.values.staffCode, LETTER_BY_ID[l.type]?.title].some((v) => (v || "").toLowerCase().includes(q))));
  }, [list, filter, typeFilter, search]);

  const pdfInput = (l: StaffLetter): LetterPdfInput | null => {
    const def = LETTER_BY_ID[l.type];
    if (!def) return null;
    return {
      def, values: l.values, refNo: l.refNo, approved: l.status === "approved", approvedByName: l.approvedByName,
      approvedOn: l.approvedAt ? fmtDate(l.approvedAt.toISOString().slice(0, 10)) : "", company, ownerName,
    };
  };

  const doApprove = async () => {
    const l = approving;
    if (!l || busy) return;
    setBusy(true);
    try {
      await approveLetter(l.id, ownerName);
      setApproving(null);
      show(`${LETTER_BY_ID[l.type]?.title ?? "Letter"} for ${displayName(l.name)} approved. It is locked now.`);
      const input = pdfInput({ ...l, status: "approved", approvedByName: ownerName, approvedAt: new Date() });
      if (input) downloadLetterPdf(input);
    } catch (e) { show(errText(e), "error"); } finally { setBusy(false); }
  };

  const doDelete = async () => {
    const l = removing;
    if (!l || busy) return;
    setBusy(true);
    try { await deleteLetter(l.id); setRemoving(null); show("Draft deleted."); } catch (e) { show(errText(e), "error"); } finally { setBusy(false); }
  };

  const usedTypes = LETTERS.filter((d) => list.some((l) => l.type === d.id));

  return (
    <div className="stf w-full min-w-0 space-y-3">
      <Toast toast={toast} />
      {loadError && <ErrorBanner message={loadError} onRetry={() => setRetry((k) => k + 1)} />}
      <h1 className="sr-only">Staff Letters</h1>

      <section className="stf-sheet min-w-0">
        <div className="stf-top">
          <div className="stf-figures" role="group" aria-label="Summary">
            <span><b>{letters === null ? "…" : drafts}</b><span>Waiting for your approval</span></span>
            <span><b>{letters === null ? "…" : approvedCount}</b><span>Approved</span></span>
            <InfoTip title="Staff Letters" how={<>Offer letters, pay slips and other office papers. Only the owner account can open this page. A letter is a draft until you approve it; approving locks it and stamps your name, and only then does the PDF lose its DRAFT mark.</>} />
          </div>
          <div className="stf-buttons">
            <Button icon="file-text" onClick={() => setHeadOpen(true)}>Company Header</Button>
            <Button variant="primary" icon="plus" onClick={() => setPickOpen(true)}>Write a Letter</Button>
          </div>
        </div>

        <div className="stf-filter">
          <div className="stf-chips" role="group" aria-label="Filter letters">
            {([["all", `All (${list.length})`], ["draft", `Drafts (${drafts})`], ["approved", `Approved (${approvedCount})`]] as [Filter, string][]).map(([k, label]) => (
              <button key={k} type="button" aria-pressed={filter === k} onClick={() => setFilter(k)} className={`sl-chip${filter === k ? " is-on" : ""}`}>{label}</button>
            ))}
            <select aria-label="Kind of letter" value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)} className="ds-select sl-type">
              <option value="all">All kinds</option>
              {usedTypes.map((d) => <option key={d.id} value={d.id}>{d.title}</option>)}
            </select>
          </div>
          <div className="stf-search">
            <Icon name="search" size={16} className="text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input type="search" aria-label="Search letters" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search name, reference, Staff ID…"
              className="w-full h-9 pl-9 pr-3 text-xs font-medium bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:border-[#d6162a] focus:outline-none" />
          </div>
        </div>

        {letters === null && !loadError ? (
          <div className="p-5 space-y-3" role="status" aria-label="Loading letters">{[0, 1, 2].map((i) => <div key={i} className="h-12 rounded-lg bg-slate-100 animate-pulse" />)}</div>
        ) : shown.length === 0 ? (
          <div className="p-10 text-center space-y-3">
            <div className="w-12 h-12 rounded-2xl bg-crimson-50 text-[#d6162a] border border-crimson-100 flex items-center justify-center mx-auto"><Icon name="file-text" size={24} /></div>
            <h3 className="text-sm font-bold text-slate-900">{list.length ? "No letters match this filter" : "No letters yet"}</h3>
            <p className="text-xs text-slate-500 max-w-md mx-auto">Make an offer letter, pay slip or any other office paper. It stays a draft until you approve it.</p>
            {!list.length && <Button variant="primary" icon="plus" onClick={() => setPickOpen(true)}>New letter</Button>}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="text-xs sl-table">
              <thead><tr>
                <th className="sl-th stf-who">Letter</th><th className="sl-th">For</th><th className="sl-th">Made</th><th className="sl-th">Status</th><th className="sl-th sl-actions">Actions</th>
              </tr></thead>
              <tbody>
                {shown.map((l) => {
                  const def = LETTER_BY_ID[l.type];
                  const input = pdfInput(l);
                  const done = l.status === "approved";
                  return (
                    <tr key={l.id} className="hover:bg-slate-50/60">
                      <td className="stf-who"><strong>{def?.title ?? l.type}</strong><small>{l.refNo}</small></td>
                      <td><strong>{displayName(l.name) || "—"}</strong><small>{l.values.staffCode || def?.group || ""}</small></td>
                      <td>{(() => { const [d, t] = l.createdAt ? formatDateTime12(l.createdAt).split(", ") : []; return d ? <><strong>{d}</strong>{t && <small>{t}</small>}</> : <strong>—</strong>; })()}</td>
                      <td>
                        <span className={`stf-status${done ? " is-online" : ""}`}>{done ? "Approved" : "Draft"}</span>
                        {done && l.approvedAt && <small>{formatDateTime12(l.approvedAt)}</small>}
                      </td>
                      <td className="sl-actions">
                        <div className="stf-rowbuttons">
                          {!done && def && <Button size="sm" icon="pencil" onClick={() => setEditing({ def, letter: l })}>Edit</Button>}
                          {input && <Button size="sm" icon="eye" onClick={() => previewLetterPdf(input)}>View</Button>}
                          {!done && <Button size="sm" variant="primary" icon="circle-check" onClick={() => setApproving(l)}>Approve</Button>}
                          {done && input && <Button size="sm" icon="download" onClick={() => downloadLetterPdf(input)}>PDF</Button>}
                          {!done && <Button size="sm" variant="danger" icon="trash-2" iconOnly aria-label={`Delete draft ${l.refNo}`} onClick={() => setRemoving(l)} />}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {headOpen && <LetterheadDialog company={company} signatory={ownerName} onClose={() => setHeadOpen(false)} />}
      {pickOpen && (
        <Modal title="New letter" size="lg" onClose={() => setPickOpen(false)}>
          <div className="sl-catalog">
            {LETTER_GROUPS.map((g) => (
              <section key={g}>
                <h3>{g}</h3>
                <div className="sl-cards">
                  {LETTERS.filter((d) => d.group === g).map((d) => (
                    <div key={d.id} className="sl-tile">
                      <button type="button" className="sl-pick" onClick={() => { setPickOpen(false); setEditing({ def: d, letter: null }); }}>{d.title}</button>
                      <InfoTip title={d.title} what={d.about} />
                    </div>
                  ))}
                </div>
              </section>
            ))}
          </div>
        </Modal>
      )}

      {editing && (
        <LetterEditor
          def={editing.def} letter={editing.letter} letters={list} staffIds={staffIds} company={company} ownerName={ownerName}
          onClose={() => setEditing(null)}
          onSaved={(msg) => { setEditing(null); show(msg); }}
          onError={(m) => show(m, "error")}
        />
      )}

      {approving && (
        <ConfirmDialog
          title={`Approve ${LETTER_BY_ID[approving.type]?.title ?? "this letter"}?`}
          message={<p className="text-xs text-left">The letter for <strong>{displayName(approving.name)}</strong> ({approving.refNo}) will carry your name and today's date as approver. After this it cannot be edited or deleted, and the PDF downloads without the DRAFT mark.</p>}
          confirmLabel="Approve & download"
          busy={busy}
          onConfirm={() => void doApprove()}
          onCancel={() => setApproving(null)}
        />
      )}
      {removing && (
        <ConfirmDialog title="Delete this draft?" message={<p className="text-xs text-left">{removing.refNo} for {displayName(removing.name)} will be removed. Approved letters can never be deleted.</p>}
          confirmLabel="Delete draft" danger busy={busy} onConfirm={() => void doDelete()} onCancel={() => setRemoving(null)} />
      )}
    </div>
  );
}

function LetterEditor({ def, letter, letters, staffIds, company, ownerName, onClose, onSaved, onError }: {
  def: LetterDef; letter: StaffLetter | null; letters: StaffLetter[]; staffIds: StaffAccount[]; company: Company; ownerName: string;
  onClose: () => void; onSaved: (message: string) => void; onError: (message: string) => void;
}) {
  const [values, setValues] = useState<Values>(() => ({ ...blankValues(def), ...(letter?.values ?? {}) }));
  const [shown, setShown] = useState(false);
  const [busy, setBusy] = useState(false);
  const problems = useMemo(() => {
    const p = letterProblems(def, values);
    if (def.id === "emp-cert" && values.withSalary === "Yes" && !(values.basic || "").trim()) p.basic = "Required when the salary is shown.";
    return p;
  }, [def, values]);
  const set = (k: string, v: string) => setValues((x) => ({ ...x, [k]: v }));
  const has = (k: string) => def.fields.some((f) => f.key === k);

  const fromStaff = (uid: string) => {
    const a = staffIds.find((s) => s.uid === uid);
    const p = a?.profile;
    if (!a || !p) return;
    setValues((x) => ({
      ...x,
      ...(has("name") ? { name: displayName(a.name) } : {}),
      ...(has("staffCode") ? { staffCode: p.staffCode } : {}),
      ...(has("phone") && p.phone ? { phone: p.phone } : {}),
      ...(has("designation") && !x.designation ? { designation: p.preset } : {}),
    }));
  };

  const refNo = letter?.refNo ?? nextRefNo(def.code, refYear(values), letters.map((l) => l.refNo));
  const check = () => { setShown(true); return Object.keys(problems).length === 0; };

  const preview = () => {
    if (!check()) return;
    previewLetterPdf({ def, values, refNo, approved: false, company, ownerName });
  };
  const save = async () => {
    if (busy || !check()) return;
    setBusy(true);
    try {
      if (letter) await updateLetter(letter.id, values); else await createLetter({ type: def.id, refNo, values });
      onSaved(`${def.title} saved as a draft (${refNo}). Approve it from the list when it is ready.`);
    } catch (e) { onError(errText(e)); } finally { setBusy(false); }
  };

  const net = def.id === "payslip" ? paySlipFigures(values).net : null;

  return (
    <Modal
      title={`${letter ? "Edit" : "New"} ${def.title}`} subtitle={refNo} size="lg" busy={busy} onClose={onClose}
      footer={<><Button disabled={busy} onClick={onClose}>Cancel</Button><Button icon="eye" disabled={busy} onClick={preview}>Preview PDF</Button><Button variant="primary" loading={busy} onClick={() => void save()}>Save draft</Button></>}
    >
      <div className="sl-form">
        {staffIds.length > 0 && has("name") && (
          <label className="ds-field sl-wide">
            <span>Fill from a Staff ID (optional)</span>
            <select className="ds-select" defaultValue="" onChange={(e) => fromStaff(e.target.value)}>
              <option value="">Type the details instead</option>
              {staffIds.map((a) => <option key={a.uid} value={a.uid}>{displayName(a.name)} · {a.profile!.staffCode}</option>)}
            </select>
          </label>
        )}
        {def.fields.map((f) => <Field key={f.key} f={f} value={values[f.key] ?? ""} error={shown ? problems[f.key] : undefined} onChange={(v) => set(f.key, v)} />)}
        {net !== null && <p className="sl-net sl-wide">Net pay on this slip: <strong>Rs. {inr(net)}</strong></p>}
        {shown && Object.keys(problems).length > 0 && <p role="alert" className="sl-alert sl-wide">Please fix the highlighted boxes first.</p>}
      </div>
    </Modal>
  );
}

function Field({ f, value, error, onChange }: { f: LetterField; value: string; error?: string; onChange: (v: string) => void }) {
  const id = `sl-${f.key}`;
  const label = <span>{f.label}{f.optional ? "" : " *"}</span>;
  return (
    <div className={`ds-field${f.wide || f.kind === "textarea" ? " sl-wide" : ""}`}>
      {f.kind === "date" ? (
        <>{label}<DateField id={id} label={f.label} value={value} clearable={!!f.optional} onChange={onChange} className="ds-input" aria-invalid={!!error} /></>
      ) : f.kind === "select" ? (
        <>{label}<select id={id} className="ds-select" value={value} onChange={(e) => onChange(e.target.value)} aria-invalid={!!error}>
          {(!value || f.optional) && <option value="">—</option>}
          {f.options!.map((o) => <option key={o} value={o}>{o}</option>)}
        </select></>
      ) : f.kind === "textarea" ? (
        <><label htmlFor={id}>{label}</label><textarea id={id} className="ds-input" rows={3} maxLength={1200} value={value} onChange={(e) => onChange(e.target.value)} aria-invalid={!!error} /></>
      ) : (
        <><label htmlFor={id}>{label}</label><input id={id} className="ds-input" maxLength={160} inputMode={f.kind === "number" ? "decimal" : undefined} value={value} onChange={(e) => onChange(e.target.value)} aria-invalid={!!error} /></>
      )}
      {error ? <small className="sl-err">{error}</small> : f.hint ? <small className="sl-hint">{f.hint}</small> : null}
    </div>
  );
}
