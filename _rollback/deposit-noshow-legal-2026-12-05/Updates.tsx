import { useEffect, useState, type ReactNode } from "react";
import { doc, serverTimestamp, setDoc } from "firebase/firestore";
import { db } from "../services/firebase";
import { describeDataError, subscribeToDocument } from "../services/adminFirestoreService";
import { ActionError, callFunction } from "../services/callables";
import { useCan, useCanDo } from "../components/AccessContext";
import { Notice } from "../components/FormKit";
import { Lane, Tile } from "../components/RuleBoard";
import InfoTip from "../components/ui/InfoTip";
import { AUTO_PUBLISH_TRIP_LABEL, AUTO_PUBLISH_TRIP_TYPES, type AutoPublishTripType } from "../domain/publishing";
import {
  APP_NAMES, appUpdateProblem, appUpdateRuleOf, lowRatingRuleOf, sosRuleOf, type AppKey, type AppUpdateRule, type LowRatingRule, type SosRule,
  BUILT_IN_SUPPORT, SUPPORT_AUDIENCES, SUPPORT_NAMES, supportProblem, supportRowOf, TDS_NAMES, tdsRowOf, type SupportAudience, type SupportRow, type TdsRole,
} from "../domain/updates";
import "../styles/ruleBoard.css";
import "../styles/updates.css";

export type UpdatesSection = "sos" | "app" | "rating" | "support" | "tds";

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

function Sheet({ title, help, error, children, foot }: { title: string; help: ReactNode; error?: string | null; children: ReactNode; foot: ReactNode }) {
  return (
    <div className="rb-sheet up-sheet">
      <div className="rb-head"><h3>{title}</h3>{help}</div>
      {error ? <div className="rb-note"><Notice tone="error">{error}</Notice></div> : null}
      {children}
      {foot}
    </div>
  );
}

function Foot({ form, canEdit, problem = "" }: { form: { dirty: boolean; busy: boolean; submit: () => void; msg: { ok: boolean; text: string } | null }; canEdit: boolean; problem?: string }) {
  return (
    <>
      {problem && form.dirty ? <p className="rb-error" role="alert">{problem}</p> : null}
      {form.msg ? <div className="rb-note"><Notice tone={form.msg.ok ? "ok" : "error"}>{form.msg.text}</Notice></div> : null}
      <div className="rb-foot">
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

/** One switch for each of the six services; a new service starts switched on. */
function Services({ skip, disabled, onChange }: { skip: AutoPublishTripType[]; disabled: boolean; onChange: (skip: AutoPublishTripType[]) => void }) {
  return (
    <div className="up-services" role="group" aria-label="Services">
      <h4>Services</h4>
      <div>
        {AUTO_PUBLISH_TRIP_TYPES.map((type) => (
          <OnOff key={type} label={AUTO_PUBLISH_TRIP_LABEL[type]} checked={!skip.includes(type)} disabled={disabled}
            onChange={(on) => onChange(AUTO_PUBLISH_TRIP_TYPES.filter((t) => (t === type ? !on : skip.includes(t))))} />
        ))}
      </div>
    </div>
  );
}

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
        help={<InfoTip title="SOS" what="What happens when a customer or a driver presses SOS." how="The office contacts below are emailed (and WhatsApped where set up). The alert also appears in Support." caution="The admin panel gets no phone notification: save at least one contact and send a test." />}>
        <div className="up-switches">
          <OnOff label="Tell the office when a customer presses SOS" checked={rule?.officeAlert === true} disabled={locked} onChange={(officeAlert) => rule && form.change({ ...rule, officeAlert })} />
          <OnOff label="SOS button in the Driver app" checked={rule?.driverSos === true} disabled={locked} onChange={(driverSos) => rule && form.change({ ...rule, driverSos })} />
        </div>
        <Services skip={rule?.skip ?? []} disabled={locked} onChange={(skip) => rule && form.change({ ...rule, skip })} />
      </Sheet>
      <Sheet title="SOS contacts" error={contactError}
        help={<InfoTip title="SOS contacts" what="Who gets the SOS message." how="Up to five emails and five mobile numbers, separated by commas. WhatsApp works only if the server has WhatsApp set up." />}
        foot={<>
          <Foot form={contacts} canEdit={canEdit && stored !== undefined} />
          {test ? <div className="rb-note"><Notice tone={test.ok ? "ok" : "error"}>{test.text}</Notice></div> : null}
          <div className="up-test"><button type="button" disabled={!canEdit || testing || contacts.dirty || !stored} onClick={() => void sendTest()}>{testing ? "Sending…" : "Send test"}</button></div>
        </>}>
        <div className="up-fields">
          <label>Email addresses<input value={contacts.value?.emails ?? ""} disabled={!canEdit || !contacts.value} placeholder="office@example.com" onChange={(e) => contacts.value && contacts.change({ ...contacts.value, emails: e.target.value })} /></label>
          <label>WhatsApp numbers<input value={contacts.value?.phones ?? ""} disabled={!canEdit || !contacts.value} inputMode="tel" placeholder="9876543210" onChange={(e) => contacts.value && contacts.change({ ...contacts.value, phones: e.target.value })} /></label>
        </div>
      </Sheet>
    </>
  );
}

// ── Forced app update ────────────────────────────────────────────────────

const APPS: AppKey[] = ["driver", "vendor", "customer"];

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
    <Sheet title="Forced app update" error={loadError} foot={<Foot form={form} canEdit={canEdit} problem={problem} />}
      help={<InfoTip title="Forced app update" what="A phone app older than the version here cannot be used until it is updated." how="Set the version only after that version is in the store. A driver on a trip finishes it first." caution="Only app versions built from now on obey this. Websites are always up to date." />}>
      {APPS.map((a) => {
        const rule = all?.[a];
        const set = (next: Partial<AppUpdateRule>) => all && rule && form.change({ ...all, [a]: { ...rule, ...next } });
        return (
          <section key={a} className="up-app" aria-label={APP_NAMES[a]}>
            <OnOff label={APP_NAMES[a]} checked={rule?.on === true} disabled={locked} onChange={(on) => set({ on })} />
            <div className="up-fields">
              <label>Oldest version allowed<input value={rule?.minVersion ?? ""} disabled={locked} placeholder="1.0.1" inputMode="decimal" onChange={(e) => set({ minVersion: e.target.value.replace(/[^\d.]/g, "") })} /></label>
              <label>Store link<input value={rule?.url ?? ""} disabled={locked} onChange={(e) => set({ url: e.target.value })} /></label>
            </div>
          </section>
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
      help={<InfoTip title="Low rating action" what="What happens when a driver keeps getting low ratings." how="Checked each time a low rating comes in. Suspend works like the office's own Suspend ID; Reactivate ID undoes it." caution="A driver with a duty in hand is not suspended; the office is told instead." />}>
      <div className="up-switches"><OnOff label="Act on repeated low ratings" checked={v?.on === true} disabled={locked} onChange={(on) => set({ on })} /></div>
      <Lane icon="star" title="When">
        <Tile label="A rating of" unit="stars or less" info={none} value={v?.stars ?? ""} disabled={locked} inputMode="numeric" onChange={(x) => set({ stars: x.replace(/\D/g, "") })} />
        <Tile label="This many times" unit="ratings" info={none} value={v?.count ?? ""} disabled={locked} inputMode="numeric" onChange={(x) => set({ count: x.replace(/\D/g, "") })} />
        <Tile label="Within" unit="days" info={none} value={v?.days ?? ""} disabled={locked} inputMode="numeric" onChange={(x) => set({ days: x.replace(/\D/g, "") })} />
      </Lane>
      <div className="up-choice">
        <h4>Then</h4>
        <div className="rb-seg" role="radiogroup" aria-label="What happens">
          {([["alert", "Tell the office"], ["suspend", "Suspend the driver"]] as const).map(([value, text]) => (
            <button key={value} type="button" role="radio" aria-checked={v?.action === value} disabled={locked} onClick={() => set({ action: value })}>{text}</button>
          ))}
        </div>
      </div>
      <Services skip={v?.skip ?? []} disabled={locked} onChange={(skip) => set({ skip })} />
    </Sheet>
  );
}

// ── Support numbers ──────────────────────────────────────────────────────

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
      help={<InfoTip title="Support numbers" what="The number each website and app shows for calling and WhatsApp." how="Switch a row on and save. Switched off, the built-in number is used. Leave WhatsApp empty to use the call number." caution="Google search text on the websites and the Terms & Privacy documents keep the number written in them." />}>
      {SUPPORT_AUDIENCES.map((a) => {
        const row = all?.[a];
        const set = (next: Partial<SupportRow>) => all && row && form.change({ ...all, [a]: { ...row, ...next } });
        return (
          <section key={a} className="up-app" aria-label={SUPPORT_NAMES[a]}>
            <OnOff label={SUPPORT_NAMES[a]} checked={row?.on === true} disabled={locked} onChange={(on) => set({ on })} />
            <div className="up-fields">
              <label>Call number<input value={row?.phone ?? ""} disabled={locked} inputMode="numeric" placeholder={BUILT_IN_SUPPORT[a]} onChange={(e) => set({ phone: digits(e.target.value) })} /></label>
              <label>WhatsApp number<input value={row?.whatsapp ?? ""} disabled={locked} inputMode="numeric" placeholder="Same as call number" onChange={(e) => set({ whatsapp: digits(e.target.value) })} /></label>
            </div>
          </section>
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
      help={<InfoTip title="TDS on payouts" what="TDS taken from what is transferred to a partner." how="The whole payout leaves the wallet; the office transfers the amount less TDS and deposits the TDS. It applies to payouts requested or paid after saving." caution="Ask your auditor for the percentage. Partner apps built before this do not show the TDS line." />}>
      {TDS_ROLES.map((role) => {
        const row = all?.[role];
        const set = (next: Partial<{ on: boolean; percent: string }>) => all && row && form.change({ ...all, [role]: { ...row, ...next } });
        return (
          <section key={role} className="up-app" aria-label={TDS_NAMES[role]}>
            <OnOff label={TDS_NAMES[role]} checked={row?.on === true} disabled={locked} onChange={(on) => set({ on })} />
            <div className="up-fields up-one">
              <label>TDS percentage<input value={row?.percent ?? ""} disabled={locked} inputMode="decimal" placeholder="1" onChange={(e) => set({ percent: e.target.value.replace(/[^\d.]/g, "") })} /></label>
            </div>
          </section>
        );
      })}
    </Sheet>
  );
}

const PAGE = { sos: SosPage, app: AppPage, rating: RatingPage, support: SupportPage, tds: TdsPage };

/** Sidebar → Updates. Every switch here is read by the server or the apps; all are off until saved on. */
export default function Updates({ section }: { section: UpdatesSection }) {
  const Page = PAGE[section];
  return <div className="up-page"><Page /></div>;
}
