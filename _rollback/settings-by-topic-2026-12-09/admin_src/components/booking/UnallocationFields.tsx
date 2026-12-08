// "Why is this duty taken back?" inside the Remove / Reassign popup: the office's reason, what it costs the driver or Nesam
// partner right now, and apply or waive. The amount comes from the server (previewUnallocation).
import { useEffect, useState } from "react";
import { Field, Notice, inputCls } from "../FormKit";
import { ActionError } from "../../services/callables";
import { previewUnallocation, useUnallocationReasons, type UnallocationQuote } from "../../services/unallocationService";
import type { UnallocationReason } from "../../domain/unallocationReasons";
import { displayName, money } from "../../utils/displayFormat";

export interface UnallocationChoice {
  reason: UnallocationReason | null;
  quote: UnallocationQuote | null;
  apply: boolean;
  waiverNote: string;
}

export const NO_CHOICE: UnallocationChoice = { reason: null, quote: null, apply: true, waiverNote: "" };

/** Why the choice cannot be saved yet, or null. */
export function choiceProblem(c: UnallocationChoice): string | null {
  if (!c.reason) return "Select the reason for taking this duty back.";
  if (!c.quote) return "Wait for the charge to load.";
  if (c.quote.amount > 0 && !c.apply && c.waiverNote.trim().length < 5) return "Say why the penalty is waived (at least 5 characters).";
  return null;
}

/** What assignDriver is sent for this choice. */
export const choicePayload = (c: UnallocationChoice) => ({
  reasonId: c.reason!.id,
  quotedPenalty: c.quote!.amount,
  ...(c.quote!.amount > 0 ? { penalty: c.apply ? ("apply" as const) : ("waive" as const), waiverNote: c.apply ? undefined : c.waiverNote.trim() } : {}),
});

export default function UnallocationFields({ bookingId, value, onChange, refresh }: {
  bookingId: string; value: UnallocationChoice; onChange: (c: UnallocationChoice) => void;
  /** Bumped when the server says the amount moved: the charge is read again. */
  refresh: number;
}) {
  const reasons = useUnallocationReasons()?.filter((r) => r.office) ?? null;
  const reasonId = value.reason?.id ?? "";
  const [loaded, setLoaded] = useState<{ key: string; quote?: UnallocationQuote; error?: string } | null>(null);
  const key = `${bookingId}|${reasonId}|${refresh}`;

  useEffect(() => {
    if (!reasonId) return;
    let live = true;
    previewUnallocation(bookingId, reasonId)
      .then((quote) => { if (live) setLoaded({ key, quote }); })
      .catch((e) => { if (live) setLoaded({ key, error: e instanceof ActionError ? e.message : "The charge could not be read." }); });
    return () => { live = false; };
  }, [bookingId, reasonId, key]);

  const current = loaded?.key === key ? loaded : null;
  const quote = current?.quote ?? null;
  useEffect(() => { if (quote !== value.quote) onChange({ ...value, quote }); }, [quote, value, onChange]);

  return (
    <div className="space-y-3">
      <Field label="Why is it taken back?" required>
        <select value={reasonId} className={inputCls} onChange={(e) => onChange({ ...NO_CHOICE, reason: reasons?.find((r) => r.id === e.target.value) ?? null })}>
          <option value="">{reasons ? "Select a reason" : "Loading reasons…"}</option>
          {reasons?.map((r) => <option key={r.id} value={r.id}>{r.label}</option>)}
        </select>
      </Field>
      {reasonId && !current && <p className="text-xs text-muted">Checking the penalty…</p>}
      {current?.error && <Notice tone="error">{current.error}</Notice>}
      {quote && (
        <div className="overflow-hidden rounded-lg border border-line" aria-label="Penalty for this removal">
          <div className="flex items-center justify-between gap-3 px-3 py-2">
            <span className="min-w-0">
              <span className="block font-semibold text-ink">{quote.amount > 0 ? `Penalty for ${displayName(quote.partyName) || (quote.party === "vendor" ? "the Nesam partner" : "the driver")}` : "No penalty"}</span>
              <span className="block text-xs text-muted">{quote.ruleLabel}{quote.amount > 0 ? ` · ${quote.party === "vendor" ? "Nesam partner" : "Driver"} wallet` : ""}</span>
            </span>
            <span className={`text-lg font-bold ${quote.amount > 0 ? "text-brand" : "text-muted"}`}>{money(quote.amount)}</span>
          </div>
          {quote.amount > 0 && (
            <div className="space-y-2 border-t border-line bg-gray-50 px-3 py-2">
              <label className="flex items-center gap-2 font-semibold text-body">
                <input type="checkbox" checked={value.apply} onChange={(e) => onChange({ ...value, apply: e.target.checked })} className="h-4 w-4 accent-brand" />
                Apply penalty
              </label>
              {!value.apply && <input value={value.waiverNote} onChange={(e) => onChange({ ...value, waiverNote: e.target.value })} maxLength={200} aria-label="Why the penalty is waived" placeholder="Why is it waived?" className={inputCls} />}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
