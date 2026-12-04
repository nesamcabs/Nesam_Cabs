import { useEffect, useState } from "react";
import { deleteField, doc, serverTimestamp, setDoc, updateDoc } from "firebase/firestore";
import { auth, db } from "../../services/firebase";
import { describeDataError, subscribeToDocument } from "../../services/adminFirestoreService";
import { DUTY_TYPES, generalOff, offSummary, ownOff, type DutyTypeId, type VendorDriverDutySettings } from "../../domain/vendorDriverDuties";
import { useCan, useCanDo } from "../AccessContext";
import { useOfficeData } from "../../hooks/useOfficeData";
import { Modal } from "../Feedback";
import { Button } from "../ui";
import InfoTip from "../ui/InfoTip";

const PATH = "settings/vendor_driver_duties";
const stamp = () => ({ updatedAt: serverTimestamp(), updatedByName: auth.currentUser?.displayName || auth.currentUser?.email?.split("@")[0] || "Staff" });

function useDutySettings() {
  // undefined until the first answer; null when nothing has been saved yet.
  const [settings, setSettings] = useState<VendorDriverDutySettings | null | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => subscribeToDocument<VendorDriverDutySettings>(PATH, (d) => { setSettings(d); setError(null); }, setError), []);
  return { settings, error };
}

function Switch({ on, onChange, disabled, label }: { on: boolean; onChange: (v: boolean) => void; disabled?: boolean; label: string }) {
  return (
    <button type="button" role="switch" aria-checked={on} aria-label={label} disabled={disabled} onClick={() => onChange(!on)}
      className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border transition-colors disabled:opacity-50 ${on ? "bg-green-600 border-green-600" : "bg-gray-300 border-gray-300"}`}>
      <span className={`inline-block h-5 w-5 rounded-full bg-white shadow transition-transform ${on ? "translate-x-[21px]" : "translate-x-[1px]"}`} />
    </button>
  );
}

function SwitchList({ off, onToggle, disabled }: { off: DutyTypeId[]; onToggle: (id: DutyTypeId) => void; disabled?: boolean }) {
  return (
    <ul className="rounded-lg border border-line divide-y divide-line bg-white">
      {DUTY_TYPES.map((t) => (
        <li key={t.id} className="flex items-center gap-3 px-3 py-2.5">
          <span className="flex-1 min-w-0">
            <span className="block text-[13px] font-semibold">{t.label}</span>
            <span className="block text-[11px] text-muted">{t.hint}</span>
          </span>
          <span className={`text-[11px] font-bold ${off.includes(t.id) ? "text-faint" : "text-green-700"}`}>{off.includes(t.id) ? "Off" : "On"}</span>
          <Switch on={!off.includes(t.id)} disabled={disabled} label={`${t.label} duties`} onChange={() => onToggle(t.id)} />
        </li>
      ))}
    </ul>
  );
}

const toggled = (off: DutyTypeId[], id: DutyTypeId) => (off.includes(id) ? off.filter((x) => x !== id) : [...off, id]);

interface DutyDriver { id: string; name: string; /** A fleet driver may follow the general list; a Nesam Driver (own vehicle) has only their own. */ fleet: boolean }

/**
 * The switches in a drawer. Without a driver it sets the general list for every fleet driver; with a fleet driver it
 * chooses between following that list and a list of their own; with a Nesam Driver it sets what is locked off for them.
 */
function DutySheet({ driver, settings, onClose, onDone }: { driver?: DutyDriver; settings: VendorDriverDutySettings | null; onClose: () => void; onDone: (t: string) => void }) {
  const data = useOfficeData();
  const owner = !!driver && !driver.fleet;
  const saved = driver ? ownOff(settings, driver.id) : null;
  const [separate, setSeparate] = useState(owner || saved !== null);
  const [off, setOff] = useState<DutyTypeId[]>(driver ? saved ?? (owner ? [] : generalOff(settings)) : generalOff(settings));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const save = async () => {
    setBusy(true); setError(null);
    try {
      const ref = doc(db, PATH);
      if (!driver) await setDoc(ref, { off, ...stamp() }, { merge: true });
      else if (separate && (!owner || off.length)) await setDoc(ref, { drivers: { [driver.id]: { off } }, ...stamp() }, { merge: true });
      // Following the general list again removes the driver's own; with nothing saved yet there is nothing to remove.
      else if (settings) await updateDoc(ref, { [`drivers.${driver.id}`]: deleteField(), ...stamp() });
      onDone(driver ? `${driver.name}: ${separate ? offSummary(off) : "follows the general setting"}.` : `All fleet drivers: ${offSummary(off)}.`);
    } catch (e) {
      setError(describeDataError(e));
      setBusy(false);
    }
  };

  const own = data.drivers.filter((d) => !!d.vendorId && ownOff(settings, d.id) !== null).length;
  return (
    <Modal title={driver ? "Duty types for this driver" : "Duty types for all fleet drivers"} subtitle={driver?.name} onClose={onClose} busy={busy}
      footer={<Button variant="primary" loading={busy} onClick={() => void save()}>Save</Button>}>
      <div className="inf-line inf-line--note mb-3"><span>How this works</span><InfoTip title="When a type is off" how={owner ? <>A type that is off is not rung, listed or accepted for this driver, and they cannot switch it on in the app. A type left on, they switch on or off on their own phone. Trips the office assigns directly still reach them.</> : <>A type that is off is not rung, listed or accepted for {driver ? "this driver" : "fleet drivers"}. Trips the office or the Nesam partner assigns directly still reach them.</>} /></div>
      {owner ? null : driver ? (
        <div className="flex flex-col gap-2 mb-3" role="radiogroup" aria-label="Which setting this driver follows">
          {[false, true].map((value) => (
            <label key={String(value)} className={`flex items-start gap-2 rounded-lg border px-3 py-2 cursor-pointer ${separate === value ? "border-brand" : "border-line"}`}>
              <input type="radio" className="mt-0.5" checked={separate === value} onChange={() => { setSeparate(value); if (!value) setOff(generalOff(settings)); }} />
              <span>
                <span className="block text-[13px] font-semibold">{value ? "Set separately for this driver" : "Use the general setting"}</span>
                <span className="block text-[11px] text-muted">{value ? "Replaces the general setting for this driver only." : `Now: ${offSummary(generalOff(settings))}.`}</span>
              </span>
            </label>
          ))}
        </div>
      ) : own ? (
        <p className="text-[12px] mb-3">{own} {own === 1 ? "driver has" : "drivers have"} a separate setting, which this does not change.</p>
      ) : null}
      <SwitchList off={off} disabled={busy || (!!driver && !separate)} onToggle={(id) => setOff((cur) => toggled(cur, id))} />
      {error ? <p className="text-[12px] text-brand mt-3" role="alert">{error}</p> : null}
    </Modal>
  );
}

/** Vendor Drivers page: the general list for every vendor driver. */
export function VendorDriverDutiesButton({ onDone }: { onDone: (t: string) => void }) {
  const holdsSystem = useCan("system");
  const editsSettings = useCanDo("Settings", "edit");
  const canEdit = holdsSystem && editsSettings;
  const { settings } = useDutySettings();
  const [open, setOpen] = useState(false);
  if (!canEdit) return null;
  return (
    <>
      <Button icon="settings-2" disabled={settings === undefined} onClick={() => setOpen(true)}>Duty types</Button>
      {open && settings !== undefined ? <DutySheet settings={settings} onClose={() => setOpen(false)} onDone={(t) => { setOpen(false); onDone(t); }} /> : null}
    </>
  );
}

/** A driver's profile: each duty type on or off for them now, and the way to change it. */
export function VendorDriverDutiesControl({ driverId, name, fleet, onDone }: { driverId: string; name: string; fleet: boolean; onDone: (t: string) => void }) {
  const holdsSystem = useCan("system");
  const editsSettings = useCanDo("Settings", "edit");
  const canEdit = holdsSystem && editsSettings;
  const { settings, error } = useDutySettings();
  const [open, setOpen] = useState(false);
  if (settings === undefined) return error ? <p className="text-[11px] text-muted mt-2">Duty types could not be read: {error}</p> : null;
  const own = ownOff(settings, driverId);
  const off = own ?? (fleet ? generalOff(settings) : []);
  return (
    <div className="rounded-lg border border-line bg-white px-3 py-3 mt-3">
      <div className="flex flex-wrap items-center justify-center gap-2 mb-2">
        <strong className="text-[13px] text-ink">Duty types</strong>
        {fleet && <span className="text-[11px] text-muted">{own ? "Own setting" : "General setting"}</span>}
      </div>
      <div className="flex flex-wrap justify-center gap-1.5">
        {DUTY_TYPES.map((t) => {
          const on = !off.includes(t.id);
          return <span key={t.id} className={`rounded-full border px-2.5 py-1 text-[11px] font-bold ${on ? "border-green-200 bg-green-50 text-green-700" : "border-red-200 bg-red-50 text-red-700"}`}>{t.label} · {on ? "On" : "Off"}</span>;
        })}
      </div>
      {canEdit ? <div className="flex justify-center mt-2.5"><Button icon="settings-2" onClick={() => setOpen(true)}>Change duty types</Button></div> : null}
      {open ? <DutySheet driver={{ id: driverId, name, fleet }} settings={settings} onClose={() => setOpen(false)} onDone={(t) => { setOpen(false); onDone(t); }} /> : null}
    </div>
  );
}
