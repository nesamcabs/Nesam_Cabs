import { DriverLink, VehicleLink } from "../peek/BookingLink";
import { useEffect, useId, useMemo, useState, type FormEvent } from "react";
import { useCan, useCanDo } from "../AccessContext";
import { Notice, inputCls } from "../FormKit";
import InfoTip, { type InfoContent } from "../ui/InfoTip";
import { PRIORITY_HELP } from "../../domain/helpContent";
import { Badge, Button, DataTable, EmptyState, Icon } from "../ui";
import type { IconName } from "../ui/Icon";
import { subscribeToCollection, subscribeToDocument } from "../../services/adminFirestoreService";
import { ActionError } from "../../services/callables";
import { refDateTime } from "../../domain/officeStage";
import {
  PRIORITY_SERVICES, PRIORITY_SERVICE_LABEL, prioritySettingsOf, previewRanking, reliabilityRateText, savePrioritySettings, type PriorityService, type PrioritySettings, type RankingPreview,
} from "../../services/priorityService";
import "../../styles/driverPriority.css";
import { displayName } from "../../utils/displayFormat";
import { BookingCode } from "../peek/BookingCode";

/**
 * Service & Fare Settings → Driver priority. Which services use Priority Dispatch (Fixed payout, Drivers only or All eligible partners), the
 * first group and its time, the score weights, look-back periods and targets. Saved with savePriorityDispatchSettings (validated,
 * versioned, the reason kept in the history and the audit log). Preview Ranking shows who would get a booking first; it never
 * publishes anything. The explanations sit behind the ⓘ icons (domain/helpContent PRIORITY_HELP).
 */
type Form = Record<string, string> & { reason: string };
const SERVICE_KEYS = PRIORITY_SERVICES;
const SERVICE_ICON: Record<PriorityService, IconName> = { local: "map-pin", airport: "plane", outstation: "route" };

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

/** A small number box: name and ⓘ on top, the unit inside the box. */
function NumberField({ label, name, value, onChange, unit, info, current, disabled }: { label: string; /** Longer name for screen readers. */ name?: string; value: string; onChange: (v: string) => void; unit?: string; info?: InfoContent; current?: string | number; disabled?: boolean }) {
  const id = useId();
  return (
    <div className="dp-field">
      <div className="dp-field__name">
        <label htmlFor={id}>{label}</label>
        {info && <InfoTip {...info} current={current === undefined ? undefined : String(current)} />}
      </div>
      <div className="dp-field__box">
        <input id={id} aria-label={name} inputMode="decimal" value={value} disabled={disabled} onChange={(e) => onChange(e.target.value.replace(/[^\d.]/g, "").slice(0, 7))} />
        {unit && <span>{unit}</span>}
      </div>
    </div>
  );
}

function CardHead({ icon, title, info, current, children }: { icon: IconName; title: string; info?: InfoContent; current?: string; children?: React.ReactNode }) {
  return (
    <header className="dp-head">
      <span className="dp-head__icon" aria-hidden="true"><Icon name={icon} size={16} /></span>
      <h3>{title}</h3>
      {info && <InfoTip {...info} current={current} />}
      {children && <div className="dp-head__end">{children}</div>}
    </header>
  );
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
  const totalOk = Math.abs(total - 100) <= 1e-6;
  const groupOff = form.groupSize.trim() !== "" && num(form.groupSize) === 0;
  const anyOn = SERVICE_KEYS.some((k) => form[`${k}On`] === "on");
  const share = (v: string) => ({ flexGrow: Math.max(0, num(v) || 0) });

  return (
    <div className="dp">
      <section className="dp-card dp-hero">
        <div className="dp-hero__top">
          <h2>Driver priority</h2>
          <InfoTip {...PRIORITY_HELP.page} />
          <span className="dp-version">{saved.version ? `Version ${saved.version}${saved.updatedByName ? ` · ${saved.updatedByName}` : ""}` : "Not saved yet"}</span>
        </div>
        {/* How a duty travels, with the values typed below. */}
        <ol className="dp-flow">
          <li>
            <span className="dp-flow__dot"><Icon name="send" size={18} /></span>
            <b>Duty published</b>
            <small>Fixed payout</small>
          </li>
          {!groupOff && (
            <li className="is-main">
              <span className="dp-flow__dot"><strong>{form.groupSize || "—"}</strong></span>
              <b>First group</b>
              <small><em>{form.firstStageSeconds || "—"}</em> <span>seconds to accept</span></small>
            </li>
          )}
          <li>
            <span className="dp-flow__dot"><Icon name="users" size={18} /></span>
            <b>{groupOff ? "Everyone at once" : "Everyone else"}</b>
            <small>{groupOff ? "No first group" : "If nobody accepts"}</small>
          </li>
        </ol>
        {!anyOn && <p className="dp-alloff"><Icon name="info" size={14} /> <span>All services are off: duties open to everyone at once</span></p>}
      </section>

      <form onSubmit={save} noValidate className="dp-form">
        <section className="dp-card">
          <CardHead icon="car" title="Services" info={PRIORITY_HELP.services} />
          <div className="dp-services">
            {SERVICE_KEYS.map((k) => {
              const on = form[`${k}On`] === "on";
              return (
                <div key={k} className={`dp-service ${on ? "is-on" : ""}`}>
                  <label className="dp-switch">
                    <span className="dp-service__icon" aria-hidden="true"><Icon name={SERVICE_ICON[k]} size={17} /></span>
                    <strong>{PRIORITY_SERVICE_LABEL[k]}</strong>
                    <input type="checkbox" role="switch" disabled={off} checked={on} onChange={(e) => set(`${k}On`)(e.target.checked ? "on" : "off")} />
                    <i aria-hidden="true" />
                  </label>
                  <NumberField label="Service area" name={`${PRIORITY_SERVICE_LABEL[k]} service area, km from pickup`} unit="km" info={PRIORITY_HELP.radius} current={saved.services[k].radiusKm} value={form[`${k}Km`]} onChange={set(`${k}Km`)} disabled={off} />
                </div>
              );
            })}
          </div>
        </section>

        <section className="dp-card">
          <CardHead icon="clock" title="Timing" />
          <div className="dp-row">
            <NumberField label="First group size" unit="partners" info={PRIORITY_HELP.groupSize} current={saved.groupSize} value={form.groupSize} onChange={set("groupSize")} disabled={off} />
            <NumberField label="First stage time" unit="sec" info={PRIORITY_HELP.firstStageSeconds} current={saved.firstStageSeconds} value={form.firstStageSeconds} onChange={set("firstStageSeconds")} disabled={off} />
            <NumberField label="Online-now window" unit="min" info={PRIORITY_HELP.onlineWithinMinutes} current={saved.onlineWithinMinutes} value={form.onlineWithinMinutes} onChange={set("onlineWithinMinutes")} disabled={off} />
            <NumberField label="Stale session after" unit="sec" info={PRIORITY_HELP.staleSeconds} current={saved.staleSeconds} value={form.staleSeconds} onChange={set("staleSeconds")} disabled={off} />
          </div>
        </section>

        <section className="dp-card">
          <CardHead icon="star" title="Score out of 100" info={PRIORITY_HELP.weights} current={`${saved.weights.trips} · ${saved.weights.hours} · ${saved.weights.rating}`}>
            <span className={`dp-total ${totalOk ? "" : "is-bad"}`}>{total} / 100</span>
          </CardHead>
          <div className={`dp-share ${totalOk ? "" : "is-bad"}`} aria-hidden="true">
            <span style={share(form.wTrips)} />
            <span style={share(form.wHours)} />
            <span style={share(form.wRating)} />
          </div>
          <div className="dp-factors">
            <div className="dp-factor">
              <h4>Regular trips</h4>
              <NumberField label="Weight" name="Regular trips weight" unit="points" value={form.wTrips} onChange={set("wTrips")} disabled={off} />
              <NumberField label="Look back" name="Trips lookback" unit="days" info={PRIORITY_HELP.lbTrips} current={saved.lookbackDays.trips} value={form.lbTrips} onChange={set("lbTrips")} disabled={off} />
              <NumberField label="Trip target" unit="trips" info={PRIORITY_HELP.tripTarget} current={saved.tripTarget} value={form.tripTarget} onChange={set("tripTarget")} disabled={off} />
            </div>
            <div className="dp-factor">
              <h4>Active duty hours</h4>
              <NumberField label="Weight" name="Active Duty Hours weight" unit="points" value={form.wHours} onChange={set("wHours")} disabled={off} />
              <NumberField label="Look back" name="Duty hours lookback" unit="days" info={PRIORITY_HELP.lbHours} current={saved.lookbackDays.hours} value={form.lbHours} onChange={set("lbHours")} disabled={off} />
              <NumberField label="Hours target" unit="hours" info={PRIORITY_HELP.hoursTarget} current={saved.hoursTarget} value={form.hoursTarget} onChange={set("hoursTarget")} disabled={off} />
              <NumberField label="Daily scoring cap" unit="hours" info={PRIORITY_HELP.dailyCapHours} current={saved.dailyCapHours} value={form.dailyCapHours} onChange={set("dailyCapHours")} disabled={off} />
            </div>
            <div className="dp-factor">
              <h4>Customer star rating</h4>
              <NumberField label="Weight" name="Customer star rating weight" unit="points" value={form.wRating} onChange={set("wRating")} disabled={off} />
              <NumberField label="Look back" name="Ratings lookback" unit="days" info={PRIORITY_HELP.lbRating} current={saved.lookbackDays.rating} value={form.lbRating} onChange={set("lbRating")} disabled={off} />
            </div>
          </div>
        </section>

        <section className="dp-card dp-save">
          {error && <Notice tone="error">{error}</Notice>}
          {ok && <Notice tone="ok">{ok}</Notice>}
          <div className="dp-save__row">
            <input className={inputCls} aria-label="Reason for this change" maxLength={300} disabled={off} value={form.reason} onChange={(e) => set("reason")(e.target.value)} placeholder="Reason for this change" />
            {canEdit && (
              <>
                <Button variant="primary" icon="check" type="submit" loading={busy} disabled={!dirty}>Save settings</Button>
                <Button variant="ghost" icon="rotate-ccw" disabled={busy || !dirty} onClick={() => { setForm(formOf(saved)); setError(null); }}>Discard changes</Button>
              </>
            )}
          </div>
          {!canEdit && <p className="dp-quiet">Changing these needs pricing access with Settings · edit.</p>}
        </section>
      </form>

      <section className="dp-card">
        <CardHead icon="search" title="Preview ranking" info={PRIORITY_HELP.preview}>
          {dirty && <span className="dp-total">Uses unsaved values</span>}
        </CardHead>
        <div className="dp-preview">
          <select className="ds-select" aria-label="Publish to" value={previewAudience} onChange={(e) => { setPreviewAudience(e.target.value === "drivers" ? "drivers" : "all"); setPreview(null); }}>
            <option value="all">All eligible partners</option>
            <option value="drivers">Drivers only</option>
          </select>
          <input className={inputCls} placeholder="Booking code or ID" value={booking} onChange={(e) => setBooking(e.target.value)} />
          <Button icon="search" loading={previewBusy} disabled={!canPreview || !booking.trim()} onClick={runPreview}>Preview ranking</Button>
        </div>
        {!canPreview && <p className="dp-quiet">Preview needs operations access.</p>}
        {previewError && <Notice tone="error">{previewError}</Notice>}
        {preview && (
          <>
            <p className="dp-result">
              <strong><BookingCode id={preview.bookingCode} /></strong> · {preview.serviceLabel} · priority {preview.enabled ? "on" : "off"} · first group {preview.group.length} of {preview.eligible.length} eligible · {preview.firstStageSeconds} s
              {preview.requireOnline ? " · pickup soon: drivers must be online" : ""}
            </p>
            {preview.eligible.length === 0 ? <EmptyState title="No eligible partner" hint="See the reasons below." /> : (
              <DataTable label="Priority ranking" minWidth={860} hideTools>
                <thead><tr><th>#</th><th>PARTNER</th><th>TRIPS</th><th>ACTIVE DUTY HOURS</th><th>RATING</th><th className="ds-num">SCORE / 100</th></tr></thead>
                <tbody>{preview.eligible.map((r) => (r.kind === "vendor" ? (
                  <tr key={r.driverId} data-tone={preview.group.includes(r.driverId) ? "green" : undefined} className="ds-row-stripe">
                    <td>{r.rank}{preview.group.includes(r.driverId) && <Badge tone="green">First group</Badge>}</td>
                    <td><strong>{displayName(r.name)}</strong><small>Nesam Partner</small></td>
                    <td colSpan={3}>Duty completion {reliabilityRateText(r.reliability?.completion.rate ?? null)} ({r.reliability?.completion.total ?? 0} records) · On-time assignment {reliabilityRateText(r.reliability?.onTime.rate ?? null)} ({r.reliability?.onTime.total ?? 0} records)<small>A rate without enough records ranks at the starting score (Rules &amp; Limits)</small></td>
                    <td className="ds-num"><strong>{r.display}</strong></td>
                  </tr>
                ) : (
                  <tr key={r.driverId} data-tone={preview.group.includes(r.driverId) ? "green" : undefined} className="ds-row-stripe">
                    <td>{r.rank}{preview.group.includes(r.driverId) && <Badge tone="green">First group</Badge>}</td>
                    <td><strong><DriverLink id={r.driverId}>{displayName(r.name)}</DriverLink></strong><small><VehicleLink id={r.vehicleNumber} />{r.vendorId ? " · fleet driver" : ""}{r.online ? " · online" : ""}{r.awayKm !== null ? ` · ${r.awayKm} km away` : ""}</small></td>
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
                <ul className="ds-activity">{preview.excluded.map((x) => <li key={x.driverId}><strong>{displayName(x.name)}</strong><span>{x.reason}</span></li>)}</ul>
              </details>
            )}
          </>
        )}
      </section>

      <section className="dp-card">
        <CardHead icon="history" title="Change history" />
        {history.length === 0 ? <p className="dp-quiet">No change saved yet.</p> : (
          <DataTable label="Driver priority change history" minWidth={720} hideTools>
            <thead><tr><th>VERSION</th><th>WHEN · IST</th><th>BY</th><th>REASON</th><th>WHAT CHANGED</th></tr></thead>
            <tbody>{history.map((h) => (
              <tr key={h.id}><td>{h.version}</td><td>{refDateTime(h.at as never) || "—"}</td><td>{displayName(h.byName)}</td><td>{h.reason}</td><td><small>{changeText(h.previous, h.next)}</small></td></tr>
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
