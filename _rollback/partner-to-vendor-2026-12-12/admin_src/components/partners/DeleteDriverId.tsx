import { useEffect, useState, type FormEvent } from "react";
import { ActionError, callFunction } from "../../services/callables";
import { useAccess } from "../AccessContext";
import { Modal } from "../Feedback";
import { Button, Icon } from "../ui";

const REASONS = ["Added by mistake", "Duplicate record", "Driver asked to delete", "Driver left", "Fraud / misconduct", "Other"];

interface Result { blockers: string[]; mode: "erase" | "close"; keepsLogin: boolean; filesLeft?: boolean }

/** Delete a Nesam Driver / Fleet Driver ID. Master only; the server decides what may go and what must be kept. */
export default function DeleteDriverId({ driverId, name, code, onDeleted }: { driverId: string; name: string; code: string; onDeleted: (t: string) => void }) {
  const access = useAccess();
  const [open, setOpen] = useState(false);
  if (!access.isSuper) return null;
  return (
    <>
      <Button variant="danger" icon="trash-2" onClick={() => setOpen(true)}>Delete ID</Button>
      {open && <DeleteSheet driverId={driverId} name={name} code={code} onClose={() => setOpen(false)} onDeleted={(t) => { setOpen(false); onDeleted(t); }} />}
    </>
  );
}

function DeleteSheet({ driverId, name, code, onClose, onDeleted }: { driverId: string; name: string; code: string; onClose: () => void; onDeleted: (t: string) => void }) {
  const [check, setCheck] = useState<Result | null>(null);
  const [reason, setReason] = useState("");
  const [other, setOther] = useState("");
  const [sure, setSure] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const message = (e: unknown) => (e instanceof ActionError ? e.message : "The ID was not deleted. Check your connection and try again.");

  useEffect(() => {
    let live = true;
    callFunction<{ driverId: string; dryRun: boolean }, Result>("officeDeleteDriver", { driverId, dryRun: true })
      .then((r) => { if (live) setCheck(r); })
      .catch((e) => { if (live) setError(message(e)); });
    return () => { live = false; };
  }, [driverId]);

  const ready = !!check && check.blockers.length === 0;
  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (!ready) return;
    const why = reason === "Other" ? other.trim() : reason;
    if (why.length < 5) return setError(reason === "Other" ? "Write the reason (at least 5 characters)." : "Select a reason.");
    if (!sure) return setError("Tick the box to confirm.");
    setBusy(true); setError(null);
    try {
      const r = await callFunction<{ driverId: string; reason: string }, Result>("officeDeleteDriver", { driverId, reason: why }, 120000);
      onDeleted(`${name}: ID ${r.mode === "erase" ? "deleted" : "deleted and closed; records kept"}.${r.filesLeft ? " Uploaded papers could not be removed from storage." : ""}`);
    } catch (err) {
      setError(message(err));
      setBusy(false);
    }
  };

  return (
    <Modal title="Delete ID" onClose={onClose} busy={busy} footNote={code}
      footer={<Button variant="danger" type="submit" form="delete-id-form" loading={busy} disabled={!ready}>Delete ID</Button>}>
      <form id="delete-id-form" onSubmit={save} className="grid gap-4" noValidate>
        {error && <div className="ds-error" role="alert"><Icon name="circle-alert" />{error}</div>}
        {!check && !error && <div className="ds-note">Checking {name}…</div>}
        {check && check.blockers.length > 0 && (
          <div className="ds-note">
            <strong>{name} cannot be deleted yet.</strong>
            {check.blockers.map((b) => <div key={b} className="mt-2">{b}</div>)}
          </div>
        )}
        {ready && (
          <>
            <div className="ds-note">
              <strong>{check.mode === "erase" ? "This permanently deletes the ID and cannot be undone." : "This closes the ID for good and cannot be undone."}</strong><br />
              {check.mode === "erase"
                ? "No trip or money was ever recorded on it, so it is erased. The mobile number and licence can be registered again."
                : "It has past records, so trips, invoices and accounts are kept and the licence stays locked to this ID."}
              <br />{check.keepsLogin ? "The same sign-in is also used by another NESAM account, so the login is kept." : "The driver can no longer sign in to this ID."}
            </div>
            <label className="ds-field"><span>Reason</span><select className="ds-select" value={reason} onChange={(e) => setReason(e.target.value)}><option value="">Select reason</option>{REASONS.map((x) => <option key={x}>{x}</option>)}</select></label>
            {reason === "Other" && <label className="ds-field"><span>Write the reason</span><input className="ds-input" maxLength={300} value={other} onChange={(e) => setOther(e.target.value)} /></label>}
            <label className="ds-check"><input type="checkbox" checked={sure} onChange={(e) => setSure(e.target.checked)} />Yes, delete {name}.</label>
          </>
        )}
      </form>
    </Modal>
  );
}
