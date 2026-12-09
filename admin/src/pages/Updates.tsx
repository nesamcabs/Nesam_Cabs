import { createContext, useCallback, useContext, useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { doc, serverTimestamp, setDoc } from "firebase/firestore";
import { db } from "../services/firebase";
import { describeDataError, subscribeToDocument } from "../services/adminFirestoreService";
import { ActionError, callFunction } from "../services/callables";
import { useAccess, useCan, useCanDo } from "../components/AccessContext";
import { Notice } from "../components/FormKit";
import { Lane, Tile } from "../components/RuleBoard";
import InfoTip from "../components/ui/InfoTip";
import { AUTO_PUBLISH_TRIP_LABEL, AUTO_PUBLISH_TRIP_TYPES, type AutoPublishTripType } from "../domain/publishing";
import {
  APP_NAMES, appUpdateProblem, appUpdateRuleOf, lowRatingRuleOf, sosRuleOf, type AppKey, type AppUpdateRule, type LowRatingRule, type SosRule,
  BUILT_IN_SUPPORT, SUPPORT_AUDIENCES, SUPPORT_NAMES, supportProblem, supportRowOf, TDS_NAMES, tdsRowOf, type SupportAudience, type SupportRow, type TdsRole,
  CLEANUP_MIN_DAYS, depositGateOf, noShowShareOf, type DepositGate, type NoShowShareRule,
  PAY_MAX_OPEN, PAY_MINUTES, PAY_PENALTY_MAX, payToConfirmOf, ledgerAccessOf, type LedgerAccess,
  commissionRowOf, COMMISSION_MAX, validCommissionPercent, type CommissionRow,
  sharedPhoneRuleOf, SHARED_PHONE_LIMITS, SHARED_PHONE_WHO, type SharedPhoneRule, type SharedPhoneWho,
  serviceAreaOf, SERVICE_AREA_DEFAULT_MESSAGE, type ServiceArea,
  expiryOfflineOn, PAUSE_DEFAULT_MESSAGE, PAUSE_MESSAGE_MAX, pauseRuleOf, type PauseKey, type PauseRule,
} from "../domain/updates";
import PayPayments from "../components/PayPayments";
import { WeekBoard } from "../components/IncentiveBoard";
import IncentivePlans from "../components/IncentivePlans";
import { INCENTIVE_KINDS, INCENTIVE_NAMES, incentiveProblem, incentiveSettingsOf, incentiveToSave, type IncentiveSettings } from "../domain/incentives";
import { GST_STATES } from "../domain/gstStates";
import InboxDesk from "../components/InboxDesk";
import StateServices from "../components/StateServices";
import { SERVICE_LABELS } from "../domain/serviceAvailability";
import UpdatesNow, { type NowLine } from "../components/UpdatesNow";
import { inboxProblem, inboxSettingsOf, type InboxSettings } from "../domain/inboxSettings";
import "../styles/ruleBoard.css";
import "../styles/updates.css";
import "../styles/commission.css";

export type UpdatesSection = "sos" | "app" | "rating" | "support" | "tds" | "deposit" | "share" | "photos" | "pay" | "ledger" | "inbox" | "pause" | "expiry" | "area" | "incentive" | "phones" | "commission";

/** The saved settings/updates, and a save that writes only the part a page owns. */
function useUpdates() {
  const holdsSystem = useCan("system");
  const editsSettings = useCanDo("Settings", "edit");
  const [saved, setSaved] = useState<Record<string, unknown> | null | undefined>(undefined);
  const [loadError, setLoadError] = useState<string | null>(null);
  useEffect(() => subscribeToDocument<Record<string, unknown>>("settings/updates", setSaved, setLoadError), []);
  const save = (part: Record<string, unknown>) => setDoc(doc(db, "settings", "updates"), { ...part, updatedAt: serverTimestamp() }, { merge: true });
  return { saved, loadError, save, canEdit: holdsSystem && editsSettings && saved !== undefined };
}

/** A form filled from what is saved until the office changes something; then Save. */
function useForm<T>(source: T | undefined, write: (value: T) => Promise<unknown>) {
  const [value, setValue] = useState<T | undefined>(source);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const incoming = JSON.stringify(source);
  useEffect(() => {
    if (!dirty && incoming !== undefined) setValue(JSON.parse(incoming) as T);
  }, [incoming, dirty]);
  const change = (next: T) => { setValue(next); setDirty(true); setMsg(null); };
  const submit = async () => {
    if (value === undefined || busy) return;
    setBusy(true); setMsg(null);
    try {
      await write(value);
      setDirty(false);
      setMsg({ ok: true, text: "Saved." });
    } catch (e) {
      setMsg({ ok: false, text: e instanceof ActionError ? e.message : describeDataError(e) });
    } finally {
      setBusy(false);
    }
  };
  return { value, change, submit, dirty, busy, msg };
}

/** The Switches tab draws many pages inside one white sheet with one Save; each page reports its form here instead of drawing its own Save. */
interface Part { dirty: boolean; busy: boolean; problem: string; canEdit: boolean; submit: () => Promise<unknown> }
const OneSheet = createContext<{ set: (id: string, part: Part | null) => void } | null>(null);

function Sheet({ title, help, error, children, foot, now, cols = "two" }: { title: string; help: ReactNode; error?: string | null; children: ReactNode; foot: ReactNode; now?: NowLine[]; cols?: "one" | "two" | "three" }) {
  // Pages with a preview are a desk: the controls at the left, what they mean at the right.
  const body = now ? <div className="up-desk"><div className={`up-main cols-${cols}`}>{children}</div><UpdatesNow lines={now} /></div> : children;
  if (useContext(OneSheet)) {
    return (
      <section className="up-part">
        <div className="rb-head"><h3>{title}</h3>{help}</div>
        {error ? <div className="rb-note"><Notice tone="error">{error}</Notice></div> : null}
        {body}
        {foot}
      </section>
    );
  }
  return (
    <div className="rb-sheet up-sheet">
      <div className="rb-head"><h3>{title}</h3>{help}</div>
      {error ? <div className="rb-note"><Notice tone="error">{error}</Notice></div> : null}
      {body}
      {foot}
    </div>
  );
}

function Foot({ form, canEdit, problem = "", extra }: { form: { dirty: boolean; busy: boolean; submit: () => unknown; msg: { ok: boolean; text: string } | null }; canEdit: boolean; problem?: string; extra?: ReactNode }) {
  const one = useContext(OneSheet);
  const id = useId();
  const latest = useRef(form.submit);
  latest.current = form.submit;
  useEffect(() => {
    if (!one) return;
    one.set(id, { dirty: form.dirty, busy: form.busy, problem, canEdit, submit: async () => latest.current() });
    return () => one.set(id, null);
  }, [one, id, form.dirty, form.busy, problem, canEdit]);
  if (one) {
    return (
      <>
        {problem && form.dirty ? <p className="rb-error" role="alert">{problem}</p> : null}
        {form.msg ? <div className="rb-note"><Notice tone={form.msg.ok ? "ok" : "error"}>{form.msg.text}</Notice></div> : null}
        {extra ? <div className="up-extra">{extra}</div> : null}
      </>
    );
  }
  return (
    <>
      {problem && form.dirty ? <p className="rb-error" role="alert">{problem}</p> : null}
      {form.msg ? <div className="rb-note"><Notice tone={form.msg.ok ? "ok" : "error"}>{form.msg.text}</Notice></div> : null}
      <div className="rb-foot up-foot">
        {extra}
        {canEdit ? <button type="button" onClick={() => void form.submit()} disabled={!form.dirty || !!problem || form.busy}>{form.busy ? "Saving…" : "Save"}</button> : <p>Changing these needs system access.</p>}
      </div>
    </>
  );
}

function OnOff({ label, checked, disabled, onChange }: { label: string; checked: boolean; disabled: boolean; onChange: (on: boolean) => void }) {
  return (
    <div className={`rb-switch ${checked ? "is-on" : ""}`}>
      <label>{label}<input type="checkbox" role="switch" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} /></label>
    </div>
  );
}

/** A typed value in the same box as the number tiles: name above, value in the middle. */
function Field({ label, value, disabled, placeholder, inputMode = "text", onChange }: {
  label: string; value: string; disabled: boolean; placeholder?: string; inputMode?: "text" | "numeric" | "tel" | "decimal" | "url"; onChange: (value: string) => void;
}) {
  const id = useId();
  return (
    <div className="rb-tile">
      <div className="rb-name"><label htmlFor={id}>{label}</label></div>
      <div className="rb-box up-text">
        <input id={id} value={value} disabled={disabled} placeholder={placeholder} inputMode={inputMode} onChange={(e) => onChange(e.target.value)} />
      </div>
    </div>
  );
}

/** Up to five contacts in one box: a row for each, a remove cross, and an Add button. The saved value stays one comma-separated text. */
const MAX_CONTACTS = 5;
function ContactList({ label, value, disabled, placeholder, inputMode, addText, onChange }: {
  label: string; value: string; disabled: boolean; placeholder: string; inputMode: "text" | "tel"; addText: string; onChange: (value: string) => void;
}) {
  const id = useId();
  const items = value.split(",").map((s) => s.trim()).filter(Boolean);
  // Rows opened with Add that are still empty; they are not part of the saved text.
  const [blank, setBlank] = useState(0);
  const rows = [...items, ...Array<string>(blank).fill("")].slice(0, MAX_CONTACTS);
  const write = (next: string[]) => onChange(next.map((s) => s.trim()).filter(Boolean).join(", "));
  const edit = (i: number, text: string) => {
    if (i >= items.length) { if (text) { setBlank((b) => Math.max(0, b - 1)); write([...items, text]); } return; }
    write(items.map((s, k) => (k === i ? text : s)));
  };
  const remove = (i: number) => { if (i >= items.length) setBlank((b) => Math.max(0, b - 1)); else write(items.filter((_, k) => k !== i)); };
  const shown = rows.length ? rows : [""];
  return (
    <div className="rb-tile up-contacts">
      <div className="rb-name"><span className="up-name">{label}</span></div>
      {shown.map((text, i) => (
        <div className="rb-box up-text up-contact" key={i}>
          <input id={i === 0 ? id : undefined} aria-label={`${label} ${i + 1}`} value={text} disabled={disabled} placeholder={placeholder} inputMode={inputMode} onChange={(e) => edit(i, e.target.value)} />
          {rows.length > 1 || text ? <button type="button" aria-label={`Remove ${label} ${i + 1}`} disabled={disabled} onClick={() => remove(i)}>×</button> : null}
        </div>
      ))}
      {rows.length < MAX_CONTACTS ? <button type="button" className="up-add" disabled={disabled || (rows.length > 0 && rows[rows.length - 1] === "")} onClick={() => setBlank((b) => b + 1)}>+ {addText}</button> : <small className="up-limit">Up to {MAX_CONTACTS}</small>}
    </div>
  );
}

/** One switch for each of the six services; a new service starts switched on. */
function Services({ skip, disabled, onChange }: { skip: AutoPublishTripType[]; disabled: boolean; onChange: (skip: AutoPublishTripType[]) => void }) {
  return (
    <Lane icon="route" title="Services" fieldsClass="up-wide up-three">
      {AUTO_PUBLISH_TRIP_TYPES.map((type) => (
        <OnOff key={type} label={AUTO_PUBLISH_TRIP_LABEL[type]} checked={!skip.includes(type)} disabled={disabled}
          onChange={(on) => onChange(AUTO_PUBLISH_TRIP_TYPES.filter((t) => (t === type ? !on : skip.includes(t))))} />
      ))}
    </Lane>
  );
}

/** Two choices side by side, with their name above. */
function Choice<T extends string>({ label, value, options, disabled, onChange }: { label: string; value: T | undefined; options: readonly (readonly [T, string])[]; disabled: boolean; onChange: (value: T) => void }) {
  return (
    <div className="rb-tile">
      <div className="rb-name"><span className="up-name">{label}</span></div>
      <div className="rb-seg" role="radiogroup" aria-label={label}>
        {options.map(([key, text]) => (
          <button key={key} type="button" role="radio" aria-checked={value === key} disabled={disabled} onClick={() => { if (value !== key) onChange(key); }}>{text}</button>
        ))}
      </div>
    </div>
  );
}

/** Which services a rule covers, in words. */
const servicesLine = (skip: AutoPublishTripType[]): NowLine => {
  const used = AUTO_PUBLISH_TRIP_TYPES.filter((t) => !skip.includes(t));
  return { on: used.length > 0, text: used.length === AUTO_PUBLISH_TRIP_TYPES.length ? "For all services" : used.length ? `Only for: ${used.map((t) => AUTO_PUBLISH_TRIP_LABEL[t]).join(", ")}` : "No service is ticked" };
};
const listed = (value: string) => value.split(",").map((x) => x.trim()).filter(Boolean).length;

// ── SOS ──────────────────────────────────────────────────────────────────

interface Contacts { emails: string; phones: string }
interface Tally { sent: number; failed: number; notConfigured: number }

const told = (name: string, t: Tally) =>
  t.sent + t.failed + t.notConfigured === 0 ? `${name}: no contact saved`
  : `${name}: ${t.sent} sent${t.failed ? `, ${t.failed} failed` : ""}${t.notConfigured ? `, ${t.notConfigured} not set up on the server` : ""}`;

function SosPage() {
  const { saved, loadError, save, canEdit } = useUpdates();
  const form = useForm<SosRule>(saved === undefined ? undefined : sosRuleOf(saved), (sos) => save({ sos }));
  const [stored, setStored] = useState<Contacts | undefined>(undefined);
  const [contactError, setContactError] = useState<string | null>(null);
  useEffect(() => {
    callFunction<Record<string, never>, { emails: string[]; phones: string[] }>("getSosContacts", {})
      .then((c) => setStored({ emails: c.emails.join(", "), phones: c.phones.join(", ") }))
      .catch((e) => setContactError(e instanceof ActionError ? e.message : "The contacts could not be read."));
  }, []);
  const contacts = useForm<Contacts>(stored, async (value) => {
    const c = await callFunction<Contacts, { emails: string[]; phones: string[] }>("saveSosContacts", value);
    setStored({ emails: c.emails.join(", "), phones: c.phones.join(", ") });
  });
  const [testing, setTesting] = useState(false);
  const [test, setTest] = useState<{ ok: boolean; text: string } | null>(null);
  const sendTest = async () => {
    setTesting(true); setTest(null);
    try {
      const r = await callFunction<Record<string, never>, { email: Tally; whatsapp: Tally }>("testSosAlert", {});
      setTest({ ok: r.email.sent + r.whatsapp.sent > 0, text: `${told("Email", r.email)} · ${told("WhatsApp", r.whatsapp)}` });
    } catch (e) {
      setTest({ ok: false, text: e instanceof ActionError ? e.message : "The test was not sent." });
    } finally {
      setTesting(false);
    }
  };
  const rule = form.value;
  const locked = !canEdit || !rule || form.busy;
  return (
    <>
      <Sheet title="SOS" error={loadError} foot={<Foot form={form} canEdit={canEdit} />}
        now={rule ? [
          { on: rule.officeAlert, text: rule.officeAlert ? "A customer's SOS is told to the office" : "The office is not told about a customer's SOS" },
          { on: rule.driverSos, text: rule.driverSos ? "Drivers see an SOS button" : "No SOS button in the Driver app" },
          servicesLine(rule.skip),
        ] : []}
        help={<InfoTip title="SOS" what="What happens when a customer or a driver presses SOS." how="The office contacts below are emailed (and WhatsApped where set up). The alert also appears in Support." caution="The admin panel gets no phone notification: save at least one contact and send a test." />}>
        <Lane icon="shield-alert" title="Alerts" fieldsClass="up-wide up-two">
          <OnOff label="Tell the office when a customer presses SOS" checked={rule?.officeAlert === true} disabled={locked} onChange={(officeAlert) => rule && form.change({ ...rule, officeAlert })} />
          <OnOff label="SOS button in the Driver app" checked={rule?.driverSos === true} disabled={locked} onChange={(driverSos) => rule && form.change({ ...rule, driverSos })} />
        </Lane>
        <Services skip={rule?.skip ?? []} disabled={locked} onChange={(skip) => rule && form.change({ ...rule, skip })} />
      </Sheet>
      <Sheet title="SOS contacts" error={contactError}
        now={contacts.value ? (listed(contacts.value.emails) + listed(contacts.value.phones)
          ? [{ on: true, text: `SOS goes to ${listed(contacts.value.emails)} email and ${listed(contacts.value.phones)} WhatsApp contact(s)` }]
          : [{ on: false, text: "No contact saved: nobody gets the SOS message" }]) : []}
        help={<InfoTip title="SOS contacts" what="Who gets the SOS message." how="Up to five emails and five mobile numbers, separated by commas. WhatsApp works only if the server has WhatsApp set up." />}
        foot={<>
          {test ? <div className="rb-note"><Notice tone={test.ok ? "ok" : "error"}>{test.text}</Notice></div> : null}
          <Foot form={contacts} canEdit={canEdit && stored !== undefined}
            extra={<button type="button" className="up-second" disabled={!canEdit || testing || contacts.dirty || !stored} onClick={() => void sendTest()}>{testing ? "Sending…" : "Send test"}</button>} />
        </>}>
        <Lane icon="headset" title="Office contacts" fieldsClass="up-wide up-two">
          <ContactList label="Email addresses" value={contacts.value?.emails ?? ""} disabled={!canEdit || !contacts.value} placeholder="office@example.com" inputMode="text" addText="Add email" onChange={(emails) => contacts.value && contacts.change({ ...contacts.value, emails })} />
          <ContactList label="WhatsApp numbers" value={contacts.value?.phones ?? ""} disabled={!canEdit || !contacts.value} placeholder="9876543210" inputMode="tel" addText="Add number" onChange={(phones) => contacts.value && contacts.change({ ...contacts.value, phones })} />
        </Lane>
      </Sheet>
    </>
  );
}

// ── Forced app update ────────────────────────────────────────────────────

const APPS: AppKey[] = ["driver", "vendor", "customer"];
const APP_ICON = { driver: "car-front", vendor: "building", customer: "contact-round" } as const;

function AppPage() {
  const { saved, loadError, save, canEdit } = useUpdates();
  const source = saved === undefined ? undefined : (Object.fromEntries(APPS.map((a) => [a, appUpdateRuleOf(saved, a)])) as Record<AppKey, AppUpdateRule>);
  const form = useForm<Record<AppKey, AppUpdateRule>>(source, (value) => save({
    appUpdate: Object.fromEntries(APPS.map((a) => [a, { on: value[a].on, minVersion: value[a].minVersion.trim(), url: value[a].url.trim() }])),
  }));
  const all = form.value;
  const locked = !canEdit || !all || form.busy;
  const problem = all ? APPS.map((a) => { const p = appUpdateProblem(all[a]); return p ? `${APP_NAMES[a]}: ${p}` : ""; }).find(Boolean) ?? "" : "";
  return (
    <Sheet title="Forced app update" cols="one" error={loadError} foot={<Foot form={form} canEdit={canEdit} problem={problem} />}
      now={all ? APPS.map((a) => ({ on: all[a].on, text: all[a].on ? `${APP_NAMES[a]}: versions below ${all[a].minVersion || "…"} must update` : `${APP_NAMES[a]}: no forced update` })) : []}
      help={<InfoTip title="Forced app update" what="A phone app older than the version here cannot be used until it is updated." how="Set the version only after that version is in the store. A driver on a trip finishes it first." caution="Only app versions built from now on obey this. Websites are always up to date." />}>
      {APPS.map((a) => {
        const rule = all?.[a];
        const set = (next: Partial<AppUpdateRule>) => all && rule && form.change({ ...all, [a]: { ...rule, ...next } });
        return (
          <Lane key={a} icon={APP_ICON[a]} title={APP_NAMES[a]} fieldsClass="up-app-row">
            <div className="rb-tile">
              <div className="rb-name"><span className="up-name">Force update</span></div>
              <div className={`rb-switch up-state ${rule?.on === true ? "is-on" : ""}`}>
                <label>{rule?.on === true ? "On" : "Off"}<input type="checkbox" role="switch" aria-label={`Force update: ${APP_NAMES[a]}`} checked={rule?.on === true} disabled={locked} onChange={(e) => set({ on: e.target.checked })} /></label>
              </div>
            </div>
            <Field label="Oldest version allowed" value={rule?.minVersion ?? ""} disabled={locked} placeholder="1.0.1" inputMode="decimal" onChange={(v) => set({ minVersion: v.replace(/[^\d.]/g, "") })} />
            <Field label="Store link" value={rule?.url ?? ""} disabled={locked} inputMode="url" onChange={(url) => set({ url })} />
          </Lane>
        );
      })}
    </Sheet>
  );
}

// ── Low ratings ──────────────────────────────────────────────────────────

type RatingForm = Omit<LowRatingRule, "stars" | "count" | "days"> & { stars: string; count: string; days: string };

function RatingPage() {
  const { saved, loadError, save, canEdit } = useUpdates();
  const r = saved === undefined ? undefined : lowRatingRuleOf(saved);
  const form = useForm<RatingForm>(r && { ...r, stars: String(r.stars), count: String(r.count), days: String(r.days) }, (v) =>
    save({ lowRating: { ...v, stars: Number(v.stars), count: Number(v.count), days: Number(v.days) } }));
  const v = form.value;
  const locked = !canEdit || !v || form.busy;
  const between = (s: string, min: number, max: number) => /^\d+$/.test(s) && Number(s) >= min && Number(s) <= max;
  const problem = !v ? "" : !between(v.stars, 1, 3) ? "Stars: from 1 to 3." : !between(v.count, 1, 20) ? "How many: from 1 to 20." : !between(v.days, 1, 365) ? "Days: from 1 to 365." : "";
  const set = (next: Partial<RatingForm>) => v && form.change({ ...v, ...next });
  const none = <></>;
  return (
    <Sheet title="Low rating action" error={loadError} foot={<Foot form={form} canEdit={canEdit} problem={problem} />}
      now={v ? (v.on ? [
        { on: true, text: `${v.stars || "…"} stars or less, ${v.count || "…"} times within ${v.days || "…"} days` },
        { on: true, text: v.action === "suspend" ? "The driver is suspended. With a duty in hand, the office is told instead" : "The office is told" },
        servicesLine(v.skip),
      ] : [{ on: false, text: "Nothing happens on low ratings" }]) : []}
      help={<InfoTip title="Low rating action" what="What happens when a driver keeps getting low ratings." how="Checked each time a low rating comes in. Suspend works like the office's own Suspend ID; Reactivate ID undoes it." caution="A driver with a duty in hand is not suspended; the office is told instead." />}>
      <Lane icon="shield-alert" title="Rule" fieldsClass="up-two">
        <OnOff label="Act on repeated low ratings" checked={v?.on === true} disabled={locked} onChange={(on) => set({ on })} />
        <Choice label="Then" value={v?.action} disabled={locked} options={[["alert", "Tell the office"], ["suspend", "Suspend the driver"]] as const} onChange={(action) => set({ action })} />
      </Lane>
      <Lane icon="star" title="When">
        <Tile label="A rating of" unit="stars or less" info={none} value={v?.stars ?? ""} disabled={locked} inputMode="numeric" onChange={(x) => set({ stars: x.replace(/\D/g, "") })} />
        <Tile label="This many times" unit="ratings" info={none} value={v?.count ?? ""} disabled={locked} inputMode="numeric" onChange={(x) => set({ count: x.replace(/\D/g, "") })} />
        <Tile label="Within" unit="days" info={none} value={v?.days ?? ""} disabled={locked} inputMode="numeric" onChange={(x) => set({ days: x.replace(/\D/g, "") })} />
      </Lane>
      <Services skip={v?.skip ?? []} disabled={locked} onChange={(skip) => set({ skip })} />
    </Sheet>
  );
}

// ── Support numbers ──────────────────────────────────────────────────────

const SUPPORT_LANE = {
  nesam: ["contact-round", "NESAM Cabs customers"], people_taxi: ["contact-round", "People Taxi customers"],
  onewaycarrentals: ["contact-round", "One Way customers"], driver: ["car-front", "Drivers"], vendor: ["building", "Nesam Partners"],
} as const;

function SupportPage() {
  const { saved, loadError, save, canEdit } = useUpdates();
  const source = saved === undefined ? undefined : (Object.fromEntries(SUPPORT_AUDIENCES.map((a) => [a, supportRowOf(saved, a)])) as Record<SupportAudience, SupportRow>);
  const form = useForm<Record<SupportAudience, SupportRow>>(source, (support) => save({ support }));
  const all = form.value;
  const locked = !canEdit || !all || form.busy;
  const problem = all ? SUPPORT_AUDIENCES.map((a) => { const p = supportProblem(all[a]); return p ? `${SUPPORT_NAMES[a]}: ${p}` : ""; }).find(Boolean) ?? "" : "";
  const digits = (v: string) => v.replace(/\D/g, "").slice(-10);
  return (
    <Sheet title="Support numbers" error={loadError} foot={<Foot form={form} canEdit={canEdit} problem={problem} />}
      now={all ? SUPPORT_AUDIENCES.map((a) => {
        const row = all[a];
        const call = (row.on && row.phone) || BUILT_IN_SUPPORT[a];
        return { on: row.on, text: `${SUPPORT_LANE[a][1]}: call ${call}${row.on && row.whatsapp ? `, WhatsApp ${row.whatsapp}` : ""}${row.on ? "" : " (built-in)"}` };
      }) : []}
      help={<InfoTip title="Support numbers" what="The number each website and app shows for calling and WhatsApp." how="Switch a row on and save. Switched off, the built-in number is used. Leave WhatsApp empty to use the call number." caution="Google search text on the websites and the Terms & Privacy documents keep the number written in them." />}>
      {SUPPORT_AUDIENCES.map((a) => {
        const row = all?.[a];
        const set = (next: Partial<SupportRow>) => all && row && form.change({ ...all, [a]: { ...row, ...next } });
        return (
          <Lane key={a} icon={SUPPORT_LANE[a][0]} title={SUPPORT_LANE[a][1]} fieldsClass="up-three">
            <OnOff label="Use this number" checked={row?.on === true} disabled={locked} onChange={(on) => set({ on })} />
            <Field label="Call number" value={row?.phone ?? ""} disabled={locked} inputMode="numeric" placeholder={BUILT_IN_SUPPORT[a]} onChange={(v) => set({ phone: digits(v) })} />
            <Field label="WhatsApp number" value={row?.whatsapp ?? ""} disabled={locked} inputMode="numeric" placeholder="Same as call" onChange={(v) => set({ whatsapp: digits(v) })} />
          </Lane>
        );
      })}
    </Sheet>
  );
}

// ── TDS ──────────────────────────────────────────────────────────────────

const TDS_ROLES: TdsRole[] = ["driver", "vendor"];
type TdsForm = Record<TdsRole, { on: boolean; percent: string }>;

function TdsPage() {
  const { saved, loadError, save, canEdit } = useUpdates();
  const source = saved === undefined ? undefined : (Object.fromEntries(TDS_ROLES.map((role) => {
    const row = tdsRowOf(saved, role);
    return [role, { on: row.on, percent: row.percent ? String(row.percent) : "" }];
  })) as TdsForm);
  const form = useForm<TdsForm>(source, (v) => save({ tds: Object.fromEntries(TDS_ROLES.map((r) => [r, { on: v[r].on, percent: Number(v[r].percent) || 0 }])) }));
  const all = form.value;
  const locked = !canEdit || !all || form.busy;
  const bad = (p: string) => !(/^\d{1,2}(\.\d{1,2})?$/.test(p) && Number(p) > 0 && Number(p) <= 30);
  const wrong = all ? TDS_ROLES.find((r) => (all[r].on || all[r].percent) && bad(all[r].percent)) : undefined;
  const problem = wrong ? `${TDS_NAMES[wrong]}: enter a percentage up to 30` : "";
  return (
    <Sheet title="TDS on payouts" error={loadError} foot={<Foot form={form} canEdit={canEdit} problem={problem} />}
      now={all ? TDS_ROLES.map((role) => {
        const percent = Number(all[role].percent) || 0;
        const on = all[role].on && percent > 0;
        return { on, text: on ? `${TDS_NAMES[role]}: on a ₹1,000 payout, ₹${(1000 - percent * 10).toLocaleString("en-IN")} is transferred` : `${TDS_NAMES[role]}: no TDS` };
      }) : []}
      help={<InfoTip title="TDS on payouts" what="TDS taken from what is transferred to a partner." how="The whole payout leaves the wallet; the office transfers the amount less TDS and deposits the TDS. It applies to payouts requested or paid after saving." caution="Ask your auditor for the percentage. Partner apps built before this do not show the TDS line." />}>
      <div className="up-pair">
        {TDS_ROLES.map((role) => {
          const row = all?.[role];
          const set = (next: Partial<{ on: boolean; percent: string }>) => all && row && form.change({ ...all, [role]: { ...row, ...next } });
          return (
            <Lane key={role} icon={role === "driver" ? "car-front" : "building"} title={TDS_NAMES[role]} fieldsClass="up-two">
              <div className="rb-tile">
                <div className="rb-name"><span className="up-name">Deduct TDS</span></div>
                <div className={`rb-switch up-state ${row?.on === true ? "is-on" : ""}`}>
                  <label>{row?.on === true ? "On" : "Off"}<input type="checkbox" role="switch" aria-label={`Deduct TDS: ${TDS_NAMES[role]}`} checked={row?.on === true} disabled={locked} onChange={(e) => set({ on: e.target.checked })} /></label>
                </div>
              </div>
              <Tile label="TDS percentage" unit="%" placeholder="0" info={null} value={row?.percent ?? ""} disabled={locked} onChange={(v) => set({ percent: v.replace(/[^\d.]/g, "") })} />
            </Lane>
          );
        })}
      </div>
    </Sheet>
  );
}

// ── Deposit before a new duty ────────────────────────────────────────────

function DepositPage() {
  const { saved, loadError, save, canEdit } = useUpdates();
  const form = useForm<DepositGate>(saved === undefined ? undefined : depositGateOf(saved), (depositGate) => save({ depositGate }));
  const v = form.value;
  const locked = !canEdit || !v || form.busy;
  return (
    <Sheet title="Deposit before a new duty" error={loadError} foot={<Foot form={form} canEdit={canEdit} />}
      now={v ? [
        { on: v.vendor, text: v.vendor ? "Partners and Fleet Drivers: no new duty until the deposit is paid" : "Partners: deposit not checked here" },
        { on: v.driver, text: v.driver ? "Nesam Drivers: no new duty until the deposit is paid" : "Nesam Drivers: deposit not checked here" },
        ...(v.vendor || v.driver ? [{ on: false, text: "Counts only while the deposit is mandatory on the Security Deposit page" }] : []),
      ] : []}
      help={<InfoTip title="Deposit before a new duty" what="A partner who has not paid the mandatory deposit can see duties but cannot take, bid on or request one." how="The amounts and who must pay are set on the Security Deposit page; it counts only while the deposit is mandatory there. A fleet driver is covered by the Nesam partner's deposit." caution="Duties already taken and the office's own assignments are not affected." />}>
      <Lane icon="shield-check" title="No new duty until paid" fieldsClass="up-two">
        <OnOff label="Nesam Partners (and their Fleet Drivers)" checked={v?.vendor === true} disabled={locked} onChange={(vendor) => v && form.change({ ...v, vendor })} />
        <OnOff label="Nesam Drivers" checked={v?.driver === true} disabled={locked} onChange={(driver) => v && form.change({ ...v, driver })} />
      </Lane>
    </Sheet>
  );
}

// ── No-show share ────────────────────────────────────────────────────────

type ShareForm = Omit<NoShowShareRule, "driver" | "vendor"> & { driver: string; vendor: string };

function SharePage() {
  const { saved, loadError, save, canEdit } = useUpdates();
  const r = saved === undefined ? undefined : noShowShareOf(saved);
  const form = useForm<ShareForm>(r && { ...r, driver: r.driver ? String(r.driver) : "", vendor: r.vendor ? String(r.vendor) : "" }, (v) =>
    save({ noShowShare: { ...v, driver: Number(v.driver) || 0, vendor: Number(v.vendor) || 0 } }));
  const v = form.value;
  const locked = !canEdit || !v || form.busy;
  const max = v?.mode === "amount" ? 100000 : 100;
  const bad = (x: string) => x !== "" && !(Number(x) >= 0 && Number(x) <= max);
  const problem = !v ? "" : bad(v.driver) || bad(v.vendor) ? `Enter up to ${max}.` : v.on && !Number(v.driver) && !Number(v.vendor) ? "Enter a share before switching it on." : "";
  const set = (next: Partial<ShareForm>) => v && form.change({ ...v, ...next });
  const unit = v?.mode === "amount" ? "₹" : "%";
  return (
    <Sheet title="No-show share" error={loadError} foot={<Foot form={form} canEdit={canEdit} problem={problem} />}
      now={v ? (v.on ? [
        { on: Number(v.driver) > 0, text: `Nesam Drivers get ${v.mode === "amount" ? `₹${v.driver || 0}` : `${v.driver || 0}%`} of a paid no-show charge` },
        { on: Number(v.vendor) > 0, text: `Nesam Partners get ${v.mode === "amount" ? `₹${v.vendor || 0}` : `${v.vendor || 0}%`} of a paid no-show charge` },
        servicesLine(v.skip),
      ] : [{ on: false, text: "Partners get no share of a no-show charge" }]) : []}
      help={<InfoTip title="No-show share" what="The partner's part of the charge a customer pays for not turning up." how="Added to the wallet when the trip closes as a customer no-show. Only money the customer has actually paid is shared. A fleet trip pays the Nesam partner." caution="If you later refund the customer, reverse the wallet entry yourself. The charge itself is set under Rules & penalties." />}>
      <Lane icon="wallet" title="Share" fieldsClass="up-two">
        <OnOff label="Give partners a share" checked={v?.on === true} disabled={locked} onChange={(on) => set({ on })} />
        <Choice label="Share as" value={v?.mode} disabled={locked} options={[["percent", "Percentage"], ["amount", "Fixed rupees"]] as const} onChange={(mode) => set({ mode, driver: "", vendor: "" })} />
      </Lane>
      <Lane icon="indian-rupee" title="How much" fieldsClass="up-two">
        <Tile label="Nesam Drivers" unit={unit} info={null} value={v?.driver ?? ""} disabled={locked} inputMode="numeric" onChange={(x) => set({ driver: x.replace(/\D/g, "") })} />
        <Tile label="Nesam Partners" unit={unit} info={null} value={v?.vendor ?? ""} disabled={locked} inputMode="numeric" onChange={(x) => set({ vendor: x.replace(/\D/g, "") })} />
      </Lane>
      <Services skip={v?.skip ?? []} disabled={locked} onChange={(skip) => set({ skip })} />
    </Sheet>
  );
}

// ── Pay to confirm a cash duty ───────────────────────────────────────────

interface PayForm { on: boolean; minutes: string; penalty: string; maxOpen: string; skip: AutoPublishTripType[] }

function PayPage() {
  const { saved, loadError, save, canEdit } = useUpdates();
  const r = saved === undefined ? undefined : payToConfirmOf(saved);
  const form = useForm<PayForm>(r && { on: r.on, minutes: String(r.minutes), penalty: String(r.penalty), maxOpen: String(r.maxOpen), skip: r.skip }, (v) =>
    save({ payToConfirm: { on: v.on, minutes: Number(v.minutes), penalty: Number(v.penalty), maxOpen: Number(v.maxOpen), skip: v.skip } }));
  const v = form.value;
  const locked = !canEdit || !v || form.busy;
  const problem = !v ? ""
    : !(Number(v.minutes) >= PAY_MINUTES.min && Number(v.minutes) <= PAY_MINUTES.max) ? `Time to pay: ${PAY_MINUTES.min} to ${PAY_MINUTES.max} minutes.`
    : v.penalty === "" || Number(v.penalty) > PAY_PENALTY_MAX ? `Penalty: 0 to ${PAY_PENALTY_MAX} rupees.`
    : v.maxOpen === "" || Number(v.maxOpen) > PAY_MAX_OPEN ? `Duties without wallet money: 0 (no limit) to ${PAY_MAX_OPEN}.` : "";
  const maxOpen = Number(v?.maxOpen) || 0;
  const set = (next: Partial<PayForm>) => v && form.change({ ...v, ...next });
  return (
    <>
      <Sheet title="Pay to confirm" error={loadError} foot={<Foot form={form} canEdit={canEdit} problem={problem} />}
        now={v ? (v.on ? [
          { on: true, text: `Low wallet: a cash duty can still be taken, with ${v.minutes || "…"} minutes to pay` },
          { on: true, text: maxOpen ? `Up to ${maxOpen} unpaid ${maxOpen === 1 ? "duty" : "duties"} at a time; then pay first to take another` : "No limit on unpaid duties at a time" },
          { on: true, text: `Not paid: the duty goes back to Open Duties${Number(v.penalty) ? ` and ₹${v.penalty} is taken from the wallet` : ", with no penalty"}` },
          servicesLine(v.skip),
        ] : [{ on: false, text: "A cash duty needs the wallet minimum" }]) : []}
        help={<InfoTip title="Pay to confirm" what="A Nesam driver or partner with a low wallet may still take a cash duty, and pays NESAM's share right after." how="Only the amount their wallet does not cover is asked, by UPI or card. Not paid in time: the duty goes back to Open Duties and the penalty is taken from their wallet. If the customer or the office cancels, the payment is refunded to the same UPI or bank." caution="Online payment keys must be set up. Only apps updated for this can use it; older apps keep the wallet minimum. Immediate Local and Rental rides are not included. A deducted penalty is returned only by a wallet adjustment." />}>
        <Lane icon="wallet" title="Cash duties" fieldsClass="up-three">
          <OnOff label="Pay after accepting" checked={v?.on === true} disabled={locked} onChange={(on) => set({ on })} />
          <Tile label="Time to pay" unit="minutes" info={null} value={v?.minutes ?? ""} disabled={locked} inputMode="numeric" onChange={(x) => set({ minutes: x.replace(/\D/g, "") })} />
          <Tile label="Penalty if not paid" unit="₹" info={null} value={v?.penalty ?? ""} disabled={locked} inputMode="numeric" onChange={(x) => set({ penalty: x.replace(/\D/g, "") })} />
        </Lane>
        <Lane icon="car" title="Limit" fieldsClass="up-two">
          <Tile label="Duties without wallet money" unit="at a time" info={<InfoTip title="Duties without wallet money" what="How many cash duties a Nesam driver or partner may hold while their payment is still waiting." how="When they reach it, the next cash duty is refused until they pay for one or recharge the wallet. 0 means no limit." caution="Duties already taken are not affected." />} value={v?.maxOpen ?? ""} disabled={locked} inputMode="numeric" onChange={(x) => set({ maxOpen: x.replace(/\D/g, "") })} />
        </Lane>
        <Services skip={v?.skip ?? []} disabled={locked} onChange={(skip) => set({ skip })} />
      </Sheet>
      {useContext(OneSheet) ? null : <PayPayments />}
    </>
  );
}

// ── Full ledger download in the partner apps ─────────────────────────────

function LedgerAppsPage() {
  const { saved, loadError, save, canEdit } = useUpdates();
  const form = useForm<LedgerAccess>(saved === undefined ? undefined : ledgerAccessOf(saved), (ledgerAccess) => save({ ledgerAccess }));
  const v = form.value;
  const locked = !canEdit || !v || form.busy;
  return (
    <Sheet title="Ledger in apps" error={loadError} foot={<Foot form={form} canEdit={canEdit} />}
      now={v ? [
        { on: v.driver, text: v.driver ? "Driver app: ledger download on the Wallet page" : "Driver app: no ledger download" },
        { on: v.vendor, text: v.vendor ? "Partner app: ledger download on the Wallet page" : "Partner app: no ledger download" },
      ] : []}
      help={<InfoTip title="Ledger in apps" what="Shows a Ledger statement download on the Wallet page of the partner apps." how="Switched off, the section is not shown and the server refuses the download. Fleet drivers have no wallet, so they never see it." caution="The office can always download any ledger under Accounts → Statements." />}>
      <Lane icon="files" title="Download" fieldsClass="up-two">
        <OnOff label="Nesam Driver app" checked={v?.driver === true} disabled={locked} onChange={(driver) => v && form.change({ ...v, driver })} />
        <OnOff label="Nesam Partner app" checked={v?.vendor === true} disabled={locked} onChange={(vendor) => v && form.change({ ...v, vendor })} />
      </Lane>
    </Sheet>
  );
}

// ── Pause new work ───────────────────────────────────────────────────────

type PauseForm = Record<PauseKey, PauseRule>;

function PausePage() {
  const { saved, loadError, save, canEdit } = useUpdates();
  const form = useForm<PauseForm>(saved === undefined ? undefined : { customer: pauseRuleOf(saved, "customer"), partner: pauseRuleOf(saved, "partner") }, (pause) => save({ pause }));
  const v = form.value;
  const locked = !canEdit || !v || form.busy;
  const set = (key: PauseKey, patch: Partial<PauseRule>) => v && form.change({ ...v, [key]: { ...v[key], ...patch } });
  return (
    <Sheet title="Pause new work" error={loadError} foot={<Foot form={form} canEdit={canEdit} />}
      now={v ? [
        v.customer.on ? { on: true, text: "New bookings are stopped. Customers see:", quote: v.customer.message || PAUSE_DEFAULT_MESSAGE.customer } : { on: false, text: "Customers can book as usual" },
        v.partner.on ? { on: true, text: "New duties are stopped. Partners see:", quote: v.partner.message || PAUSE_DEFAULT_MESSAGE.partner } : { on: false, text: "Partners can take duties as usual" },
      ] : []}
      help={<InfoTip title="Pause new work" what="Stops customers starting a new booking, or partners taking a new duty, until you switch it back on." how="The server refuses the new request and shows your words. Running trips, wallets, payouts and every office screen keep working. Office staff can still make bookings." caution="Switch it off again when you are done; nothing switches it off by itself." />}>
      <Lane icon="users" title="Customers" fieldsClass="up-two">
        <OnOff label="Pause new bookings (all three websites)" checked={v?.customer.on === true} disabled={locked} onChange={(on) => set("customer", { on })} />
        <Field label="Words shown to customers" value={v?.customer.message ?? ""} disabled={locked} placeholder={PAUSE_DEFAULT_MESSAGE.customer} onChange={(message) => set("customer", { message: message.slice(0, PAUSE_MESSAGE_MAX) })} />
      </Lane>
      <Lane icon="car" title="Partners" fieldsClass="up-two">
        <OnOff label="Pause new duties (take, bid, start local duty)" checked={v?.partner.on === true} disabled={locked} onChange={(on) => set("partner", { on })} />
        <Field label="Words shown to partners" value={v?.partner.message ?? ""} disabled={locked} placeholder={PAUSE_DEFAULT_MESSAGE.partner} onChange={(message) => set("partner", { message: message.slice(0, PAUSE_MESSAGE_MAX) })} />
      </Lane>
    </Sheet>
  );
}

// ── Expired papers take a driver offline ─────────────────────────────────

function ExpiryPage() {
  const { saved, loadError, save, canEdit } = useUpdates();
  const form = useForm<{ on: boolean }>(saved === undefined ? undefined : { on: expiryOfflineOn(saved) }, ({ on }) => save({ expiryOffline: { on } }));
  const v = form.value;
  const locked = !canEdit || !v || form.busy;
  return (
    <Sheet title="Expired papers" error={loadError} foot={<Foot form={form} canEdit={canEdit} />}
      now={v ? [v.on
        ? { on: true, text: "A driver with an expired paper is taken offline, never during a trip" }
        : { on: false, text: "Reminders only; a duty is refused when a paper ends before the trip does" }] : []}
      help={<InfoTip title="Expired papers" what="When a driver's licence, or a paper of the vehicle they drive (insurance, fitness, permit, PUC, registration), passes its end date, the driver is taken offline." how="The check runs every few minutes. The driver is told once and can go online again after the renewal is uploaded and approved. A driver on a trip is never touched." caution="Switched off, drivers get the 20 / 7 / 3 / 1 day reminders and a duty is refused only when a paper ends before the trip does." />}>
      <Lane icon="timer" title="Offline on expiry" fieldsClass="up-two">
        <OnOff label="Take a driver offline when a paper expires" checked={v?.on === true} disabled={locked} onChange={(on) => v && form.change({ on })} />
      </Lane>
    </Sheet>
  );
}

// ── Service area ─────────────────────────────────────────────────────────

function AreaPage() {
  const { saved, loadError, save, canEdit } = useUpdates();
  // Every state is written, an empty list for one with nothing switched off, so a service switched back on really leaves the saved record.
  const form = useForm<ServiceArea>(saved === undefined ? undefined : serviceAreaOf(saved), (serviceArea) => save({ serviceArea: { ...serviceArea, closed: Object.fromEntries(GST_STATES.map(([code]) => [code, serviceArea.closed[code] ?? []])) } }));
  const v = form.value;
  const locked = !canEdit || !v || form.busy;
  const problem = v && v.on && v.states.length === 0 ? "Choose at least one state, or switch it off." : "";
  const toggle = (code: string, on: boolean) => v && form.change({ ...v, states: on ? [...v.states, code] : v.states.filter((s) => s !== code) });
  return (
    <Sheet title="Service area" error={loadError} foot={<Foot form={form} canEdit={canEdit} problem={problem} />}
      now={v ? (v.on && v.states.length ? [
        { on: true, text: `Pickup only from: ${GST_STATES.filter(([code]) => v.states.includes(code)).map(([, name]) => name).join(", ")}` },
        { on: true, text: "Anywhere else, customers see:", quote: v.message || SERVICE_AREA_DEFAULT_MESSAGE },
        ...GST_STATES.filter(([code]) => v.states.includes(code) && (v.closed[code]?.length ?? 0) > 0).map(([code, name]) => ({ on: true, text: `${name}: no ${v.closed[code]!.map((k) => SERVICE_LABELS[k]).join(", ")}` })),
      ] : [{ on: false, text: "Pickup from every place is allowed" }]) : []}
      help={<InfoTip title="Service area" what="Customers can start a booking only from a pickup place inside the states you tick." how="The server checks the pickup state when the booking is made and shows your words. A place whose state cannot be found is never refused. Office staff can book from anywhere." caution="Bookings already made are not touched. Switched off, or with no state ticked, every place is allowed." />}>
      <Lane icon="map" title="Pickup states" fieldsClass="up-wide up-two">
        <OnOff label="Only serve the states ticked below" checked={v?.on === true} disabled={locked} onChange={(on) => v && form.change({ ...v, on })} />
        <Field label="Words shown to customers" value={v?.message ?? ""} disabled={locked} placeholder={SERVICE_AREA_DEFAULT_MESSAGE} onChange={(message) => v && form.change({ ...v, message: message.slice(0, 160) })} />
      </Lane>
      <Lane icon="route" title="States and their services" fieldsClass="up-wide up-three">
        <StateServices value={v} disabled={locked || !v?.on} onToggleState={toggle} onChange={form.change} />
      </Lane>
    </Sheet>
  );
}

// ── One phone, many IDs ──────────────────────────────────────────────────

type PhonesForm = Record<SharedPhoneWho, SharedPhoneRule>;
const PHONE_WHO_LABEL: Record<SharedPhoneWho, string> = { driver: "NESAM Driver", fleet: "Fleet Driver", vendor: "NESAM Partner" };

function PhonesPage() {
  const { saved, loadError, save, canEdit } = useUpdates();
  const read = (s: unknown): PhonesForm => Object.fromEntries(SHARED_PHONE_WHO.map((w) => [w, sharedPhoneRuleOf(s, w)])) as PhonesForm;
  const form = useForm<PhonesForm>(saved === undefined ? undefined : read(saved), (sharedPhones) => save({ sharedPhones }));
  const v = form.value;
  const locked = !canEdit || !v || form.busy;
  const bad = v ? SHARED_PHONE_WHO.find((w) => v[w].on && (v[w].maxIds < SHARED_PHONE_LIMITS.min || v[w].maxIds > SHARED_PHONE_LIMITS.max)) : undefined;
  const problem = bad ? `${PHONE_WHO_LABEL[bad]}: IDs per phone must be from 1 to 10.` : "";
  const set = (w: SharedPhoneWho, patch: Partial<SharedPhoneRule>) => v && form.change({ ...v, [w]: { ...v[w], ...patch } });
  return (
    <Sheet title="Shared phones" cols="three" error={loadError} foot={<Foot form={form} canEdit={canEdit} problem={problem} />}
      now={v ? SHARED_PHONE_WHO.map((w) => ({ on: v[w].on, text: v[w].on ? `${PHONE_WHO_LABEL[w]}: more than ${v[w].maxIds || "…"} IDs on a phone, ${v[w].action === "block" ? "the office is told and the sign-in refused" : "the office is told"}` : `${PHONE_WHO_LABEL[w]}: not watched` })) : []}
      help={<InfoTip title="Shared phones" what="Watches for one phone being signed in under many IDs. Each kind of ID has its own switch, its own limit and its own action." how="When an ID signs in on a phone that already serves too many other IDs, the office is told. If you choose to refuse, that sign-in is refused and the person sees that the office has blocked the phone. The list of shared phones is in Security & Audit → Shared phones." caution="A family phone or a handed-over phone is normal, so start with 'Tell the office' and a limit of 2 or 3. Only phones running a new app build report themselves. A Fleet Driver is a driver who belongs to a NESAM Partner." />}>
      {SHARED_PHONE_WHO.map((w) => (
        <Lane key={w} icon="smartphone" title={PHONE_WHO_LABEL[w]} fieldsClass="up-three">
          <OnOff label="Watch for shared phones" checked={v?.[w].on === true} disabled={locked} onChange={(on) => set(w, { on })} />
          <Tile label="IDs allowed on one phone" unit="IDs" info={null} value={v?.[w].maxIds ? String(v[w].maxIds) : ""} disabled={locked || !v?.[w].on} inputMode="numeric" onChange={(x) => set(w, { maxIds: Number(x.replace(/D/g, "")) || 0 })} />
          <Choice label="When it is passed" value={v?.[w].action} disabled={locked || !v?.[w].on} options={[["alert", "Tell the office"], ["block", "Tell the office and refuse"]] as const} onChange={(action) => set(w, { action })} />
        </Lane>
      ))}
    </Sheet>
  );
}

// ── Commission for duties with no partner rate ───────────────────────────

type CommissionForm = Record<AutoPublishTripType, CommissionRow>;
const money0 = (n: number) => "₹" + Math.round(n).toLocaleString("en-IN");

function CommissionPage() {
  const { saved, loadError, save, canEdit } = useUpdates();
  const read = (s: unknown): CommissionForm => Object.fromEntries(AUTO_PUBLISH_TRIP_TYPES.map((t) => [t, commissionRowOf(s, t)])) as CommissionForm;
  const form = useForm<CommissionForm>(saved === undefined ? undefined : read(saved), (commission) => save({ commission }));
  const [fare, setFare] = useState("10000");
  const [service, setService] = useState<AutoPublishTripType>(AUTO_PUBLISH_TRIP_TYPES[0]!);
  const [draft, setDraft] = useState<Partial<Record<AutoPublishTripType, string>>>({});
  const v = form.value;
  const locked = !canEdit || !v || form.busy;
  const bad = v ? AUTO_PUBLISH_TRIP_TYPES.find((t) => v[t].on && !validCommissionPercent(v[t].percent)) : undefined;
  const problem = bad ? `${AUTO_PUBLISH_TRIP_LABEL[bad]}: enter a percentage above 0 and up to ${COMMISSION_MAX} (one decimal at most).` : "";
  const set = (t: AutoPublishTripType, patch: Partial<CommissionRow>) => v && form.change({ ...v, [t]: { ...v[t], ...patch } });
  const amount = Number(fare.replace(/\D/g, "")) || 0;
  const row = v?.[service];
  const keep = row?.on && validCommissionPercent(row.percent) ? (amount * row.percent) / 100 : 0;
  return (
    <Sheet title="Commission" error={loadError} foot={<Foot form={form} canEdit={canEdit} problem={problem} />}
      help={<InfoTip title="Commission" what="For a duty that has no partner rate, NESAM keeps a percentage of the fare (without GST) and the partner gets the rest." how="Switch a service on and give its percentage. It is used only when the duty has no partner rate in Fare Settings and no older commission applies. A duty that already has a partner rate is never changed, and a duty already agreed keeps its payout." caution="Switched off, a duty with no partner rate still asks for a payout to be entered, exactly as today. The percentage is taken on the fare before GST." />}>
      <div className="cm-grid">
        <div>
          {AUTO_PUBLISH_TRIP_TYPES.map((t) => (
            <div className="cm-row" key={t}>
              <div className="cm-ic" aria-hidden="true">{AUTO_PUBLISH_TRIP_LABEL[t][0]}</div>
              <div className="cm-name"><b>{AUTO_PUBLISH_TRIP_LABEL[t]}</b><small>{v?.[t].on ? "Commission applies" : "Off"}</small></div>
              <span className="cm-of">of the fare</span>
              <div className="cm-pct">
                <input aria-label={`${AUTO_PUBLISH_TRIP_LABEL[t]} percentage`} inputMode="decimal" value={draft[t] ?? (v?.[t].percent ? String(v[t].percent) : "")} disabled={locked || !v?.[t].on}
                  onChange={(e) => { const text = e.target.value.replace(/[^\d.]/g, "").slice(0, 4); setDraft((d) => ({ ...d, [t]: text })); set(t, { percent: Number(text) || 0 }); }} /> %
              </div>
              <label className="cm-sw"><input type="checkbox" role="switch" aria-label={`${AUTO_PUBLISH_TRIP_LABEL[t]} commission`} checked={v?.[t].on === true} disabled={locked} onChange={(e) => set(t, { on: e.target.checked })} /><i /></label>
            </div>
          ))}
        </div>
        <div className="cm-calc">
          <h4>Example</h4>
          <div className="cm-r"><span>Fare before GST ₹</span><input aria-label="Example fare" inputMode="numeric" value={fare} onChange={(e) => setFare(e.target.value.replace(/\D/g, "").slice(0, 7))} /></div>
          <div className="cm-r"><span>Service</span><select aria-label="Example service" value={service} onChange={(e) => setService(e.target.value as AutoPublishTripType)}>{AUTO_PUBLISH_TRIP_TYPES.map((t) => <option key={t} value={t}>{AUTO_PUBLISH_TRIP_LABEL[t]}</option>)}</select></div>
          <div className="cm-r"><span>NESAM keeps</span><span>{row?.on && keep ? `${money0(keep)} (${row.percent}%)` : "Nothing (off)"}</span></div>
          <div className="cm-r"><span>Partner gets</span><span>{row?.on && keep ? money0(amount - keep) : "The partner rate applies"}</span></div>
        </div>
      </div>
      <p className="cm-note">Used only for duties that have <b>no partner rate</b>. A duty with a partner rate is never changed.</p>
    </Sheet>
  );
}

// ── Weekly incentive ─────────────────────────────────────────────────────

function IncentivePage() {
  const { saved, loadError, save, canEdit } = useUpdates();
  const form = useForm<IncentiveSettings>(saved === undefined ? undefined : incentiveSettingsOf(saved), (v) => save({ incentive: incentiveToSave(v, saved) }));
  const v = form.value;
  const locked = !canEdit || !v || form.busy;
  return (
    <Sheet title="Incentives" now={v ? [
        ...INCENTIVE_KINDS.map((k) => ({ on: v.plans[k].on, text: `${INCENTIVE_NAMES[k]}: ${v.plans[k].on ? (k === "score" ? "paid every month" : "paid every week") : "off"}` })),
        { on: v.cap > 0, text: v.cap ? `Most in one payout: ₹${v.cap.toLocaleString("en-IN")}` : "No limit on one payout" },
      ] : []} error={loadError} foot={<Foot form={form} canEdit={canEdit} problem={v ? incentiveProblem(v) : ""} />}
      help={<InfoTip title="Incentives" what="Bonuses paid into the wallet of a Nesam Driver or Nesam Partner. Weekly ones are for Monday to Sunday, India time; the score bonus is for a calendar month." how="Checked once after the week or month ends, with the ratings and records saved by then. Each partner gets each bonus once. One switched on today is paid for the running week or month, never for one already over. On time counts only arrivals the app recorded. Services choose which trips count; the NESAM Score itself covers all trips." caution="This pays real money. Fleet drivers have no wallet, so their trips count for their partner. Start with small amounts and watch the first week." />}>
      {v ? <IncentivePlans value={v} disabled={locked} onChange={form.change} /> : null}
      <Lane icon="timer" title="This week" fieldsClass="up-wide up-one">
        <WeekBoard saved={saved} canEdit={canEdit} />
      </Lane>
    </Sheet>
  );
}

// ── Old photos, deleted by hand ──────────────────────────────────────────

interface Preview { count: number; megabytes: number; kept: number; complete: boolean; perRun: number }
interface Done { count: number; megabytes: number; remaining: number; complete: boolean }

function PhotosPage() {
  const master = useAccess().isSuper;
  const [days, setDays] = useState("180");
  const [trip, setTrip] = useState(true);
  const [duty, setDuty] = useState(true);
  const [found, setFound] = useState<Preview | null>(null);
  const [word, setWord] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const input = { days: Number(days), trip, duty };
  const problem = !(Number(days) >= CLEANUP_MIN_DAYS) ? `At least ${CLEANUP_MIN_DAYS} days.` : !trip && !duty ? "Choose which photos." : "";
  // A changed choice needs a fresh count before anything can be deleted.
  const reset = () => { setFound(null); setWord(""); setMsg(null); };
  const run = async (fn: () => Promise<void>) => {
    setBusy(true); setMsg(null);
    try { await fn(); } catch (e) { setMsg({ ok: false, text: e instanceof ActionError ? e.message : "That did not work. Please try again." }); } finally { setBusy(false); }
  };
  const check = () => run(async () => setFound(await callFunction<typeof input, Preview>("previewPhotoCleanup", input, 90000)));
  const remove = () => run(async () => {
    const r = await callFunction<typeof input & { confirm: string }, Done>("runPhotoCleanup", { ...input, confirm: word }, 90000);
    setFound(null); setWord("");
    setMsg({ ok: true, text: `${r.count} photos deleted (${r.megabytes} MB).${r.remaining || !r.complete ? " More are left: check again." : ""}` });
  });
  return (
    <Sheet title="Delete old photos" now={[
        { on: trip || duty, text: trip || duty ? `${[trip ? "Trip photos" : "", duty ? "On-duty selfies" : ""].filter(Boolean).join(" and ")} older than ${days || "…"} days` : "No photos chosen" },
        { on: false, text: "Nothing is deleted until you check, type DELETE and press Delete" },
      ]} help={<InfoTip title="Delete old photos" what="Removes old trip and duty photos from storage, only when you press Delete." how={`Trip photos are the selfie, vehicle and odometer photos. Choose at least ${CLEANUP_MIN_DAYS} days, check first, then type DELETE. Licences, vehicle papers and toll receipts are never touched. Trips that are unfinished, under review or have a penalty keep their photos.`} caution="Deleted photos cannot be brought back." />}
      foot={<>
        {msg ? <div className="rb-note"><Notice tone={msg.ok ? "ok" : "error"}>{msg.text}</Notice></div> : null}
        <div className="rb-foot up-foot">
          {master ? <button type="button" disabled={busy || !!problem} onClick={() => void check()}>{busy ? "Working…" : "Check how many"}</button> : <p>Only the Master account can delete photos.</p>}
        </div>
      </>}>
      <Lane icon="files" title="Old photos" fieldsClass="up-three">
        <OnOff label="Trip photos" checked={trip} disabled={!master || busy} onChange={(x) => { setTrip(x); reset(); }} />
        <OnOff label="On-duty selfies" checked={duty} disabled={!master || busy} onChange={(x) => { setDuty(x); reset(); }} />
        <Tile label="Older than" unit="days" info={null} value={days} disabled={!master || busy} inputMode="numeric" onChange={(x) => { setDays(x.replace(/D/g, "")); reset(); }} />
      </Lane>
      {problem ? <p className="rb-error" role="alert">{problem}</p> : null}
      {found ? (
        <div className="up-result">
          <strong>{found.count} photos · {found.megabytes} MB</strong>
          <span>{found.kept ? `${found.kept} kept as evidence. ` : ""}{!found.complete ? "There is more to look through; delete these and check again. " : ""}{found.count > found.perRun ? `${found.perRun} are deleted each time.` : ""}</span>
          {found.count ? (
            <div>
              <input value={word} placeholder="Type DELETE" aria-label="Type DELETE to confirm" disabled={busy} onChange={(e) => setWord(e.target.value.toUpperCase())} />
              <button type="button" disabled={busy || word !== "DELETE"} onClick={() => void remove()}>Delete</button>
            </div>
          ) : null}
        </div>
      ) : null}
    </Sheet>
  );
}

// ── Inbox (Operations → Inbox) ───────────────────────────────────────────

function InboxPage() {
  const { saved, loadError, save, canEdit } = useUpdates();
  const form = useForm<InboxSettings>(saved === undefined ? undefined : inboxSettingsOf(saved), (inbox) => save({ inbox }));
  const v = form.value;
  return (
    <Sheet title="Inbox" error={loadError} foot={<Foot form={form} canEdit={canEdit} problem={v ? inboxProblem(v) ?? "" : ""} />}
      help={<InfoTip title="Inbox" what="Every control of Operations → Inbox: reply time, alerts, who can give a message to whom, which reply buttons show, the three views and the quick-reply templates." how="Saved here, applied on the next open of the Inbox. Nothing here changes a customer's booking or money. The first switched-on quick reply is the Focus suggestion." caution="These are read by the admin panel only. WhatsApp and Email cannot be switched on from here: WhatsApp needs the Meta business account and an approved number, Email needs the support mailbox. Replies by Email already go out from the server." />}>
      {v ? <InboxDesk value={v} disabled={!canEdit || form.busy} onChange={form.change} /> : <p className="up-empty">Loading…</p>}
    </Sheet>
  );
}

/** The small switch pages that can be shown together, by page id. */
const SWITCH_PAGES: Record<string, () => ReactNode> = {
  "updates-tds": TdsPage, "updates-deposit": DepositPage, "updates-share": SharePage, "updates-ledger": LedgerAppsPage, "updates-pause": PausePage,
  "updates-sos": SosPage, "updates-rating": RatingPage, "updates-expiry": ExpiryPage, "updates-phones": PhonesPage, "updates-photos": PhotosPage, "updates-pay": PayPage,
  "updates-support": SupportPage, "updates-area": AreaPage, "updates-commission": CommissionPage,
};

/** The chosen switches in one white sheet, one under another, with one Save at the bottom for every change. */
export function SwitchSheet({ ids }: { ids: string[] }) {
  const [parts, setParts] = useState<Map<string, Part>>(new Map());
  const [saving, setSaving] = useState(false);
  const set = useCallback((id: string, part: Part | null) => setParts((prev) => {
    const next = new Map(prev);
    if (part) next.set(id, part); else next.delete(id);
    return next;
  }), []);
  const ctx = useMemo(() => ({ set }), [set]);
  const all = [...parts.values()];
  const changed = all.filter((p) => p.dirty);
  const problem = changed.find((p) => p.problem)?.problem ?? "";
  const canEdit = all.some((p) => p.canEdit);
  const saveAll = async () => {
    setSaving(true);
    try { for (const p of changed) await p.submit(); } finally { setSaving(false); }
  };
  return (
    <div className="up-page up-switches">
      <OneSheet.Provider value={ctx}>
        <div className="rb-sheet up-sheet up-one">
          {ids.map((id) => { const Page = SWITCH_PAGES[id]!; return <div key={id} id={`hubpart-${id}`} className="up-section"><Page /></div>; })}
          <div className="rb-foot up-foot up-all">
            {problem ? <p className="rb-error" role="alert">{problem}</p> : null}
            {canEdit
              ? <button type="button" onClick={() => void saveAll()} disabled={!changed.length || !!problem || saving || all.some((p) => p.busy)}>{saving ? "Saving…" : changed.length ? `Save ${changed.length} change${changed.length === 1 ? "" : "s"}` : "Save"}</button>
              : <p>Changing these needs system access.</p>}
          </div>
        </div>
      </OneSheet.Provider>
      {ids.includes("updates-pay") ? <PayPayments /> : null}
    </div>
  );
}

const PAGE = { inbox: InboxPage, sos: SosPage, app: AppPage, rating: RatingPage, support: SupportPage, tds: TdsPage, deposit: DepositPage, share: SharePage, photos: PhotosPage, pay: PayPage, ledger: LedgerAppsPage, pause: PausePage, expiry: ExpiryPage, area: AreaPage, incentive: IncentivePage, phones: PhonesPage, commission: CommissionPage };

/** Sidebar → Updates. Every switch here is read by the server or the apps; all are off until saved on. */
export default function Updates({ section }: { section: UpdatesSection }) {
  const Page = PAGE[section];
  return <div className="up-page"><Page /></div>;
}
