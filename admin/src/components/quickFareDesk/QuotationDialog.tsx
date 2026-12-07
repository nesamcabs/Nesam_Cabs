import { useEffect, useState } from "react";
import { Modal } from "../Feedback";
import { Button } from "../ui";
import { subscribeSettings } from "../../services/adminFirestoreService";
import { companyFromSettings } from "../../services/invoiceService";
import { downloadQuotationPdf, previewQuotationPdf, indiaDateText, quotationOptionsOf, showOf, type QuotationInput } from "../../services/quotationPdf";
import type { LetterheadCompany } from "../../services/pdfLetterhead";

/** What Quick Fare knows about the quote; the dialog adds the client's name, phone and the office's note. */
export type QuotationBase = Omit<QuotationInput, "company" | "quoteNo" | "date" | "customerName" | "customerPhone" | "note">;

const indiaNow = () => new Date(Date.now() + 5.5 * 3600_000);
/** QT-20261207-4821: the day, then four digits. Not a running count, and not stored anywhere. */
const newQuoteNo = () => { const d = indiaNow(); return `QT-${d.toISOString().slice(0, 10).replace(/-/g, "")}-${String(Math.floor(1000 + Math.random() * 9000))}`; };

/** Quick Fare → Quotation: turns the fares on screen into a client quotation PDF on the letterhead. */
export default function QuotationDialog({ base, customerName = "", customerPhone = "", onClose }: { base: QuotationBase; customerName?: string; customerPhone?: string; onClose: () => void }) {
  const [company, setCompany] = useState<LetterheadCompany>({ name: "", address: "", phone: "", email: "" });
  const [name, setName] = useState(customerName);
  const [phone, setPhone] = useState(customerPhone);
  const [note, setNote] = useState("");
  const [noteOpen, setNoteOpen] = useState(false);
  const [quoteNo] = useState(newQuoteNo);
  const [busy, setBusy] = useState(false);
  // The look, validity, sections, rules and footer are the office's choice (Settings → Nesam Cabs → Quotation).
  const [options, setOptions] = useState(() => quotationOptionsOf(null));
  useEffect(() => subscribeSettings((d) => {
    setOptions(quotationOptionsOf(d));
    const c = companyFromSettings(d ?? {});
    setCompany({ name: c.name, address: c.address, phone: c.phone, email: c.email, gstin: c.gstin, website: typeof d?.website === "string" ? d.website.trim() : "" });
  }), []);
  const show = showOf(options.show, options.design);
  // The cabs were ticked in the Quick Fare list; the dialog carries exactly those.
  const chosen = base.lines;
  const input = (): QuotationInput => ({
    ...base, lines: chosen, company, quoteNo, date: indiaDateText(), customerName: name, customerPhone: phone, note,
    design: options.design, show: options.show, rules: options.rules, footer: options.footer,
    validUntil: options.validDays > 0 ? indiaDateText(options.validDays) : undefined,
  });
  const run = async (what: "download" | "view") => {
    if (busy || !chosen.length) return;
    setBusy(true);
    try { await (what === "download" ? downloadQuotationPdf(input()) : previewQuotationPdf(input())); } finally { setBusy(false); }
  };
  return (
    <Modal title="Quotation" subtitle={`${quoteNo} · ${base.service} · ${base.route}`} centered busy={busy} onClose={onClose}
      footer={<><Button disabled={busy || !chosen.length} icon="eye" onClick={() => void run("view")}>View</Button><Button variant="primary" disabled={!chosen.length} loading={busy} icon="download" onClick={() => void run("download")}>Download quotation</Button></>}>
      <div className="space-y-3 text-xs">
        <div className="space-y-1.5">
          {chosen.map((l, i) => (
            <div key={`${l.vehicle}-${i}`} className="flex items-center gap-2.5 rounded-lg border border-slate-200 px-3 py-2">
              <span className="flex-1 min-w-0 truncate font-semibold">{l.vehicle}{l.seats ? ` · ${l.seats}` : ""}</span>
              <span className="font-bold text-[#d6162a]">{l.fare}</span>
            </div>
          ))}
        </div>
        {show.customer && <label className="ds-field"><span>Client name</span><input className="ds-input" maxLength={80} value={name} onChange={(e) => setName(e.target.value)} /></label>}
        {show.customer && <label className="ds-field"><span>Client phone</span><input className="ds-input" inputMode="tel" maxLength={20} value={phone} onChange={(e) => setPhone(e.target.value)} /></label>}
        {!show.note ? null : noteOpen || note ? (
          <label className="ds-field"><span>Note: validity, payment terms…</span><textarea className="ds-input" rows={3} maxLength={600} autoFocus={noteOpen} value={note} onChange={(e) => setNote(e.target.value)} /></label>
        ) : (
          <button type="button" onClick={() => setNoteOpen(true)} className="block mx-auto text-xs font-semibold text-[#d6162a] hover:underline">+ Add a note (validity, payment terms…)</button>
        )}
      </div>
    </Modal>
  );
}
