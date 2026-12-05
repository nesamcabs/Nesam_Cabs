// The Payments page's on/off switches, side by side: customer online payment (Razorpay), recording trip cash by itself at
// Trip End (settings/trip_payments), and partner withdrawals (the withdrawOn rule, also on Rules & Limits). Under them,
// whether the Razorpay keys and webhook are set (never the keys themselves) and test or live mode.
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { getPaymentGatewayStatus, setAutoRecordCash, setOnlinePayments, type GatewayStatus } from "../services/bookingOpsService";
import { subscribeToDocument } from "../services/adminFirestoreService";
import { apiBaseUrl } from "../services/backend";
import { ActionError, callFunction } from "../services/callables";
import { EDITABLE_RULES, rulesInForce } from "../domain/partnerRules";
import { useCan, useCanDo } from "./AccessContext";
import { formatDateTime12 } from "../utils/time";
import InfoTip from "./ui/InfoTip";

interface CashSwitch { autoRecordCash?: boolean; updatedByName?: string }
interface Operations { partnerRules?: Record<string, unknown>; partnerRulesVersion?: number }

function Tile({ title, how, on, note, disabled, busy, why, onToggle }: {
  title: string; how: ReactNode;
  /** undefined while the saved value is still being read. */
  on: boolean | undefined;
  note: string; disabled?: boolean; busy: boolean; why?: string; onToggle: () => void;
}) {
  return (
    <div className="pay-sw__tile">
      <h2>{title}<InfoTip title={title} how={how} /></h2>
      <div className="pay-sw__row">
        <button type="button" role="switch" aria-checked={on === true} aria-label={title} title={why} disabled={disabled || busy || on === undefined} onClick={onToggle} className="pay-sw__knob">
          <span aria-hidden="true" />
        </button>
        <b data-on={on === true}>{busy ? "Saving…" : on === undefined ? "—" : on ? "On" : "Off"}</b>
      </div>
      <p>{on === undefined ? " " : note}</p>
    </div>
  );
}

export default function GatewayPanel({ onToast }: { onToast?: (text: string) => void }) {
  const [s, setS] = useState<GatewayStatus | null>(null);
  // undefined until the first answer; null when the document does not exist yet.
  const [cash, setCash] = useState<CashSwitch | null | undefined>(undefined);
  const [ops, setOps] = useState<Operations | null | undefined>(undefined);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  const [help, setHelp] = useState(false);
  // The same two rights the server asks for to save a rule (savePartnerRules).
  const hasSystem = useCan("system");
  const editsSettings = useCanDo("Settings", "edit");
  const editsRules = hasSystem && editsSettings;

  const load = useCallback(async () => {
    try {
      setS(await getPaymentGatewayStatus());
    } catch (e) {
      setError(e instanceof ActionError ? e.message : "Could not read the payment gateway status.");
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);
  useEffect(() => subscribeToDocument<CashSwitch>("settings/trip_payments", setCash, setError), []);
  useEffect(() => subscribeToDocument<Operations>("settings/operations", setOps, setError), []);

  const cashOn = cash === undefined ? undefined : cash?.autoRecordCash !== false;
  const withdrawOn = ops === undefined ? undefined : rulesInForce(ops).withdrawOn === 1;

  const change = async (key: string, offQuestion: string, turningOff: boolean, done: string, save: () => Promise<unknown>) => {
    if (busy || (turningOff && !window.confirm(offQuestion))) return;
    setBusy(key);
    setError("");
    try {
      await save();
      onToast?.(done);
    } catch (e) {
      setError(e instanceof ActionError ? e.message : "The switch was not changed.");
    } finally {
      setBusy("");
    }
  };

  const toggleOnline = () => {
    if (!s) return;
    const off = s.onlineEnabled;
    void change("online", "Switch customer online payments off? Customers will only be able to pay cash or UPI to the driver.", off,
      off ? "Customer online payments switched off." : "Customer online payments switched on.",
      async () => { await setOnlinePayments(!off); await load(); });
  };
  const toggleCash = () => {
    const off = cashOn === true;
    void change("cash", "Switch auto record off? Finished cash trips will wait here until you record each payment.", off,
      off ? "Auto record switched off." : "Auto record switched on.", () => setAutoRecordCash(!off));
  };
  const toggleWithdraw = () => {
    const off = withdrawOn === true;
    const now = rulesInForce(ops);
    // The server saves the whole set of rules: everything else goes back as it is in force.
    const rules = Object.fromEntries(EDITABLE_RULES.map((r) => [r.key, r.key === "withdrawOn" ? (off ? 0 : 1) : now[r.key]]));
    void change("withdraw", "Switch partner withdrawals off? Drivers and Nesam partners cannot ask for a new payout.", off,
      off ? "Withdrawals switched off." : "Withdrawals switched on.",
      () => callFunction("savePartnerRules", { rules, expectedVersion: ops?.partnerRulesVersion ?? 0 }));
  };

  const webhook = apiBaseUrl ? `${apiBaseUrl}/api/razorpay-webhook` : "Firebase function: razorpayWebhook (us-central1)";

  return (
    <section className="pay-gw" aria-label="Payment switches">
      <div className="pay-sw">
        <Tile
          title="Online payments"
          how={<>Razorpay. Customers pay a booking's balance by UPI, card, net banking or wallet. Money counts only after the server verifies it with Razorpay. Driver and Nesam partner payments are not affected by this switch.{s?.updatedByName ? ` Last changed by ${s.updatedByName}${s.updatedAt ? ` · ${formatDateTime12(new Date(s.updatedAt))}` : ""}.` : ""}</>}
          on={s ? s.onlineEnabled : undefined}
          note={!s?.keyConfigured ? "Set the Razorpay keys first" : s.onlineEnabled ? "Customers can pay online" : "Cash or UPI to the driver only"}
          disabled={!s?.keyConfigured}
          why={s && !s.keyConfigured ? "Set the Razorpay keys first" : undefined}
          busy={busy === "online"}
          onToggle={toggleOnline}
        />
        <Tile
          title="Auto record trip cash"
          how={<>When a driver ends a trip, the balance they collect is recorded by itself and the wallet of the driver or Nesam partner is updated. A trip flagged for a kilometre or GPS check is recorded too, and stays flagged. A recorded payment cannot be undone after the trip; correct a mistake with a wallet adjustment. Trips already waiting are not changed.{cash?.updatedByName ? ` Last changed by ${cash.updatedByName}.` : ""}</>}
          on={cashOn}
          note={cashOn ? "Recorded when the trip ends" : "Record each payment by hand"}
          busy={busy === "cash"}
          onToggle={toggleCash}
        />
        <Tile
          title="Partner withdrawals"
          how={<>Whether drivers and Nesam partners may ask for a payout. Requests already made are not affected. The same switch is on Rules &amp; Limits, with the smallest payout.</>}
          on={withdrawOn}
          note={withdrawOn ? "Drivers and partners can ask" : "No new payout requests"}
          disabled={!editsRules}
          why={editsRules ? undefined : "Needs the Settings permission"}
          busy={busy === "withdraw"}
          onToggle={toggleWithdraw}
        />
      </div>

      <div className="pay-gw__line">
        {s && (
          <ul className="pay-gw__facts">
            <li data-ok={s.keyConfigured}>API keys: {s.keyConfigured ? `set (${s.keyIdHint})` : "not set"}</li>
            <li data-ok={s.mode === "live"}>Mode: {s.mode === "live" ? "Live" : s.mode === "test" ? "Test (no real money)" : "—"}</li>
            <li data-ok={s.webhookConfigured}>Webhook secret: {s.webhookConfigured ? "set" : "not set"}</li>
          </ul>
        )}
        <button onClick={() => setHelp((h) => !h)} className="pay-gw__help" aria-expanded={help}>
          {help ? "Hide setup steps" : "How to set up Razorpay"}
        </button>
      </div>

      {error && <div className="mt-3 text-[12px] text-brand bg-red-50 border border-red-200 rounded-lg px-3 py-2">{error}</div>}

      {s && (!s.keyConfigured || !s.webhookConfigured || s.mode === "test") && (
        <div className="mt-3 text-[12px] text-amber-900 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
          {!s.keyConfigured
            ? "Online payment stays hidden in every app until the Razorpay keys are set on the server."
            : !s.webhookConfigured
              ? "Payments work, but without the webhook a payment whose window was closed early is confirmed only when the customer returns. Set the webhook secret."
              : "Test mode: payments use Razorpay's test cards and UPI ids and no real money moves. Switch to live keys before launch."}
        </div>
      )}

      {help && (
        <ol className="mt-2 list-decimal pl-5 space-y-1 text-[12px] text-body">
          <li>In the Razorpay Dashboard › Account & Settings › API Keys, generate a key (Test first, then Live).</li>
          <li>
            Set <code>RAZORPAY_KEY_ID</code> and <code>RAZORPAY_KEY_SECRET</code> on the server: as Vercel environment variables of the API project, and with{" "}
            <code>firebase functions:secrets:set</code> for the Firebase functions. Never put them in Firestore or in an app.
          </li>
          <li>
            In Razorpay › Webhooks, add <code className="break-all">{webhook}</code> with the events <code>payment.captured</code>, <code>payment.failed</code> and{" "}
            <code>order.paid</code>, and a secret. Set the same secret as <code>RAZORPAY_WEBHOOK_SECRET</code> on the server.
          </li>
          <li>Redeploy the API and functions, then refresh this panel: all dots should be green.</li>
        </ol>
      )}
    </section>
  );
}
