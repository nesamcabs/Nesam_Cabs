import { useEffect, useMemo, useState, type FormEvent } from "react";
import { useCan, useCanDo } from "../AccessContext";
import { Notice, inputCls } from "../FormKit";
import InfoTip, { type InfoContent } from "../ui/InfoTip";
import { PRIORITY_HELP } from "../../domain/helpContent";
import { Badge, Button, DataTable, EmptyState, Icon } from "../ui";
import { subscribeToCollection, subscribeToDocument } from "../../services/adminFirestoreService";
import { ActionError } from "../../services/callables";
import { refDateTime } from "../../domain/officeStage";
import {
  PRIORITY_SERVICES, PRIORITY_SERVICE_LABEL, prioritySettingsOf, previewRanking, reliabilityRateText, savePrioritySettings, type PrioritySettings, type RankingPreview,
} from "../../services/priorityService";

/**
 * Service & Fare Settings → Driver priority. Which services use Priority Dispatch (Fixed payout, Drivers only or All eligible partners), the
 * first group and its time, the score weights, look-back periods and targets. Saved with savePriorityDispatchSettings (validated,
 * versioned, the reason kept in the history and the audit log). Preview Ranking shows who would get a booking first; it never
 * publishes anything.
 */
type Form = Record<string, string> & { reason: string };
const SERVICE_KEYS = PRIORITY_SERVICES;

function formOf(s: PrioritySettings): Form {
  const f: Form = {
    groupSize: String(s.groupSize), firstStageSeconds: String(s.firstStageSeconds),
    wTrips: String(s.weights.trips), wHours: String(s.weights.hours), wRating: String(s.weights.rating),
    lbTrips: String(s.lookbackDays.trips), lbHours: String(s.lookbackDays.hours), lbRating: String(s.lookbackDays.rating),
    tripTarget: String(s.tripTarget), hoursTarget: String(s.hoursTarget), dailyCapHours: String(s.dailyCapHours),
    onlineWithinMinutes: String(s.onlineWithinMinutes), staleSeconds: String(s.staleSeconds), reason: "",
  };
  for (const k of SERVICE_KEYS) { f[`${k}On`] = s.services[k].enabled ? "on" : "off"; f[`${k}Km`] = String(s.services[k].radiusKm); }
  return f;
}
const num = (v: string) => Number(v.trim());
function settingsOf(f: Form): Omit<PrioritySettings, "version"> {
  return {
    services: Object.fromEntries(SERVICE_KEYS.map((k) => [k, { enabled: f[`${k}On`] === "on", radiusKm: num(f[`${k}Km`]) }])) as PrioritySettings["services"],
    groupSize: num(f.groupSize), firstStageSeconds: num(f.firstStageSeconds),
    weights: { trips: num(f.wTrips), hours: num(f.wHours), rating: num(f.wRating) },
    lookbackDays: { trips: num(f.lbTrips), hours: num(f.lbHours), rating: num(f.lbRating) },
    tripTarget: num(f.tripTarget), hoursTarget: num(f.hoursTarget), dailyCapHours: num(f.dailyCapHours),
    ratingPrior: { mean: 4.5, weight: 5 }, onlineWithinMinutes: num(f.onlineWithinMinutes), staleSeconds: num(f.staleSeconds),
  };
}
const weightTotal = (f: Form) => Math.round((num(f.wTrips) + num(f.wHours) + num(f.wRating)) * 100) / 100;
const msg = (e: unknown, fallback: string) => (e instanceof ActionError || e instanceof Error ? e.message || fallback : fallback);

function NumberField({ label, value, onChange, unit, info, current, disabled }: { label: string; value: string; onChange: (v: string) => void; unit?: string; info?: InfoContent; current?: string | number; disabled?: boolean }) {
  const field = (
    <label className="ds-field">
      <span>{label}{unit ? ` · ${unit}` : ""}</span>
      <input className={inputCls} inputMode="decimal" value={value} disabled={disabled} onChange={(e) => onChange(e.target.value.replace(/[^\d.]/g, "").slice(0, 7))} />
    </label>
  );
  return info ? <div className="inf-field"><InfoTip {...info} current={current === undefined ? undefined : String(current)} />{field}</div> : field;
}

interface HistoryRow { id: string; version: number; reason: string; byName: string; at?: unknown; previous?: Partial<PrioritySettings>; next?: Partial<PrioritySettings> }

export default function PriorityDispatchSettings() {
  const canEdit = useCan("pricing") && useCanDo("Settings", "edit");
  const canPreview = useCan("operations");
  const [saved, setSaved] = useState<PrioritySettings | null>(null);
  const [form, setForm] = useState<Form | null>(null);
  const [history, setHistory] = useState<HistoryRow[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const [booking, setBooking] = useState("");
  const [previewAudience, setPreviewAudience] = useState<"all" | "drivers">("all");
  const [preview, setPreview] = useState<RankingPreview | null>(null);
  const [previewBusy, setPreviewBusy] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);
  // "Try again" subscribes to the settings afresh.
  const [attempt, setAttempt] = useState(0);

  useEffect(() => subscribeToDocument<Record<string, unknown>>("dispatch_config/priority", (d) => {
    const s = prioritySettingsOf(d);
    setSaved(s);
    setForm((cur) => (cur && cur.reason ? cur : formOf(s)));
  }, (m) => setError(m)), [attempt]);
  useEffect(() => subscribeToCollection<HistoryRow>("dispatch_config_history", (rows) => setHistory([...rows].sort((a, b) => (b.version ?? 0) - (a.version ?? 0)).slice(0, 20)), () => setHistory([])), []);

  const set = (k: string) => (v: string) => setForm((f) => (f ? { ...f, [k]: v } : f));
  const total = form ? weightTotal(form) : 100;
  const dirty = useMemo(() => !!form && !!saved && JSON.stringify(settingsOf(form)) !== JSON.stringify(settingsOf(formOf(saved))), [form, saved]);

  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (!form || !saved) return;
    if (Math.abs(total - 100) > 1e-6) return setError(`The three weights must add up to 100 (now ${total}).`);
    if (form.reason.trim().length < 5) return setError("Write the reason for this change (at least 5 characters). It is kept in the history.");
    setBusy(true); setError(null); setOk(null);
    try {
      const r = await savePrioritySettings(settingsOf(form), form.reason.trim(), saved.version);
      setForm((f) => (f ? { ...f, reason: "" } : f));
      setOk(`Saved as version ${r.version}. It applies to duties published from now on; a duty being dispatched keeps the settings it started with.`);
    } catch (err) {
      setError(msg(err, "The settings were not saved."));
    } finally {
      setBusy(false);
    }
  };

  const runPreview = async () => {
    if (!booking.trim() || !form) return;
    setPreviewBusy(true); setPreviewError(null);
    try {
      setPreview(await previewRanking(booking.trim(), dirty && Math.abs(total - 100) < 1e-6 ? settingsOf(form) : undefined, previewAudience));
    } catch (err) {
      setPreviewError(msg(err, "The ranking could not be worked out."));
      setPreview(null);
    } finally {
      setPreviewBusy(false);
    }
  };

  if (!form || !saved) {
    if (!error) return <div className="ds-panel ds-panel-pad text-[13px] text-muted">Loading driver priority settings…</div>;
    return (
      <div className="ds-panel ds-panel-pad grid gap-3">
        <h2 className="text-[17px] font-bold text-ink" style={{ fontFamily: "var(--font-display)" }}>Driver priority settings could not be loaded</h2>
        <Notice tone="error">{error}</Notice>
        {/permission/i.test(error) && <p className="text-[13px] text-body max-w-[720px]">
          If your other settings pages open normally, your account is probably not the cause. This page needs the Driver priority
          access rules (<code>firestore.rules</code>) and server functions of this version. Until they are deployed to this
          Firebase project, the database refuses the read even for a Master Admin. Ask whoever deploys the system to confirm.
        </p>}
        <div><Button icon="refresh-cw" onClick={() => { setError(null); setAttempt((n) => n + 1); }}>Try again</Button></div>
      </div>
    );
  }
  const off = !canEdit || busy;

  return (
    <div className="grid gap-5">
      <section className="ds-panel ds-panel-pad">
        <div className="flex flex-wrap items-start justify-between gap-3 mb-3">
          <div>
            <h2 className="text-[17px] font-bold text-ink" style={{ fontFamily: "var(--font-display)" }}>Driver priority</h2>
            <p className="text-[12px] text-muted mt-1 max-w-[720px]">
              For a <strong>Drivers only</strong> or <strong>All eligible partners</strong> duty published at a fixed payout: the top {form.groupSize || "N"} eligible partners get it together for {form.firstStageSeconds || "—"} seconds
              and any of them may accept (first valid accept wins). Drivers are ranked by the priority score below; on an All-partners duty Nesam partners are ranked by Nesam Partner Reliability, and the group takes the best Nesam partner, the best fleet driver and the best Nesam driver first (a place nobody on that side can fill goes to the next best eligible partner). If nobody takes it, or all of them decline, every other eligible partner gets it at the same moment. With a service switched off, the duty opens to everyone eligible at once.
            </p>
          </div>
          <Badge tone={saved.version ? "blue" : "neutral"}>{saved.version ? `Version ${saved.version}${saved.updatedByName ? ` · ${saved.updatedByName}` : ""}` : "Not saved yet"}</Badge>
        </div>
        <form onSubmit={save} noValidate className="grid gap-5">
          {error && <Notice tone="error">{error}</Notice>}
          {ok && <Notice tone="ok">{ok}</Notice>}
          <div>
            <h3 className="text-[13px] font-bold text-ink mb-2">Services</h3>
            <div className="grid gap-3 md:grid-cols-3">
              {SERVICE_KEYS.map((k) => (
                <div key={k} className="rounded-xl border border-line p-3 grid gap-2">
                  <label className="ds-check"><input type="checkbox" disabled={off} checked={form[`${k}On`] === "on"} onChange={(e) => set(`${k}On`)(e.target.checked ? "on" : "off")} /><strong>{PRIORITY_SERVICE_LABEL[k]}</strong></label>
                  <NumberField label="Service area" unit="km from pickup" info={PRIORITY_HELP.radius} current={saved.services[k].radiusKm} value={form[`${k}Km`]} onChange={set(`${k}Km`)} disabled={off} />
                </div>
              ))}
            </div>
          </div>
          <div className="ds-form-grid">
            <NumberField label="First group size" unit="partners" info={PRIORITY_HELP.groupSize} current={saved.groupSize} value={form.groupSize} onChange={set("groupSize")} disabled={off} />
            <NumberField label="First stage time" unit="seconds" info={PRIORITY_HELP.firstStageSeconds} current={saved.firstStageSeconds} value={form.firstStageSeconds} onChange={set("firstStageSeconds")} disabled={off} />
            <NumberField label="Online-now window" unit="minutes" info={PRIORITY_HELP.onlineWithinMinutes} current={saved.onlineWithinMinutes} value={form.onlineWithinMinutes} onChange={set("onlineWithinMinutes")} disabled={off} />
            <NumberField label="Stale session after" unit="seconds" info={PRIORITY_HELP.staleSeconds} current={saved.staleSeconds} value={form.staleSeconds} onChange={set("staleSeconds")} disabled={off} />
          </div>
          <div>
            <h3 className="text-[13px] font-bold text-ink mb-2">Score weights <span className={Math.abs(total - 100) > 1e-6 ? "text-bad" : "text-muted"}>· total {total} / 100</span><InfoTip {...PRIORITY_HELP.weights} current={`${saved.weights.trips} · ${saved.weights.hours} · ${saved.weights.rating}`} /></h3>
            <div className="ds-form-grid">
              <NumberField label="Regular trips" unit="points" value={form.wTrips} onChange={set("wTrips")} disabled={off} />
              <NumberField label="Active Duty Hours" unit="points" value={form.wHours} onChange={set("wHours")} disabled={off} />
              <NumberField label="Customer star rating" unit="points" value={form.wRating} onChange={set("wRating")} disabled={off} />
            </div>
          </div>
          <div className="ds-form-grid">
            <NumberField label="Trips lookback" unit="days" info={PRIORITY_HELP.lbTrips} current={saved.lookbackDays.trips} value={form.lbTrips} onChange={set("lbTrips")} disabled={off} />
            <NumberField label="Trip target" unit="trips" info={PRIORITY_HELP.tripTarget} current={saved.tripTarget} value={form.tripTarget} onChange={set("tripTarget")} disabled={off} />
            <NumberField label="Duty hours lookback" unit="days" info={PRIORITY_HELP.lbHours} current={saved.lookbackDays.hours} value={form.lbHours} onChange={set("lbHours")} disabled={off} />
            <NumberField label="Hours target" unit="hours" info={PRIORITY_HELP.hoursTarget} current={saved.hoursTarget} value={form.hoursTarget} onChange={set("hoursTarget")} disabled={off} />
            <NumberField label="Daily scoring cap" unit="hours" info={PRIORITY_HELP.dailyCapHours} current={saved.dailyCapHours} value={form.dailyCapHours} onChange={set("dailyCapHours")} disabled={off} />
            <NumberField label="Ratings lookback" unit="days" info={PRIORITY_HELP.lbRating} current={saved.lookbackDays.rating} value={form.lbRating} onChange={set("lbRating")} disabled={off} />
          </div>
          <p className="ds-note">
            Score = trips × min(trips ÷ target, 1) + hours × min(eligible hours ÷ target, 1) + rating × adjusted ÷ 5, with adjusted = (rating sum + 5 × 4.5) ÷ (reviews + 5), so one first review cannot move a driver to the top.
            Equal scores: the driver whose last priority offer was longest ago goes first, then the driver ID.
          </p>
          <p className="text-[12px] text-muted">Nesam Drivers and fleet drivers are ranked together. A fleet driver needs their own Nesam partner's approved vehicle, and an approved Nesam partner with verified documents. A Drivers-only duty is never shown in the Nesam partner panel. For an immediate Local or Rental duty a driver must also be online on a running Local Duty with a suitable vehicle, covering the pickup.</p>
          <label className="ds-field">
            <span>Reason for this change</span>
            <input className={inputCls} maxLength={300} disabled={off} value={form.reason} onChange={(e) => set("reason")(e.target.value)} placeholder="e.g. Start priority for local rides" />
          </label>
          {canEdit ? (
            <div className="flex flex-wrap gap-2">
              <Button variant="primary" icon="check" type="submit" loading={busy} disabled={!dirty}>Save settings</Button>
              <Button variant="ghost" icon="rotate-ccw" disabled={busy || !dirty} onClick={() => { setForm(formOf(saved)); setError(null); }}>Discard changes</Button>
            </div>
          ) : <p className="text-[12px] text-muted">Changing these needs pricing access with Settings · edit.</p>}
        </form>
      </section>

      <section className="ds-panel ds-panel-pad">
        <h3 className="text-[15px] font-bold text-ink mb-1">Preview ranking</h3>
        <p className="text-[12px] text-muted mb-3">Who would get a booking first, with each partner's score and why others are not eligible. {dirty ? "Uses the unsaved values above." : "Uses the saved settings."} Nothing is published or sent.</p>
        <div className="flex flex-wrap gap-2 mb-3">
          <select className="ds-select" style={{ maxWidth: 220 }} aria-label="Publish to" value={previewAudience} onChange={(e) => { setPreviewAudience(e.target.value === "drivers" ? "drivers" : "all"); setPreview(null); }}>
            <option value="all">All eligible partners</option>
            <option value="drivers">Drivers only</option>
          </select>
          <input className={inputCls} style={{ maxWidth: 280 }} placeholder="Booking code or ID" value={booking} onChange={(e) => setBooking(e.target.value)} />
          <Button icon="search" loading={previewBusy} disabled={!canPreview || !booking.trim()} onClick={runPreview}>Preview ranking</Button>
        </div>
        {!canPreview && <p className="text-[12px] text-muted">Preview needs operations access.</p>}
        {previewError && <Notice tone="error">{previewError}</Notice>}
        {preview && (
          <>
            <p className="text-[12px] text-body mb-2">
              <strong>{preview.bookingCode}</strong> · {preview.serviceLabel} · priority {preview.enabled ? "on" : "off"} · first group {preview.group.length} of {preview.eligible.length} eligible · {preview.firstStageSeconds} s
              {preview.requireOnline ? " · pickup soon: drivers must be online" : ""}
            </p>
            {preview.eligible.length === 0 ? <EmptyState title="No eligible partner" hint="See the reasons below." /> : (
              <DataTable label="Priority ranking" minWidth={860} hideTools>
                <thead><tr><th>#</th><th>PARTNER</th><th>TRIPS</th><th>ACTIVE DUTY HOURS</th><th>RATING</th><th className="ds-num">SCORE / 100</th></tr></thead>
                <tbody>{preview.eligible.map((r) => (r.kind === "vendor" ? (
                  <tr key={r.driverId} data-tone={preview.group.includes(r.driverId) ? "green" : undefined} className="ds-row-stripe">
                    <td>{r.rank}{preview.group.includes(r.driverId) && <Badge tone="green">First group</Badge>}</td>
                    <td><strong>{r.name}</strong><small>Nesam Partner</small></td>
                    <td colSpan={3}>Duty Completion {reliabilityRateText(r.reliability?.completion.rate ?? null)} ({r.reliability?.completion.total ?? 0} records) · On-time assignment {reliabilityRateText(r.reliability?.onTime.rate ?? null)} ({r.reliability?.onTime.total ?? 0} records)<small>A rate without enough records ranks at the starting score (Rules &amp; Limits)</small></td>
                    <td className="ds-num"><strong>{r.display}</strong></td>
                  </tr>
                ) : (
                  <tr key={r.driverId} data-tone={preview.group.includes(r.driverId) ? "green" : undefined} className="ds-row-stripe">
                    <td>{r.rank}{preview.group.includes(r.driverId) && <Badge tone="green">First group</Badge>}</td>
                    <td><strong>{r.name}</strong><small>{r.vehicleNumber}{r.vendorId ? " · fleet driver" : ""}{r.online ? " · online" : ""}{r.awayKm !== null ? ` · ${r.awayKm} km away` : ""}</small></td>
                    <td>{r.trips}<small>{r.tripPoints.toFixed(2)} pts</small></td>
                    <td>{r.hours.toFixed(1)} h<small>{r.hourPoints.toFixed(2)} pts</small></td>
                    <td>{r.ratingAverage === null ? "No ratings yet" : `${r.ratingAverage.toFixed(2)}★ × ${r.ratingCount}`}<small>{r.ratingPoints.toFixed(3)} pts (score uses {r.ratingAdjusted.toFixed(3)})</small></td>
                    <td className="ds-num"><strong>{r.display}</strong></td>
                  </tr>
                )))}</tbody>
              </DataTable>
            )}
            {preview.excluded.length > 0 && (
              <details className="ds-disclosure mt-3"><summary>Not eligible · {preview.excluded.length}</summary>
                <ul className="ds-activity">{preview.excluded.map((x) => <li key={x.driverId}><strong>{x.name}</strong><span>{x.reason}</span></li>)}</ul>
              </details>
            )}
          </>
        )}
      </section>

      <section className="ds-panel ds-panel-pad">
        <h3 className="text-[15px] font-bold text-ink mb-2"><Icon name="history" size={15} /> Change history</h3>
        {history.length === 0 ? <p className="text-[12px] text-muted">No change saved yet.</p> : (
          <DataTable label="Driver priority change history" minWidth={720} hideTools>
            <thead><tr><th>VERSION</th><th>WHEN · IST</th><th>BY</th><th>REASON</th><th>WHAT CHANGED</th></tr></thead>
            <tbody>{history.map((h) => (
              <tr key={h.id}><td>{h.version}</td><td>{refDateTime(h.at as never) || "—"}</td><td>{h.byName}</td><td>{h.reason}</td><td><small>{changeText(h.previous, h.next)}</small></td></tr>
            ))}</tbody>
          </DataTable>
        )}
      </section>
    </div>
  );
}

function changeText(prev?: Partial<PrioritySettings>, next?: Partial<PrioritySettings>): string {
  if (!prev || !next) return "";
  const out: string[] = [];
  const flat = (o: unknown, p = ""): Record<string, unknown> => Object.entries((o ?? {}) as Record<string, unknown>).reduce((acc, [k, v]) => (v && typeof v === "object" && !Array.isArray(v) ? { ...acc, ...flat(v, `${p}${k}.`) } : { ...acc, [`${p}${k}`]: v }), {} as Record<string, unknown>);
  const a = flat(prev), b = flat(next);
  for (const k of Object.keys(b)) if (k !== "version" && JSON.stringify(a[k]) !== JSON.stringify(b[k])) out.push(`${k}: ${String(a[k] ?? "—")} → ${String(b[k])}`);
  return out.slice(0, 8).join(" · ") || "No value changed";
}
