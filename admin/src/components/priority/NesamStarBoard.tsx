import { useCallback, useEffect, useState, type FormEvent } from "react";
import { ErrorBanner, Modal, Toast, useToast } from "../Feedback";
import PowerSwitch from "../PowerSwitch";
import { Badge, Button, DataTable, EmptyState, KpiCard, KpiGrid } from "../ui";
import InfoTip from "../ui/InfoTip";
import type { BadgeTone } from "../ui/Badge";
import { ActionError, callFunction } from "../../services/callables";
import { displayName } from "../../utils/displayFormat";

type MeasureKey = "customer" | "onTime" | "completion" | "activity";
type Level = "diamond" | "gold" | "silver" | "watch";
type Role = "driver" | "fleet" | "partner";
interface Measure { key: MeasureKey; weight: number; percent: number | null; good: number; total: number; average?: number | null }
interface Row { id: string; role: Role; name: string; phone: string; vendorName: string; stars: number | null; level: Level | null; isNew: boolean; outcomes: number; extraMoney: number; measures: Measure[] }
interface Board { workDays: number; ratingDays: number; minRecords: number; rows: Row[] }
type Weights = Record<MeasureKey, number>;
interface Settings {
  version: number; showInApps: boolean; weights: { driver: Weights; vendor: Weights };
  workDays: number; ratingDays: number; minRecords: number; dutyTarget: number;
  levels: { diamond: number; gold: number; silver: number };
  complaints: { notifyDriver: boolean; notifyVendor: boolean; showOnCard: boolean };
}

const LEVEL: Record<Level, [string, BadgeTone]> = { diamond: ["Diamond", "green"], gold: ["Gold", "blue"], silver: ["Silver", "neutral"], watch: ["Watch", "red"] };
const ROLE: Record<Role, string> = { driver: "Nesam Driver", fleet: "Fleet Driver", partner: "Nesam Partner" };
const msg = (e: unknown, f: string) => (e instanceof ActionError || e instanceof Error ? e.message || f : f);

const cell = (r: Row, key: MeasureKey) => {
  const m = r.measures.find((x) => x.key === key);
  if (!m || m.percent === null) return "—";
  return key === "customer" ? `${(m.average ?? 0).toFixed(1)} ★` : key === "activity" ? `${m.good} / ${m.total}` : `${m.percent}%`;
};

/** Driver ratings → NESAM Star: watch every driver's and partner's star, and set how it is worked out. */
export function NesamStarBoard() {
  const [view, setView] = useState<"monitor" | "settings">("monitor");
  return (
    <div className="grid gap-4">
      <div className="flex gap-2">
        <Button size="sm" icon="signal" variant={view === "monitor" ? "primary" : "secondary"} onClick={() => setView("monitor")}>Monitor</Button>
        <Button size="sm" icon="settings-2" variant={view === "settings" ? "primary" : "secondary"} onClick={() => setView("settings")}>Controls</Button>
      </div>
      {view === "monitor" ? <Monitor /> : <Controls />}
    </div>
  );
}

function Monitor() {
  const [data, setData] = useState<Board | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [role, setRole] = useState<"All" | Role>("All");
  const [show, setShow] = useState<"All" | Level | "new" | "money">("All");
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState<Row | null>(null);
  const load = useCallback(() => {
    setError(null);
    setData(null);
    callFunction<unknown, Board>("getNesamStarBoard", {}, 120000).then(setData).catch((e) => setError(msg(e, "The star board could not be loaded.")));
  }, []);
  useEffect(load, [load]);

  if (error) return <><ErrorBanner message={error} /><div><Button size="sm" icon="refresh-cw" onClick={load}>Try again</Button></div></>;
  if (!data) return <p className="text-[12px] text-muted">Working out the stars…</p>;

  const q = query.trim().toLowerCase();
  const rows = data.rows
    .filter((r) => (role === "All" || r.role === role)
      && (show === "All" || (show === "new" ? r.isNew : show === "money" ? r.extraMoney > 0 : r.level === show))
      && (!q || `${r.name} ${r.phone} ${r.vendorName}`.toLowerCase().includes(q)))
    // Lowest first, the ones to look at; partners without a star yet go last.
    .sort((a, b) => (a.stars ?? 9) - (b.stars ?? 9) || b.extraMoney - a.extraMoney);
  const rated = data.rows.filter((r) => r.stars !== null);

  return (
    <>
      <KpiGrid>
        <KpiCard icon="star" label="Average star" value={rated.length ? (rated.reduce((s, r) => s + r.stars!, 0) / rated.length).toFixed(1) : "—"} note={`${rated.length} of ${data.rows.length} have a star`} onClick={() => setShow("All")} />
        <KpiCard icon="triangle-alert" label="Watch" value={data.rows.filter((r) => r.level === "watch").length} note="Below the Silver line" onClick={() => setShow("watch")} />
        <KpiCard icon="message-square" label="Extra money" value={data.rows.filter((r) => r.extraMoney > 0).length} note={`With a complaint in ${data.ratingDays} days`} onClick={() => setShow("money")} />
        <KpiCard icon="user-round-check" label="New" value={data.rows.filter((r) => r.isNew).length} note={`Under ${data.minRecords} duties in ${data.workDays} days`} onClick={() => setShow("new")} />
      </KpiGrid>

      <div className="ds-filterbar">
        <label className="ds-field" style={{ minWidth: 240 }}><span>Search</span><input className="ds-input" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Name, phone or partner" /></label>
        <label className="ds-field"><span>Who</span><select className="ds-select" value={role} onChange={(e) => setRole(e.target.value as typeof role)}><option value="All">All</option>{(Object.keys(ROLE) as Role[]).map((r) => <option key={r} value={r}>{ROLE[r]}</option>)}</select></label>
        <label className="ds-field"><span>Show</span><select className="ds-select" value={show} onChange={(e) => setShow(e.target.value as typeof show)}>
          <option value="All">All</option><option value="watch">Watch</option><option value="silver">Silver</option><option value="gold">Gold</option><option value="diamond">Diamond</option><option value="new">New</option><option value="money">Extra money</option>
        </select></label>
        <Button size="sm" icon="refresh-cw" onClick={load}>Refresh</Button>
      </div>

      <div className="ds-toolbar-count"><strong>{rows.length} shown</strong></div>
      {rows.length === 0 ? <div className="ds-panel"><EmptyState title="Nobody matches" hint="Try another filter or search." /></div> : (
        <DataTable label="NESAM Star board" minWidth={1040} fixed hasActions>
          <colgroup><col style={{ width: 220 }} /><col style={{ width: 90 }} /><col style={{ width: 100 }} /><col style={{ width: 100 }} /><col style={{ width: 100 }} /><col style={{ width: 100 }} /><col style={{ width: 90 }} /><col style={{ width: 100 }} /><col style={{ width: 90 }} /></colgroup>
          <thead><tr><th>NAME</th><th>STAR</th><th>LEVEL</th><th>CUSTOMERS</th><th>ON TIME</th><th>COMPLETED</th><th>DUTIES</th><th>EXTRA MONEY</th><th className="ds-actions">ACTION</th></tr></thead>
          <tbody>{rows.map((r) => (
            <tr key={`${r.role}-${r.id}`} className="ds-row-stripe" data-tone={r.level === "watch" || r.extraMoney ? "red" : undefined}>
              <td><strong>{displayName(r.name) || "—"}</strong><small>{ROLE[r.role]}{r.vendorName ? ` · ${displayName(r.vendorName)}` : ""}</small>{r.phone && <small>{r.phone}</small>}</td>
              <td><strong className="ds-rating-num">{r.stars === null ? "—" : r.stars.toFixed(1)}</strong></td>
              <td>{r.level ? <Badge tone={LEVEL[r.level][1]}>{LEVEL[r.level][0]}</Badge> : <Badge tone="neutral">New</Badge>}</td>
              <td>{cell(r, "customer")}</td><td>{cell(r, "onTime")}</td><td>{cell(r, "completion")}</td><td>{cell(r, "activity")}</td>
              <td>{r.extraMoney ? <Badge tone="red">{r.extraMoney}</Badge> : "0"}</td>
              <td className="ds-actions"><div><Button size="sm" onClick={() => setOpen(r)}>View</Button></div></td>
            </tr>
          ))}</tbody>
        </DataTable>
      )}

      {open && (
        <Modal title={open.name} subtitle={`${ROLE[open.role]}${open.phone ? ` · ${open.phone}` : ""}`} eyebrow="NESAM Star" onClose={() => setOpen(null)}>
          <p className="text-[22px] font-bold text-[#d6152c]">★ {open.stars === null ? "New" : open.stars.toFixed(1)}{open.level ? ` · ${LEVEL[open.level][0]}` : ""}</p>
          <dl className="ds-facts mt-3" data-cols={2}>
            {open.measures.map((m) => (
              <div key={m.key}>
                <dt>{m.key === "customer" ? "Customer rating" : m.key === "completion" ? "Completed without cancelling" : m.key === "activity" ? "Duties done" : open.role === "partner" ? "Driver assigned on time" : "On-time reporting"} · {m.weight}</dt>
                <dd>{cell(open, m.key)}<small className="block text-muted">{m.key === "activity" ? `last ${data.workDays} days` : `${m.good} of ${m.total}`}</small></dd>
              </div>
            ))}
          </dl>
          <p className="ds-note mt-4">{open.outcomes} duties counted in {data.workDays} days. To hold or suspend this account, open it under People &amp; Fleet.</p>
        </Modal>
      )}
    </>
  );
}

const PARTS: Record<"driver" | "vendor", [MeasureKey, string][]> = {
  driver: [["customer", "Customer rating"], ["onTime", "On-time reporting"], ["completion", "Completed without cancelling"], ["activity", "Duties done"]],
  vendor: [["completion", "Completed without cancelling"], ["customer", "Customer rating"], ["onTime", "Driver assigned on time"], ["activity", "Duties done"]],
};

function Controls() {
  const [saved, setSaved] = useState<Settings | null>(null);
  const [form, setForm] = useState<Settings | null>(null);
  const [canSave, setCanSave] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { toast, show } = useToast(6000);
  const load = useCallback(() => {
    setError(null);
    callFunction<unknown, { settings: Settings; canSave: boolean }>("getNesamStarSettings", {})
      .then((r) => { setSaved(r.settings); setForm(r.settings); setCanSave(r.canSave); })
      .catch((e) => setError(msg(e, "The star controls could not be loaded.")));
  }, []);
  useEffect(load, [load]);

  if (!form) return error ? <><ErrorBanner message={error} /><div><Button size="sm" icon="refresh-cw" onClick={load}>Try again</Button></div></> : <p className="text-[12px] text-muted">Loading…</p>;

  const set = (patch: Partial<Settings>) => setForm({ ...form, ...patch });
  const total = (k: "driver" | "vendor") => Object.values(form.weights[k]).reduce((s, n) => s + n, 0);
  const changed = JSON.stringify(form) !== JSON.stringify(saved);
  const save = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await callFunction("saveNesamStarSettings", { settings: form, expectedVersion: saved!.version });
      show("Saved.");
      load();
    } catch (err) {
      setError(msg(err, "Not saved. Check your connection and try again."));
    } finally {
      setBusy(false);
    }
  };

  const number = (label: string, value: number, onChange: (n: number) => void, step = 1) => (
    <label className="flex items-center justify-between gap-3 text-[13px] text-ink">
      <span>{label}</span>
      <input className="ds-input" style={{ width: 92, textAlign: "right" }} type="number" step={step} min={0} value={Number.isNaN(value) ? "" : value} disabled={!canSave} onChange={(e) => onChange(e.target.value === "" ? NaN : Number(e.target.value))} />
    </label>
  );
  const toggle = (label: string, on: boolean, onChange: (v: boolean) => void) => (
    <div className="flex items-center justify-between gap-3 text-[13px] text-ink"><span>{label}</span><PowerSwitch checked={on} disabled={!canSave} onChange={onChange} label={label} /></div>
  );
  const marks = (k: "driver" | "vendor", title: string) => (
    <section className="ds-panel p-4 grid gap-2 content-start">
      <h3 className="flex items-center justify-between text-[14px] font-bold text-ink">{title}<Badge tone={total(k) === 100 ? "green" : "red"}>{`${total(k) || 0} / 100`}</Badge></h3>
      {PARTS[k].map(([part, label]) => <div key={part}>{number(label, form.weights[k][part], (n) => set({ weights: { ...form.weights, [k]: { ...form.weights[k], [part]: n } } }))}</div>)}
    </section>
  );

  return (
    <form onSubmit={save} className="grid gap-4" noValidate>
      <Toast toast={toast} />
      {error && <ErrorBanner message={error} />}
      {!canSave && <p className="ds-note">Your access can read these controls but not change them.</p>}
      <div className="grid gap-4" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(290px, 1fr))" }}>
        {marks("driver", "Driver marks")}
        {marks("vendor", "Nesam Partner marks")}
        <section className="ds-panel p-4 grid gap-2 content-start">
          <h3 className="text-[14px] font-bold text-ink">Counting<InfoTip title="Counting" what="Which records make up a star." how="Duties and on-time records are counted for the work days, customer ratings and complaints for the rating days. A star shows only after the minimum number of duties." /></h3>
          {number("Work counted (days)", form.workDays, (n) => set({ workDays: n }))}
          {number("Ratings counted (days)", form.ratingDays, (n) => set({ ratingDays: n }))}
          {number("Duties before a star", form.minRecords, (n) => set({ minRecords: n }))}
          {number("Duties for full marks", form.dutyTarget, (n) => set({ dutyTarget: n }))}
        </section>
        <section className="ds-panel p-4 grid gap-2 content-start">
          <h3 className="text-[14px] font-bold text-ink">Levels<InfoTip title="Levels" what="The star needed for each level. Below Silver is shown as Watch." /></h3>
          {number("Diamond from ★", form.levels.diamond, (n) => set({ levels: { ...form.levels, diamond: n } }), 0.1)}
          {number("Gold from ★", form.levels.gold, (n) => set({ levels: { ...form.levels, gold: n } }), 0.1)}
          {number("Silver from ★", form.levels.silver, (n) => set({ levels: { ...form.levels, silver: n } }), 0.1)}
        </section>
        <section className="ds-panel p-4 grid gap-3 content-start">
          <h3 className="text-[14px] font-bold text-ink">Show in apps<InfoTip title="Show in apps" what="Off hides the star card in the driver and partner apps. The office still sees every star here." /></h3>
          {toggle("Star card in driver and partner apps", form.showInApps, (v) => set({ showInApps: v }))}
        </section>
        <section className="ds-panel p-4 grid gap-3 content-start">
          <h3 className="text-[14px] font-bold text-ink">Extra money complaints<InfoTip title="Extra money complaints" what="What happens when a customer says a driver asked for extra money. The office is always told, and nothing is charged automatically." /></h3>
          {toggle("Notify the driver", form.complaints.notifyDriver, (v) => set({ complaints: { ...form.complaints, notifyDriver: v } }))}
          {toggle("Notify the Nesam Partner", form.complaints.notifyVendor, (v) => set({ complaints: { ...form.complaints, notifyVendor: v } }))}
          {toggle("Show the count on the star card", form.complaints.showOnCard, (v) => set({ complaints: { ...form.complaints, showOnCard: v } }))}
        </section>
      </div>
      {canSave && (
        <div className="flex gap-2">
          <Button variant="primary" type="submit" loading={busy} disabled={!changed || total("driver") !== 100 || total("vendor") !== 100}>Save</Button>
          {changed && <Button variant="ghost" onClick={() => setForm(saved)}>Undo changes</Button>}
        </div>
      )}
    </form>
  );
}
