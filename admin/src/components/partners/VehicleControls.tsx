import { useState, type FormEvent, type ReactNode } from "react";
import { useOfficeData } from "../../hooks/useOfficeData";
import { removeVehicleRecord, setVehicleRepair, type Raw } from "../../domain/partners";
import { VehicleActionError } from "../../services/vehicleService";
import { useAccess, useCan, useCanDo } from "../AccessContext";
import { Modal } from "../Feedback";
import { Badge, Button, Icon } from "../ui";

const REPAIR_REASONS = ["Breakdown", "Service / repair", "Accident", "Nesam Partner asked to stop duties", "Other"];
const REMOVE_REASONS = ["Vehicle sold", "Added by mistake", "Duplicate record", "Nesam Partner asked to remove", "Other"];

type Sheet = "repair" | "remove";

/**
 * What the office does for a vehicle on the vendor's behalf (the vendor app has no service status and no remove):
 * under repair / back in service and removing a sold or wrongly added vehicle. A wrong registration number is
 * corrected in Edit vehicle details. The account buttons passed in as children share the same action grid.
 */
export default function VehicleControls({ raw, number, held, onEdit, onDone, onRemoved, children }: {
  raw: Raw;
  number: string;
  /** The account is on hold (inactive, suspended, dispute hold…): the service status then follows the account. */
  held: boolean;
  onEdit: () => void;
  onDone: (t: string) => void;
  onRemoved: (t: string) => void;
  children?: ReactNode;
}) {
  const data = useOfficeData();
  const access = useAccess();
  const fleet = useCan("fleet");
  const canEdit = useCanDo("Vehicles", "edit");
  // Same limits as the database rules: editing needs Vehicles edit; deleting is for Master and role-based staff.
  const mayEdit = access.isSuper || (fleet && canEdit);
  const mayRemove = access.isSuper || (fleet && access.kind === "legacy");
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const repair = raw.status === "Maintenance";
  // Anything but Active keeps the vehicle out of dispatch, including an "Inactive" a vendor set before the control was removed.
  const offRoad = typeof raw.status === "string" && raw.status !== "" && raw.status !== "Active";
  const state = held || (offRoad && !repair) ? "Not in service" : repair ? "Under repair" : "In service";
  const loading = data.bookings === null;
  const [restoring, setRestoring] = useState(false);

  const backInService = async () => {
    setRestoring(true);
    try { await setVehicleRepair(raw, false, "", data.bookings ?? []); onDone(`${number} is back in service.`); }
    catch { onDone(`${number} was not changed. Check your permissions and try again.`); }
    setRestoring(false);
  };

  return (
    <div className="pfp-veh">
      <div className="pfp-veh-state">
        <strong>Service status</strong>
        <Badge tone={state === "Not in service" ? "red" : repair ? "amber" : "green"}>{state}</Badge>
        {(held || offRoad) && <small>{held ? "The account is on hold. Reactivate ID puts the vehicle back in service." : "No new duties go to this vehicle until it is back in service."}</small>}
      </div>
      <div className="pfp-veh-actions">
        {mayEdit && <Button variant="primary" icon="pencil" onClick={onEdit}>Edit vehicle details</Button>}
        {!held && mayEdit && (offRoad
          ? <Button icon="check" disabled={loading} loading={restoring} onClick={backInService}>Back in service</Button>
          : <Button icon="settings" disabled={loading} onClick={() => setSheet("repair")}>Mark under repair</Button>)}
        {children}
        {mayRemove && <Button className="pfp-veh-remove" variant="danger" disabled={loading} onClick={() => setSheet("remove")}>Remove vehicle</Button>}
      </div>
      {!mayEdit && !mayRemove && <p className="text-[11px] text-faint mt-2">Your access does not include vehicle changes. Ask the Master account.</p>}
      {sheet && (
        <ControlSheet sheet={sheet} raw={raw} number={number} onClose={() => setSheet(null)}
          onDone={(t) => { setSheet(null); (sheet === "remove" ? onRemoved : onDone)(t); }} />
      )}
    </div>
  );
}

function ControlSheet({ sheet, raw, number, onClose, onDone }: { sheet: Sheet; raw: Raw; number: string; onClose: () => void; onDone: (t: string) => void }) {
  const data = useOfficeData();
  const [reason, setReason] = useState("");
  const [sure, setSure] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const paired = data.drivers.filter((d) => d.assignedVehicleId === raw.id);
  const title = sheet === "repair" ? "Mark under repair" : "Remove vehicle";

  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (!reason.trim()) return setError("Select a reason.");
    if (sheet === "remove" && !sure) return setError("Tick the box to confirm the removal.");
    setBusy(true); setError(null);
    try {
      if (sheet === "repair") await setVehicleRepair(raw, true, reason, data.bookings ?? []);
      else await removeVehicleRecord(raw, data.drivers, data.bookings ?? []);
      onDone(sheet === "repair" ? `${number} is under repair.` : `${number} was removed.`);
    } catch (err) {
      setError(err instanceof VehicleActionError ? err.message : "The vehicle was not changed. Check your permissions and try again.");
      setBusy(false);
    }
  };

  return (
    <Modal title={title} onClose={onClose} busy={busy} footNote={number}
      footer={<Button variant={sheet === "remove" ? "danger" : "primary"} type="submit" form="vehicle-control-form" loading={busy}>{title}</Button>}>
      <form id="vehicle-control-form" onSubmit={save} className="grid gap-4" noValidate>
        {error && <div className="ds-error" role="alert"><Icon name="circle-alert" />{error}</div>}
        <label className="ds-field"><span>Reason</span><select className="ds-select" value={reason} onChange={(e) => setReason(e.target.value)}><option value="">Select reason</option>{(sheet === "repair" ? REPAIR_REASONS : REMOVE_REASONS).map((x) => <option key={x}>{x}</option>)}</select></label>
        {sheet === "repair" && <div className="ds-note">No new duties go to this vehicle until you mark it back in service.</div>}
        {sheet === "remove" && (
          <>
            <div className="ds-note">
              <strong>This permanently deletes the vehicle record and cannot be undone.</strong><br />
              Its documents status and change history go with it. Past bookings keep the vehicle number.
              {paired.length > 0 && <><br />{paired.map((d) => d.name).join(", ")} will be unpaired and cannot take duties until paired with another approved vehicle.</>}
              <br />To stop duties for a while, use Mark under repair.
            </div>
            <label className="ds-check"><input type="checkbox" checked={sure} onChange={(e) => setSure(e.target.checked)} />Yes, remove {number}.</label>
          </>
        )}
      </form>
    </Modal>
  );
}
