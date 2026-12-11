// SEC-01 (Phase 0): two-step sign-in for staff with an authenticator app (TOTP). Prepared, off by default: a person sets it
// up here; the Master may then require it per person (functions/src/staffMfa.ts), never before it is set up.
import { useEffect, useState } from "react";
import type { TotpSecret } from "firebase/auth";
import { describeAuthError, enrolledFactors, finishAuthenticatorSetup, startAuthenticatorSetup } from "../../services/authService";
import { callFunction, ActionError } from "../../services/callables";
import { useAccess } from "../AccessContext";

const err = (e: unknown) => (e instanceof ActionError ? e.message : describeAuthError(e));

/** The signed-in staff member's own authenticator. */
export function TwoStepSetup() {
  const [count, setCount] = useState(enrolledFactors());
  const [secret, setSecret] = useState<{ secret: TotpSecret; key: string; uri: string } | null>(null);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const start = async () => {
    setBusy(true);
    setError(null);
    try { setSecret(await startAuthenticatorSetup()); } catch (e) { setError(err(e)); } finally { setBusy(false); }
  };
  const finish = async () => {
    if (!secret || code.length !== 6) return;
    setBusy(true);
    setError(null);
    try { await finishAuthenticatorSetup(secret.secret, code); setSecret(null); setCode(""); setCount(enrolledFactors()); } catch (e) { setError(err(e)); } finally { setBusy(false); }
  };
  return (
    <section className="sad-part">
      <h3>Two-step sign-in</h3>
      {count > 0 && !secret && <p className="text-[12px] text-ink">An authenticator app is set up. Each sign-in asks for its 6-digit code.</p>}
      {count === 0 && !secret && (
        <>
          <p className="text-[12px] text-muted">Protect this account with a code from an authenticator app (Google Authenticator, Microsoft Authenticator).</p>
          <button type="button" className="ds-btn ds-btn-primary ds-btn-sm" disabled={busy} onClick={start}>{busy ? "Preparing…" : "Set up authenticator"}</button>
        </>
      )}
      {secret && (
        <div className="space-y-2">
          <p className="text-[12px] text-ink">In the authenticator app choose <strong>Enter a setup key</strong>, name it <strong>NESAM Admin</strong> and type this key:</p>
          <p className="font-mono text-[13px] font-bold text-ink break-all select-all">{secret.key}</p>
          <label className="ds-field"><span>Code shown in the app</span>
            <input className="ds-input" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))} />
          </label>
          <button type="button" className="ds-btn ds-btn-primary ds-btn-sm" disabled={busy || code.length !== 6} onClick={finish}>{busy ? "Checking…" : "Turn on two-step sign-in"}</button>
        </div>
      )}
      {error && <div className="ds-error" role="alert">{error}</div>}
    </section>
  );
}

interface StaffRow { uid: string; name: string; email: string; staffRole: string; status: string; mfaRequired: boolean; factors: { factorId: string; enrolledAt: string }[] }

/** Master only: who has set it up, who must use it, and the recovery for a lost phone. */
export function StaffTwoStepPanel() {
  return useAccess().isSuper ? <MasterTwoStep /> : null;
}

function MasterTwoStep() {
  const [rows, setRows] = useState<StaffRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const load = () => callFunction<unknown, { staff: StaffRow[] }>("getStaffMfaStatus", {}).then((r) => setRows(r.staff), (e) => setError(err(e)));
  useEffect(() => { void load(); }, []);
  const act = async (uid: string, name: "setStaffMfaRequirement" | "resetStaffMfa", data: Record<string, unknown>) => {
    if (reason.trim().length < (name === "resetStaffMfa" ? 10 : 5)) return setError(name === "resetStaffMfa" ? "Write the reason first: how the person was identified (at least 10 characters)." : "Write the reason first.");
    setBusy(uid);
    setError(null);
    try { await callFunction(name, { uid, reason: reason.trim(), ...data }); setReason(""); await load(); } catch (e) { setError(err(e)); } finally { setBusy(null); }
  };
  return (
    <div className="bg-white rounded-xl border border-line shadow-sm p-4 space-y-2">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-bold text-ink">Two-step sign-in</h3>
        <span className="text-xs text-muted">Required only where you turn it on. A person must set up an authenticator first.</span>
      </div>
      <label className="ds-field"><span>Reason (recorded with each change)</span><input className="ds-input" value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Finance staff: required from 15 Dec" /></label>
      {error && <div className="ds-error" role="alert">{error}</div>}
      {rows === null && !error && <p className="text-sm text-muted" role="status">Loading…</p>}
      {rows && (
        <table className="w-full text-sm">
          <thead><tr className="text-left text-xs text-muted"><th className="py-1">Staff</th><th>Authenticator</th><th>Required</th><th /></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.uid} className="border-t border-line">
                <td className="py-1.5"><div className="font-semibold text-ink">{r.name || r.email}</div><div className="text-xs text-muted">{r.staffRole || "—"}</div></td>
                <td>{r.factors.length ? "Set up" : <span className="text-muted">Not set up</span>}</td>
                <td>{r.mfaRequired ? <span className="font-semibold text-green-700">Yes</span> : "No"}</td>
                <td className="text-right space-x-2 whitespace-nowrap">
                  {!r.mfaRequired && r.factors.length > 0 && <button className="text-xs font-semibold text-brand hover:underline" disabled={busy === r.uid} onClick={() => act(r.uid, "setStaffMfaRequirement", { required: true })}>Require</button>}
                  {r.mfaRequired && <button className="text-xs font-semibold text-brand hover:underline" disabled={busy === r.uid} onClick={() => act(r.uid, "setStaffMfaRequirement", { required: false })}>Stop requiring</button>}
                  {r.factors.length > 0 && <button className="text-xs font-semibold text-red-700 hover:underline" disabled={busy === r.uid} onClick={() => act(r.uid, "resetStaffMfa", {})}>Reset (lost phone)</button>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
