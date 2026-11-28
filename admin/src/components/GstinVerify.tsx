import { useState } from "react";
import { callFunction } from "../services/callables";
import { gstinProblem, normalizeGstin } from "../domain/gstin";
import { Badge, Button } from "./ui";
import { useCan } from "./AccessContext";

/**
 * Whether a saved GSTIN was checked by the office, and recording that check. Billing uses a GSTIN only after this. It is a
 * staff verification (for example against the GST portal's public search), not a government API check.
 */
export default function GstinVerify({ kind, id, gstin, verified }: { kind: "customer" | "business"; id: string; gstin?: string; verified: boolean }) {
  const canVerify = useCan("people");
  const [open, setOpen] = useState(false);
  const [method, setMethod] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [done, setDone] = useState<boolean | null>(null);
  const number = normalizeGstin(gstin);
  if (!number) return null;
  const problem = gstinProblem(number);
  const isVerified = done ?? verified;
  const send = async (revoke: boolean) => {
    if (!revoke && method.trim().length < 5) return setMessage("Say how you checked it (at least 5 characters).");
    setBusy(true);
    setMessage("");
    try {
      await callFunction("verifyGstin", { kind, id, gstin: number, method: method.trim(), revoke });
      setDone(!revoke);
      setOpen(false);
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "The verification could not be saved.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <span className="inline-flex flex-wrap items-center gap-2 mt-1">
      <Badge tone={problem ? "red" : isVerified ? "green" : "amber"}>{problem ? "Invalid number" : isVerified ? "Verified by office" : "Not verified"}</Badge>
      {problem && <span className="text-[11px] text-warn">{problem}</span>}
      {!problem && canVerify && (isVerified
        ? <Button size="sm" variant="ghost" onClick={() => void send(true)} disabled={busy}>Remove verification</Button>
        : <Button size="sm" onClick={() => setOpen((o) => !o)}>Verify</Button>)}
      {open && !isVerified && (
        <span className="flex flex-wrap items-end gap-2 w-full">
          <label className="ds-field" style={{ flex: "1 1 220px" }}><span>How was it checked?</span><input className="ds-input" value={method} maxLength={120} placeholder="GST portal search, certificate seen…" onChange={(e) => setMethod(e.target.value)} /></label>
          <Button size="sm" variant="primary" onClick={() => void send(false)} disabled={busy}>{busy ? "Saving…" : "Mark verified"}</Button>
        </span>
      )}
      {message && <span className="text-[11px] text-warn" role="alert">{message}</span>}
    </span>
  );
}
