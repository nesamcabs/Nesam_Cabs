// Which Profile switches a Nesam Partner is shown in their app: "Driver duties" and "Driver bidding"
// (settings/vendor_card_visibility; rule in domain/vendorCardVisibility.ts).
// - VendorCardSwitches: Master Settings → Dispatch. One on/off pair for every partner.
// - VendorCardControl: a partner's profile. Follow the general choice, always show, or always hide, for that partner only.
import { useEffect, useState } from "react";
import { deleteField, doc, serverTimestamp, setDoc, updateDoc } from "firebase/firestore";
import { auth, db } from "../services/firebase";
import { describeDataError, subscribeToDocument } from "../services/adminFirestoreService";
import { cardShown, ownCard, type VendorCard, type VendorCardSettings } from "../domain/vendorCardVisibility";
import { useCan, useCanDo } from "./AccessContext";
import { Notice, primaryBtn } from "./FormKit";
import { Button, InfoTip } from "./ui";

const PATH = "settings/vendor_card_visibility";
const card = "rounded-xl border border-line bg-white";
const stamp = () => ({ updatedAt: serverTimestamp(), updatedByName: auth.currentUser?.displayName || auth.currentUser?.email?.split("@")[0] || "Staff" });

const CARDS: { id: VendorCard; label: string; hint: string; hidden: string }[] = [
  { id: "duties", label: "Driver duties", hint: "The partner’s own on/off for whether their drivers are shown duties.", hidden: "The partner cannot change it; their last choice stays." },
  { id: "bidding", label: "Driver bidding", hint: "The partner’s own on/off for whether their drivers may bid.", hidden: "Their drivers cannot bid, because the partner cannot give the consent it needs." },
];

function useCardSettings() {
  // undefined until the first answer; null when nothing has been saved yet.
  const [settings, setSettings] = useState<(VendorCardSettings & { updatedByName?: string }) | null | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => subscribeToDocument<VendorCardSettings & { updatedByName?: string }>(PATH, (d) => { setSettings(d); setError(null); }, setError), []);
  return { settings, error };
}

function useCanChange() {
  const holdsSystem = useCan("system");
  const editsSettings = useCanDo("Settings", "edit");
  return holdsSystem && editsSettings;
}

function Switch({ on, onChange, disabled, label }: { on: boolean; onChange: () => void; disabled: boolean; label: string }) {
  return (
    <button type="button" role="switch" aria-checked={on} aria-label={label} disabled={disabled} onClick={onChange}
      className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border transition-colors disabled:opacity-50 ${on ? "bg-green-600 border-green-600" : "bg-gray-300 border-gray-300"}`}>
      <span aria-hidden="true" className={`inline-block h-5 w-5 rounded-full bg-white shadow transition-transform ${on ? "translate-x-[21px]" : "translate-x-[1px]"}`} />
    </button>
  );
}

/** Master Settings → Dispatch: whether partners are shown each switch, for all of them. */
export default function VendorCardSwitches() {
  const canEdit = useCanChange();
  const { settings, error } = useCardSettings();
  const [draft, setDraft] = useState<Record<VendorCard, boolean> | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: "ok" | "error"; text: string } | null>(null);

  const saved: Record<VendorCard, boolean> = { duties: settings?.duties !== false, bidding: settings?.bidding !== false };
  const form = draft ?? saved;
  const changed = !!draft && (draft.duties !== saved.duties || draft.bidding !== saved.bidding);
  const locked = !canEdit || settings === undefined || busy;
  const own = Object.values(settings?.vendors ?? {}).filter((v) => typeof v?.duties === "boolean" || typeof v?.bidding === "boolean").length;

  const save = async () => {
    if (!draft) return;
    setBusy(true); setMsg(null);
    try {
      await setDoc(doc(db, PATH), { duties: draft.duties, bidding: draft.bidding, ...stamp() }, { merge: true });
      setDraft(null);
      setMsg({ tone: "ok", text: "Saved." });
    } catch (e) {
      setMsg({ tone: "error", text: describeDataError(e) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className={card} aria-label="Partner app switches">
      <div className="flex items-center gap-1 border-b border-line px-4 py-3">
        <h2 className="text-[14px] font-bold">Partner app switches</h2>
        <InfoTip title="Partner app switches" what="Whether Nesam Partners see the “Driver duties” and “Driver bidding” switches on their Profile. Off hides the switch in every partner’s app."
          how="To show or hide a switch for one partner only, open that partner’s profile under Nesam Partners; that choice wins over this one."
          caution="Hiding Driver bidding turns bidding off for that partner’s drivers. Hiding Driver duties leaves the partner’s last choice as it is." />
      </div>
      {error ? <div className="px-4 pt-3"><Notice tone="error">These switches could not be read: {error}</Notice></div> : null}
      <ul>
        {CARDS.map((c) => (
          <li key={c.id} className="flex items-center gap-3 border-b border-line px-4 py-3 last:border-0">
            <span className="min-w-0 flex-1">
              <span className="block text-[13px] font-semibold">Partners can see “{c.label}”</span>
              <span className="block text-[11px] text-muted">{form[c.id] ? c.hint : `Hidden from every partner. ${c.hidden}`}</span>
            </span>
            <Switch on={form[c.id]} disabled={locked} label={`Partners can see ${c.label}`} onChange={() => { setMsg(null); setDraft({ ...form, [c.id]: !form[c.id] }); }} />
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap items-center gap-3 border-t border-line px-4 py-3">
        <span className="min-w-[180px] flex-1 text-[12px] text-muted">
          {!canEdit ? "You can see these switches. Changing them needs the Settings permission."
            : changed ? "Not saved yet."
            : own ? `${own} ${own === 1 ? "partner has" : "partners have"} their own choice, not changed here.`
            : settings?.updatedByName ? `Last saved by ${settings.updatedByName}.` : "Every partner sees both switches."}
        </span>
        {msg ? <span className={`text-[12px] font-semibold ${msg.tone === "ok" ? "text-green-700" : "text-brand"}`} role="status">{msg.text}</span> : null}
        {draft ? <Button variant="ghost" disabled={busy} onClick={() => { setDraft(null); setMsg(null); }}>Undo</Button> : null}
        <button type="button" className={primaryBtn} disabled={locked || !changed} onClick={() => void save()}>{busy ? "Saving…" : "Save"}</button>
      </div>
    </section>
  );
}

type Choice = "follow" | "show" | "hide";
const CHOICES: { id: Choice; label: string }[] = [{ id: "follow", label: "General" }, { id: "show", label: "Show" }, { id: "hide", label: "Hide" }];

/** A partner's profile: for each switch, follow the general choice, or show or hide it for this partner only. */
export function VendorCardControl({ vendorId, onDone }: { vendorId: string; onDone: (t: string) => void }) {
  const canEdit = useCanChange();
  const { settings, error } = useCardSettings();
  const [busy, setBusy] = useState<VendorCard | null>(null);
  const [fault, setFault] = useState<string | null>(null);
  if (settings === undefined) return error ? <p className="text-[11px] text-muted mt-2">Partner app switches could not be read: {error}</p> : null;

  const choose = async (c: (typeof CARDS)[number], choice: Choice) => {
    setBusy(c.id); setFault(null);
    try {
      const ref = doc(db, PATH);
      if (choice !== "follow") await setDoc(ref, { vendors: { [vendorId]: { [c.id]: choice === "show" } }, ...stamp() }, { merge: true });
      // Following the general choice again removes the partner's own; with nothing saved yet there is nothing to remove.
      else if (settings) await updateDoc(ref, { [`vendors.${vendorId}.${c.id}`]: deleteField(), ...stamp() });
      onDone(`${c.label}: ${choice === "follow" ? "follows the general choice" : choice === "show" ? "shown to this partner" : "hidden from this partner"}.`);
    } catch (e) {
      setFault(describeDataError(e));
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="rounded-lg border border-line bg-white px-3 py-3 mt-3">
      <div className="flex flex-wrap items-center justify-center gap-1.5 mb-2">
        <strong className="text-[13px] text-ink">Switches in the partner’s app</strong>
        <InfoTip title="Switches in the partner’s app" what="Whether this partner is shown “Driver duties” and “Driver bidding” on their Profile."
          how="General follows Master Settings → Dispatch → Partner app switches. Show or Hide applies to this partner only."
          caution="Hiding Driver bidding turns bidding off for this partner’s drivers. Hiding Driver duties leaves the partner’s last choice as it is." />
      </div>
      <ul className="flex flex-col gap-2">
        {CARDS.map((c) => {
          const mine = ownCard(settings, vendorId, c.id);
          const choice: Choice = mine === null ? "follow" : mine ? "show" : "hide";
          const shown = cardShown(settings, vendorId, c.id);
          return (
            <li key={c.id} className="flex flex-wrap items-center justify-between gap-2">
              <span>
                <span className="block text-[12.5px] font-semibold text-ink">{c.label}</span>
                <span className={`block text-[11px] font-bold ${shown ? "text-green-700" : "text-brand"}`}>{shown ? "Shown" : "Hidden"}{choice === "follow" ? " · general" : ""}</span>
              </span>
              <span className="inline-flex rounded-full border border-line p-0.5" role="radiogroup" aria-label={`${c.label} for this partner`}>
                {CHOICES.map((o) => (
                  <button key={o.id} type="button" role="radio" aria-checked={choice === o.id} disabled={!canEdit || busy !== null}
                    onClick={() => choice !== o.id && void choose(c, o.id)}
                    className={`rounded-full px-3 py-1 text-[12px] font-bold disabled:opacity-60 ${choice === o.id ? "bg-brand text-white" : "text-muted"}`}>{o.label}</button>
                ))}
              </span>
            </li>
          );
        })}
      </ul>
      {!canEdit ? <p className="text-[11px] text-muted mt-2 text-center">Changing these needs the Settings permission.</p> : null}
      {fault ? <p className="text-[12px] text-brand mt-2 text-center" role="alert">{fault}</p> : null}
    </div>
  );
}
