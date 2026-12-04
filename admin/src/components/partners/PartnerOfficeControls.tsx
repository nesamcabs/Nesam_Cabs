import { useState, type ReactNode } from "react";
import { detailFields, documentSlots, savePartnerDetails, setDriverOffline, uploadPartnerDocument, PartnerDetailError } from "../../domain/partnerDetails";
import type { PartnerKind, Raw } from "../../domain/partners";
import { useAccess, useCan, useCanDo, useStaffFlag } from "../AccessContext";
import { DateField } from "../DateTimePicker";
import { Modal } from "../Feedback";
import { Button, Icon } from "../ui";

type Sheet = "details" | "documents" | "offline";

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
  const online = kind !== "vendor" && typeof raw.presenceStatus === "string" && raw.presenceStatus !== "Offline" && raw.presenceStatus !== "";

  if (!mayEdit) return null;
  const done = (t: string) => { setSheet(null); onDone(t); };
  return (
    <div className="flex flex-wrap gap-2 mt-2">
      <Button variant="ghost" icon="pencil" onClick={() => setSheet("details")}>{kind === "vendor" ? "Edit contact details" : "Edit licence & address"}</Button>
      {mayEvidence && <Button variant="ghost" icon="file-text" onClick={() => setSheet("documents")}>Upload a document</Button>}
      {online && <Button variant="ghost" icon="circle-x" disabled={raw.presenceStatus === "On Trip"} disabledReason={raw.presenceStatus === "On Trip" ? "The driver is on a trip" : undefined} onClick={() => setSheet("offline")}>Take offline</Button>}
      {sheet === "details" && <DetailsSheet kind={kind} raw={raw} name={name} evidence={mayEvidence} onClose={() => setSheet(null)} onDone={done} />}
      {sheet === "documents" && <DocumentSheet kind={kind} raw={raw} name={name} onClose={() => setSheet(null)} onDone={done} />}
      {sheet === "offline" && <OfflineSheet raw={raw} name={name} onClose={() => setSheet(null)} onDone={done} />}
    </div>
  );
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
