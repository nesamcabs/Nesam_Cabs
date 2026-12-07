import { useEffect, useState } from "react";
import { doc, serverTimestamp, setDoc } from "firebase/firestore";
import { db } from "../services/firebase";
import { describeDataError, subscribeSettings } from "../services/adminFirestoreService";
import { companyFromSettings } from "../services/invoiceService";
import { useCan, useCanDo } from "../components/AccessContext";
import { Notice } from "../components/FormKit";
import { Button } from "../components/ui";
import type { LetterheadCompany } from "../services/pdfLetterhead";
import { QUOTATION_DESIGNS, previewQuotationPdf, quotationDesignOf, sampleQuotation, type QuotationDesignId } from "../services/quotationPdf";

const RED = "#d6162a";
const LINE = "#d9dce1";
const FAINT = "#e8eaee";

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
    <svg viewBox="0 0 60 85" role="img" aria-hidden="true" className="w-full h-auto rounded-md bg-white border border-slate-200">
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
          <rect x="0" y="21" width="60" height="9" fill="#fdecee" /><rect x="0" y="21" width="60" height=".7" fill={RED} />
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

/** Settings → Nesam Cabs → Quotation: which design a quotation is printed in, and how long it stays valid. */
export default function QuotationDesign() {
  const holdsSystem = useCan("system");
  const editsSettings = useCanDo("Settings", "edit");
  const [loaded, setLoaded] = useState(false);
  const [company, setCompany] = useState<LetterheadCompany>({ name: "", address: "", phone: "", email: "" });
  const [saved, setSaved] = useState<{ design: QuotationDesignId; days: string } | null>(null);
  const [design, setDesign] = useState<QuotationDesignId>("q1");
  const [days, setDays] = useState("2");
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => subscribeSettings((d) => {
    const c = companyFromSettings(d ?? {});
    setCompany({ name: c.name, address: c.address, phone: c.phone, email: c.email, gstin: c.gstin, website: typeof d?.website === "string" ? d.website.trim() : "" });
    const n = Number(d?.quotationValidDays);
    const next = { design: quotationDesignOf(d?.quotationDesign), days: String(Number.isFinite(n) && n >= 0 && n <= 365 ? Math.round(n) : 2) };
    setSaved(next);
    setLoaded(true);
  }), []);
  // The form follows what is saved until the office changes something.
  useEffect(() => { if (saved && !dirty) { setDesign(saved.design); setDays(saved.days); } }, [saved, dirty]);

  const canEdit = holdsSystem && editsSettings && loaded;
  const daysNumber = Number(days);
  const problem = days.trim() === "" || !Number.isInteger(daysNumber) || daysNumber < 0 || daysNumber > 365 ? "Valid for: enter whole days from 0 to 365 (0 prints no validity)." : "";
  const pick = (id: QuotationDesignId) => { if (!canEdit || busy) return; setDesign(id); setDirty(true); setMsg(null); };

  const save = async () => {
    if (!canEdit || busy || problem) return;
    setBusy(true); setMsg(null);
    try {
      await setDoc(doc(db, "settings", "config"), { quotationDesign: design, quotationValidDays: daysNumber, updatedAt: serverTimestamp() }, { merge: true });
      setDirty(false);
      setMsg({ ok: true, text: "Saved. The next quotation uses this design." });
    } catch (e) {
      setMsg({ ok: false, text: describeDataError(e) });
    } finally {
      setBusy(false);
    }
  };
  const preview = async () => {
    if (busy) return;
    setBusy(true);
    try { await previewQuotationPdf(sampleQuotation(company, design)); } finally { setBusy(false); }
  };

  return (
    <div className="bg-white rounded-2xl border border-slate-200/90 shadow-xs">
      <div className="px-5 py-4 border-b border-slate-100">
        <h2 className="text-sm font-bold text-slate-900">Quotation design</h2>
        <p className="text-xs text-slate-500 mt-0.5">The look of the quotation made from Quick Fare. You can change it any time; the next quotation uses it.</p>
      </div>

      {!loaded ? <p className="p-8 text-center text-xs text-slate-400">Loading…</p> : (
        <div className="p-5 space-y-5">
          {!canEdit && <Notice tone="info">Your ID can view this page but not change it.</Notice>}
          <div role="radiogroup" aria-label="Quotation design" className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            {QUOTATION_DESIGNS.map((d) => {
              const on = design === d.id;
              return (
                <button key={d.id} type="button" role="radio" aria-checked={on} disabled={!canEdit || busy} onClick={() => pick(d.id)}
                  className={`text-left rounded-2xl border p-3 transition-all disabled:cursor-not-allowed ${on ? "border-[#d6162a] ring-2 ring-[#d6162a]/15 bg-[#fff5f6]" : "border-slate-200 bg-white hover:border-slate-300"}`}>
                  <Thumb id={d.id} />
                  <div className="mt-2.5 flex items-center justify-between gap-2">
                    <span className="text-sm font-bold text-slate-900">{d.name}</span>
                    {on && <span className="text-[10px] font-bold uppercase tracking-wider text-[#d6162a]">{saved?.design === d.id && !dirty ? "In use" : "Chosen"}</span>}
                  </div>
                  <p className="text-[11px] text-slate-500 mt-1 leading-snug">{d.about}</p>
                </button>
              );
            })}
          </div>

          <div className="max-w-xs">
            <label className="ds-field"><span>Valid for (days)</span>
              <input className="ds-input" inputMode="numeric" maxLength={3} disabled={!canEdit || busy} value={days} onChange={(e) => { setDays(e.target.value.replace(/\D/g, "")); setDirty(true); setMsg(null); }} /></label>
          </div>
          {problem && dirty && <p role="alert" className="text-xs font-medium text-red-700">{problem}</p>}
          {msg && <Notice tone={msg.ok ? "ok" : "error"}>{msg.text}</Notice>}

          <div className="flex items-center gap-2.5 pt-1">
            <Button icon="eye" disabled={busy} onClick={() => void preview()}>Preview with sample</Button>
            <Button variant="primary" icon="check" disabled={!canEdit || !dirty || !!problem} loading={busy} onClick={() => void save()}>Save</Button>
          </div>
          <p className="text-[11px] text-slate-400">Logo, address, phone, e-mail and GSTIN come from Company. Another look can be added to this list on request.</p>
        </div>
      )}
    </div>
  );
}
