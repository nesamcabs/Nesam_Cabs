import { useEffect, useState, type ReactNode } from "react";
import { doc, onSnapshot } from "firebase/firestore";
import { db } from "../../services/firebase";
import { callFunction } from "../../services/callables";
import { detailFields, documentSlots, savePartnerDetails, setDriverOffline, uploadPartnerDocument, PartnerDetailError } from "../../domain/partnerDetails";
import type { PartnerKind, Raw } from "../../domain/partners";
import { useAccess, useCan, useCanDo, useStaffFlag } from "../AccessContext";
import { DateField } from "../DateTimePicker";
import { Modal } from "../Feedback";
import { Button, Icon } from "../ui";

type Sheet = "details" | "documents" | "offline" | "hold" | "rules";

const MODULE = { driver: "Driver Partners", "vendor-driver": "Vendor Drivers", vendor: "Vendors" } as const;

/** Office actions on a driver or vendor record that the partner normally does in their own app. */
export default function PartnerOfficeControls({ kind, raw, name, onDone }: { kind: Exclude<PartnerKind, "vehicle">; raw: Raw; name: string; onDone: (t: string) => void }) {
  const access = useAccess();
  const people = useCan("people");
  const canEdit = useCanDo(MODULE[kind], "edit");
  const canApprove = useCanDo(MODULE[kind], "approve");
  const docFlag = useStaffFlag("partnerRights", "approveDriverDocs");
  // Same limits as the database rules; verification evidence also needs the right that approves it.
  const mayEdit = access.isSuper || (people && canEdit);
  const mayEvidence = access.isSuper || (mayEdit && canApprove && (kind === "vendor" || docFlag));
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const ctl = usePartnerControl(kind, raw);
  const hold = ctl === undefined ? undefined : ctl.held;
  const mayHold = (kind === "driver" || kind === "vendor") && (access.isSuper || people) && !raw.__invite;
  const online = kind !== "vendor" && typeof raw.presenceStatus === "string" && raw.presenceStatus !== "Offline" && raw.presenceStatus !== "";

  if (!mayEdit) return null;
  const done = (t: string) => { setSheet(null); onDone(t); };
  return (
    <div className="flex flex-wrap gap-2 mt-2">
      <Button variant="ghost" icon="pencil" onClick={() => setSheet("details")}>{kind === "vendor" ? "Edit contact details" : "Edit licence & address"}</Button>
      {mayEvidence && <Button variant="ghost" icon="file-text" onClick={() => setSheet("documents")}>Upload a document</Button>}
      {online && <Button variant="ghost" icon="circle-x" disabled={raw.presenceStatus === "On Trip"} disabledReason={raw.presenceStatus === "On Trip" ? "The driver is on a trip" : undefined} onClick={() => setSheet("offline")}>Take offline</Button>}
      {mayHold && hold !== undefined && <Button variant="ghost" icon="wallet" onClick={() => setSheet("hold")}>{hold ? "Release payouts" : "Hold payouts"}</Button>}
      {mayHold && ctl !== undefined && <Button variant="ghost" icon="sliders-horizontal" onClick={() => setSheet("rules")}>Payout rules</Button>}
      {sheet === "rules" && ctl && <RulesSheet role={kind === "vendor" ? "vendor" : "driver"} raw={raw} name={name} minPayout={ctl.minPayout} holdHours={ctl.holdHours} onClose={() => setSheet(null)} onDone={done} />}
      {sheet === "hold" && <HoldSheet role={kind === "vendor" ? "vendor" : "driver"} raw={raw} name={name} held={hold === true} onClose={() => setSheet(null)} onDone={done} />}
      {sheet === "details" && <DetailsSheet kind={kind} raw={raw} name={name} evidence={mayEvidence} onClose={() => setSheet(null)} onDone={done} />}
      {sheet === "documents" && <DocumentSheet kind={kind} raw={raw} name={name} onClose={() => setSheet(null)} onDone={done} />}
      {sheet === "offline" && <OfflineSheet raw={raw} name={name} onClose={() => setSheet(null)} onDone={done} />}
    </div>
  );
}

/** The office controls kept for this partner (undefined while loading). The record is written only by the server. */
function usePartnerControl(kind: PartnerKind, raw: Raw): { held: boolean; minPayout: number | null; holdHours: number | null } | undefined {
  const id = String(raw.id ?? "");
  const [held, setHeld] = useState<{ held: boolean; minPayout: number | null; holdHours: number | null } | undefined>(undefined);
  useEffect(() => {
    if ((kind !== "driver" && kind !== "vendor") || !id) return undefined;
    return onSnapshot(doc(db, "partner_controls", `${kind}_${id}`), (s) => { const o = (s.data()?.overrides ?? {}) as { minPayout?: unknown; holdHours?: unknown }; setHeld({ held: (s.data()?.payoutHold as { on?: boolean } | undefined)?.on === true, minPayout: typeof o.minPayout === "number" ? o.minPayout : null, holdHours: typeof o.holdHours === "number" ? o.holdHours : null }); }, () => setHeld(undefined));
  }, [kind, id]);
  return held;
}

function useSave(onDone: (t: string) => void) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async (work: () => Promise<void>, done: string) => {
    setBusy(true); setError(null);
    try { await work(); onDone(done); }
    catch (e) { setError(e instanceof PartnerDetailError ? e.message : "Not saved. Check your permissions and try again."); setBusy(false); }
  };
  return { busy, error, setError, run };
}

function Frame({ title, name, busy, error, action, onSave, onClose, children }: { title: string; name: string; busy: boolean; error: string | null; action: string; onSave: () => void; onClose: () => void; children: ReactNode }) {
  return (
    <Modal title={title} subtitle={name} onClose={onClose} busy={busy} footer={<Button variant="primary" loading={busy} onClick={onSave}>{action}</Button>}>
      <div className="grid gap-3">
        {error && <div className="ds-error" role="alert"><Icon name="circle-alert" />{error}</div>}
        {children}
      </div>
    </Modal>
  );
}

type SheetProps = { raw: Raw; name: string; onClose: () => void; onDone: (t: string) => void };

export function DetailsSheet({ kind, raw, name, evidence, onClose, onDone }: SheetProps & { kind: PartnerKind; evidence: boolean }) {
  const [fields] = useState(() => detailFields(kind, raw).filter((f) => evidence || !f.evidence));
  const [values, setValues] = useState<Record<string, string>>(() => Object.fromEntries(fields.map((f) => [f.key, f.value])));
  const [reason, setReason] = useState("");
  const { busy, error, setError, run } = useSave(onDone);
  const save = () => {
    const changes = Object.fromEntries(fields.filter((f) => values[f.key].trim() !== f.value.trim()).map((f) => [f.key, values[f.key]]));
    if (!Object.keys(changes).length) return setError("Nothing was changed.");
    if (reason.trim().length < 5) return setError("Write why it is being changed (at least 5 characters).");
    run(() => savePartnerDetails(kind, raw, changes, reason), `${name}: details saved.`);
  };
  return (
    <Frame title="Edit details" name={name} busy={busy} error={error} action="Save details" onSave={save} onClose={onClose}>
      {fields.map((f) => (f.type === "date"
        ? <label key={f.key} className="ds-field"><span>{f.label}</span><DateField label={f.label} clearable={false} value={values[f.key]} onChange={(v) => setValues((s) => ({ ...s, [f.key]: v }))} /></label>
        : (
          <label key={f.key} className="ds-field"><span>{f.label}</span>
            {f.type === "select" ? (
              <select className="ds-select" value={values[f.key]} onChange={(e) => setValues((s) => ({ ...s, [f.key]: e.target.value }))}>
                {!f.options?.includes(values[f.key]) && <option value={values[f.key]}>{values[f.key] ? `Now: ${values[f.key]}` : "Choose"}</option>}
                {f.options?.map((o) => <option key={o}>{o}</option>)}
              </select>
            ) : <input className="ds-input" type={f.type === "number" ? "number" : "text"} value={values[f.key]} maxLength={200} onChange={(e) => setValues((s) => ({ ...s, [f.key]: e.target.value }))} />}
          </label>
        )
      ))}
      <label className="ds-field"><span>Reason for the change</span><input className="ds-input" value={reason} maxLength={200} onChange={(e) => setReason(e.target.value)} /></label>
    </Frame>
  );
}

function DocumentSheet({ kind, raw, name, onClose, onDone }: SheetProps & { kind: PartnerKind }) {
  const slots = documentSlots(kind, raw);
  const [id, setId] = useState(slots[0]?.id ?? "");
  const [file, setFile] = useState<File | null>(null);
  const [reason, setReason] = useState("");
  const { busy, error, setError, run } = useSave(onDone);
  const slot = slots.find((s) => s.id === id);
  const save = () => {
    if (!slot || !file) return setError("Choose the document and the file.");
    if (reason.trim().length < 5) return setError("Write how you got this document (at least 5 characters).");
    run(() => uploadPartnerDocument(raw, slot, file, reason), `${name}: ${slot.label.toLowerCase()} uploaded.`);
  };
  return (
    <Frame title="Upload a document" name={name} busy={busy} error={error} action="Upload" onSave={save} onClose={onClose}>
      <label className="ds-field"><span>Document</span><select className="ds-select" value={id} onChange={(e) => setId(e.target.value)}>{slots.map((s) => <option key={s.id} value={s.id}>{s.label}{s.has ? " · on file" : " · missing"}</option>)}</select></label>
      <label className="ds-field"><span>{id === "selfie" ? "Photo" : "Photo or PDF"} · under 10 MB</span><input className="ds-input" type="file" accept={id === "selfie" ? "image/*" : "image/*,application/pdf"}onChange={(e) => setFile(e.target.files?.[0] ?? null)} /></label>
      <label className="ds-field"><span>How you got it</span><input className="ds-input" value={reason} maxLength={200} onChange={(e) => setReason(e.target.value)} /></label>
      <div className="ds-note">Check the document first. Uploading does not change the approval: use Verification to approve or reject.{kind !== "vendor" ? " Papers of a vehicle that already has its own record are updated under Vehicles." : " Vehicle papers are updated under Vehicles."}</div>
    </Frame>
  );
}

function HoldSheet({ role, raw, name, held, onClose, onDone }: SheetProps & { held: boolean; role: "driver" | "vendor" }) {
  const [reason, setReason] = useState("");
  const { busy, error, setError, run } = useSave(onDone);
  const save = () => (reason.trim().length < 5 ? setError("Write the reason (at least 5 characters).") : run(async () => { await callFunction("setPayoutHold", { role, partnerId: String(raw.id), on: !held, reason }); }, held ? `${name}: payouts released.` : `${name}: payouts on hold.`));
  return (
    <Frame title={held ? "Release payouts" : "Hold payouts"} name={name} busy={busy} error={error} action={held ? "Release" : "Hold payouts"} onSave={save} onClose={onClose}>
      <label className="ds-field"><span>Reason</span><input className="ds-input" value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} /></label>
      <div className="ds-note">{held ? "The partner can request a payout again. They are told." : "The partner keeps earning and sees the balance, but cannot request a payout. A request already made is not changed. They are told, with your reason."}</div>
    </Frame>
  );
}

function RulesSheet({ role, raw, name, minPayout, holdHours, onClose, onDone }: SheetProps & { role: "driver" | "vendor"; minPayout: number | null; holdHours: number | null }) {
  const [min, setMin] = useState(minPayout === null ? "" : String(minPayout));
  const [hours, setHours] = useState(holdHours === null ? "" : String(holdHours));
  const [reason, setReason] = useState("");
  const { busy, error, setError, run } = useSave(onDone);
  const whole = (v: string) => v.replace(/D/g, "");
  const save = () => {
    if (reason.trim().length < 5) return setError("Write the reason (at least 5 characters).");
    run(async () => { await callFunction("setPartnerPayoutRules", { role, partnerId: String(raw.id), minPayout: min === "" ? null : Number(min), holdHours: hours === "" ? null : Number(hours), reason }); }, `${name}: payout rules saved.`);
  };
  return (
    <Frame title="Payout rules" name={name} busy={busy} error={error} action="Save" onSave={save} onClose={onClose}>
      <label className="ds-field"><span>Minimum payout (₹) · empty = the common rule</span><input className="ds-input" inputMode="numeric" value={min} maxLength={6} onChange={(e) => setMin(whole(e.target.value))} /></label>
      <label className="ds-field"><span>Hours a trip&apos;s money waits (0 to 720) · empty = the common rule</span><input className="ds-input" inputMode="numeric" value={hours} maxLength={3} onChange={(e) => setHours(whole(e.target.value))} /></label>
      <label className="ds-field"><span>Reason</span><input className="ds-input" value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} /></label>
      <div className="ds-note">These two numbers replace the Master Settings → Partner money ones for this partner only. Clear a box to go back to the common rule. A payout already requested is not changed.</div>
    </Frame>
  );
}

function OfflineSheet({ raw, name, onClose, onDone }: SheetProps) {
  const [reason, setReason] = useState("");
  const { busy, error, setError, run } = useSave(onDone);
  const save = () => (reason.trim().length < 5 ? setError("Write the reason (at least 5 characters).") : run(() => setDriverOffline(raw, reason), `${name} is offline.`));
  return (
    <Frame title="Take offline" name={name} busy={busy} error={error} action="Take offline" onSave={save} onClose={onClose}>
      <label className="ds-field"><span>Reason</span><input className="ds-input" value={reason} maxLength={200} onChange={(e) => setReason(e.target.value)} /></label>
      <div className="ds-note">This does not block the driver: they can go online again from the app. To stop that, use Suspend ID. A running local duty is paused or ended from Local Duties.</div>
    </Frame>
  );
}
