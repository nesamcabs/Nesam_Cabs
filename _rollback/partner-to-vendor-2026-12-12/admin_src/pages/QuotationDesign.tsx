import { useEffect, useState } from "react";
import { doc, serverTimestamp, setDoc } from "firebase/firestore";
import { db } from "../services/firebase";
import { describeDataError, subscribeSettings } from "../services/adminFirestoreService";
import { companyFromSettings } from "../services/invoiceService";
import { useCan, useCanDo } from "../components/AccessContext";
import { Notice } from "../components/FormKit";
import { Button, Icon, InfoTip } from "../components/ui";
import type { LetterheadCompany } from "../services/pdfLetterhead";
import {
  FOOTER_MAX, QUOTATION_DESIGNS, RULES_PER_GROUP, RULE_GROUPS, RULE_MAX, STANDARD_FOOTER, STANDARD_RULES,
  previewQuotationPdf, quotationOptionsOf, sampleQuotation, showOf,
  type QuotationDesignId, type QuotationOptions, type QuotationRules, type RuleGroup, type ShowKey,
} from "../services/quotationPdf";

const RED = "#d6162a";
const LINE = "#d9dce1";
const FAINT = "#e8eaee";

const SECTIONS: { key: ShowKey; label: string }[] = [
  { key: "customer", label: "Customer name and phone" },
  { key: "covers", label: "What the fare covers" },
  { key: "note", label: "Office note" },
  { key: "rules", label: "Rules and regulations" },
  { key: "sign", label: "Authorised signature line" },
  { key: "accepted", label: "Customer's Accepted-by line" },
];
const groupName = (g: RuleGroup) => (g === "general" ? "Every trip" : g);

/** A small drawing of each design's page (not the real thing: "Preview" makes the real PDF). */
function Thumb({ id }: { id: QuotationDesignId }) {
  const bar = (x: number, y: number, w: number, c = LINE, h = 1.6) => <rect x={x} y={y} width={w} height={h} rx=".8" fill={c} />;
  const head = (
    <>
      <rect x="6" y="6" width="17" height="6" rx="1" fill={FAINT} />
      {bar(34, 6.5, 20)}{bar(38, 9.5, 16)}{bar(40, 12.5, 14)}
      <rect x="6" y="17" width="48" height=".9" fill={RED} />
    </>
  );
  const rules = (x: number, y: number, w: number, n: number) => Array.from({ length: n }, (_, i) => <g key={i}>{bar(x, y + i * 3, w, FAINT, 1.2)}</g>);
  return (
    <svg viewBox="0 0 60 85" role="img" aria-hidden="true" className="w-full max-w-[170px] mx-auto h-auto rounded-md bg-white border border-slate-200">
      {head}
      {id === "q1" && (
        <>
          {bar(6, 22, 16, RED, 2.4)}{bar(40, 22, 14, FAINT)}
          {bar(6, 29, 30, "#111827", 3)}
          <rect x="6" y="35" width="48" height=".5" fill={LINE} /><rect x="6" y="40" width="48" height=".5" fill={LINE} />
          {[0, 1, 2].map((i) => <g key={i}><rect x={6 + i * 16.5} y="44" width="15" height="14" rx="1.2" fill="#fff" stroke={LINE} strokeWidth=".5" /><rect x={6.2 + i * 16.5} y="44" width="14.6" height="1.2" fill={RED} />{bar(9 + i * 16.5, 50, 9, RED, 2)}</g>)}
          {rules(6, 63, 22, 5)}{rules(32, 63, 22, 5)}
        </>
      )}
      {id === "q2" && (
        <>
          {bar(6, 22, 14, RED, 2.4)}
          {[0, 1, 2, 3, 4, 5].map((i) => <g key={i}>{bar(6, 28 + i * 7, 8, FAINT, 1)}{bar(6, 31 + i * 7, 14, "#9ca3af", 1.4)}</g>)}
          <rect x="23" y="22" width=".5" height="52" fill={LINE} />
          {bar(27, 23, 24, "#111827", 3)}
          <rect x="27" y="31" width="27" height="3.5" fill="#fdecee" />
          {[0, 1, 2].map((i) => <g key={i}>{bar(27, 38 + i * 4.5, 12, "#9ca3af", 1.4)}{bar(46, 38 + i * 4.5, 8, RED, 1.6)}</g>)}
          {rules(27, 54, 27, 6)}
        </>
      )}
      {id === "q3" && (
        <>
          <rect x="0" y="19.5" width="60" height="10" fill="#fdecee" />
          {bar(6, 24.5, 14, RED, 2.4)}{bar(30, 25, 24, FAINT)}
          {bar(6, 35, 12, "#111827", 3)}{bar(42, 35, 12, "#111827", 3)}
          <line x1="21" y1="36.5" x2="39" y2="36.5" stroke="#e7a0a8" strokeWidth=".6" strokeDasharray="1.6 1.2" />
          <rect x="6" y="42" width="48" height=".5" fill={LINE} /><rect x="6" y="47" width="48" height=".5" fill={LINE} />
          <rect x="6" y="51" width="48" height="3.5" fill="#fdecee" />
          {[0, 1].map((i) => <g key={i}>{bar(8, 58 + i * 4.5, 16, "#9ca3af", 1.4)}{bar(44, 58 + i * 4.5, 8, RED, 1.6)}</g>)}
          {rules(6, 69, 22, 3)}{rules(32, 69, 22, 3)}
        </>
      )}
      {id === "q4" && (
        <>
          {bar(6, 22, 16, RED, 2.4)}{bar(40, 22, 14, FAINT)}
          {bar(6, 29, 28, "#111827", 3)}{bar(6, 36, 10, FAINT)}{bar(20, 36, 10, FAINT)}{bar(6, 40, 10, FAINT)}{bar(20, 40, 10, FAINT)}
          <rect x="38" y="28" width="16" height="15" rx="1.4" fill="#fdecee" stroke={RED} strokeWidth=".4" />{bar(42, 38, 8, RED, 2.6)}{bar(42, 32, 8, FAINT, 1)}
          <rect x="6" y="48" width="48" height="3.5" fill="#fdecee" />
          {[0, 1, 2].map((i) => <g key={i}>{bar(8, 55 + i * 4.5, 16, "#9ca3af", 1.4)}{bar(44, 55 + i * 4.5, 8, RED, 1.6)}</g>)}
          {bar(6, 72, 30, FAINT)}
          <rect x="45" y="68" width="12" height="15" rx="1" fill="#fff" stroke={LINE} strokeWidth=".5" />{bar(47, 71, 8, FAINT, 1)}{bar(47, 74, 8, FAINT, 1)}{bar(47, 77, 8, FAINT, 1)}
        </>
      )}
    </svg>
  );
}

type Form = Omit<QuotationOptions, "validDays"> & { days: string };
const formOf = (o: QuotationOptions): Form => ({ design: o.design, show: o.show, rules: o.rules, footer: o.footer, days: String(o.validDays) });
const BOX = "rounded-2xl border border-slate-200 p-4 min-w-0";
const HEAD = "text-xs font-bold uppercase tracking-wider text-slate-500";

/** Settings → Nesam Cabs → Quotation: the design, what is printed, the rules and the closing line of a Quick Fare quotation. */
export default function QuotationDesign() {
  const holdsSystem = useCan("system");
  const editsSettings = useCanDo("Settings", "edit");
  const [company, setCompany] = useState<LetterheadCompany>({ name: "", address: "", phone: "", email: "" });
  const [saved, setSaved] = useState<Form | null>(null);
  const [form, setForm] = useState<Form>(() => formOf(quotationOptionsOf(null)));
  const [group, setGroup] = useState<RuleGroup>("general");
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => subscribeSettings((d) => {
    const c = companyFromSettings(d ?? {});
    setCompany({ name: c.name, address: c.address, phone: c.phone, email: c.email, gstin: c.gstin, website: typeof d?.website === "string" ? d.website.trim() : "" });
    setSaved(formOf(quotationOptionsOf(d)));
  }), []);
  // The form follows what is saved until the office changes something.
  useEffect(() => { if (saved && !dirty) setForm(saved); }, [saved, dirty]);

  const canEdit = holdsSystem && editsSettings && !!saved;
  const locked = !canEdit || busy;
  const change = (patch: Partial<Form>) => { setForm((f) => ({ ...f, ...patch })); setDirty(true); setMsg(null); };
  const daysNumber = Number(form.days);
  const problem = form.days.trim() === "" || !Number.isInteger(daysNumber) || daysNumber < 0 || daysNumber > 365 ? "Valid for: enter whole days from 0 to 365 (0 prints no validity)." : "";
  const show = showOf(form.show, form.design);

  // ── Rules: a list is stored only once it differs from the standard one ──
  const list = form.rules[group] ?? STANDARD_RULES[group];
  const rewritten = (g: RuleGroup) => form.rules[g] !== undefined;
  const setList = (next: string[] | null) => {
    const rules: QuotationRules = { ...form.rules };
    if (next === null || JSON.stringify(next) === JSON.stringify(STANDARD_RULES[group])) delete rules[group];
    else rules[group] = next;
    change({ rules });
  };

  /** The choices on screen, with empty rule boxes dropped. */
  const cleaned = (): QuotationOptions => {
    const rules: QuotationRules = {};
    for (const g of RULE_GROUPS) { const l = form.rules[g]; if (l) rules[g] = l.map((t) => t.trim()).filter(Boolean); }
    return { design: form.design, validDays: problem ? 0 : daysNumber, show: form.show, rules, footer: form.footer.trim() };
  };

  const save = async () => {
    if (locked || problem) return;
    setBusy(true); setMsg(null);
    const o = cleaned();
    try {
      // mergeFields replaces each of these whole, so a list put back to standard really goes away.
      await setDoc(doc(db, "settings", "config"),
        { quotationDesign: o.design, quotationValidDays: o.validDays, quotationShow: o.show, quotationRules: o.rules, quotationFooter: o.footer, updatedAt: serverTimestamp() },
        { mergeFields: ["quotationDesign", "quotationValidDays", "quotationShow", "quotationRules", "quotationFooter", "updatedAt"] });
      setForm(formOf(o));
      setDirty(false);
      setMsg({ ok: true, text: "Saved. The next quotation uses these choices." });
    } catch (e) {
      setMsg({ ok: false, text: describeDataError(e) });
    } finally {
      setBusy(false);
    }
  };
  const preview = async () => {
    if (busy) return;
    setBusy(true);
    try { await previewQuotationPdf(sampleQuotation(company, cleaned(), group === "general" ? "One Way" : group)); } finally { setBusy(false); }
  };

  return (
    <div className="bg-white rounded-2xl border border-slate-200/90 shadow-xs">
      <div className="px-5 py-3 border-b border-slate-100 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <h2 className="text-sm font-bold text-slate-900">Quotation</h2>
          <InfoTip title="Quotation" what="How the quotation made from Quick Fare looks and what it says. Change it any time; the next quotation uses what you save."
            how="Preview makes a real PDF with made-up trip details, using the choices on screen even before you save. Logo, address, phone, e-mail and GSTIN come from the Company tab."
            caution="Another look can be added to the design list on request." />
        </div>
        <div className="flex items-center gap-2.5">
          <Button icon="eye" disabled={busy || !saved} onClick={() => void preview()}>Preview with sample</Button>
          <Button variant="primary" icon="check" disabled={!canEdit || !dirty || !!problem} loading={busy} onClick={() => void save()}>Save</Button>
        </div>
      </div>

      {!saved ? <p className="p-8 text-center text-xs text-slate-400">Loading…</p> : (
        <div className="p-5 space-y-4">
          {!canEdit && <Notice tone="info">Your ID can view this page but not change it.</Notice>}
          {problem && dirty && <p role="alert" className="text-xs font-medium text-red-700">{problem}</p>}
          {msg && <Notice tone={msg.ok ? "ok" : "error"}>{msg.text}</Notice>}

          <div role="radiogroup" aria-label="Quotation design" className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            {QUOTATION_DESIGNS.map((d) => {
              const on = form.design === d.id;
              return (
                <button key={d.id} type="button" role="radio" aria-checked={on} title={d.about} disabled={locked} onClick={() => change({ design: d.id })}
                  className={`rounded-2xl border p-3 transition-all disabled:cursor-not-allowed ${on ? "border-[#d6162a] ring-2 ring-[#d6162a]/15 bg-[#fff5f6]" : "border-slate-200 bg-white hover:border-slate-300"}`}>
                  <Thumb id={d.id} />
                  <span className="mt-2.5 block text-sm font-bold text-slate-900">{d.name}</span>
                  <span className={`block text-[10px] font-bold uppercase tracking-wider text-[#d6162a] ${on ? "" : "invisible"}`}>{saved.design === d.id ? "In use" : "Chosen"}</span>
                </button>
              );
            })}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)] gap-4 items-start">
            <div className="space-y-4">
              <section className={BOX}>
                <div className="flex items-center gap-2 mb-1">
                  <h3 className={HEAD}>Show on the quotation</h3>
                  <InfoTip title="Show on the quotation" what="Switch a part off to leave it out of the PDF. Customer details and the office note are then not asked in the quotation box either."
                    usual="Everything is on. The Accepted-by line is on only for Two pages." />
                </div>
                {SECTIONS.map((s) => {
                  const on = show[s.key];
                  return (
                    <div key={s.key} className="flex items-center justify-between gap-3 py-2 border-b border-slate-100 last:border-0">
                      <span className="text-[13px] font-medium text-slate-800">{s.label}</span>
                      <button type="button" role="switch" aria-checked={on} aria-label={s.label} disabled={locked} onClick={() => change({ show: { ...form.show, [s.key]: !on } })}
                        className={`relative w-9 h-5 rounded-full shrink-0 transition-colors disabled:opacity-50 ${on ? "bg-[#d6162a]" : "bg-slate-300"}`}>
                        <span className={`absolute top-0.5 w-4 h-4 rounded-full bg-white transition-all ${on ? "left-[18px]" : "left-0.5"}`} aria-hidden="true" />
                      </button>
                    </div>
                  );
                })}
              </section>

              <section className={`${BOX} space-y-3`}>
                <label className="ds-field"><span>Valid for (days)</span>
                  <input className="ds-input" inputMode="numeric" maxLength={3} disabled={locked} value={form.days} onChange={(e) => change({ days: e.target.value.replace(/\D/g, "") })} /></label>
                <label className="ds-field"><span>Footer line</span>
                  <textarea className="ds-input" rows={3} maxLength={FOOTER_MAX} disabled={locked} value={form.footer} onChange={(e) => change({ footer: e.target.value })} /></label>
                <div className="flex items-center justify-between gap-2">
                  <Button size="sm" disabled={locked || form.footer === STANDARD_FOOTER} onClick={() => change({ footer: STANDARD_FOOTER })}>Use the standard line</Button>
                  <InfoTip title="Footer line" what="The small closing sentence at the bottom of the quotation. Leave it empty to print none." caution="A draft estimate always keeps its own 'not yet confirmed' warning." />
                </div>
              </section>
            </div>

            <section className={BOX}>
              <div className="flex items-center gap-2 mb-3">
                <h3 className={HEAD}>Rules and regulations</h3>
                <InfoTip title="Rules and regulations" what="A quotation prints the rules of its own service first, then the rules for every trip. A red dot marks a list you have changed."
                  how="Edit a box, remove a rule or add one, then Save. 'Use the standard text' puts the chosen list back."
                  caution="This changes the quotation only. The website's Trip Rules & Charges stay as they are." />
              </div>
              <div role="tablist" aria-label="Rule list" className="flex flex-wrap gap-1.5 mb-3">
                {RULE_GROUPS.map((g) => (
                  <button key={g} type="button" role="tab" aria-selected={group === g} onClick={() => setGroup(g)}
                    className={`px-3 py-1.5 rounded-full border text-xs font-semibold flex items-center gap-1.5 ${group === g ? "border-[#d6162a] bg-[#fdecee] text-[#d6162a]" : "border-slate-200 bg-white text-slate-600 hover:border-slate-300"}`}>
                    {groupName(g)}
                    {rewritten(g) && <span className="w-1.5 h-1.5 rounded-full bg-[#d6162a]" aria-label="changed" />}
                  </button>
                ))}
              </div>
              <div className="space-y-2">
                {list.map((t, i) => (
                  <div key={`${group}-${i}`} className="flex items-start gap-2">
                    <span className="w-6 pt-2 text-right text-xs text-slate-400 shrink-0">{i + 1}.</span>
                    <textarea className="ds-input flex-1 min-w-0" rows={2} maxLength={RULE_MAX} disabled={locked} value={t} aria-label={`${groupName(group)} rule ${i + 1}`}
                      onChange={(e) => setList(list.map((x, n) => (n === i ? e.target.value : x)))} />
                    <button type="button" aria-label={`Remove rule ${i + 1}`} disabled={locked} onClick={() => setList(list.filter((_, n) => n !== i))}
                      className="mt-1 w-8 h-8 rounded-lg border border-slate-200 text-slate-400 hover:text-[#d6162a] hover:border-[#d6162a] flex items-center justify-center shrink-0 disabled:opacity-40">
                      <Icon name="x" className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
                {!list.length && <p className="text-xs text-slate-400 py-3 text-center">No rules in this list.</p>}
              </div>
              <div className="mt-3 flex flex-wrap gap-2">
                <Button size="sm" icon="plus" disabled={locked || list.length >= RULES_PER_GROUP} onClick={() => setList([...list, ""])}>Add a rule</Button>
                <Button size="sm" disabled={locked || !rewritten(group)} onClick={() => setList(null)}>Use the standard text</Button>
              </div>
            </section>
          </div>
        </div>
      )}
    </div>
  );
}
