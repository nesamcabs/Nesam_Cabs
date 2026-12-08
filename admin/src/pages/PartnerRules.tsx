import { useEffect, useState } from "react";
import { subscribeToDocument } from "../services/adminFirestoreService";
import { ActionError, callFunction } from "../services/callables";
import { EDITABLE_RULES, FIXED_RULES, RULE_GROUPS, SET_ELSEWHERE, ruleProblem, rulesInForce, type EditableRule } from "../domain/partnerRules";
import { useAccess, useCan, useCanDo } from "../components/AccessContext";
import IdentityRecordsCard from "../components/IdentityRecordsCard";
import DuplicateNumbersCard from "../components/DuplicateNumbersCard";
import { Notice, primaryBtn } from "../components/FormKit";
import { RuleRow, type Toggle } from "../components/RuleRows";
import { Button, InfoTip, PageHeader } from "../components/ui";
import { PAGE_HELP } from "../domain/helpContent";
import "../styles/rulesInFares.css";

interface Stored { partnerRules?: Record<string, unknown>; partnerRulesVersion?: number; partnerRulesUpdatedByName?: string }

const asText = (values: Record<string, number>) => Object.fromEntries(Object.entries(values).map(([k, v]) => [k, String(v)]));
const card = "rounded-xl border border-line bg-white";
const heading = "px-4 py-3 border-b border-line text-[14px] font-bold";

/** Shown on the topic tabs instead (pages/TopicPages.tsx) or beside the bidding rules (Rules & penalties). */
export const MOVED_GROUPS = ["Local duty and ringing", "Money", "Documents", "Automatic publishing: bidding terms"];
const HERE = RULE_GROUPS.filter((g) => !MOVED_GROUPS.includes(g.title));
const HERE_RULES = HERE.flatMap((g) => g.rules);

/** Fare Settings → Rules & Limits: every driver and vendor rule that has no other page, in one place.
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
  const [msg, setMsg] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  useEffect(() => { onDirtyChange?.(dirty); }, [dirty, onDirtyChange]);

  useEffect(
    () => subscribeToDocument<Stored>("settings/operations", (d) => { setStored(d); setLoadError(null); }, setLoadError),
    [],
  );
  // What is saved fills the form until something is typed.
  useEffect(() => {
    if (stored !== undefined && !dirty) setForm(asText(rulesInForce(stored)));
  }, [stored, dirty]);

  const saved = rulesInForce(stored);
  const problems = HERE_RULES.filter((r) => ruleProblem(r, form[r.key] ?? ""));
  const changes = HERE_RULES.filter((r) => !ruleProblem(r, form[r.key] ?? "") && Number(form[r.key]) !== saved[r.key]);
  const locked = !canEdit || stored === undefined || busy;

  const edit = (key: string, v: string) => { setDirty(true); setMsg(null); setForm((f) => ({ ...f, [key]: v })); };
  const mine = new Set(HERE_RULES.map((r) => r.key));
  const toggleOf = (r: EditableRule): Toggle => ({ label: r.label, on: form[r.key] === "1", saved: saved[r.key] === 1, onChange: (on) => edit(r.key, on ? "1" : "0") });

  const save = async () => {
    setBusy(true); setMsg(null);
    try {
      // The server checks every value, saves them and records the old and new ones in the audit log.
      await callFunction("savePartnerRules", {
        // The server saves the whole set: the rules shown on other tabs go back as they are in force.
        rules: Object.fromEntries(EDITABLE_RULES.map((r) => [r.key, mine.has(r.key) ? Number(form[r.key]) : saved[r.key]])),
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
    <div className={`flex flex-col gap-4 ${embedded ? "rl-embed mx-auto w-full" : ""}`}>
      {embedded ? null : <PageHeader title="Rules & Limits" />}
      {embedded && PAGE_HELP["partner-rules"] ? <div className="flex justify-end"><InfoTip {...PAGE_HELP["partner-rules"]} /></div> : null}
      <div className="flex flex-col gap-4">
      {loadError ? <Notice tone="error">The rules could not be read: {loadError}</Notice> : null}
      {!canEdit ? <Notice tone="info">You can see these rules. Changing them needs the Settings permission.</Notice> : null}

      <div className="rl-groups">
      {HERE.map((g) => (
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
      </div>

      <div className={`${card} sticky bottom-2 flex flex-wrap items-center gap-3 px-4 py-3 shadow-md`}>
        <span className="flex-1 min-w-[180px] text-[12px] text-muted">
          {problems.length ? `${problems.length} ${problems.length === 1 ? "value needs" : "values need"} correcting.`
            : (changes.length ? `${changes.length} ${changes.length === 1 ? "change" : "changes"} not saved: ${changes.map((c) => c.label).join(", ")}.` : stored?.partnerRulesUpdatedByName ? `Last saved by ${stored.partnerRulesUpdatedByName}.` : "No changes. Usual values are in force unless you save others.")}
        </span>
        {msg ? <span className={`text-[12px] font-semibold ${msg.tone === "ok" ? "text-green-700" : "text-brand"}`} role="status">{msg.text}</span> : null}
        {dirty ? <Button variant="ghost" disabled={busy} onClick={() => { setDirty(false); setMsg(null); setForm(asText(saved)); }}>Undo changes</Button> : null}
        <button type="button" className={primaryBtn} disabled={locked || !changes.length || !!problems.length} onClick={() => void save()}>{busy ? "Saving…" : "Save rules"}</button>
      </div>

      {isMaster ? <IdentityRecordsCard /> : null}
      {isMaster ? <DuplicateNumbersCard /> : null}

      <section className={card} aria-label="Fixed rules">
        <h2 className={heading}>Fixed rules <span className="font-medium text-muted text-[12px]">· shown for reference, not changed here</span></h2>
        <ul className="rl-fixed">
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
        <ul className="rl-elsewhere">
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
