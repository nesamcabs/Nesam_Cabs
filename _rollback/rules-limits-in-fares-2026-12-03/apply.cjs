const fs = require('fs');
const files = {};
function sub(path, old, neu) {
  let s = files[path] ?? fs.readFileSync(path, 'utf8');
  if (s.includes('\r\n')) { old = old.replace(/\n/g, '\r\n'); neu = neu.replace(/\n/g, '\r\n'); }
  const n = s.split(old).length - 1;
  if (n !== 1) throw new Error(path + ' ' + n + ' ' + old.slice(0, 80));
  files[path] = s.split(old).join(neu);
}
const P='admin/src/pages/Pricing.tsx';
sub(P,'import VehicleCategoriesPage from "./VehicleCategories";\n','import VehicleCategoriesPage from "./VehicleCategories";\nimport PartnerRules from "./PartnerRules";\n');
sub(P,'| "Driver priority" | "Driver verification";','| "Driver priority" | "Driver verification" | "Rules & Limits";');
sub(P,'  const canViewLocations = contentAccess && settingsView;\n',`  const canViewLocations = contentAccess && settingsView;
  // Rules & Limits keeps its own right: the System permission, as when it was an Administration page.
  const systemAccess = useCan("system");
  const canSeeRules = systemAccess && settingsView;
`);
sub(P,'go: () => setSheet({ kind: "fixed" }), disabledReason: fixedOff },','go: () => { if (leaveRules()) setSheet({ kind: "fixed" }); }, disabledReason: fixedOff },');
sub(P,'go: () => changeTab("Driver verification") },\n',`go: () => changeTab("Driver verification") },
      ...(canSeeRules ? [{ key: "limits", label: "Rules & Limits", hint: "Who sees which duty, and the driver and Nesam partner limits", icon: "list-checks" as IconName, on: !inlineKind && tab === "Rules & Limits", go: () => changeTab("Rules & Limits") }] : []),
`);
sub(P,'window.confirm("Discard your unsaved fare changes before opening the history?"))) return;\n','window.confirm("Discard your unsaved fare changes before opening the history?")) || !leaveRules()) return;\n');
sub(P,'  const isRuleSection = isRuleTab && cabSection !== "Vehicle categories";\n',`  const isRuleSection = isRuleTab && cabSection !== "Vehicle categories";
  // A tool view takes the place of the page, so unsaved Rules & Limits are asked about before one opens.
  const leaveRules = () => {
    if (tab !== "Rules & Limits" || inlineKind || !workspaceDirty.current) return true;
    if (!window.confirm("Discard your unsaved rule changes?")) return false;
    workspaceDirty.current = false;
    return true;
  };
`);
sub(P,'tab === "Driver priority" || tab === "Driver verification") && !inlineKind);','tab === "Driver priority" || tab === "Driver verification" || tab === "Rules & Limits") && !inlineKind);');
sub(P,'      {tab === "Driver verification" && <DriverSelfieSettings />}\n',`      {tab === "Driver verification" && <DriverSelfieSettings />}
      {tab === "Rules & Limits" && canSeeRules && <PartnerRules embedded onDirtyChange={dirty => { workspaceDirty.current = dirty; }}
        onNavigate={(page, next) => { if (page === "pricing" && next) changeTab(next as Tab); else onNavigate(page); }} />}
`);

const R='admin/src/pages/PartnerRules.tsx';
sub(R,'import { RULE_APP_NOTE, RULE_HELP } from "../domain/helpContent";\n','import { PAGE_HELP, RULE_APP_NOTE, RULE_HELP } from "../domain/helpContent";\nimport Icon, { type IconName } from "../components/ui/Icon";\n');
sub(R,'const TABS = [{ id: "duties", label: "Who sees which duty" }, { id: "limits", label: "Limits & other rules" }] as const;','const TABS = [{ id: "duties", label: "Who sees which duty", icon: "eye" }, { id: "limits", label: "Limits & other rules", icon: "sliders-horizontal" }] as const satisfies readonly { id: string; label: string; icon: IconName }[];');
sub(R,`/** Administration → Rules & Limits: every driver and vendor rule that has no other page, in one place. */
export default function PartnerRules({ onNavigate }: { onNavigate?: (page: string) => void }) {`,`/** Service & Fare Settings → Rules & Limits: every driver and vendor rule that has no other page, in one place.
 *  \`embedded\` inside that page: centred, with the page's help beside the two views. */
export default function PartnerRules({ onNavigate, embedded, onDirtyChange }: { onNavigate?: (page: string, tab?: string) => void; embedded?: boolean; onDirtyChange?: (dirty: boolean) => void }) {`);
sub(R,'  const [msg, setMsg] = useState<{ tone: "ok" | "error"; text: string } | null>(null);\n',`  const [msg, setMsg] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  // Switches not saved yet, on the "Who sees which duty" view.
  const [dutyDirty, setDutyDirty] = useState(false);
  useEffect(() => { onDirtyChange?.(dirty || dutyDirty); }, [dirty, dutyDirty, onDirtyChange]);
`);
sub(R,`    <div className="flex flex-col gap-4">
      <PageHeader title="Rules & Limits" />
      <div className="inline-flex self-start rounded-full border border-line bg-white p-1" role="tablist" aria-label="Rules">
        {TABS.map((t) => (
          <button key={t.id} type="button" role="tab" aria-selected={tab === t.id} onClick={() => setTab(t.id)}
            className={\`rounded-full px-4 py-1.5 text-[12.5px] font-bold \${tab === t.id ? "bg-brand text-white" : "text-muted"}\`}>{t.label}</button>
        ))}
      </div>
`,`    <div className={\`flex flex-col gap-4 \${embedded ? "mx-auto w-full max-w-[980px]" : ""}\`}>
      {embedded ? null : <PageHeader title="Rules & Limits" />}
      <div className={\`flex items-center gap-2 \${embedded ? "justify-center" : ""}\`}>
        <div className="inline-flex flex-wrap justify-center rounded-full border border-line bg-white p-1" role="tablist" aria-label="Rules">
          {TABS.map((t) => (
            <button key={t.id} type="button" role="tab" aria-selected={tab === t.id} onClick={() => setTab(t.id)}
              className={\`inline-flex items-center gap-1.5 rounded-full px-4 py-1.5 text-[12.5px] font-bold \${tab === t.id ? "bg-brand text-white" : "text-muted"}\`}><Icon name={t.icon} size={14} />{t.label}</button>
          ))}
        </div>
        {embedded && PAGE_HELP["partner-rules"] ? <InfoTip {...PAGE_HELP["partner-rules"]} /> : null}
      </div>
`);
sub(R,'<DutyVisibility />','<DutyVisibility onDirtyChange={setDutyDirty} />');
sub(R,'onClick={() => onNavigate?.(r.page)}','onClick={() => onNavigate?.(r.page, r.tab)}');

const D='admin/src/components/DutyVisibility.tsx';
sub(D,'export default function DutyVisibility() {','export default function DutyVisibility({ onDirtyChange }: { onDirtyChange?: (dirty: boolean) => void }) {');
sub(D,'  const changes = draft ? changeCount(saved, draft) : 0;\n',`  const changes = draft ? changeCount(saved, draft) : 0;
  useEffect(() => { onDirtyChange?.(changes > 0); }, [changes, onDirtyChange]);
`);

const M='admin/src/domain/partnerRules.ts';
sub(M,'export const SET_ELSEWHERE: { what: string; page: string; where: string }[] = [','export const SET_ELSEWHERE: { what: string; page: string; tab?: string; where: string }[] = [');
for (const t of ['Rules & penalties','Driver priority','Driver verification']) sub(M,`page: "pricing", where: "Service & Fare Settings → ${t}" }`,`page: "pricing", tab: "${t}", where: "Service & Fare Settings → ${t}" }`);

const N='admin/src/components/shell/navConfig.ts';
sub(N,'  hidden?: boolean;\n',`  hidden?: boolean;
  /** Listed only for an admin who cannot open this other page (where the same thing otherwise lives). */
  unlessAccess?: string;
`);
sub(N,'      { id: "partner-rules", label: "Rules & Limits", icon: "shield-check" },\n',`      // 3 Dec: now a tab of Service & Fare Settings; the menu row stays only for an admin without that page.
      { id: "partner-rules", label: "Rules & Limits", icon: "shield-check", unlessAccess: "pricing" },
`);
sub('admin/src/components/Sidebar.tsx','g.items.filter((i) => !i.hidden && canAccessPage(access, i.id))','g.items.filter((i) => !i.hidden && canAccessPage(access, i.id) && !(i.unlessAccess && canAccessPage(access, i.unlessAccess)))');
sub('admin/src/hooks/useOperationsSettings.ts','(Administration → Rules & Limits)','(Service & Fare Settings → Rules & Limits)');
for (const [p, s] of Object.entries(files)) fs.writeFileSync(p, s);
console.log('ok', Object.keys(files).length);
