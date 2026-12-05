// The office's switch for recording trip cash by itself at Trip End (settings/trip_payments, saved by setAutoRecordCash).
// On unless turned off: the cash is then recorded against the driver, so the driver's or Nesam partner's wallet moves at once.
import { useEffect, useState } from "react";
import { subscribeToDocument } from "../services/adminFirestoreService";
import { setAutoRecordCash } from "../services/bookingOpsService";
import { ActionError } from "../services/callables";
import InfoTip from "./ui/InfoTip";

interface Stored { autoRecordCash?: boolean; updatedByName?: string }

export default function AutoCashPanel({ onToast }: { onToast?: (text: string) => void }) {
  // undefined until the first answer; null when the switch has never been touched.
  const [stored, setStored] = useState<Stored | null | undefined>(undefined);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(
    () => subscribeToDocument<Stored>("settings/trip_payments", (d) => { setStored(d); setError(""); }, setError),
    [],
  );

  const on = stored?.autoRecordCash !== false;
  const toggle = async () => {
    if (stored === undefined || busy) return;
    if (on && !window.confirm("Switch auto record off? Finished cash trips will wait here until you record each payment.")) return;
    setBusy(true);
    setError("");
    try {
      await setAutoRecordCash(!on);
      onToast?.(on ? "Auto record switched off." : "Auto record switched on.");
    } catch (e) {
      setError(e instanceof ActionError ? e.message : "The switch was not changed.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="pay-gw" aria-labelledby="auto-cash-title">
      <div className="pay-gw__line">
        <h2 id="auto-cash-title">Auto record trip cash<InfoTip title="Auto record trip cash" how={<>On: when a driver ends a trip, the balance they collect is recorded by itself, and the wallet of the driver or Nesam partner is updated. A trip flagged for a kilometre or GPS check is recorded too, and stays flagged. A recorded payment cannot be undone after the trip; correct a mistake with a wallet adjustment. Off: record each payment by hand. Trips already waiting are not changed.</>} /></h2>
        {stored !== undefined && (
          <>
            <ul className="pay-gw__facts">
              <li data-ok={on}>{on ? "On" : "Off"}{stored?.updatedByName ? ` · changed by ${stored.updatedByName}` : ""}</li>
            </ul>
            <button onClick={() => void toggle()} disabled={busy} className={on ? "pay-gw__switch" : "pay-gw__switch pay-gw__switch--on"}>
              {busy ? "Saving…" : on ? "Switch auto record off" : "Switch auto record on"}
            </button>
          </>
        )}
      </div>
      {error && <div className="mt-3 text-[12px] text-brand bg-red-50 border border-red-200 rounded-lg px-3 py-2">{error}</div>}
    </section>
  );
}
