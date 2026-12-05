import { useEffect, useState } from "react";
import { subscribeToDocument } from "../services/adminFirestoreService";
import { ActionError, callFunction } from "../services/callables";
import { EDITABLE_RULES, FIXED_RULES, RULE_GROUPS, SET_ELSEWHERE, ruleProblem, rulesInForce, type EditableRule } from "../domain/partnerRules";
import { useAccess, useCan, useCanDo } from "../components/AccessContext";
import IdentityRecordsCard from "../components/IdentityRecordsCard";
import DutyVisibility from "../components/DutyVisibility";
import HillStationRulesCard from "../components/HillStationRulesCard";
import DispatchRulesCard from "../components/DispatchRulesCard";
import DeviceRulesCard from "../components/DeviceRulesCard";
import OperationsSettingsCard from "../components/OperationsSettingsCard";
import { Notice, inputCls, primaryBtn } from "../components/FormKit";
import { Button, InfoTip, PageHeader } from "../components/ui";
import { PAGE_HELP, RULE_APP_NOTE, RULE_HELP } from "../domain/helpContent";
import "../styles/rulesInFares.css";
import Icon, { type IconName } from "../components/ui/Icon";

interface Stored { partnerRules?: Record<string, unknown>; partnerRulesVersion?: number; partnerRulesUpdatedByName?: string }

const asText = (values: Record<string, number>) => Object.fromEntries(Object.entries(values).map(([k, v]) => [k, String(v)]));
const card = "rounded-xl border border-line bg-white";
const heading = "px-4 py-3 border-b border-line text-[14px] font-bold";

interface Toggle { label: string; on: boolean; saved: boolean; onChange: (on: boolean) => void; /** The row already names it. */ bare?: boolean }

function OnOff({ toggle, disabled }: { toggle: Toggle; disabled: boolean }) {
  return (
    <span className="ml-auto inline-flex shrink-0 items-center gap-2">
      <span aria-hidden="true" className={`text-[12px] font-semibold ${toggle.on ? "text-green-700" : "text-muted"}`}>{toggle.bare ? (toggle.on ? "On" : "Off") : `${toggle.label} ${toggle.on ? "on" : "off"}`}</span>
      <button type="button" role="switch" aria-checked={toggle.on} aria-label={toggle.label} disabled={disabled} onClick={() => toggle.onChange(!toggle.on)}
        className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border transition-colors disabled:opacity-50 ${toggle.on ? "bg-green-600 border-green-600" : "bg-gray-300 border-gray-300"}`}>
        <span aria-hidden="true" className={`inline-block h-5 w-5 rounded-full bg-white shadow transition-transform ${toggle.on ? "translate-x-[21px]" : "translate-x-[1px]"}`} />
      </button>
    </span>
  );
}

function RuleRow({ rule, value, saved, disabled, onChange, toggle }: { rule: EditableRule; value: string; saved: number; disabled: boolean; onChange: (v: string) => void; toggle?: Toggle }) {
  const problem = ruleProblem(rule, value);
  const changed = !problem && Number(value) !== saved;
  const id = `rule-${rule.key}`;
  const help = RULE_HELP[rule.key] ?? {};
  // A switch-only rule has no number: it reads On / Off.
  const withUnit = (n: number) => (rule.onOff ? (n === 1 ? "On" : "Off") : `${n} ${rule.unit}`.trim());
  return (
    <li className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-start sm:gap-4">
      <div className="flex-1 min-w-0">
        <div className="text-[13px] font-semibold">
          {rule.onOff ? <span>{rule.label}</span> : <label htmlFor={id}>{rule.label}</label>}
          <InfoTip title={rule.label} what={rule.help} current={withUnit(saved)} usual={withUnit(rule.def)} allowed={rule.onOff ? "On or Off" : `${rule.min} – ${rule.max} ${rule.unit}`.trim()}
            example={help.example} affects={help.affects ?? rule.app} caution={help.caution ?? (rule.app ? RULE_APP_NOTE : undefined)} />
          {rule.app ? <span className="ml-2 rounded-full border border-line px-2 py-0.5 text-[10px] font-bold text-muted">{rule.app}</span> : null}
        </div>
        {!disabled && !rule.onOff && value !== String(rule.def) ? <button type="button" className="text-[11px] font-semibold text-brand hover:underline" onClick={() => onChange(String(rule.def))}>Use usual value</button> : null}
      </div>
      <div className="sm:w-[230px]">
        {rule.onOff ? (
          <div className="flex items-center">
            <OnOff toggle={{ label: rule.label, on: value === "1", saved: saved === 1, onChange: (on) => onChange(on ? "1" : "0"), bare: true }} disabled={disabled} />
          </div>
        ) : <div className="flex items-center gap-2">
          <input id={id} inputMode="decimal" className={`${inputCls} !w-[96px] ${changed ? "!border-brand" : ""}`} value={value} disabled={disabled}
            aria-invalid={!!problem} onChange={(e) => onChange(e.target.value.replace(/[^0-9.]/g, ""))} />
          <span className="text-[12px] text-muted">{rule.unit}</span>
          {toggle ? <OnOff toggle={toggle} disabled={disabled} /> : null}
        </div>}
        {problem ? <p className="text-[11px] text-brand mt-1" role="alert">{problem}</p> : changed ? <p className={`text-[11px] text-brand mt-1 ${rule.onOff ? "text-right" : ""}`}>Was {withUnit(saved)}. Not saved yet.</p> : null}
        {toggle && toggle.on !== toggle.saved ? <p className="text-[11px] text-brand mt-1">{toggle.label} was {toggle.saved ? "on" : "off"}. Not saved yet.</p> : null}
      </div>
    </li>
  );
}

const TABS = [{ id: "duties", label: "Who sees which duty", icon: "eye" }, { id: "limits", label: "Limits & other rules", icon: "sliders-horizontal" }, { id: "dispatch", label: "Dispatch & security", icon: "route" }, { id: "hills", label: "Hill stations", icon: "map-pinned" }] as const satisfies readonly { id: string; label: string; icon: IconName }[];

/** Service & Fare Settings → Rules & Limits: every driver and vendor rule that has no other page, in one place.
 *  `embedded` inside that page: centred, with the page's help beside the two views. */
export default function PartnerRules({ onNavigate, embedded, onDirtyChange }: { onNavigate?: (page: string, tab?: string) => void; embedded?: boolean; onDirtyChange?: (dirty: boolean) => void }) {
  const isMaster = useAccess().isSuper;
  // The same two rights the server asks for (savePartnerRules).
  const hasSystem = useCan("system");
  const editsSettings = useCanDo("Settings", "edit");
  const canEdit = hasSystem && editsSettings;
  // undefined until the first answer; null when nothing has been saved yet.
  const [stored, setStored] = useState<Stored | null | undefined>(undefined);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [form, setForm] = useState<Record<string, string>>(() => asText(rulesInForce(null)));
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [tab, setTab] = useState<(typeof TABS)[number]["id"]>("duties");
  const [msg, setMsg] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  // Switches not saved yet, on the "Who sees which duty" view.
  const [dutyDirty, setDutyDirty] = useState(false);
  // The same for the two sheets on the "Dispatch & security" view.
  const [dispatchDirty, setDispatchDirty] = useState(false);
  const [opsDirty, setOpsDirty] = useState(false);
  const [hillDirty, setHillDirty] = useState(false);
  const [deviceDirty, setDeviceDirty] = useState(false);
  useEffect(() => { onDirtyChange?.(dirty || dutyDirty || dispatchDirty || opsDirty || hillDirty || deviceDirty); }, [dirty, dutyDirty, dispatchDirty, opsDirty, hillDirty, deviceDirty, onDirtyChange]);

  useEffect(
    () => subscribeToDocument<Stored>("settings/operations", (d) => { setStored(d); setLoadError(null); }, setLoadError),
    [],
  );
  // What is saved fills the form until something is typed.
  useEffect(() => {
    if (stored !== undefined && !dirty) setForm(asText(rulesInForce(stored)));
  }, [stored, dirty]);

  const saved = rulesInForce(stored);
  const problems = EDITABLE_RULES.filter((r) => ruleProblem(r, form[r.key] ?? ""));
  const crossed = !problems.length && Number(form.topupMin) > Number(form.topupMax) ? "The smallest payment cannot be more than the largest." : "";
  const changes = EDITABLE_RULES.filter((r) => !ruleProblem(r, form[r.key] ?? "") && Number(form[r.key]) !== saved[r.key]);
  const locked = !canEdit || stored === undefined || busy;

  const edit = (key: string, v: string) => { setDirty(true); setMsg(null); setForm((f) => ({ ...f, [key]: v })); };
  const toggleOf = (r: EditableRule): Toggle => ({ label: r.label, on: form[r.key] === "1", saved: saved[r.key] === 1, onChange: (on) => edit(r.key, on ? "1" : "0") });

  const save = async () => {
    setBusy(true); setMsg(null);
    try {
      // The server checks every value, saves them and records the old and new ones in the audit log.
      await callFunction("savePartnerRules", {
        rules: Object.fromEntries(EDITABLE_RULES.map((r) => [r.key, Number(form[r.key])])),
        expectedVersion: stored?.partnerRulesVersion ?? 0,
      });
      setDirty(false);
      setMsg({ tone: "ok", text: "Rules saved." });
    } catch (e) {
      setMsg({ tone: "error", text: e instanceof ActionError ? e.message : "The rules were not saved. Please try again." });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className={`flex flex-col gap-4 ${embedded ? `rl-embed mx-auto w-full ${tab === "dispatch" ? "rl-wide" : tab === "hills" ? "rl-full" : ""}` : ""}`}>
      {embedded ? null : <PageHeader title="Rules & Limits" />}
      <div className={`flex items-center gap-2 ${embedded ? "justify-center" : ""}`}>
        <div className="inline-flex flex-wrap justify-center rounded-full border border-line bg-white p-1" role="tablist" aria-label="Rules">
          {TABS.map((t) => (
            <button key={t.id} type="button" role="tab" aria-selected={tab === t.id} onClick={() => setTab(t.id)}
              className={`inline-flex items-center gap-1.5 rounded-full px-4 py-1.5 text-[12.5px] font-bold ${tab === t.id ? "bg-brand text-white" : "text-muted"}`}><Icon name={t.icon} size={14} />{t.label}</button>
          ))}
        </div>
        {embedded && PAGE_HELP["partner-rules"] ? <InfoTip {...PAGE_HELP["partner-rules"]} /> : null}
      </div>
      {/* Both stay in place while hidden, so a change not yet saved is not lost on the way to the other tab. */}
      <div className={tab === "duties" ? "" : "hidden"}><DutyVisibility onDirtyChange={setDutyDirty} /></div>
      <div className={tab === "dispatch" ? "flex flex-col gap-4" : "hidden"}>
        <DispatchRulesCard onDirtyChange={setDispatchDirty} />
        <OperationsSettingsCard onDirtyChange={setOpsDirty} />
        <DeviceRulesCard onDirtyChange={setDeviceDirty} />
      </div>
      <div className={tab === "hills" ? "" : "hidden"}><HillStationRulesCard onDirtyChange={setHillDirty} /></div>
      <div className={tab === "limits" ? "flex flex-col gap-4" : "hidden"}>
      {loadError ? <Notice tone="error">The rules could not be read: {loadError}</Notice> : null}
      {!canEdit ? <Notice tone="info">You can see these rules. Changing them needs the Settings permission.</Notice> : null}

      {RULE_GROUPS.map((g) => (
        <section key={g.title} className={card} aria-label={g.title}>
          <h2 className={heading}>{g.title}</h2>
          <ul className="divide-y divide-line">
            {g.rules.filter((r) => !r.beside).map((r) => {
              const switched = g.rules.find((x) => x.beside === r.key);
              return (
                <RuleRow key={r.key} rule={r} value={form[r.key] ?? ""} saved={saved[r.key]!} disabled={locked}
                  onChange={(v) => edit(r.key, v)} toggle={switched ? toggleOf(switched) : undefined} />
              );
            })}
          </ul>
        </section>
      ))}

      <div className={`${card} sticky bottom-2 flex flex-wrap items-center gap-3 px-4 py-3 shadow-md`}>
        <span className="flex-1 min-w-[180px] text-[12px] text-muted">
          {problems.length ? `${problems.length} ${problems.length === 1 ? "value needs" : "values need"} correcting.`
            : crossed || (changes.length ? `${changes.length} ${changes.length === 1 ? "change" : "changes"} not saved: ${changes.map((c) => c.label).join(", ")}.` : stored?.partnerRulesUpdatedByName ? `Last saved by ${stored.partnerRulesUpdatedByName}.` : "No changes. Usual values are in force unless you save others.")}
        </span>
        {msg ? <span className={`text-[12px] font-semibold ${msg.tone === "ok" ? "text-green-700" : "text-brand"}`} role="status">{msg.text}</span> : null}
        {dirty ? <Button variant="ghost" disabled={busy} onClick={() => { setDirty(false); setMsg(null); setForm(asText(saved)); }}>Undo changes</Button> : null}
        <button type="button" className={primaryBtn} disabled={locked || !changes.length || !!problems.length || !!crossed} onClick={() => void save()}>{busy ? "Saving…" : "Save rules"}</button>
      </div>

      {isMaster ? <IdentityRecordsCard /> : null}

      <section className={card} aria-label="Fixed rules">
        <h2 className={heading}>Fixed rules <span className="font-medium text-muted text-[12px]">· shown for reference, not changed here</span></h2>
        <ul className="divide-y divide-line">
          {FIXED_RULES.map((r) => (
            <li key={r.title} className="px-4 py-3">
              <p className="text-[13px] font-semibold">{r.title}</p>
              <p className="text-[12.5px] mt-0.5">{r.value}</p>
              <p className="text-[11.5px] text-muted mt-0.5">{r.why}</p>
            </li>
          ))}
        </ul>
      </section>

      <section className={card} aria-label="Rules set on other pages">
        <h2 className={heading}>Set on other pages</h2>
        <ul className="divide-y divide-line">
          {SET_ELSEWHERE.map((r) => (
            <li key={r.what} className="flex flex-wrap items-center gap-2 px-4 py-2.5">
              <span className="flex-1 min-w-[200px] text-[12.5px]">{r.what}</span>
              <Button variant="ghost" icon="arrow-right" onClick={() => onNavigate?.(r.page, r.tab)}>{r.where}</Button>
            </li>
          ))}
        </ul>
      </section>
      </div>
    </div>
  );
}
