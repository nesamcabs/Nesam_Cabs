import { useEffect, useState } from "react";
import { Modal } from "../Feedback";
import { Button } from "../ui";
import { subscribeSettings } from "../../services/adminFirestoreService";
import { companyFromSettings } from "../../services/invoiceService";
import { downloadQuotationPdf, previewQuotationPdf, quotationDesignOf, type QuotationInput } from "../../services/quotationPdf";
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
  const [noteOpen, setNoteOpen] = useState(false);
  const [quoteNo] = useState(newQuoteNo);
  const [busy, setBusy] = useState(false);
  // The look and the validity are the office's choice (Settings → Nesam Cabs → Quotation).
  const [design, setDesign] = useState<string>("q1");
  const [validDays, setValidDays] = useState(2);
  useEffect(() => subscribeSettings((d) => {
    setDesign(quotationDesignOf(d?.quotationDesign));
    const days = Number(d?.quotationValidDays);
    setValidDays(Number.isFinite(days) && days >= 0 && days <= 365 ? Math.round(days) : 2);
    const c = companyFromSettings(d ?? {});
    setCompany({ name: c.name, address: c.address, phone: c.phone, email: c.email, gstin: c.gstin, website: typeof d?.website === "string" ? d.website.trim() : "" });
  }), []);
  // The cabs were ticked in the Quick Fare list; the dialog carries exactly those.
  const chosen = base.lines;
  const input = (): QuotationInput => ({
    ...base, lines: chosen, company, quoteNo, date: dateText(indiaNow()), customerName: name, customerPhone: phone, note, design,
    validUntil: validDays > 0 ? dateText(new Date(indiaNow().getTime() + validDays * 86_400_000)) : undefined,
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
        <label className="ds-field"><span>Client name</span><input className="ds-input" maxLength={80} value={name} onChange={(e) => setName(e.target.value)} /></label>
        <label className="ds-field"><span>Client phone</span><input className="ds-input" inputMode="tel" maxLength={20} value={phone} onChange={(e) => setPhone(e.target.value)} /></label>
        {noteOpen || note ? (
          <label className="ds-field"><span>Note: validity, payment terms…</span><textarea className="ds-input" rows={3} maxLength={600} autoFocus={noteOpen} value={note} onChange={(e) => setNote(e.target.value)} /></label>
        ) : (
          <button type="button" onClick={() => setNoteOpen(true)} className="block mx-auto text-xs font-semibold text-[#d6162a] hover:underline">+ Add a note (validity, payment terms…)</button>
        )}
      </div>
    </Modal>
  );
}
