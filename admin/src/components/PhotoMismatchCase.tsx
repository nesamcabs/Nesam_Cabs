// One wrong driver / vehicle case on Trip photo check: call the driver and the Nesam partner, then charge the penalty or
// close it without one (decidePhotoMismatch). The server refuses a penalty until the calls are ticked.
import { BookingLink, VehicleLink } from "./peek/BookingLink";
import { useState } from "react";
import { callFunction } from "../services/callables";
import { StoragePhoto } from "./booking/BookingPanels";
import { Badge, Button, Icon } from "./ui";
import { formatName } from "../domain/names";

export interface MismatchCase {
  status: "Open" | "Applied" | "NoPenalty";
  driverId: string;
  vendorId?: string;
  bookingCode?: string;
  vehicleNumber?: string;
  amount: number;
  mode: "automatic" | "manual";
  reason: string;
  parts: Partial<Record<"selfie" | "vehicle", { note?: string; path?: string; byName?: string; count?: number }>>;
}

type Person = Record<string, unknown> | undefined;
const rupee = (n: number) => `₹${n.toLocaleString("en-IN")}`;
const phoneOf = (person: Person) => String(person?.phone || person?.mobile || "");

/** The button that dials a driver or Nesam partner. */
export function CallButton({ role, person }: { role: "driver" | "partner"; person: Person }) {
  const phone = phoneOf(person);
  const who = role === "driver" ? "driver" : "partner";
  return phone
    ? <a className="ds-btn ds-btn-secondary inline-flex items-center gap-1.5" href={`tel:${phone}`}><Icon name="phone" size={14} />Call {who} · {phone}</a>
    : <span className="text-[12px] text-muted">No {who} phone on record</span>;
}

/** Who to phone, with the call button, and the tick that says they were spoken to. */
function Caller({ role, person, checked, onChange, disabled }: { role: "driver" | "partner"; person: Person; checked: boolean; onChange: (v: boolean) => void; disabled?: boolean }) {
  const name = formatName(String(person?.companyName || person?.name || "")) || (role === "driver" ? "Driver" : "Nesam partner");
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line px-3 py-2">
      <div className="min-w-0">
        <div className="text-[11px] font-bold uppercase tracking-wide text-muted">{role === "driver" ? "Driver" : "Nesam partner"}</div>
        <div className="text-[13px] font-semibold text-ink">{name}</div>
        <div className="mt-1"><CallButton role={role} person={person} /></div>
      </div>
      <label className="inline-flex items-center gap-1.5 text-[12px] font-semibold text-body">
        <input type="checkbox" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />Spoke to {role}
      </label>
    </div>
  );
}

export default function PhotoMismatchCase({ bookingId, item, driver, partner, canDecide, mayPenalise, embedded, onOpenBooking, onDone }: {
  bookingId: string; item: MismatchCase; driver: Person; partner: Person; canDecide: boolean; mayPenalise: boolean;
  /** Inside a trip's own card, which already shows the booking and the photos. */
  embedded?: boolean;
  onOpenBooking: (id: string) => void; onDone: (text: string, tone?: "error") => void;
}) {
  const [spokeDriver, setSpokeDriver] = useState(false);
  const [spokePartner, setSpokePartner] = useState(false);
  const [callNote, setCallNote] = useState("");
  const [typed, setTyped] = useState(String(item.amount));
  const [busy, setBusy] = useState("");
  const manual = item.mode === "manual";
  const amount = manual ? Number(typed) : item.amount;
  const noted = callNote.trim().length >= 5;
  const spoke = spokeDriver && (!item.vendorId || spokePartner);
  const ready = noted && spoke && Number.isInteger(amount) && amount > 0;

  const decide = async (decision: "apply" | "none") => {
    setBusy(decision);
    try {
      await callFunction("decidePhotoMismatch", { bookingId, driverId: item.driverId, decision, spokeDriver, spokePartner, callNote: callNote.trim(), ...(manual ? { amount } : {}) });
      onDone(decision === "apply" ? `Penalty of ${rupee(amount)} applied.` : "Closed without a penalty.");
    } catch (e) {
      onDone(e instanceof Error ? e.message : "The decision was not saved.", "error");
    }
    setBusy("");
  };

  return (
    <section className={embedded ? "grid gap-3 border-t border-line pt-3" : "ds-panel ds-panel-pad grid gap-3"}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        {embedded
          ? <strong className="text-[13px] text-ink">Penalty</strong>
          : <>
            <BookingLink id={bookingId} className="ds-link font-bold">{item.bookingCode || bookingId}</BookingLink>
            <span className="text-[13px] font-bold text-ink">{item.vehicleNumber ? <VehicleLink id={item.vehicleNumber} /> : "No vehicle number"}</span>
          </>}
        <Badge tone="amber">{manual ? "Manual" : "Automatic"} · {rupee(item.amount)}</Badge>
        <span className="text-[12px] text-muted">{item.reason}</span>
      </div>
      {!embedded && <div className="flex flex-wrap gap-3">
        {(["selfie", "vehicle"] as const).filter((p) => item.parts[p]).map((p) => (
          <figure key={p} className="grid w-44 gap-1 content-start">
            {item.parts[p]!.path && <StoragePhoto path={item.parts[p]!.path!} label={p === "selfie" ? "Driver selfie marked wrong" : "Vehicle photo marked wrong"} />}
            <figcaption className="text-[12px] text-body"><b>{p === "selfie" ? "Selfie" : "Vehicle"}:</b> {item.parts[p]!.note}{item.parts[p]!.count ? ` · ${item.parts[p]!.count} times` : ""}</figcaption>
          </figure>
        ))}
      </div>}
      <div className="grid gap-2 md:grid-cols-2">
        <Caller role="driver" person={driver} checked={spokeDriver} onChange={setSpokeDriver} disabled={!canDecide} />
        {item.vendorId && <Caller role="partner" person={partner} checked={spokePartner} onChange={setSpokePartner} disabled={!canDecide} />}
      </div>
      {canDecide && (
        <>
          <input value={callNote} onChange={(e) => setCallNote(e.target.value.slice(0, 500))} placeholder="What did they say on the call?" aria-label="Call note" className="w-full rounded-lg border border-line px-3 py-2 text-[13px]" />
          <div className="flex flex-wrap items-center gap-2">
            {manual && mayPenalise && (
              <label className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-ink">₹
                <input value={typed} inputMode="numeric" aria-label="Penalty amount" onChange={(e) => setTyped(e.target.value.replace(/\D/g, ""))} className="w-24 rounded-lg border border-line px-2 py-1.5 text-center text-[13px] font-bold" />
              </label>
            )}
            {mayPenalise && <Button size="sm" variant="danger" loading={busy === "apply"} disabled={!ready || !!busy} onClick={() => void decide("apply")}>{manual ? "Apply penalty" : `Confirmed: apply ${rupee(item.amount)}`}</Button>}
            <Button size="sm" loading={busy === "none"} disabled={!noted || !!busy} onClick={() => void decide("none")}>No penalty</Button>
            {!mayPenalise && <span className="text-[12px] text-muted">Applying a penalty needs Penalties permission.</span>}
          </div>
          <p className="text-[12px] text-muted">{item.vendorId ? "The Nesam partner is charged. " : "The driver is charged. "}To apply: tick the call{item.vendorId ? "s" : ""} and write a short note.</p>
        </>
      )}
    </section>
  );
}
