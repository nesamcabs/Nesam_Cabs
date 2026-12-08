import { useEffect, useState } from "react";
import { doc, serverTimestamp, setDoc } from "firebase/firestore";
import { auth, db } from "../services/firebase";
import { describeDataError, subscribeToDocument } from "../services/adminFirestoreService";
import { CABS, DUTY_ROWS, PANELS, changeCount, formOf, type DriverPanelId, type PanelId, type VisibilityForm } from "../domain/dutyVisibility";
import { generalOff, type VendorDriverDutySettings } from "../domain/vendorDriverDuties";
import { useCan, useCanDo } from "./AccessContext";
import { Notice, primaryBtn } from "./FormKit";
import { Button, InfoTip } from "./ui";

const PATH = "settings/duty_visibility";
const card = "rounded-xl border border-line bg-white";

function Switch({ on, onChange, disabled, label, small }: { on: boolean; onChange: () => void; disabled: boolean; label: string; small?: boolean }) {
  return (
    <button type="button" role="switch" aria-checked={on} aria-label={label} disabled={disabled} onClick={onChange}
      className={`relative inline-flex shrink-0 items-center rounded-full border transition-colors disabled:opacity-50 ${small ? "h-5 w-9" : "h-6 w-11"} ${on ? "bg-green-600 border-green-600" : "bg-gray-300 border-gray-300"}`}>
      <span aria-hidden="true" className={`inline-block rounded-full bg-white shadow transition-transform ${small ? "h-4 w-4" : "h-5 w-5"} ${on ? (small ? "translate-x-[17px]" : "translate-x-[21px]") : "translate-x-[1px]"}`} />
    </button>
  );
}

/** Who sees which duty: one grid by kind of duty for the three panels, and one by cab category for the two kinds of driver. */
export default function DutyVisibility({ onDirtyChange }: { onDirtyChange?: (dirty: boolean) => void }) {
  const hasSystem = useCan("system");
  const editsSettings = useCanDo("Settings", "edit");
  const canEdit = hasSystem && editsSettings;
  // undefined until the first answer; null when nothing has been saved yet.
  const [stored, setStored] = useState<(NonNullable<Parameters<typeof formOf>[0]> & { updatedByName?: string }) | null | undefined>(undefined);
  const [fleetTypes, setFleetTypes] = useState<VendorDriverDutySettings | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  // What has been switched but not saved; null while nothing has.
  const [draft, setDraft] = useState<VisibilityForm | null>(null);
  const [cabPanel, setCabPanel] = useState<DriverPanelId>("owner");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: "ok" | "error"; text: string } | null>(null);

  useEffect(() => subscribeToDocument<NonNullable<typeof stored>>(PATH, (d) => { setStored(d); setLoadError(null); }, setLoadError), []);
  useEffect(() => subscribeToDocument<VendorDriverDutySettings>("settings/vendor_driver_duties", setFleetTypes, () => setFleetTypes(null)), []);

  const saved = formOf(stored);
  const form = draft ?? saved;
  const changes = draft ? changeCount(saved, draft) : 0;
  useEffect(() => { onDirtyChange?.(changes > 0); }, [changes, onDirtyChange]);
  const locked = !canEdit || stored === undefined || busy;
  const offOnFleetPage: readonly string[] = generalOff(fleetTypes);

  const edit = (change: (f: VisibilityForm) => void) => {
    const next = structuredClone(form);
    change(next);
    setMsg(null);
    setDraft(next);
  };
  const flipShow = (panel: PanelId, row: (typeof DUTY_ROWS)[number]["id"]) => edit((f) => { f.show[panel][row] = !f.show[panel][row]; });
  const flipCab = (key: string) => edit((f) => { f.cab[cabPanel][key] = !f.cab[cabPanel][key]; });

  const save = async () => {
    if (!draft) return;
    setBusy(true); setMsg(null);
    try {
      await setDoc(doc(db, PATH), { ...draft, updatedAt: serverTimestamp(), updatedByName: auth.currentUser?.displayName || auth.currentUser?.email?.split("@")[0] || "Staff" });
      setDraft(null);
      setMsg({ tone: "ok", text: "Saved." });
    } catch (e) {
      setMsg({ tone: "error", text: describeDataError(e) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-4">
      {loadError ? <Notice tone="error">These switches could not be read: {loadError}</Notice> : null}

      <div className="rl-duty">
      <section className={card} aria-label="Who sees which duty">
        <div className="flex items-center gap-1 border-b border-line px-4 py-3">
          <h2 className="text-[14px] font-bold">Duty types</h2>
          <InfoTip title="Duty types" what="A switch that is off hides that kind of duty from that panel: it is not listed, not announced and cannot be taken."
            caution="A trip the office or a Nesam partner assigns directly still reaches the driver." />
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[560px] border-collapse text-left">
            <thead>
              <tr className="border-b border-line">
                <th scope="col" className="px-4 py-2.5 text-[11px] font-bold uppercase tracking-wide text-muted">Duty</th>
                {PANELS.map((p) => (
                  <th key={p.id} scope="col" className="w-[132px] px-2 py-2.5 text-center">
                    <span className="block text-[12.5px] font-bold">{p.label}</span>
                    <span className="block text-[11px] font-medium text-muted">{DUTY_ROWS.filter((r) => form.show[p.id][r.id]).length} of {DUTY_ROWS.length} on</span>
                  </th>
                ))}
              </tr>
            </thead>
            {["Local and Rental", "Bookings"].map((group) => (
              <tbody key={group}>
                <tr><th colSpan={4} scope="rowgroup" className="bg-[#FFF5F6] px-4 py-1.5 text-[11px] font-bold uppercase tracking-wide text-brand">{group}</th></tr>
                {DUTY_ROWS.filter((r) => r.group === group).map((r) => (
                  <tr key={r.id} className="border-b border-line last:border-0">
                    <th scope="row" className="px-4 py-2 font-normal">
                      <span className="block text-[13px] font-semibold">{r.label}</span>
                      <span className="block text-[11px] text-muted">{r.hint}</span>
                    </th>
                    {PANELS.map((p) => (
                      <td key={p.id} className="px-2 py-2 text-center">
                        <Switch on={form.show[p.id][r.id]} disabled={locked} label={`${r.label} for ${p.label}`} onChange={() => flipShow(p.id, r.id)} />
                        {p.id === "fleet" && offOnFleetPage.includes(r.type) ? <span className="mt-0.5 block text-[10px] font-semibold text-brand">Off on Fleet Drivers page</span> : null}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            ))}
          </table>
        </div>
      </section>

      <section className={card} aria-label="Cab categories">
        <div className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-3">
          <div className="flex items-center gap-1">
            <h2 className="text-[14px] font-bold">Cab categories</h2>
            <InfoTip title="Cab categories" what="A driver gets duties of the car they added or were paired with, and of the lower categories switched on here. A higher category is never given."
              how="A NESAM Partner is shown every category. Auto and Bike take only their own."
              caution="The booked seat count still applies: a 6-seat car does not take a 7-seat duty. The office can still give one booking to another car from Assign driver." />
          </div>
          <div className="ml-auto inline-flex rounded-full border border-line p-0.5" role="tablist" aria-label="Kind of driver">
            {PANELS.filter((p) => p.id !== "partner").map((p) => (
              <button key={p.id} type="button" role="tab" aria-selected={cabPanel === p.id} onClick={() => setCabPanel(p.id as DriverPanelId)}
                className={`rounded-full px-3 py-1 text-[12px] font-bold ${cabPanel === p.id ? "bg-brand text-white" : "text-muted"}`}>{p.label}</button>
            ))}
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[620px] border-collapse text-center">
            <thead>
              <tr className="border-b border-line">
                <th scope="col" className="px-4 py-2.5 text-left text-[11px] font-bold uppercase tracking-wide text-muted">Driver’s car ↓ · gets →</th>
                {CABS.map((c) => <th key={c.id} scope="col" className="px-1 py-2.5 text-[12px] font-bold">{c.label}</th>)}
              </tr>
            </thead>
            <tbody>
              {CABS.map((vehicle, i) => (
                <tr key={vehicle.id} className="border-b border-line last:border-0">
                  <th scope="row" className="px-4 py-2 text-left text-[13px] font-semibold">{vehicle.label}</th>
                  {CABS.map((duty, j) => (
                    <td key={duty.id} className={`px-1 py-2 ${j <= i ? "bg-[#FFF8F9]" : ""}`}>
                      {j === i ? <span className="inline-block rounded-full bg-brand px-2.5 py-0.5 text-[11px] font-bold text-white">Own</span>
                        : j < i ? <Switch small on={form.cab[cabPanel][`${vehicle.id}_${duty.id}`]!} disabled={locked} label={`${vehicle.label} driver gets ${duty.label} duties`} onChange={() => flipCab(`${vehicle.id}_${duty.id}`)} />
                        : <span className="text-[13px] text-faint" aria-label="Never given">—</span>}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {cabPanel === "owner" ? (
          <div className="flex items-center gap-3 border-t border-line px-4 py-3">
            <span className="min-w-0 flex-1">
              <span className="block text-[13px] font-semibold">See one category above, view only</span>
              <span className="block text-[11px] text-muted">An Ertiga, Carens or Innova owner may look at the next one up, but not accept it.</span>
            </span>
            <Switch on={form.viewAbove} disabled={locked} label="See one category above, view only" onChange={() => edit((f) => { f.viewAbove = !f.viewAbove; })} />
          </div>
        ) : null}
      </section>
      </div>

      <div className={`${card} sticky bottom-2 flex flex-wrap items-center gap-3 px-4 py-3 shadow-md`}>
        <span className="min-w-[180px] flex-1 text-[12px] text-muted">
          {!canEdit ? "You can see these switches. Changing them needs the Settings permission."
            : changes ? `${changes} ${changes === 1 ? "change" : "changes"} not saved.`
            : stored?.updatedByName ? `Last saved by ${stored.updatedByName}.` : "Usual settings are in force."}
        </span>
        {msg ? <span className={`text-[12px] font-semibold ${msg.tone === "ok" ? "text-green-700" : "text-brand"}`} role="status">{msg.text}</span> : null}
        {draft ? <Button variant="ghost" disabled={busy} onClick={() => { setDraft(null); setMsg(null); }}>Undo changes</Button> : null}
        <button type="button" className={primaryBtn} disabled={locked || !changes} onClick={() => void save()}>{busy ? "Saving…" : "Save switches"}</button>
      </div>
    </div>
  );
}
