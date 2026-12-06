import { useEffect, useState } from "react";
import { ActionError, callFunction } from "../services/callables";
import { formatDateTime12 } from "../utils/time";
import { ErrorBanner } from "./Feedback";

interface Group { deviceId: string; phone: string; accounts: { role: "driver" | "vendor"; id: string; name: string; mobile: string; lastAt: number }[] }
interface Answer { groups: Group[]; scanned: number; complete: boolean }

/** Security → Shared phones: one phone signed in under more than one driver or partner ID. A signal for review, not proof. */
export default function SharedPhones() {
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let live = true;
    setAnswer(null); setError(null);
    callFunction<Record<string, never>, Answer>("sharedPhones", {})
      .then((a) => live && setAnswer(a))
      .catch((e) => live && setError(e instanceof ActionError ? e.message : "Could not load the phones. Try again."));
    return () => { live = false; };
  }, [tick]);
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted">Phones signed in under two or more IDs. A family phone or a handed-over phone is normal; many IDs on one phone is worth a call. Only phones that opened a new app build are listed.</p>
        <button type="button" className="px-3 py-1.5 text-sm font-semibold border border-line-strong rounded" onClick={() => setTick((n) => n + 1)}>Refresh</button>
      </div>
      {error ? <ErrorBanner message={error} onRetry={() => setTick((n) => n + 1)} /> : null}
      {!answer && !error ? <p className="text-sm text-muted">Loading…</p> : null}
      {answer && !answer.groups.length ? <p className="text-sm text-muted">No phone is shared between IDs. Checked {answer.scanned} IDs.</p> : null}
      {answer && !answer.complete ? <p className="text-sm text-muted">Only the first {answer.scanned} IDs were checked.</p> : null}
      <ul className="grid gap-3">
        {(answer?.groups ?? []).map((g) => (
          <li key={g.deviceId} className="border border-line rounded p-3">
            <strong className="text-ink text-[14px]">{g.phone || "Unknown phone"}</strong> <span className="text-[12px] text-muted">· {g.accounts.length} IDs</span>
            <ul className="mt-2 grid gap-1 text-[13px]">
              {g.accounts.map((a) => (
                <li key={`${a.role}_${a.id}`}>{a.name || "No name"} · {a.role === "vendor" ? "Nesam Partner" : "Driver"}{a.mobile ? ` · ${a.mobile}` : ""}{a.lastAt ? <span className="text-muted"> · last seen {formatDateTime12(new Date(a.lastAt))}</span> : null}</li>
              ))}
            </ul>
          </li>
        ))}
      </ul>
    </div>
  );
}
