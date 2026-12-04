// Trip photo check: the office looks at each trip's selfie and vehicle photo beside the pictures given at
// registration, and marks them correct or wrong (functions/src/photoReview.ts). Nothing is read automatically.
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
import PhotoMismatchCase, { type MismatchCase } from "../components/PhotoMismatchCase";
import { formatName } from "../domain/names";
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

const REASONS: Record<Part, string[]> = {
  selfie: ["Face does not match this driver", "Face is not clear", "Photo of a screen or another photo"],
  vehicle: ["Not the assigned vehicle", "Number plate is not readable", "Photo of a screen or another photo"],
};

const url = (v: unknown): string => (typeof v === "string" && v.startsWith("https://") ? v : "");
const bag = (v: unknown): Record<string, unknown> => (v && typeof v === "object" ? (v as Record<string, unknown>) : {});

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

export default function TripPhotoReview({ onOpenBooking }: { onOpenBooking: (id: string) => void }) {
  const data = useOfficeData();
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

  const mark = async (c: Check, part: Part, verdict: Verdict, note: string) => {
    try {
      const r = await callFunction<object, { retake: boolean; penaltyCase?: boolean }>("reviewTripPhotos", { bookingId: c.id, sessionId: c.sessionId, part, verdict, note });
      const next = r.penaltyCase ? " Now call and decide the penalty on the “Call & penalty” tab." : "";
      show(verdict === "ok" ? "Marked correct." : (r.retake ? "Marked wrong. The driver must take the photos again before starting." : "Marked wrong. The trip has already started.") + next);
      return true;
    } catch (e) {
      show(e instanceof Error ? e.message : "The check was not saved.", "error");
      return false;
    }
  };

  return (
    <div className="ds-page-body">
      <Toast toast={toast} />
      <PageHeader title="Trip Photo Check" />
      <Tabs<View>
        label="Photo checks"
        tabs={[{ id: "pending", label: `To check (${count("pending")})` }, { id: "wrong", label: `Wrong (${count("wrong")})` }, { id: "penalty", label: `Call & penalty (${cases.length})` }, { id: "checked", label: `Correct (${count("checked")})` }]}
        value={view}
        onChange={setView}
      />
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
        : !shown.length ? <EmptyState icon="file-check-2" title={view === "pending" ? "No photos to check" : "Nothing here"} hint="Trip photos appear here as drivers submit them." />
        : (
          <div className="grid gap-4">
            {shown.map((c) => {
              const b = bookingById.get(c.id);
              const driver = data.driverById.get(c.driverId) as unknown as Record<string, unknown> | undefined;
              const vehicle = c.vehicleId ? (data.vehicleById.get(c.vehicleId) as unknown as Record<string, unknown> | undefined) : undefined;
              const marks = view === "wrong" ? c.review : marksOf(c);
              const waiting = c.status !== "Submitted";
              return (
                <section key={`${c.id}-${c.sessionId}`} className="ds-panel ds-panel-pad grid gap-3">
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                    <button type="button" className="ds-link font-bold" onClick={() => onOpenBooking(c.id)}>{b?.bookingId || c.id}</button>
                    <span className="text-[13px] font-semibold text-ink">{formatName(String(driver?.name ?? "")) || "Driver"}</span>
                    <span className="text-[13px] font-bold text-ink">{c.vehicleNumber || "No vehicle number"}</span>
                    <span className="text-[12px] text-muted">{c.submittedAt ? formatDateTime12(toDate(c.submittedAt as never)) : ""}{c.odometerReading ? ` · ${c.odometerReading.toLocaleString("en-IN")} km` : ""}</span>
                    {c.riskLevel && c.riskLevel !== "low" && <Badge tone="amber">System flag: {c.riskLevel}</Badge>}
                    {waiting && <Badge tone="red">Waiting for new photos</Badge>}
                  </div>
                  <div className="grid gap-4 md:grid-cols-2">
                    {partsOf(c).map((part) => (
                      <PartCheck
                        key={part}
                        part={part}
                        path={(part === "selfie" ? c.driverSelfiePhoto : c.vehicleFrontPhoto)!}
                        reference={part === "selfie" ? url(driver?.photoUrl) : url(vehicle?.photoUrl) || url(bag(driver?.vehicleInfo).frontPhotoUrl)}
                        shot={part === "selfie" ? c.photos?.selfie : c.photos?.front}
                        mark={marks?.[part]}
                        canMark={mayEdit && !waiting}
                        onMark={(verdict, note) => mark(c, part, verdict, note)}
                      />
                    ))}
                  </div>
                </section>
              );
            })}
          </div>
        )}
    </div>
  );
}

function PartCheck({ part, path, reference, shot, mark, canMark, onMark }: {
  part: Part; path: string; reference: string; shot?: Shot; mark?: Mark; canMark: boolean;
  onMark: (verdict: Verdict, note: string) => Promise<boolean>;
}) {
  const [asking, setAsking] = useState(false);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const title = part === "selfie" ? "Driver selfie" : "Vehicle";
  const flags = (shot?.signals ?? []).filter((s) => s.weight >= 15);
  const earlier = part === "selfie" && shot?.path !== path;

  const save = async (verdict: Verdict, reason: string) => {
    setBusy(true);
    if (await onMark(verdict, reason)) { setAsking(false); setNote(""); }
    setBusy(false);
  };

  return (
    <div className="rounded-xl border border-line p-3 grid gap-2 content-start">
      <div className="flex items-center justify-between gap-2">
        <strong className="text-[13px] text-ink">{title}</strong>
        {mark && <Badge tone={mark.verdict === "ok" ? "green" : "red"}>{mark.verdict === "ok" ? "Correct" : "Wrong"}</Badge>}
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
      {mark && <p className="text-[12px] text-muted">{mark.note ? `${mark.note} · ` : ""}{displayName(mark.byName)}</p>}
      {canMark && !asking && (
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="primary" icon="check" loading={busy} disabled={mark?.verdict === "ok"} onClick={() => void save("ok", "")}>Correct</Button>
          <Button size="sm" icon="circle-x" disabled={busy || mark?.verdict === "wrong"} onClick={() => setAsking(true)}>Wrong</Button>
        </div>
      )}
      {canMark && asking && (
        <div className="grid gap-2">
          <div className="flex flex-wrap gap-1.5">
            {REASONS[part].map((r) => (
              <button key={r} type="button" aria-pressed={note === r} onClick={() => setNote(r)} className={`px-2 py-1 rounded-md border text-[12px] ${note === r ? "border-brand text-brand font-semibold" : "border-line text-body"}`}>{r}</button>
            ))}
          </div>
          <input value={note} onChange={(e) => setNote(e.target.value.slice(0, 300))} placeholder="What is wrong? The driver sees this" aria-label={`What is wrong with the ${title.toLowerCase()}`} className="w-full rounded-lg border border-line px-3 py-2 text-[13px]" />
          <div className="flex gap-2">
            <Button size="sm" variant="danger" loading={busy} disabled={!note.trim()} onClick={() => void save("wrong", note.trim())}>Mark wrong</Button>
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => setAsking(false)}>Cancel</Button>
          </div>
        </div>
      )}
    </div>
  );
}
