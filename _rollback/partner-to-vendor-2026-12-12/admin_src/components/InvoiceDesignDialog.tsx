// Invoices → Invoice design: pick a design, change its words and see the real PDF before saving.
import { useEffect, useRef, useState } from "react";
import { doc, serverTimestamp, setDoc } from "firebase/firestore";
import { browserRuntime } from "../ocr/engine.web";
import { auth, db } from "../services/firebase";
import { pdfName, type Signature } from "../services/gstPdf";
import { designedBuilder, DESIGNS, loadArt, sampleInvoice, TEMPLATE_NAMES, type InvoiceDesign, type InvoiceTemplate } from "../services/invoiceDesign";
import type { Invoice } from "../types";
import { useCan, useCanDo } from "./AccessContext";
import { Modal } from "./Feedback";
import { Button, Icon } from "./ui";
import InfoTip from "./ui/InfoTip";
import "../styles/invoiceDesign.css";

const reader = browserRuntime();

/** Draws a PDF's pages as pictures (the site's security rules do not allow a PDF frame). */
export function PdfPages({ make, stamp }: { make: () => Promise<ArrayBuffer>; stamp: string }) {
  const box = useRef<HTMLDivElement>(null);
  const latest = useRef(make);
  latest.current = make;
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let live = true;
    const timer = window.setTimeout(async () => {
      try {
        const [data, pdfjs] = await Promise.all([latest.current(), reader.loadPdf()]);
        const pdf = await (pdfjs as any).getDocument({ data: new Uint8Array(data), isEvalSupported: false }).promise;
        const pages: HTMLCanvasElement[] = [];
        for (let n = 1; n <= pdf.numPages && live; n++) {
          const page = await pdf.getPage(n);
          const viewport = page.getViewport({ scale: 1.8 });
          const canvas = document.createElement("canvas");
          canvas.width = viewport.width;
          canvas.height = viewport.height;
          canvas.style.cssText = "display:block;width:100%;height:auto;background:#fff;border:1px solid #e1e4ea;margin-bottom:10px";
          await page.render({ canvasContext: canvas.getContext("2d"), viewport, canvas }).promise;
          pages.push(canvas);
        }
        if (live) { box.current?.replaceChildren(...pages); setFailed(false); }
      } catch {
        if (live) setFailed(true);
      }
    }, 300);
    return () => { live = false; window.clearTimeout(timer); };
  }, [stamp]);

  return (
    <>
      {failed && <div className="ds-error" role="alert"><Icon name="circle-alert" />The preview could not be shown. Use “Download sample”.</div>}
      <div ref={box} aria-label="Invoice preview" />
    </>
  );
}

const ORDER: InvoiceTemplate[] = [...DESIGNS, "standard"];

/** A small picture of every design's first page, drawn one after another. */
function useThumbnails(make: (id: InvoiceTemplate) => Promise<ArrayBuffer>, stamp: string) {
  const [pictures, setPictures] = useState<Partial<Record<InvoiceTemplate, string>>>({});
  const latest = useRef(make);
  latest.current = make;
  useEffect(() => {
    let live = true;
    const timer = window.setTimeout(async () => {
      try {
        const pdfjs = (await reader.loadPdf()) as any;
        for (const id of ORDER) {
          const pdf = await pdfjs.getDocument({ data: new Uint8Array(await latest.current(id)), isEvalSupported: false }).promise;
          const page = await pdf.getPage(1);
          const viewport = page.getViewport({ scale: 0.45 });
          const canvas = document.createElement("canvas");
          canvas.width = viewport.width;
          canvas.height = viewport.height;
          await page.render({ canvasContext: canvas.getContext("2d"), viewport, canvas }).promise;
          if (!live) return;
          setPictures((now) => ({ ...now, [id]: canvas.toDataURL("image/png") }));
        }
      } catch { /* the names stay; the large preview reports the problem */ }
    }, 400);
    return () => { live = false; window.clearTimeout(timer); };
  }, [stamp]);
  return pictures;
}

export default function InvoiceDesignDialog({ saved, company, signature, onClose, onSaved }: {
  saved: InvoiceDesign;
  company: Invoice["companySnapshot"];
  signature: Signature | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const holdsSystem = useCan("system");
  const editsSettings = useCanDo("Settings", "edit");
  const allowed = holdsSystem && editsSettings;
  const [d, setD] = useState<InvoiceDesign>(saved);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (change: Partial<InvoiceDesign>) => { setD((now) => ({ ...now, ...change })); setError(null); };
  const old = d.template === "standard";

  const sample = async (design: InvoiceDesign = d) => designedBuilder(design, await loadArt())(sampleInvoice(company), signature);
  const thumbnails = useThumbnails(async (template) => (await sample({ ...d, template })).output("arraybuffer"), JSON.stringify([{ ...d, template: "" }, company, signature?.name]));
  const download = async () => {
    try { (await sample()).save(pdfName(sampleInvoice(company))); } catch { setError("The sample PDF could not be created."); }
  };
  const save = async () => {
    if (busy || !allowed) return;
    setBusy(true);
    try {
      await setDoc(doc(db, "settings", "invoice_design"), { ...d, website: d.website.trim(), note: d.note.trim(), updatedAt: serverTimestamp(), updatedBy: auth.currentUser?.uid ?? "" });
      onSaved();
    } catch {
      setError("The design was not saved. Check your settings access.");
      setBusy(false);
    }
  };
  const tick = (key: "showDriver" | "showVehicleNumber" | "showDistance" | "computerNote", label: string) => (
    <label className="ds-check"><input type="checkbox" checked={d[key]} disabled={old} onChange={(e) => set({ [key]: e.target.checked })} />{label}</label>
  );

  return (
    <Modal title="Invoice design" size="xl" onClose={onClose} busy={busy} footer={<><Button icon="download" onClick={() => void download()}>Download sample</Button><Button variant="primary" loading={busy} disabledReason={allowed ? undefined : "Saving the invoice design needs settings access."} onClick={() => void save()}>Use this design</Button></>}>
      {error && <div className="ds-error mb-3" role="alert"><Icon name="circle-alert" />{error}</div>}
      <div role="radiogroup" aria-label="Design" className="ivd-grid">
        {ORDER.map((id) => (
          <button key={id} type="button" role="radio" aria-checked={d.template === id} className="ivd-card" onClick={() => set({ template: id })}>
            <span className="ivd-sheet">{thumbnails[id] && <img src={thumbnails[id]} alt="" />}</span>
            <span className="ivd-name">{TEMPLATE_NAMES[id]}</span>
          </button>
        ))}
      </div>
      <div className="ds-form-grid">
        <label className="ds-field"><span>Logo</span><select className="ds-select" value={d.logo} disabled={old} onChange={(e) => set({ logo: e.target.value as InvoiceDesign["logo"] })}><option value="both">Round logo and name</option><option value="wordmark">Name only</option><option value="emblem">Round logo only</option><option value="none">No logo</option></select></label>
        <label className="ds-field"><span>Colour</span><select className="ds-select" value={d.colour} disabled={old} onChange={(e) => set({ colour: e.target.value as InvoiceDesign["colour"] })}><option value="logo">Logo red</option><option value="deep">Deep red</option></select></label>
        <label className="ds-field" data-span="2"><span>Website</span><input className="ds-input" maxLength={80} value={d.website} disabled={old} onChange={(e) => set({ website: e.target.value })} /></label>
        <label className="ds-field" data-span="2"><span>Footer lines</span><textarea className="ds-input" rows={3} maxLength={500} value={d.note} disabled={old} onChange={(e) => set({ note: e.target.value })} /></label>
        <div className="flex flex-wrap gap-x-5 gap-y-2" data-span="2">
          {tick("showDriver", "Driver name")}
          {tick("showVehicleNumber", "Vehicle number")}
          {tick("showDistance", "Distance")}
          {tick("computerNote", "“Computer-generated” line")}
        </div>
        <div className="inf-line inf-line--note" data-span="2"><span>Company name, address, phone, GSTIN</span><InfoTip title="Company details" how={<>They come from Settings → Company. Change them there. Bills already issued keep the details they were issued with. The signature is set with the Signature button on Invoices.</>} /></div>
      </div>
      <div className="mt-4">
        <PdfPages stamp={JSON.stringify([d, company, signature?.name, signature?.image.length])} make={async () => (await sample()).output("arraybuffer")} />
      </div>
    </Modal>
  );
}
