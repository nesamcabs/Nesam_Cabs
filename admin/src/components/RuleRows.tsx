// One driver / partner limit as a row (name, ⓘ, number or switch). Used by Rules & Limits and by the topic tabs that show
// some of those limits beside their own settings.
import { ruleProblem, type EditableRule } from "../domain/partnerRules";
import { RULE_APP_NOTE, RULE_HELP } from "../domain/helpContent";
import { inputCls } from "./FormKit";
import { InfoTip } from "./ui";

export interface Toggle { label: string; on: boolean; saved: boolean; onChange: (on: boolean) => void; /** The row already names it. */ bare?: boolean }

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

export function RuleRow({ rule, value, saved, disabled, onChange, toggle }: { rule: EditableRule; value: string; saved: number; disabled: boolean; onChange: (v: string) => void; toggle?: Toggle }) {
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
      <div className={toggle ? "sm:w-[300px]" : "sm:w-[230px]"}>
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
