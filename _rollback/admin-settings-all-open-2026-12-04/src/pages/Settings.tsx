import { gstinProblem } from "../domain/gstin";
import { useState, useEffect } from "react";
import OperationsSettingsCard from "../components/OperationsSettingsCard";
import DispatchRulesCard from "../components/DispatchRulesCard";
import InfoTip from "../components/ui/InfoTip";
import { MORE_HELP } from "../domain/helpContent";
import "../styles/settingsPage.css";
import {
  subscribeSettings,
  saveSettings,
} from "../services/adminFirestoreService";

// The booking window (furthest pickup, minimum notice) is set once, under Operations & Security.
const tabs = ["Company", "Payment", "Notifications", "General", "Operations & Security"];

// Everything starts empty: company identity, tax and payment details are
// entered by the operator and never pre-filled with sample values.
const EMPTY_SETTINGS: Record<string, string | boolean> = {
  companyName: "",
  gst: "",
  phone: "",
  email: "",
  website: "",
  address: "",
  cancelWindow: "",
  cancelCharge: "",
  allowCod: false,
  smsEnabled: false,
  emailEnabled: false,
  whatsappEnabled: false,
  pushEnabled: false,
  currency: "",
  timezone: "",
  language: "",
  gstRate: "",
  upi: "",
};


export default function Settings() {
  const [activeTab, setActiveTab] = useState("Company");
  const [saved, setSaved] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loaded, setLoaded] = useState<any>(EMPTY_SETTINGS);
  const [formData, setFormData] = useState<any>(EMPTY_SETTINGS);

  useEffect(() => {
    const unsub = subscribeSettings((data) => {
      const next = { ...EMPTY_SETTINGS, ...data };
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
      setActiveTab("Company");
      setError(gstinProblem(gst));
      return;
    }
    if (formData.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(formData.email).trim())) {
      setActiveTab("Company");
      setError("Enter a valid company email address.");
      return;
    }
    setSaving(true);
    // Gateway secrets are never stored in Firestore.
    // The booking window is saved by Operations & Security only, so it is not written again from here.
    const { rzpKey: _k, rzpSecret: _s, updatedAt: _u, advanceBookingLimit: _a, minBookingNotice: _m, ...safeData } = formData;
    const ok = await saveSettings({ ...safeData, gst });
    setSaving(false);
    if (!ok) {
      setError("Settings could not be saved. Check your connection and admin access, then try again.");
      return;
    }
    setSaved(true);
    setTimeout(() => setSaved(false), 2000);
  };

  const heading = (title: string, info: (typeof MORE_HELP)[keyof typeof MORE_HELP]) => (
    <div className="set-head">
      <h3>{title}</h3>
      <InfoTip {...info} />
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

  const operations = activeTab === "Operations & Security";

  return (
    <div className="p-6 space-y-4">
      <div className="tidy-tabrow flex flex-wrap items-center justify-between gap-3">
        <div className="tidy-seg flex gap-1 bg-white rounded-xl border border-line p-1 w-fit shadow-sm">
          {tabs.map((tab) => (
            <button
              key={tab}
              onClick={() => setActiveTab(tab)}
              className={`px-5 py-2 rounded-lg text-[13px] font-semibold transition-all cursor-pointer ${
                activeTab === tab
                  ? "text-white shadow-sm"
                  : "text-muted hover:text-ink"
              }`}
              style={activeTab === tab ? { background: "#d6162a" } : {}}
            >
              {tab}
            </button>
          ))}
        </div>
      </div>

      {error && (
        <div role="alert" className="set-error">
          {error}
        </div>
      )}

      {operations && (
        <div className="bg-white rounded-xl border border-line shadow-sm p-6">
          <OperationsSettingsCard />
          <DispatchRulesCard />
        </div>
      )}

      {!operations && (
        <div className="set-sheet">
          {activeTab === "Company" && (
            <>
              {heading("Company information", MORE_HELP.company)}
              <div className="set-body set-grid">
                {field("Company name", "companyName", { wide: true })}
                {field("GST number", "gst")}
                {field("Phone", "phone")}
                {field("Email", "email")}
                {field("Website", "website")}
                <label className="set-field set-wide">
                  <span>Address</span>
                  <textarea
                    value={formData.address || ""}
                    onChange={(e) => setFormData({ ...formData, address: e.target.value })}
                    rows={3}
                  />
                </label>
              </div>
            </>
          )}

          {activeTab === "Payment" && (
            <>
              {heading("Payment settings", MORE_HELP.payment)}
              <div className="set-body set-grid">
                {field("UPI ID (for manual payments)", "upi", { wide: true, placeholder: "e.g. company@bank" })}
              </div>
            </>
          )}

          {activeTab === "Notifications" && (
            <>
              {heading("Notification channels", MORE_HELP.channels)}
              <div>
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
                        checked={!!formData[n.key]}
                        onChange={(e) => setFormData({ ...formData, [n.key]: e.target.checked })}
                        className="sr-only peer"
                      />
                      <span className="block w-10 h-5 bg-line rounded-full peer-checked:bg-brand transition-colors" />
                      <span className="absolute top-0.5 left-0.5 w-4 h-4 bg-white rounded-full shadow transition-transform peer-checked:translate-x-5" />
                    </span>
                  </label>
                ))}
              </div>
            </>
          )}

          {activeTab === "General" && (
            <>
              {heading("General settings", MORE_HELP.general)}
              <div className="set-body set-grid set-three">
                {field("Currency", "currency", { readOnly: true })}
                {field("Time zone", "timezone", { readOnly: true })}
                {field("Language", "language", { readOnly: true })}
              </div>
            </>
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
      )}
    </div>
  );
}
