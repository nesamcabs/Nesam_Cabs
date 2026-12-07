import { useEffect, useState } from "react";
import { Modal } from "../Feedback";
import { Button } from "../ui";
import { subscribeSettings } from "../../services/adminFirestoreService";
import { companyFromSettings } from "../../services/invoiceService";
import { downloadQuotationPdf, previewQuotationPdf, type QuotationInput } from "../../services/quotationPdf";
import type { LetterheadCompany } from "../../services/pdfLetterhead";

/** What Quick Fare knows about the quote; the dialog adds the client's name, phone and the office's note. */
export type QuotationBase = Omit<QuotationInput, "company" | "quoteNo" | "date" | "customerName" | "customerPhone" | "note">;

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const indiaNow = () => new Date(Date.now() + 5.5 * 3600_000);
const dateText = (d: Date) => `${String(d.getUTCDate()).padStart(2, "0")} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
/** QT-20261207-4821: the day, then four digits. Not a running count, and not stored anywhere. */
const newQuoteNo = () => { const d = indiaNow(); return `QT-${d.toISOString().slice(0, 10).replace(/-/g, "")}-${String(Math.floor(1000 + Math.random() * 9000))}`; };

/** Quick Fare → Quotation: turns the fares on screen into a client quotation PDF on the letterhead. */
export default function QuotationDialog({ base, customerName = "", customerPhone = "", onClose }: { base: QuotationBase; customerName?: string; customerPhone?: string; onClose: () => void }) {
  const [company, setCompany] = useState<LetterheadCompany>({ name: "", address: "", phone: "", email: "" });
  const [name, setName] = useState(customerName);
  const [phone, setPhone] = useState(customerPhone);
  const [note, setNote] = useState("");
  // The cabs on the quotation: all are ticked to start with; untick the ones the client does not need.
  const [picked, setPicked] = useState<boolean[]>(() => base.lines.map(() => true));
  const [quoteNo] = useState(newQuoteNo);
  const [busy, setBusy] = useState(false);
  useEffect(() => subscribeSettings((d) => {
    const c = companyFromSettings(d ?? {});
    setCompany({ name: c.name, address: c.address, phone: c.phone, email: c.email, gstin: c.gstin, website: typeof d?.website === "string" ? d.website.trim() : "" });
  }), []);
  const chosen = base.lines.filter((_, i) => picked[i]);
  const input = (): QuotationInput => ({ ...base, lines: chosen, company, quoteNo, date: dateText(indiaNow()), customerName: name, customerPhone: phone, note });
  const run = async (what: "download" | "view") => {
    if (busy || !chosen.length) return;
    setBusy(true);
    try { await (what === "download" ? downloadQuotationPdf(input()) : previewQuotationPdf(input())); } finally { setBusy(false); }
  };
  return (
    <Modal title="Quotation" subtitle={`${quoteNo} · ${base.service} · ${base.route}`} centered busy={busy} onClose={onClose}
      footer={<><Button disabled={busy || !chosen.length} icon="eye" onClick={() => void run("view")}>View</Button><Button variant="primary" disabled={!chosen.length} loading={busy} icon="download" onClick={() => void run("download")}>Download quotation</Button></>}>
      <div className="space-y-3 text-xs">
        <p>Made from the fares on the screen, on the company letterhead.</p>
        <fieldset className="space-y-1.5">
          <legend className="mb-1 font-semibold">Cabs on the quotation ({chosen.length} of {base.lines.length})</legend>
          {base.lines.map((l, i) => (
            <label key={`${l.vehicle}-${i}`} className="flex items-center gap-2.5 rounded-lg border border-slate-200 px-3 py-2">
              <input type="checkbox" checked={picked[i]} onChange={(e) => setPicked((p) => p.map((v, n) => (n === i ? e.target.checked : v)))} />
              <span className="flex-1 min-w-0 truncate font-semibold">{l.vehicle}{l.seats ? ` · ${l.seats}` : ""}</span>
              <span className="font-bold text-[#d6162a]">{l.fare}</span>
            </label>
          ))}
          {!chosen.length ? <p role="alert" className="text-[#d6162a]">Tick at least one cab.</p> : null}
        </fieldset>
        <label className="ds-field"><span>Client name (optional)</span><input className="ds-input" maxLength={80} value={name} onChange={(e) => setName(e.target.value)} /></label>
        <label className="ds-field"><span>Client phone (optional)</span><input className="ds-input" inputMode="tel" maxLength={20} value={phone} onChange={(e) => setPhone(e.target.value)} /></label>
        <label className="ds-field"><span>Note (optional): validity, payment terms…</span><textarea className="ds-input" rows={3} maxLength={600} value={note} onChange={(e) => setNote(e.target.value)} /></label>
      </div>
    </Modal>
  );
}
