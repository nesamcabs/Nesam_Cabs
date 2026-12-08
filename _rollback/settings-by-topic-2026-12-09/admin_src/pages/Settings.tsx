import { gstinProblem } from "../domain/gstin";
import { useState, useEffect, useRef } from "react";
import Icon from "../components/ui/Icon";
import { resetLetterheadLogo } from "../services/pdfLetterhead";
import InfoTip from "../components/ui/InfoTip";
import { MORE_HELP } from "../domain/helpContent";
import "../styles/settingsPage.css";
import {
  subscribeSettings,
  saveSettings,
} from "../services/adminFirestoreService";

// Everything starts empty: company identity, tax and payment details are
// entered by the operator and never pre-filled with sample values.
const EMPTY_SETTINGS: Record<string, string | boolean> = {
  companyName: "",
  gst: "",
  phone: "",
  email: "",
  website: "",
  address: "",
  companyLogo: "",
  cancelWindow: "",
  cancelCharge: "",
  allowCod: false,
  // The four notification channel switches have no default here: the server sends on a channel unless it was saved
  // as off (functions/src/channelPolicy.ts), and a default of false would switch all of them off on the first Save.
  currency: "",
  timezone: "",
  language: "",
  gstRate: "",
  upi: "",
};

/** The picture is shrunk to at most 800 px wide and kept small enough to sit in the settings document. */
const MAX_LOGO_CHARS = 220000;
function shrinkLogo(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      for (const width of [800, 600, 400]) {
        const scale = Math.min(1, width / img.naturalWidth);
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
        canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
        const g = canvas.getContext("2d");
        if (!g) return reject(new Error("This browser cannot read the picture."));
        g.drawImage(img, 0, 0, canvas.width, canvas.height);
        let out = canvas.toDataURL("image/png");
        if (out.length > MAX_LOGO_CHARS) {
          g.globalCompositeOperation = "destination-over";
          g.fillStyle = "#ffffff";
          g.fillRect(0, 0, canvas.width, canvas.height);
          out = canvas.toDataURL("image/jpeg", 0.88);
        }
        if (out.length <= MAX_LOGO_CHARS) return resolve(out);
      }
      reject(new Error("This picture is too detailed. Use a simpler logo image."));
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("This file is not a picture. Use a PNG, JPG or PDF logo.")); };
    img.src = url;
  });
}

/** A PDF logo: the first page is drawn as a picture, then shrunk like any other logo. */
async function pdfFirstPage(file: File): Promise<Blob> {
  const pdfjs = await import("pdfjs-dist");
  const worker = (await import("pdfjs-dist/build/pdf.worker.min.mjs?url")).default;
  pdfjs.GlobalWorkerOptions.workerSrc = worker;
  const doc = await pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
  const page = await doc.getPage(1);
  const base = page.getViewport({ scale: 1 });
  const viewport = page.getViewport({ scale: Math.min(3, 1600 / base.width) });
  const canvas = document.createElement("canvas");
  canvas.width = Math.ceil(viewport.width);
  canvas.height = Math.ceil(viewport.height);
  await page.render({ canvas, viewport }).promise;
  const blob = await new Promise<Blob | null>((ok) => canvas.toBlob(ok, "image/png"));
  if (!blob) throw new Error("The PDF could not be read.");
  return blob;
}

const FIXED_GENERAL: Record<string, string> = {
  currency: "INR (₹)",
  timezone: "Asia/Kolkata (IST)",
  language: "English",
};

/** An address without stray spaces at the ends of its lines or empty lines between them. */
const tidyAddress = (value: unknown) => String(value || "").split("\n").map((line) => line.trim()).filter(Boolean).join("\n");

export default function Settings() {
  const [saved, setSaved] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loaded, setLoaded] = useState<any>(EMPTY_SETTINGS);
  const [formData, setFormData] = useState<any>(EMPTY_SETTINGS);
  const logoInput = useRef<HTMLInputElement>(null);
  const pickLogo = async (file: File | undefined) => {
    if (!file) return;
    setError(null);
    const isPdf = file.type === "application/pdf" || /\.pdf$/i.test(file.name);
    if (!isPdf && !file.type.startsWith("image/")) { setError("Choose a PNG, JPG or PDF file for the logo."); return; }
    try { const logo = await shrinkLogo(isPdf ? await pdfFirstPage(file) : file); setFormData((f: any) => ({ ...f, companyLogo: logo })); }
    catch (e) { setError(e instanceof Error ? e.message : "The logo could not be read."); }
  };

  useEffect(() => {
    const unsub = subscribeSettings((data) => {
      const next = { ...EMPTY_SETTINGS, ...data };
      // Fixed for an India-only business: show these even when nothing was saved yet.
      for (const [key, value] of Object.entries(FIXED_GENERAL)) if (!next[key]) next[key] = value;
      setLoaded(next);
      setFormData(next);
    });
    return () => unsub();
  }, []);

  const handleSave = async () => {
    if (saving) return;
    setError(null);
    const gst = String(formData.gst || "").trim().toUpperCase();
    if (gst && gstinProblem(gst)) {
      setError(gstinProblem(gst));
      return;
    }
    if (formData.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(formData.email).trim())) {
      setError("Enter a valid company email address.");
      return;
    }
    setSaving(true);
    // Gateway secrets are never stored in Firestore.
    // The booking window (furthest pickup, minimum notice) is saved by Dispatch rules (Rules & Limits) only, so it is not written again from here.
    const { rzpKey: _k, rzpSecret: _s, updatedAt: _u, advanceBookingLimit: _a, minBookingNotice: _m, ...safeData } = formData;
    const ok = await saveSettings({ ...safeData, gst, address: tidyAddress(safeData.address) });
    setSaving(false);
    if (ok) resetLetterheadLogo();
    if (!ok) {
      setError("Settings could not be saved. Check your connection and admin access, then try again.");
      return;
    }
    setSaved(true);
    setTimeout(() => setSaved(false), 2000);
  };

  const heading = (title: string, info?: (typeof MORE_HELP)[keyof typeof MORE_HELP]) => (
    <div className="set-title">
      <h3>{title}</h3>
      {info && <InfoTip {...info} />}
    </div>
  );

  const field = (label: string, key: string, extra?: { wide?: boolean; readOnly?: boolean; placeholder?: string }) => (
    <label key={key} className={extra?.wide ? "set-field set-wide" : "set-field"}>
      <span>{label}</span>
      <input
        value={formData[key] || ""}
        readOnly={extra?.readOnly}
        placeholder={extra?.placeholder}
        onChange={(e) => setFormData({ ...formData, [key]: e.target.value })}
      />
    </label>
  );

  return (
    <div className="p-6 set-page">
      <div className="set-sheet">
        <div className="set-split">
          <section>
              {heading("Company information", MORE_HELP.company)}
              <div className="set-body set-grid">
                <div className="set-field set-wide set-logo">
                  <span>Company logo</span>
                  <div className="set-logo-box">
                    {formData.companyLogo ? <img src={formData.companyLogo} alt="Company logo" /> : <em>No logo yet. The NESAM CABS logo is used on letters.</em>}
                  </div>
                  <div className="set-logo-actions">
                    <input ref={logoInput} type="file" accept="image/png,image/jpeg,image/webp,application/pdf,.pdf" hidden onChange={(e) => { void pickLogo(e.target.files?.[0]); e.target.value = ""; }} />
                    <button type="button" onClick={() => logoInput.current?.click()}><Icon name="upload" size={14} />{formData.companyLogo ? "Change logo" : "Upload logo"}</button>
                    {formData.companyLogo ? <button type="button" className="is-quiet" onClick={() => setFormData((f: any) => ({ ...f, companyLogo: "" }))}><Icon name="trash-2" size={14} />Remove</button> : null}
                  </div>
                  <small>Shown on letters, pay slips and quotations. Press Save to keep it.</small>
                </div>
                {field("Company name", "companyName", { wide: true })}
                {field("GST number", "gst")}
                {field("Phone", "phone")}
                {field("Email", "email")}
                {field("Website", "website")}
                <label className="set-field set-wide set-address">
                  <span>Address</span>
                  <textarea
                    value={formData.address || ""}
                    onChange={(e) => setFormData({ ...formData, address: e.target.value })}
                    onBlur={() => setFormData((f: any) => ({ ...f, address: tidyAddress(f.address) }))}
                    rows={4}
                  />
                </label>
              </div>
          </section>

          <div>
            <section>
              {heading("Payment settings", MORE_HELP.payment)}
              <div className="set-body set-grid">
                {field("UPI ID (for manual payments)", "upi", { wide: true, placeholder: "e.g. company@bank" })}
              </div>
            </section>

            <section>
              {heading("Notification channels", MORE_HELP.channels)}
              <div className="set-checks">
                {[
                  { label: "SMS notifications", key: "smsEnabled", desc: "Send SMS for bookings and updates" },
                  { label: "Email notifications", key: "emailEnabled", desc: "Send email confirmations" },
                  { label: "WhatsApp notifications", key: "whatsappEnabled", desc: "Send WhatsApp updates via API" },
                  { label: "Push notifications", key: "pushEnabled", desc: "Browser and app push alerts" },
                ].map((n) => (
                  <label key={n.key} className="set-row">
                    <span className="set-row-text">
                      <strong>{n.label}</strong>
                      <small>{n.desc}</small>
                    </span>
                    <span className="relative">
                      <input
                        type="checkbox"
                        checked={formData[n.key] !== false}
                        onChange={(e) => setFormData({ ...formData, [n.key]: e.target.checked })}
                        className="sr-only peer"
                      />
                      <span className="block w-10 h-5 bg-line rounded-full peer-checked:bg-brand transition-colors" />
                      <span className="absolute top-0.5 left-0.5 w-4 h-4 bg-white rounded-full shadow transition-transform peer-checked:translate-x-5" />
                    </span>
                  </label>
                ))}
              </div>
            </section>

            <section>
              {heading("General settings", MORE_HELP.general)}
              <div className="set-body set-grid set-three">
                {field("Currency", "currency", { readOnly: true })}
                {field("Time zone", "timezone", { readOnly: true })}
                {field("Language", "language", { readOnly: true })}
              </div>
            </section>
          </div>
        </div>

        {error && (
          <div role="alert" className="set-error">
            {error}
          </div>
        )}

        <div className="set-foot">
            <button type="button" className={saved ? "set-save set-saved" : "set-save"} onClick={() => void handleSave()} disabled={saving}>
              {saving ? "Saving…" : saved ? "✓ Saved!" : "Save changes"}
            </button>
            <button
              type="button"
              className="set-cancel"
              onClick={() => {
                setFormData(loaded);
                setError(null);
              }}
              disabled={saving}
            >
              Cancel
            </button>
        </div>
      </div>
    </div>
  );
}
