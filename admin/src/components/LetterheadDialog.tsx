import { useState } from "react";
import { Modal } from "./Feedback";
import { Button } from "./ui";
import { DateField } from "./DateTimePicker";
import { fmtDate } from "../domain/staffLetters";
import { downloadLetterheadPdf, isBlankLetterhead, previewLetterheadPdf, type LetterheadInput } from "../services/letterheadPdf";
import type { LetterheadCompany } from "../services/pdfLetterhead";

const todayIso = () => {
  const d = new Date(Date.now() + 5.5 * 3600_000); // India date
  return d.toISOString().slice(0, 10);
};

/** Letterhead: leave everything empty for a blank page to print on; or fill the date, address, subject and message. */
export default function LetterheadDialog({ company, signatory, onClose }: { company: LetterheadCompany; signatory: string; onClose: () => void }) {
  const [date, setDate] = useState(todayIso());
  const [to, setTo] = useState("");
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [sign, setSign] = useState(signatory);
  const [busy, setBusy] = useState(false);
  const input = (): LetterheadInput => ({ company, date: fmtDate(date), to, subject, body, signatory: sign });
  const blank = isBlankLetterhead(input());
  const run = async (what: "download" | "view") => {
    if (busy) return;
    setBusy(true);
    try { await (what === "download" ? downloadLetterheadPdf(input()) : previewLetterheadPdf(input())); } finally { setBusy(false); }
  };
  return (
    <Modal title="Letterhead" subtitle="Logo, address, phone and email are filled from Settings → Company information." centered busy={busy} onClose={onClose}
      footer={<><Button disabled={busy} onClick={() => void run("view")} icon="eye">View</Button><Button variant="primary" loading={busy} onClick={() => void run("download")} icon="download">{blank ? "Download blank letterhead" : "Download letter"}</Button></>}>
      <div className="space-y-3 text-xs">
        <p>Leave the boxes empty for a blank letterhead to print and write on. Fill them to get a ready letter.</p>
        <label className="ds-field"><span>Date</span><DateField label="Date" value={date} clearable onChange={setDate} className="ds-input" /></label>
        <label className="ds-field"><span>To (name and address)</span><textarea className="ds-input" rows={3} maxLength={400} value={to} onChange={(e) => setTo(e.target.value)} /></label>
        <label className="ds-field"><span>Subject</span><input className="ds-input" maxLength={160} value={subject} onChange={(e) => setSubject(e.target.value)} /></label>
        <label className="ds-field"><span>Message</span><textarea className="ds-input" rows={7} maxLength={4000} value={body} onChange={(e) => setBody(e.target.value)} /></label>
        <label className="ds-field"><span>Signed by</span><input className="ds-input" maxLength={80} value={sign} onChange={(e) => setSign(e.target.value)} placeholder="Authorised signatory" /></label>
      </div>
    </Modal>
  );
}
