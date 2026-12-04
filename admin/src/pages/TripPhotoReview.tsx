// Snap Check (trip photo check): the office looks at each trip's selfie and vehicle photo beside the pictures given at
// registration, and marks them correct or wrong (functions/src/photoReview.ts). Nothing is read automatically.
import { BookingLink, DriverLink, VehicleLink } from "../components/peek/BookingLink";
import { useEffect, useMemo, useState } from "react";
import { collection, limit, onSnapshot, orderBy, query, where } from "firebase/firestore";
import { db } from "../services/firebase";
import { callFunction } from "../services/callables";
import { describeDataError } from "../services/adminFirestoreService";
import { useOfficeData } from "../hooks/useOfficeData";
import { useCanDo } from "../components/AccessContext";
import { StoragePhoto } from "../components/booking/BookingPanels";
import { Toast, useToast } from "../components/Feedback";
import { Badge, Button, EmptyState, ErrorState, Icon, PageHeader, Tabs } from "../components/ui";
import PhotoMismatchCase, { CallButton, type MismatchCase } from "../components/PhotoMismatchCase";
import { useOperationsSettings } from "../hooks/useOperationsSettings";
import TripCheckDetails from "../components/TripCheckDetails";
import { formatName } from "../domain/names";
import { photoMistakeNumber, samePhotoMistake, type PhotoMistakeLog } from "../domain/bookingRules";
import { tripSubStatusOf } from "../domain/bookingFlow";
import { formatDateTime12, toDate } from "../utils/time";
import { displayName } from "../utils/displayFormat";

type Part = "selfie" | "vehicle";
type Verdict = "ok" | "wrong";
interface Mark { verdict: Verdict; note?: string; byName?: string; at?: unknown }
interface Shot { path?: string; signals?: { code: string; message: string; weight: number }[] }
interface Check {
  id: string;
  status: string;
  driverId: string;
  sessionId: string;
  vehicleId?: string;
  vehicleNumber?: string;
  driverSelfiePhoto?: string;
  vehicleFrontPhoto?: string;
  odometerReading?: number;
  startOdometerPhoto?: string;
  submittedAt?: unknown;
  testSkip?: boolean;
  inheritedFromShift?: string;
  riskLevel?: string;
  photos?: { selfie?: Shot; front?: Shot };
  review?: { sessionId?: string; selfie?: Mark; vehicle?: Mark };
  /** Penalty cases by driver id (functions/src/photoReview.ts). */
  mismatch?: Record<string, MismatchCase>;
}

type View = "pending" | "wrong" | "penalty" | "checked";

const TITLE: Record<Part, string> = { selfie: "Driver selfie", vehicle: "Vehicle" };

const REASONS: Record<Part, string[]> = {
  selfie: ["Face does not match this driver", "Face is not clear", "Photo of a screen or another photo"],
  vehicle: ["Not the assigned vehicle", "Number plate is not readable", "Photo of a screen or another photo"],
};

const url = (v: unknown): string => (typeof v === "string" && v.startsWith("https://") ? v : "");
const bag = (v: unknown): Record<string, unknown> => (v && typeof v === "object" ? (v as Record<string, unknown>) : {});

/** The name of one photo in the driver's mistake count; the server writes the same. */
const mistakeKey = (c: Check, part: Part) => `${c.id}_${c.sessionId}_${part}`;
const partsOf = (c: Check): Part[] => [...(c.driverSelfiePhoto ? ["selfie" as const] : []), ...(c.vehicleFrontPhoto ? ["vehicle" as const] : [])];
/** The marks that belong to the photos now on the record; a retake has none yet. */
const marksOf = (c: Check) => (c.review?.sessionId === c.sessionId ? c.review : undefined);

function viewOf(c: Check): View | null {
  // Sent back and the driver has not submitted again: still listed as wrong.
  if (c.status !== "Submitted") return c.status !== "Superseded" && (c.review?.selfie?.verdict === "wrong" || c.review?.vehicle?.verdict === "wrong") ? "wrong" : null;
  const marks = marksOf(c);
  const parts = partsOf(c);
  if (!parts.length) return null;
  if (parts.some((p) => marks?.[p]?.verdict === "wrong")) return "wrong";
  return parts.every((p) => marks?.[p]?.verdict === "ok") ? "checked" : "pending";
}

export default function TripPhotoReview({ onOpenBooking, onOpenRules }: { onOpenBooking: (id: string) => void; onOpenRules: () => void }) {
  const data = useOfficeData();
  // The penalty itself is set in Service & Fare Settings → Rules & penalties; shown here, changed there.
  const rule = useOperationsSettings().rules.photoMismatch;
  const mayEdit = useCanDo("Bookings", "edit");
  const mayPenalise = useCanDo("Penalties", "create");
  const [rows, setRows] = useState<Check[] | null>(null);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const [view, setView] = useState<View>("pending");
  const { toast, show } = useToast(6000);
  // Open cases are read on their own, so an old one never drops out of the newest 150 photo checks.
  const [openCases, setOpenCases] = useState<Check[]>([]);
  useEffect(() => onSnapshot(
    query(collection(db, "vehicle_verifications"), where("mismatchOpen", "==", true)),
    (s) => setOpenCases(s.docs.map((d) => ({ ...(d.data() as Omit<Check, "id">), id: d.id }))),
    (e) => setError(describeDataError(e)),
  ), [retry]);
  const cases = openCases.flatMap((c) => Object.values(c.mismatch ?? {}).filter((m) => m.status === "Open").map((m) => ({ bookingId: c.id, m })));

  useEffect(() => {
    setError("");
    return onSnapshot(
      query(collection(db, "vehicle_verifications"), orderBy("submittedAt", "desc"), limit(150)),
      (s) => setRows(s.docs.map((d) => ({ ...(d.data() as Omit<Check, "id">), id: d.id }))),
      (e) => setError(describeDataError(e)),
    );
  }, [retry]);

  // A local duty's own selfie (shift_…) and the copies it gives its rides are not trip photo checks.
  const checks = useMemo(() => (rows ?? []).filter((c) => !c.id.startsWith("shift_") && !c.inheritedFromShift && !c.testSkip), [rows]);
  const count = (v: View) => checks.filter((c) => viewOf(c) === v).length;
  const shown = checks.filter((c) => viewOf(c) === view);
  const bookingById = useMemo(() => new Map((data.bookings ?? []).map((b) => [b.id, b])), [data.bookings]);

  const decide = async (c: Check, marks: { part: Part; verdict: Verdict; note?: string }[], retakeOnly: boolean) => {
    try {
      const r = await callFunction<object, { retake: boolean; penaltyCase?: boolean; warning?: number }>("reviewTripPhotos", { bookingId: c.id, sessionId: c.sessionId, marks, retakeOnly });
      const next = r.penaltyCase ? " Now call and apply the penalty below, or on the “Call & Penalty” tab."
        : r.warning ? ` Warning ${r.warning} of ${rule.warnings} given, no penalty yet.` : "";
      show(marks.every((m) => m.verdict === "ok") ? "Verified."
        : retakeOnly && !r.warning ? "The driver is asked to take the photos again and start the trip. No penalty."
          : (r.retake ? "Marked wrong. The driver must take the photos again before starting." : "Marked wrong. The OTP is entered or the trip has started, so no new photos are asked.") + next);
      return true;
    } catch (e) {
      show(e instanceof Error ? e.message : "The check was not saved.", "error");
      return false;
    }
  };

  return (
    <div className="ds-page-body">
      <Toast toast={toast} />
      <PageHeader title="Snap Check" />
      <Tabs<View>
        label="Photo checks"
        tabs={[{ id: "pending", label: `To Verify (${count("pending")})` }, { id: "checked", label: `Verified (${count("checked")})` }, { id: "wrong", label: `Wrong (${count("wrong")})` }, { id: "penalty", label: `Call & Penalty (${cases.length})` }]}
        value={view}
        onChange={setView}
      />
      <div className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1 text-[13px]">
        <span className="font-semibold text-ink">Wrong driver / vehicle penalty:</span>
        <Badge tone={rule.enabled ? "green" : "amber"}>{rule.enabled ? `On · ₹${(rule.amount ?? 0).toLocaleString("en-IN")} · ${rule.mode === "automatic" ? "Automatic" : "Manual"} · after ${rule.warnings} warnings` : "Off"}</Badge>
        <button type="button" className="ds-link font-bold" onClick={onOpenRules}>Change in Rules &amp; penalties</button>
      </div>
      {error ? <ErrorState message={error} onRetry={() => setRetry((n) => n + 1)} />
        : rows === null ? <p className="text-sm text-muted" role="status">Loading photos…</p>
        : view === "penalty" ? (!cases.length ? <EmptyState icon="file-check-2" title="No penalty to decide" hint="A case opens when a photo is marked wrong while the Wrong Driver / Vehicle rule is on." /> : (
          <div className="grid gap-4">
            {cases.map(({ bookingId, m }) => {
              const driver = data.driverById.get(m.driverId) as unknown as Record<string, unknown> | undefined;
              const partner = m.vendorId ? (data.vendorById.get(m.vendorId) as unknown as Record<string, unknown> | undefined) : undefined;
              return <PhotoMismatchCase key={`${bookingId}-${m.driverId}`} bookingId={bookingId} item={m} driver={driver} partner={partner}
                canDecide={mayEdit} mayPenalise={mayPenalise} onOpenBooking={onOpenBooking} onDone={show} />;
            })}
          </div>
        ))
        : !shown.length ? <EmptyState icon="file-check-2" title={view === "pending" ? "No photos to verify" : "Nothing here"} hint="Trip photos appear here as drivers submit them." />
        : (
          <div className="grid gap-4">
            {shown.map((c) => {
              const b = bookingById.get(c.id);
              const driver = data.driverById.get(c.driverId) as unknown as Record<string, unknown> | undefined;
              const vehicle = c.vehicleId ? (data.vehicleById.get(c.vehicleId) as unknown as Record<string, unknown> | undefined) : undefined;
              const marks = view === "wrong" ? c.review : marksOf(c);
              const waiting = c.status !== "Submitted";
              const penaltyCase = c.mismatch?.[c.driverId];
              const mistakes = driver?.photoMistakes as PhotoMistakeLog | undefined;
              // Which time each wrong photo on this card was.
              const times = partsOf(c).filter((p) => marks?.[p]?.verdict === "wrong").map((p) => mistakes?.[mistakeKey(c, p)]?.n ?? 0);
              const warned = rule.warnings > 0 && times.length && times.every((n) => n > 0 && n <= rule.warnings) ? Math.max(...times) : 0;
              // The partner to phone and charge: the case's own, else the driver's Nesam partner.
              const partnerId = penaltyCase?.vendorId || String(driver?.vendorId ?? "");
              const partner = partnerId ? (data.vendorById.get(partnerId) as unknown as Record<string, unknown> | undefined) : undefined;
              const markedWrong = marks?.selfie?.verdict === "wrong" || marks?.vehicle?.verdict === "wrong";
              // New photos can be asked for only until the customer's OTP is entered.
              const canRetake = !!b && !b.boardingVerifiedAt && ["Assigned", "Confirmed"].includes(b.status) && ["Not Started", "Reached Pickup"].includes(tripSubStatusOf(b));
              return (
                <section key={`${c.id}-${c.sessionId}`} className="ds-panel ds-panel-pad grid gap-3">
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                    <BookingLink id={c.id} className="ds-link font-bold">{b?.bookingId || c.id}</BookingLink>
                    <span className="text-[13px] font-semibold text-ink"><DriverLink id={c.driverId}>{formatName(String(driver?.name ?? "")) || "Driver"}</DriverLink></span>
                    <span className="text-[13px] font-bold text-ink">{c.vehicleNumber ? <VehicleLink id={c.vehicleId || c.vehicleNumber}>{c.vehicleNumber}</VehicleLink> : "No vehicle number"}</span>
                    <span className="text-[12px] text-muted">{c.submittedAt ? formatDateTime12(toDate(c.submittedAt as never)) : ""}{c.odometerReading ? ` · ${c.odometerReading.toLocaleString("en-IN")} km` : ""}</span>
                    {c.riskLevel && c.riskLevel !== "low" && <Badge tone="amber">System flag: {c.riskLevel}</Badge>}
                    {waiting && <Badge tone="red">Waiting for new photos</Badge>}
                  </div>
                  <TripCheckDetails booking={b} driver={data.driverById.get(c.driverId)} vehicle={c.vehicleId ? data.vehicleById.get(c.vehicleId) : undefined}
                    partner={partnerId ? data.vendorById.get(partnerId) : undefined} />
                  <div className="grid gap-4 md:grid-cols-2">
                    {partsOf(c).map((part) => (
                      <PartCheck
                        key={part}
                        part={part}
                        path={(part === "selfie" ? c.driverSelfiePhoto : c.vehicleFrontPhoto)!}
                        reference={part === "selfie" ? url(driver?.photoUrl) : url(vehicle?.photoUrl) || url(bag(driver?.vehicleInfo).frontPhotoUrl)}
                        shot={part === "selfie" ? c.photos?.selfie : c.photos?.front}
                        mark={marks?.[part]}
                        mistakes={mistakes}
                        times={mistakes?.[mistakeKey(c, part)]?.n}
                      />
                    ))}
                  </div>
                  {c.startOdometerPhoto || b?.endOdometerPhoto ? (
                    <div className="grid grid-cols-2 gap-3 sm:max-w-md">
                      {c.startOdometerPhoto ? (
                        <div className="grid gap-1">
                          <span className="text-[12px] font-semibold text-body">Starting odometer{c.odometerReading ? ` · ${c.odometerReading.toLocaleString("en-IN")} km` : ""}</span>
                          <StoragePhoto path={c.startOdometerPhoto} label="Starting odometer" />
                        </div>
                      ) : null}
                      {b?.endOdometerPhoto ? (
                        <div className="grid gap-1">
                          <span className="text-[12px] font-semibold text-body">Ending odometer{b.totalKm ? ` · ${b.totalKm} km run` : ""}</span>
                          <StoragePhoto path={b.endOdometerPhoto} label="Ending odometer" />
                        </div>
                      ) : null}
                    </div>
                  ) : null}
                  {mayEdit && !waiting && (
                    <DecisionBar parts={partsOf(c)} verified={partsOf(c).every((part) => marks?.[part]?.verdict === "ok") ? partsOf(c).map((part) => marks![part]!) : undefined} canRetake={canRetake} ruleOn={rule.enabled}
                      warnings={rule.warnings} mistakes={mistakes} keyOf={(part) => mistakeKey(c, part)}
                      onDecide={(list, retakeOnly) => decide(c, list, retakeOnly)} />
                  )}
                  {penaltyCase?.status === "Open" ? (
                    <PhotoMismatchCase embedded bookingId={c.id} item={penaltyCase} driver={driver} partner={partner}
                      canDecide={mayEdit} mayPenalise={mayPenalise} onOpenBooking={onOpenBooking} onDone={show} />
                  ) : (
                    <div className="flex flex-wrap items-center gap-2 border-t border-line pt-3">
                      <CallButton role="driver" person={driver} />
                      {partnerId && <CallButton role="partner" person={partner} />}
                      <span className="ml-auto text-[12px] text-muted">
                        {penaltyCase?.status === "Applied" ? `Penalty of ₹${penaltyCase.amount.toLocaleString("en-IN")} applied.`
                          : penaltyCase?.status === "NoPenalty" ? "Closed without a penalty."
                            : !rule.enabled ? "The penalty rule is off."
                              : warned ? `Warning ${warned} of ${rule.warnings}. The penalty opens after ${rule.warnings} warnings for the same mistake.`
                              : markedWrong ? "No penalty case: this service is not covered, or the photo was marked before the rule was on (mark Verified, then Wrong again)."
                                : "Mark a photo Wrong to apply the penalty."}
                      </span>
                      {!penaltyCase && mayPenalise && <Button size="sm" variant="danger" disabled>Apply penalty</Button>}
                    </div>
                  )}
                </section>
              );
            })}
          </div>
        )}
    </div>
  );
}

function PartCheck({ part, path, reference, shot, mark, mistakes, times }: {
  part: Part; path: string; reference: string; shot?: Shot; mark?: Mark; mistakes?: PhotoMistakeLog; times?: number;
}) {
  // This driver's count of each mistake made with this photo, over all trips.
  const past = Object.values(mistakes ?? {}).filter((m) => m.part === part).reduce<{ reason: string; count: number }[]>((list, m) => {
    const row = list.find((r) => samePhotoMistake(m, part, r.reason));
    if (row) row.count += 1;
    else list.push({ reason: m.reason, count: 1 });
    return list;
  }, []);
  const title = TITLE[part];
  const flags = (shot?.signals ?? []).filter((s) => s.weight >= 15);
  const earlier = part === "selfie" && shot?.path !== path;

  return (
    <div className="rounded-xl border border-line p-3 grid gap-2 content-start">
      <div className="flex items-center justify-between gap-2">
        <strong className="text-[13px] text-ink">{title}</strong>
        {mark && <Badge tone={mark.verdict === "ok" ? "green" : "red"}>{mark.verdict === "ok" ? "Verified" : "Wrong"}</Badge>}
      </div>
      <div className="grid grid-cols-2 gap-2">
        <figure className="grid gap-1">
          <StoragePhoto path={path} label={`${title} taken for this trip`} />
          <figcaption className="text-[11px] text-muted text-center">{earlier ? "Taken earlier today" : "This trip"}</figcaption>
        </figure>
        <figure className="grid gap-1">
          {reference
            ? <a href={reference} target="_blank" rel="noreferrer"><img src={reference} alt={`${title} on record`} className="aspect-[4/3] w-full object-cover rounded-lg border border-line" /></a>
            : <div className="aspect-[4/3] rounded-lg border border-dashed border-line-strong flex items-center justify-center text-xs text-muted text-center p-2">No photo on record</div>}
          <figcaption className="text-[11px] text-muted text-center">{part === "selfie" ? "Driver profile" : "Registered vehicle"}</figcaption>
        </figure>
      </div>
      {flags.map((s) => <p key={s.code} className="text-[12px] text-amber-800 flex items-start gap-1"><Icon name="triangle-alert" size={13} />{s.message}</p>)}
      {mark && <p className="text-[12px] text-muted">{mark.note ? `${mark.note} · ` : ""}{mark.verdict === "wrong" && times ? `Time ${times} · ` : ""}{displayName(mark.byName)}</p>}
      {past.length > 0 && (
        <div className="flex flex-wrap items-center justify-center gap-1.5 border-t border-line pt-2">
          <span className="text-[12px] font-semibold text-ink">Same mistake count:</span>
          {past.map((r) => <Badge key={r.reason} tone="amber">{r.reason} × {r.count}</Badge>)}
        </div>
      )}
    </div>
  );
}

/** One decision for the card: verified (then who did it shows in the button's place), or say which is wrong, then ask for new photos or open the penalty. */
function DecisionBar({ parts, verified, canRetake, ruleOn, warnings, mistakes, keyOf, onDecide }: {
  warnings: number; mistakes?: PhotoMistakeLog; keyOf: (part: Part) => string;
  /** The marks of every photo, once all are verified. */
  parts: Part[]; verified?: Mark[]; canRetake: boolean; ruleOn: boolean;
  onDecide: (marks: { part: Part; verdict: Verdict; note?: string }[], retakeOnly: boolean) => Promise<boolean>;
}) {
  const [asking, setAsking] = useState(false);
  const [notes, setNotes] = useState<Partial<Record<Part, string>>>({});
  const [busy, setBusy] = useState("");
  // A part is picked as wrong when it has an entry in `notes`; with one photo it is picked already.
  const picked = parts.filter((p) => notes[p] !== undefined);
  const ready = picked.length > 0 && picked.every((p) => notes[p]!.trim());
  // Which time each picked mistake would be: within the warnings it is only a warning.
  const timesOf = (p: Part, reason: string) => photoMistakeNumber(mistakes, keyOf(p), p, reason);
  const times = ready ? picked.map((p) => timesOf(p, notes[p]!.trim())) : [];
  const penalise = times.some((n) => n > warnings);
  const warnOnly = ruleOn && warnings > 0 && !penalise;

  const send = async (key: string, retakeOnly: boolean) => {
    setBusy(key);
    const list = key === "ok" ? parts.map((part) => ({ part, verdict: "ok" as const }))
      : parts.map((part) => (picked.includes(part) ? { part, verdict: "wrong" as const, note: notes[part]!.trim() } : { part, verdict: "ok" as const }));
    if (await onDecide(list, retakeOnly)) { setAsking(false); setNotes({}); }
    setBusy("");
  };

  if (!asking) {
    return (
      <div className="flex flex-wrap items-center justify-center gap-2">
        {verified ? (
          <Badge tone="green">Verified by {[...new Set(verified.map((m) => displayName(m.byName)).filter(Boolean))].join(", ") || "office"}{verified[0]?.at ? ` · ${formatDateTime12(toDate(verified[0].at as never))}` : ""}</Badge>
        ) : (
          <Button variant="primary" icon="check" loading={busy === "ok"} disabled={!!busy} onClick={() => void send("ok", false)}>Verified</Button>
        )}
        <Button icon="circle-x" disabled={!!busy} onClick={() => { setNotes(parts.length === 1 ? { [parts[0]]: "" } : {}); setAsking(true); }}>Wrong</Button>
      </div>
    );
  }
  const choice = (on: boolean) => `px-2 py-1 rounded-md border text-[12px] cursor-pointer ${on ? "border-brand text-brand font-semibold" : "border-line text-body"}`;
  return (
    <div className="grid gap-3 rounded-xl border border-line p-3">
      <div className="flex flex-wrap items-center justify-center gap-2">
        <strong className="text-[13px] text-ink">Which is wrong?</strong>
        {parts.map((p) => (
          <button key={p} type="button" aria-pressed={notes[p] !== undefined} className={choice(notes[p] !== undefined)}
            onClick={() => setNotes((n) => { const next = { ...n }; if (next[p] === undefined) next[p] = ""; else delete next[p]; return next; })}>
            {TITLE[p]}
          </button>
        ))}
      </div>
      {picked.map((p) => (
        <div key={p} className="grid gap-1.5">
          <div className="flex flex-wrap justify-center gap-1.5">
            {REASONS[p].map((r) => (
              <button key={r} type="button" aria-pressed={notes[p] === r} className={choice(notes[p] === r)} onClick={() => setNotes((n) => ({ ...n, [p]: r }))}>{r}{timesOf(p, r) > 1 ? ` (done ${timesOf(p, r) - 1})` : ""}</button>
            ))}
          </div>
          <input value={notes[p]} onChange={(e) => setNotes((n) => ({ ...n, [p]: e.target.value.slice(0, 300) }))} placeholder="What is wrong? The driver sees this"
            aria-label={`What is wrong with the ${TITLE[p].toLowerCase()}`} className="w-full rounded-lg border border-line px-3 py-2 text-[13px]" />
        </div>
      ))}
      <div className="flex flex-wrap items-center justify-center gap-2">
        {canRetake && !warnOnly && <Button icon="refresh-cw" loading={busy === "retake"} disabled={!ready || !!busy} onClick={() => void send("retake", true)}>Retake &amp; start again (no penalty)</Button>}
        {(ruleOn || !canRetake) && (
          <Button variant="danger" loading={busy === "wrong"} disabled={!ready || !!busy} onClick={() => void send("wrong", false)}>
            {!ruleOn ? "Mark wrong" : !warnOnly ? "Wrong + penalty" : ready ? `Give warning ${Math.max(...times)} of ${warnings}` : "Give warning"}
          </Button>
        )}
        <Button variant="ghost" disabled={!!busy} onClick={() => setAsking(false)}>Cancel</Button>
      </div>
      <p className="text-[12px] text-muted">
        {!canRetake && "The customer's OTP is entered or the trip has started, so the driver cannot take the photos again. "}
        {!ruleOn && "The penalty rule is off."}
      </p>
    </div>
  );
}
