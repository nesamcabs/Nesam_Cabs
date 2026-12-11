// Some groups of the driver / partner limits (settings/operations.partnerRules) shown on the topic tab they belong to,
// with their own Save. The server saves the whole set, so every other rule goes back as it is in force.
import { useEffect, useState } from "react";
import { subscribeToDocument } from "../services/adminFirestoreService";
import { ActionError, callFunction } from "../services/callables";
import { EDITABLE_RULES, RULE_GROUPS, ruleProblem, rulesInForce, type EditableRule } from "../domain/partnerRules";
import { useCan, useCanDo } from "./AccessContext";
import { primaryBtn } from "./FormKit";
import { Button } from "./ui";
import { RuleRow } from "./RuleRows";

interface Stored { partnerRules?: Record<string, unknown>; partnerRulesVersion?: number }

const asText = (values: Record<string, number>) => Object.fromEntries(Object.entries(values).map(([k, v]) => [k, String(v)]));
const card = "rounded-xl border border-line bg-white";

export default function RuleGroupsCard({ titles }: { titles: string[] }) {
  // The same two rights the server asks for (savePartnerRules).
  const hasSystem = useCan("system");
  const editsSettings = useCanDo("Settings", "edit");
  const canEdit = hasSystem && editsSettings;
  const [stored, setStored] = useState<Stored | null | undefined>(undefined);
  const [form, setForm] = useState<Record<string, string>>(() => asText(rulesInForce(null)));
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => subscribeToDocument<Stored>("settings/operations", setStored, (text) => setMsg({ ok: false, text })), []);
  useEffect(() => { if (stored !== undefined && !dirty) setForm(asText(rulesInForce(stored))); }, [stored, dirty]);

  const groups = RULE_GROUPS.filter((g) => titles.includes(g.title));
  const own: EditableRule[] = groups.flatMap((g) => g.rules);
  const saved = rulesInForce(stored);
  const problems = own.filter((r) => ruleProblem(r, form[r.key] ?? ""));
  const changes = own.filter((r) => !ruleProblem(r, form[r.key] ?? "") && Number(form[r.key]) !== saved[r.key]);
  const crossed = !problems.length && own.some((r) => r.key === "topupMin") && Number(form.topupMin) > Number(form.topupMax) ? "The smallest payment cannot be more than the largest." : "";
  const locked = !canEdit || stored === undefined || busy;
  const edit = (key: string, v: string) => { setDirty(true); setMsg(null); setForm((f) => ({ ...f, [key]: v })); };

  const save = async () => {
    setBusy(true); setMsg(null);
    try {
      const mine = new Set(own.map((r) => r.key));
      await callFunction("savePartnerRules", {
        rules: Object.fromEntries(EDITABLE_RULES.map((r) => [r.key, mine.has(r.key) ? Number(form[r.key]) : saved[r.key]])),
        expectedVersion: stored?.partnerRulesVersion ?? 0,
      });
      setDirty(false);
      setMsg({ ok: true, text: "Rules saved." });
    } catch (e) {
      setMsg({ ok: false, text: e instanceof ActionError ? e.message : "The rules were not saved. Please try again." });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-3">
      {groups.map((g) => (
        <section key={g.title} className={card} aria-label={g.title}>
          <h2 className="px-4 py-3 border-b border-line text-[14px] font-bold text-center">{g.title}</h2>
          <ul className="grid xl:grid-cols-2 [&>li]:border-b [&>li]:border-line xl:[&>li:nth-child(odd)]:border-r">
            {g.rules.filter((r) => !r.beside).map((r) => {
              const switched = g.rules.find((x) => x.beside === r.key);
              return (
                <RuleRow key={r.key} rule={r} value={form[r.key] ?? ""} saved={saved[r.key]!} disabled={locked} onChange={(v) => edit(r.key, v)}
                  toggle={switched ? { label: switched.label, on: form[switched.key] === "1", saved: saved[switched.key] === 1, onChange: (on) => edit(switched.key, on ? "1" : "0") } : undefined} />
              );
            })}
          </ul>
        </section>
      ))}
      <div className={`${card} flex flex-wrap items-center gap-3 px-4 py-3`}>
        <span className="flex-1 min-w-[180px] text-[12px] text-muted">
          {!canEdit ? "Changing these needs system access." : problems.length ? `${problems.length} ${problems.length === 1 ? "value needs" : "values need"} correcting.` : crossed || (changes.length ? `${changes.length} not saved.` : "No changes.")}
        </span>
        {msg ? <span className={`text-[12px] font-semibold ${msg.ok ? "text-green-700" : "text-brand"}`} role="status">{msg.text}</span> : null}
        {dirty ? <Button variant="ghost" disabled={busy} onClick={() => { setDirty(false); setMsg(null); setForm(asText(saved)); }}>Undo changes</Button> : null}
        <button type="button" className={primaryBtn} disabled={locked || !changes.length || !!problems.length || !!crossed} onClick={() => void save()}>{busy ? "Saving…" : "Save"}</button>
      </div>
    </div>
  );
}
