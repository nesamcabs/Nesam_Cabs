// The company UPI ID for manual payments (settings/config.upi), beside the customer's payment options.
import { useEffect, useState } from "react";
import { saveSettings, subscribeSettings } from "../services/adminFirestoreService";
import { useCan, useCanDo } from "./AccessContext";
import { inputCls, primaryBtn } from "./FormKit";
import InfoTip from "./ui/InfoTip";

export default function UpiCard() {
  const hasSystem = useCan("system");
  const editsSettings = useCanDo("Settings", "edit");
  const canEdit = hasSystem && editsSettings;
  const [saved, setSaved] = useState<string | undefined>(undefined);
  const [typed, setTyped] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  useEffect(() => subscribeSettings((data) => setSaved(String(data?.upi ?? ""))), []);
  const value = typed ?? saved ?? "";
  const changed = typed !== null && typed.trim() !== (saved ?? "");

  const save = async () => {
    setBusy(true); setMsg(null);
    const ok = await saveSettings({ upi: value.trim() });
    setBusy(false);
    if (ok) setTyped(null);
    setMsg(ok ? { ok: true, text: "Saved." } : { ok: false, text: "The UPI ID was not saved." });
  };

  return (
    <section className="flex flex-wrap items-center gap-3 rounded-xl border border-line bg-white px-4 py-3" aria-label="Company UPI ID">
      <label htmlFor="company-upi" className="text-[13px] font-semibold">Company UPI ID<InfoTip title="Company UPI ID" what="Used for manual payments to the company." /></label>
      <input id="company-upi" className={`${inputCls} !w-[260px]`} value={value} placeholder="e.g. company@bank" disabled={!canEdit || saved === undefined} onChange={(e) => { setTyped(e.target.value); setMsg(null); }} />
      {msg ? <span className={`text-[12px] font-semibold ${msg.ok ? "text-green-700" : "text-brand"}`} role="status">{msg.text}</span> : null}
      <button type="button" className={`${primaryBtn} ml-auto`} disabled={!canEdit || !changed || busy} onClick={() => void save()}>{busy ? "Saving…" : "Save"}</button>
    </section>
  );
}
