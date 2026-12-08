// Lead Settings & Controls: every setting on one sheet, each with its ⓘ, one Save with a reason, and the change history.
// The server checks every value, who may change it, and keeps the old and new ones (functions/src/leadAdmin.ts).
import { useCallback, useEffect, useState, type ReactNode } from "react";
import Button from "../ui/Button";
import InfoTip from "../ui/InfoTip";
import { TimeField } from "../DateTimePicker";
import { Notice } from "../FormKit";
import {
  getLeadSettings, getLeadSettingsHistory, restoreLeadSettings, saveLeadSettings,
  type LeadSettingsInfo, type SettingsHistoryRow, type SettingsValue,
} from "../../services/leadService";
import { ActionError } from "../../services/callables";
import { PLATFORM_LABEL, PLATFORM_SWITCH, SETTING_TEXT, type SettingText } from "../../domain/leadSettingsHelp";
import { dateTime } from "./leadFormat";

const errText = (e: unknown) => (e instanceof ActionError ? e.message : "The server did not answer. Check the connection and try again.");
const read = (o: SettingsValue, key: string): any => key.split(".").reduce((v: any, k) => v?.[k], o);
function write(o: SettingsValue, key: string, value: unknown): SettingsValue {
  const next = structuredClone(o);
  const parts = key.split(".");
  const last = parts.pop()!;
  parts.reduce((v: any, k) => v[k], next)[last] = value;
  return next;
}
const shown = (v: unknown, unit = "") => (typeof v === "boolean" ? (v ? "On" : "Off") : Array.isArray(v) ? `${v.length} chosen` : `${v === "" ? "—" : v}${unit ? ` ${unit}` : ""}`);

export default function LeadSettings() {
  const [info, setInfo] = useState<LeadSettingsInfo | null>(null);
  const [value, setValue] = useState<SettingsValue | null>(null);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [history, setHistory] = useState<SettingsHistoryRow[] | null>(null);

  const load = useCallback(async () => {
    try {
      const next = await getLeadSettings();
      setInfo(next);
      setValue(structuredClone(next.settings));
      if (next.rights.viewAudit) setHistory((await getLeadSettingsHistory()).rows);
    } catch (e) {
      setMsg({ ok: false, text: errText(e) });
    }
  }, []);
  useEffect(() => { void load(); }, [load]);

  if (!info || !value) return <div className="cl-pad">{msg ? <Notice tone="error">{msg.text}</Notice> : <p className="cl-empty">Loading…</p>}</div>;

  const canEdit = info.rights.manageSettings;
  const locked = (key: string) => !canEdit || busy || (!info.rights.master && info.sensitive.includes(key));
  const dirty = JSON.stringify(value) !== JSON.stringify(info.settings);
  const set = (key: string, v: unknown) => { setValue(write(value, key, v)); setMsg(null); };

  const tip = (key: string, text: SettingText) => {
    const lim = info.limits[key];
    return (
      <InfoTip
        title={text.label}
        what={text.what}
        current={shown(read(info.settings, key), lim?.unit)}
        usual={shown(read(info.defaults, key), lim?.unit)}
        allowed={lim ? `${lim.min}–${lim.max} ${lim.unit}` : undefined}
        example={text.example}
        affects={text.affects ?? "Customer Leads in the admin"}
        caution={text.onOff}
      />
    );
  };

  const row = (key: string, control: ReactNode, text: SettingText = SETTING_TEXT[key]!) => (
    <div className="cl-row" key={key}>
      <span className="cl-name"><span>{text.label}</span>{tip(key, text)}</span>
      {control}
    </div>
  );
  const toggle = (key: string, text?: SettingText) => row(key,
    <input type="checkbox" role="switch" className="cl-switch" aria-label={(text ?? SETTING_TEXT[key]!).label} checked={read(value, key) === true} disabled={locked(key)} onChange={(e) => set(key, e.target.checked)} />, text);
  const number = (key: string) => {
    const lim = info.limits[key]!;
    return row(key,
      <span className="cl-num">
        <input type="number" min={lim.min} max={lim.max} step={1} aria-label={SETTING_TEXT[key]!.label} value={read(value, key)} disabled={locked(key)} onChange={(e) => set(key, e.target.value === "" ? "" : Number(e.target.value))} />
        <em>{lim.unit}</em>
      </span>);
  };
  const clock = (key: string) => row(key, <TimeField label={SETTING_TEXT[key]!.label} value={read(value, key)} disabled={locked(key)} onChange={(v) => set(key, v)} />);
  const words = (key: string) => row(key,
    <input type="text" className="cl-text" maxLength={120} aria-label={SETTING_TEXT[key]!.label} value={read(value, key)} disabled={locked(key)} onChange={(e) => set(key, e.target.value)} />);
  const choice = (key: string, options: [string, string][]) => row(key,
    <select aria-label={SETTING_TEXT[key]!.label} value={read(value, key)} disabled={locked(key)} onChange={(e) => set(key, e.target.value)}>
      {options.map(([v, label]) => <option key={v} value={v}>{label}</option>)}
    </select>);
  const section = (title: string, children: ReactNode) => (
    <section className="cl-section"><h3>{title}</h3><div className="cl-grid">{children}</div></section>
  );
  const keys = (group: string) => Object.keys(read(value, group)).map((k) => `${group}.${k}`);

  const save = async () => {
    setBusy(true);
    setMsg(null);
    try {
      await saveLeadSettings(value, info.version, reason.trim());
      setReason("");
      await load();
      setMsg({ ok: true, text: "Saved. The websites follow within a few minutes." });
    } catch (e) {
      setMsg({ ok: false, text: errText(e) });
    } finally {
      setBusy(false);
    }
  };

  const restore = async (version: number) => {
    if (reason.trim().length < 5) return setMsg({ ok: false, text: "Write the reason for this change below, then press Restore." });
    setBusy(true);
    setMsg(null);
    try {
      await restoreLeadSettings(version, reason.trim());
      setReason("");
      await load();
      setMsg({ ok: true, text: "Restored." });
    } catch (e) {
      setMsg({ ok: false, text: errText(e) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="cl-settings">
      {section("Master controls", keys("master").map((k) => toggle(k)))}

      <section className="cl-section">
        <h3>Platforms</h3>
        <div className="cl-scroll">
          <table className="cl-table">
            <thead>
              <tr>
                <th>Website</th>
                {Object.entries(PLATFORM_SWITCH).map(([k, t]) => <th key={k}>{t.label}<InfoTip title={t.label} what={t.what} usual="Off" affects="That website only" /></th>)}
                <th>English message<InfoTip title="English message for this website" what="Replaces the common card heading on this website. Empty uses the common one." /></th>
                <th>Tamil message<InfoTip title="Tamil message for this website" what="Replaces the common Tamil card heading on this website." /></th>
              </tr>
            </thead>
            <tbody>
              {Object.entries(PLATFORM_LABEL).map(([p, name]) => (
                <tr key={p}>
                  <td>{name}</td>
                  {Object.keys(PLATFORM_SWITCH).map((k) => (
                    <td key={k}><input type="checkbox" role="switch" className="cl-switch" aria-label={`${name} ${k}`} checked={value.platforms[p][k] === true} disabled={locked(`platforms.${p}.${k}`)} onChange={(e) => set(`platforms.${p}.${k}`, e.target.checked)} /></td>
                  ))}
                  {(["messageEn", "messageTa"] as const).map((k) => (
                    <td key={k}><input type="text" className="cl-text" maxLength={120} aria-label={`${name} ${k}`} value={value.platforms[p][k]} disabled={locked(`platforms.${p}.${k}`)} onChange={(e) => set(`platforms.${p}.${k}`, e.target.value)} /></td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {section("Booking stage tracking", keys("tracking").map((k) => toggle(k)))}
      {section("Activity timing", keys("timing").map((k) => number(k)))}
      {section("Booking assistance", <>
        {toggle("assistance.show")}{toggle("assistance.callbackButton")}{toggle("assistance.afterInactivity")}{number("assistance.errorThreshold")}
        {number("assistance.delaySeconds")}{number("assistance.maxPrompts")}{number("assistance.promptCooldownMinutes")}
        {words("assistance.messageEn")}{words("assistance.messageTa")}
      </>)}
      {section("Admin notifications", <>
        {Object.keys(value.notify.events).map((k) => row(`notify.events.${k}`,
          <span className="cl-pair">
            <select aria-label={`${SETTING_TEXT[`notify.events.${k}`]!.label} priority`} value={value.notify.high[k] ? "high" : "normal"} disabled={!canEdit || busy} onChange={(e) => set(`notify.high.${k}`, e.target.value === "high")}>
              <option value="normal">Normal</option>
              <option value="high">High</option>
            </select>
            <input type="checkbox" role="switch" className="cl-switch" aria-label={SETTING_TEXT[`notify.events.${k}`]!.label} checked={value.notify.events[k] === true} disabled={!canEdit || busy} onChange={(e) => set(`notify.events.${k}`, e.target.checked)} />
          </span>))}
        {toggle("notify.badge")}{toggle("notify.sound")}{number("notify.cooldownMinutes")}
        {clock("notify.officeStart")}{clock("notify.officeEnd")}
        {choice("notify.afterHours", [["hold", "Hold until opening"], ["silent", "List silently"]])}
      </>)}
      {section("Follow-up management", <>
        {choice("followup.assignment", [["manual", "Manual"], ["round_robin", "Automatic, in turn"]])}
        {choice("followup.priority", [["payment_first", "Booked / payment first"], ["callback_first", "Callbacks first"], ["abandoned_first", "Abandoned first"]])}
        {value.followup.assignment === "round_robin" ? row("followup.assignees",
          <span className="cl-people">
            {info.staff.map((s) => (
              <label key={s.uid}>
                <input type="checkbox" checked={value.followup.assignees.includes(s.uid)} disabled={!canEdit || busy}
                  onChange={(e) => set("followup.assignees", e.target.checked ? [...value.followup.assignees, s.uid] : value.followup.assignees.filter((x: string) => x !== s.uid))} />
                <span data-no-translate>{s.name}</span>
              </label>
            ))}
          </span>) : null}
        {number("followup.reminderMinutes")}{number("followup.maxAttempts")}{number("followup.attemptCooldownMinutes")}
        {clock("followup.hoursStart")}{clock("followup.hoursEnd")}{number("followup.closeAfterDays")}{number("followup.escalateMinutes")}{number("followup.recoveryDays")}
      </>)}
      {section("Contact permissions", keys("contact").map((k) => toggle(k)))}

      <section className="cl-section">
        <h3>Data retention</h3>
        <p className="cl-note">Nothing is deleted automatically. Bookings, payments, accounts and financial records are never part of lead cleanup. Proposed periods, for a cleanup you approve separately:</p>
        <div className="cl-grid">
          {([["Anonymous activity", info.retention.anonymousDays], ["Incomplete leads", info.retention.incompleteDays], ["Closed leads", info.retention.closedDays], ["Follow-up history", info.retention.followupDays]] as const)
            .map(([label, days]) => <div className="cl-row" key={label}><span className="cl-name">{label}</span><span>{days} days</span></div>)}
        </div>
      </section>

      <section className="cl-section">
        <h3>Callback consent shown to customers</h3>
        <p className="cl-note" data-no-translate>{info.consent.en.replace("{brand}", "[website name]")}</p>
        <p className="cl-note" data-no-translate>{info.consent.ta.replace("{brand}", "[website name]")}</p>
      </section>

      <section className="cl-section">
        <h3>Staff access</h3>
        <p className="cl-note">Set for each person in Staff &amp; Access → Customer Leads.</p>
      </section>

      {history ? (
        <section className="cl-section">
          <h3>Change history</h3>
          <div className="cl-scroll">
            <table className="cl-table">
              <thead><tr><th>Version</th><th>When</th><th>Changed by</th><th>Previous → New</th><th>Reason</th><th /></tr></thead>
              <tbody>
                {history.map((h) => (
                  <tr key={h.version}>
                    <td>{h.version}{h.version === info.version ? " (live)" : ""}</td>
                    <td>{dateTime(h.atMs)}</td>
                    <td data-no-translate>{h.byName}</td>
                    <td>{h.changes.slice(0, 8).map((c) => <div key={c.key}>{SETTING_TEXT[c.key]?.label ?? c.key}: {shown(c.from)} → {shown(c.to)}</div>)}{h.changes.length > 8 ? <div>and {h.changes.length - 8} more</div> : null}</td>
                    <td data-no-translate>{h.reason}</td>
                    <td>{canEdit && h.version !== info.version ? <Button size="sm" disabled={busy} onClick={() => void restore(h.version)}>Restore</Button> : null}</td>
                  </tr>
                ))}
                {!history.length ? <tr><td colSpan={6} className="cl-empty">No changes yet. Everything is at its default.</td></tr> : null}
              </tbody>
            </table>
          </div>
        </section>
      ) : null}

      <div className="cl-savebar">
        {msg ? <Notice tone={msg.ok ? "ok" : "error"}>{msg.text}</Notice> : null}
        {canEdit ? (
          <div>
            <input type="text" className="cl-text" maxLength={300} placeholder="Reason for this change" aria-label="Reason for this change" value={reason} onChange={(e) => setReason(e.target.value)} />
            <Button disabled={!dirty || busy} onClick={() => { setValue(structuredClone(info.settings)); setMsg(null); }}>Reset</Button>
            <Button variant="primary" disabled={!dirty || busy || reason.trim().length < 5} onClick={() => void save()}>{busy ? "Saving…" : "Save"}</Button>
          </div>
        ) : <p className="cl-note">View only. Changing these needs the “Manage lead settings” right.</p>}
      </div>
    </div>
  );
}
