import { useEffect, useRef, useState } from "react";
import { subscribeToDocument } from "../services/adminFirestoreService";
import { ActionError } from "../services/callables";
import { decideRatingPenalty, saveRatingPenaltyRules } from "../services/ratingPenaltyService";
import {
  MAX_RATING_PENALTY, RATING_PENALTY_FIELDS, RATING_PENALTY_SERVICES, isPenaltyAmount, ratingPenaltyRulesOf,
  type PenaltyMode, type PenaltyService, type RatingPenaltyRules, type StarField,
} from "../domain/ratingPenalty";
import type { DriverRating } from "../domain/driverRatings";
import { useCan, useCanDo } from "./AccessContext";
import { Modal } from "./Feedback";
import { Notice } from "./FormKit";
import { BookingLink, DriverLink } from "./peek/BookingLink";
import { Button } from "./ui";
import InfoTip from "./ui/InfoTip";
import { MORE_HELP } from "../domain/helpContent";
import { displayName } from "../utils/displayFormat";
import "../styles/ratingPenalty.css";

/** Amounts are kept as typed text, so a box can be emptied while it is being changed. */
type Row = { on: boolean } & Record<StarField, string>;
interface Form { mode: PenaltyMode; services: Record<PenaltyService, Row> }

const toForm = (r: RatingPenaltyRules): Form => ({
  mode: r.mode,
  services: Object.fromEntries(RATING_PENALTY_SERVICES.map(([k]) => {
    const s = r.services[k];
    return [k, { on: s.on, one: String(s.one), two: String(s.two), three: String(s.three) }];
  })) as Form["services"],
});
const amountOk = (v: string) => /^\d+$/.test(v) && isPenaltyAmount(Number(v));
const rupees = (n: number) => `₹${n.toLocaleString("en-IN")}`;
const SERVICE_NAME = Object.fromEntries(RATING_PENALTY_SERVICES) as Record<string, string>;

function Stars({ n }: { n: number }) {
  return <span className="rpn-stars" aria-label={`${n} star`}>{"★".repeat(n)}<i>{"★".repeat(5 - n)}</i></span>;
}

/** Driver ratings → Rating penalty: the fixed amounts, and the charges waiting for the office. */
export default function RatingPenaltySettings({ ratings, onOpenBooking }: { ratings: DriverRating[]; onOpenBooking?: (id: string) => void }) {
  const holdsCompliance = useCan("compliance");
  const addsPenalties = useCanDo("Penalties", "create");
  const canEdit = holdsCompliance && addsPenalties;
  const [rules, setRules] = useState<RatingPenaltyRules | null>(null);
  const [form, setForm] = useState<Form>(() => toForm(ratingPenaltyRulesOf(null)));
  const [error, setError] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [dirty, setDirtyState] = useState(false);
  const dirtyRef = useRef(false);
  const setDirty = (v: boolean) => { dirtyRef.current = v; setDirtyState(v); };
  const [deciding, setDeciding] = useState<{ rating: DriverRating; decision: "confirm" | "waive" } | null>(null);

  useEffect(
    () => subscribeToDocument<Record<string, unknown>>("settings/operations", (d) => {
      const next = ratingPenaltyRulesOf(d);
      setRules(next);
      setError(null);
      if (!dirtyRef.current) setForm(toForm(next));
    }, setError),
    [],
  );

  const change = (next: Form) => { setForm(next); setDirty(true); setMsg(null); };
  const setRow = (key: PenaltyService, part: Partial<Row>) => change({ ...form, services: { ...form.services, [key]: { ...form.services[key], ...part } } });
  const valid = RATING_PENALTY_SERVICES.every(([k]) => RATING_PENALTY_FIELDS.every((f) => amountOk(form.services[k][f])));
  const locked = !canEdit || busy || !rules;
  const waiting = ratings.filter((r) => r.penalty?.status === "Waiting");

  const save = async () => {
    if (locked || !valid) return;
    setBusy(true);
    setMsg(null);
    try {
      const services = Object.fromEntries(RATING_PENALTY_SERVICES.map(([k]) => {
        const s = form.services[k];
        return [k, { on: s.on, one: Number(s.one), two: Number(s.two), three: Number(s.three) }];
      })) as RatingPenaltyRules["services"];
      await saveRatingPenaltyRules({ mode: form.mode, services, expectedVersion: rules?.version ?? 0 });
      setDirty(false);
      setMsg({ tone: "ok", text: "Saved. It applies to ratings given from now on." });
    } catch (e) {
      setMsg({ tone: "error", text: e instanceof ActionError ? e.message : "The rating penalty was not saved." });
    } finally {
      setBusy(false);
    }
  };

  const decide = async () => {
    if (!deciding || busy) return;
    setBusy(true);
    setMsg(null);
    try {
      await decideRatingPenalty(deciding.rating.id, deciding.decision);
      setMsg({ tone: "ok", text: deciding.decision === "confirm" ? "Penalty cut from the wallet." : "Penalty waived." });
    } catch (e) {
      setMsg({ tone: "error", text: e instanceof ActionError ? e.message : "The decision was not saved." });
    } finally {
      setBusy(false);
      setDeciding(null);
    }
  };

  return (
    <>
      {error && <Notice tone="error">{error}</Notice>}
      {msg && <Notice tone={msg.tone === "ok" ? "ok" : "error"}>{msg.text}</Notice>}

      <section className="rpn" aria-label="Rating penalty">
        <div className="rpn-bar">
          <h2>Rating penalty<InfoTip {...MORE_HELP.ratingPenalty} /></h2>
          <div className="rpn-tools">
            <div className="rpn-seg" role="group" aria-label="How the amount is cut">
              {([["office", "Office confirms"], ["auto", "Auto cut"]] as const).map(([mode, label]) => (
                <button key={mode} type="button" aria-pressed={form.mode === mode} disabled={locked} onClick={() => change({ ...form, mode })}>{label}</button>
              ))}
            </div>
            {canEdit && <Button variant="primary" onClick={save} loading={busy && !deciding} disabled={!dirty || !valid}>Save</Button>}
          </div>
        </div>
        <div className="rpn-scroll">
          <table>
            <thead><tr><th>Service</th><th>On / Off</th>{[1, 2, 3].map((n) => <th key={n}><Stars n={n} />{n} star</th>)}</tr></thead>
            <tbody>{RATING_PENALTY_SERVICES.map(([key, name]) => {
              const row = form.services[key];
              return (
                <tr key={key} className={row.on ? "" : "is-off"}>
                  <td className="rpn-svc"><strong>{name}</strong></td>
                  <td><button type="button" className="rpn-sw" role="switch" aria-checked={row.on} aria-label={`${name} rating penalty`} disabled={locked} onClick={() => setRow(key, { on: !row.on })} /></td>
                  {RATING_PENALTY_FIELDS.map((f, i) => (
                    <td key={f}>
                      <label className={`rpn-amt ${amountOk(row[f]) ? "" : "is-bad"}`}>
                        <b>₹</b>
                        <input inputMode="numeric" aria-label={`${name}: ${i + 1} star amount`} aria-invalid={!amountOk(row[f])} value={row[f]} disabled={locked || !row.on} onChange={(e) => setRow(key, { [f]: e.target.value.replace(/\D/g, "").slice(0, 5) })} />
                      </label>
                    </td>
                  ))}
                </tr>
              );
            })}</tbody>
          </table>
        </div>
        <div className="rpn-foot">
          <span>{!rules ? "Loading…" : rules.updatedByName ? `Last saved by ${rules.updatedByName}` : "Not saved yet: every service is off."}</span>
          {!valid && <span>Enter whole rupees from 0 to {MAX_RATING_PENALTY.toLocaleString("en-IN")}.</span>}
        </div>
      </section>

      <section className="rpn" aria-label="Rating penalties waiting">
        <div className="rpn-bar"><h2>Waiting for you ({waiting.length})</h2></div>
        {waiting.length === 0 ? <p className="rpn-empty">Nothing is waiting.</p> : (
          <div className="rpn-scroll">
            <table>
              <thead><tr><th>Booking</th><th>Driver</th><th>Rating</th><th>Customer reason</th><th>Amount</th><th /></tr></thead>
              <tbody>{waiting.map((r) => (
                <tr key={r.id}>
                  <td>{r.bookingId && onOpenBooking ? <BookingLink id={r.bookingId}>{r.tripCode}</BookingLink> : r.tripCode}<small>{SERVICE_NAME[r.penalty!.service] ?? r.serviceName}</small></td>
                  <td><strong><DriverLink id={r.driverId}>{displayName(r.driverName)}</DriverLink></strong>{r.penalty!.party === "vendor" && <small>Cut from {displayName(r.penalty!.partyName)}</small>}</td>
                  <td><Stars n={r.stars} /></td>
                  <td>{r.reason || "—"}{r.feedback && <small>{r.feedback}</small>}</td>
                  <td><strong>{rupees(r.penalty!.amount)}</strong></td>
                  <td>{canEdit && (
                    <div className="rpn-acts">
                      <Button size="sm" variant="primary" disabled={busy} onClick={() => setDeciding({ rating: r, decision: "confirm" })}>Confirm</Button>
                      <Button size="sm" disabled={busy} onClick={() => setDeciding({ rating: r, decision: "waive" })}>Waive</Button>
                    </div>
                  )}</td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        )}
      </section>

      {deciding && (
        <Modal
          title={deciding.decision === "confirm" ? `Cut ${rupees(deciding.rating.penalty!.amount)}?` : "Waive this penalty?"}
          onClose={() => setDeciding(null)}
          busy={busy}
          centered
          size="md"
          footer={<Button variant="primary" onClick={decide} loading={busy}>{deciding.decision === "confirm" ? "Cut from wallet" : "Waive"}</Button>}
        >
          <p className="text-sm text-ink">
            {deciding.decision === "confirm"
              ? `${rupees(deciding.rating.penalty!.amount)} will be taken from ${displayName(deciding.rating.penalty!.partyName)}'s wallet. This cannot be undone.`
              : `No money will be taken from ${displayName(deciding.rating.penalty!.partyName)} for this rating.`}
          </p>
        </Modal>
      )}
    </>
  );
}
