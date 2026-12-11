// Whether a new Nesam Partner is asked for a vehicle while signing up (settings/vendor_signup, field `askVehicle`; on unless false).
// On: sign-up goes Business → Documents → Vehicle details → Agreement, and the vehicle joins the partner's fleet on approval.
// Off: sign-up skips Vehicle details and goes from Documents straight to the Agreement; the partner adds vehicles later in Fleet.
// Master Settings → Dispatch, under "Partner app switches".
import { useEffect, useState } from "react";
import { doc, serverTimestamp, setDoc } from "firebase/firestore";
import { auth, db } from "../services/firebase";
import { describeDataError, subscribeToDocument } from "../services/adminFirestoreService";
import { useCan, useCanDo } from "./AccessContext";
import { Notice, primaryBtn } from "./FormKit";
import { Button, InfoTip } from "./ui";

const PATH = "settings/vendor_signup";
const card = "rounded-xl border border-line bg-white";
const stamp = () => ({ updatedAt: serverTimestamp(), updatedByName: auth.currentUser?.displayName || auth.currentUser?.email?.split("@")[0] || "Staff" });

interface SignupSettings { askVehicle?: unknown; updatedByName?: string }

export default function VendorSignupSwitch() {
  const canEdit = useCan("system") && useCanDo("Settings", "edit");
  // undefined until the first answer; null when nothing has been saved yet.
  const [settings, setSettings] = useState<SignupSettings | null | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  useEffect(() => subscribeToDocument<SignupSettings>(PATH, (d) => { setSettings(d); setError(null); }, setError), []);

  const saved = settings?.askVehicle !== false;
  const on = draft ?? saved;
  const changed = draft !== null && draft !== saved;
  const locked = !canEdit || settings === undefined || busy;

  const save = async () => {
    if (draft === null) return;
    setBusy(true); setMsg(null);
    try {
      await setDoc(doc(db, PATH), { askVehicle: draft, ...stamp() }, { merge: true });
      setDraft(null);
      setMsg({ tone: "ok", text: "Saved." });
    } catch (e) {
      setMsg({ tone: "error", text: describeDataError(e) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className={card} aria-label="Partner sign-up">
      <div className="flex items-center gap-1 border-b border-line px-4 py-3">
        <h2 className="text-[14px] font-bold">Partner sign-up</h2>
        <InfoTip title="Partner sign-up" what="Whether a new Nesam Partner is asked for a vehicle while signing up in the Partner app."
          how="On: Basic details, Owner details, Vehicle details, then the Agreement. The vehicle is added to the partner’s fleet when you approve them. Off: the Vehicle details step is skipped and the Agreement comes straight after the owner details."
          caution="Applies to partners who sign up from now on. A partner who signs up without a vehicle adds vehicles later in the Partner app, under Fleet." />
      </div>
      {error ? <div className="px-4 pt-3"><Notice tone="error">This switch could not be read: {error}</Notice></div> : null}
      <div className="flex items-center gap-3 px-4 py-3">
        <span className="min-w-0 flex-1">
          <span className="block text-[13px] font-semibold">Ask for vehicle details at sign-up</span>
          <span className="block text-[11px] text-muted">{on ? "New partners add a vehicle before the Agreement. It joins their fleet on approval." : "New partners go from owner details straight to the Agreement. They add vehicles later in Fleet."}</span>
        </span>
        <button type="button" role="switch" aria-checked={on} aria-label="Ask for vehicle details at sign-up" disabled={locked} onClick={() => { setMsg(null); setDraft(!on); }}
          className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border transition-colors disabled:opacity-50 ${on ? "bg-green-600 border-green-600" : "bg-gray-300 border-gray-300"}`}>
          <span aria-hidden="true" className={`inline-block h-5 w-5 rounded-full bg-white shadow transition-transform ${on ? "translate-x-[21px]" : "translate-x-[1px]"}`} />
        </button>
      </div>
      <div className="flex flex-wrap items-center gap-3 border-t border-line px-4 py-3">
        <span className="min-w-[180px] flex-1 text-[12px] text-muted">
          {!canEdit ? "You can see this switch. Changing it needs the Settings permission."
            : changed ? "Not saved yet."
            : settings?.updatedByName ? `Last saved by ${settings.updatedByName}.` : "New partners are asked for a vehicle."}
        </span>
        {msg ? <span className={`text-[12px] font-semibold ${msg.tone === "ok" ? "text-green-700" : "text-brand"}`} role="status">{msg.text}</span> : null}
        {draft !== null ? <Button variant="ghost" disabled={busy} onClick={() => { setDraft(null); setMsg(null); }}>Undo</Button> : null}
        <button type="button" className={primaryBtn} disabled={locked || !changed} onClick={() => void save()}>{busy ? "Saving…" : "Save"}</button>
      </div>
    </section>
  );
}
