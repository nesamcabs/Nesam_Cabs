import { useEffect, useMemo, useRef, useState } from "react";
import { subscribeToCollection } from "../services/adminFirestoreService";
import { publishLegalDocument, saveLegalDraft, seedLegalDocuments } from "../services/bookingOpsService";
import { ActionError } from "../services/callables";
import { ErrorBanner, Modal, Toast, useToast } from "../components/Feedback";
import { Field, Notice, inputCls, primaryBtn, secondaryBtn } from "../components/FormKit";
import { useAccess, useCan, useCanDo } from "../components/AccessContext";
import { formatDateTime12, toDate } from "../utils/time";
import { LEGAL_DEFAULTS } from "../../../functions/src/domain/legalDefaults";
import InfoTip from "../components/ui/InfoTip";
import "../styles/legalDocuments.css";

interface LegalDoc {
  id: string; key: string; type: string; role: string; title: string; body: string; checkboxText: string; requiresAcceptance: boolean;
  version: number; status: "Template" | "Draft" | "Published"; draftRevision?: number; changeSummary?: string; publishedAt?: unknown; publishedByName?: string;
}

const ROLE_LABEL: Record<string, string> = { customer: "Customers", driver: "Drivers", vendor: "Nesam Partners", admin: "Staff" };
/** The group heading already names the role, so "— Customers" is not repeated on every line. */
const shortTitle = (title: string) => title.replace(/ — (Customers|Driver Partners|Drivers|Vendors|Nesam Partners|Staff)$/, "");

/** Terms, privacy and consent documents per role. Publishing a new version asks everyone to accept again. */
export default function LegalDocuments() {
  const canSystem = useCan("system");
  const canEditSettings = useCanDo('Settings', 'edit');
  const canEdit = canSystem && canEditSettings;
  const access = useAccess();
  const [docs, setDocs] = useState<LegalDoc[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [retry, setRetry] = useState(0);
  const [editing, setEditing] = useState<LegalDoc | null>(null);
  const [seeding, setSeeding] = useState(false);
  const seedInFlight = useRef(false);
  const { toast, show } = useToast(7000);

  useEffect(() => {
    setDocs(null);
    setError(null);
    return subscribeToCollection<LegalDoc>("legal_documents", (d) => { setDocs(d); setError(null); }, (m) => { setError(m); setDocs(null); });
  }, [retry]);

  const seed = async () => {
    if (seedInFlight.current || !access.isSuper || docs === null || error) return;
    seedInFlight.current = true;
    setSeeding(true);
    try {
      const r = await seedLegalDocuments();
      show(r.created ? `${r.created} starter templates created as drafts. Review and edit them, then publish.` : "All starter templates already exist.");
      setRetry(current => current + 1);
    } catch (e) {
      show(e instanceof ActionError ? e.message : "Could not create the templates.", "error");
    } finally {
      seedInFlight.current = false;
      setSeeding(false);
    }
  };

  const missingTemplates = useMemo<LegalDoc[]>(() => docs === null || error ? [] : LEGAL_DEFAULTS
    .filter(template => !docs.some(document => document.id === template.key))
    .map(template => ({ ...template, id: template.key, status: 'Template', version: 0, draftRevision: 0 })), [docs, error]);
  const displayed = error ? [] : [...(docs ?? []), ...missingTemplates];
  const roles = Array.from(new Set(['customer', 'driver', 'vendor', 'admin', ...displayed.map(document => document.role)]));
  const grouped = roles.map(role => ({ role, items: displayed.filter(document => document.role === role).sort((a, b) => a.title.localeCompare(b.title)) }));
  const publishedCount = (docs ?? []).filter(document => document.status === 'Published').length;
  const draftCount = (docs ?? []).filter(document => document.status === 'Draft').length;

  return (
    <div className="lgd p-4 md:p-6 space-y-4">
      <Toast toast={toast} />
      {error && <ErrorBanner message={error} onRetry={() => setRetry((n) => n + 1)} />}
      <div className="flex flex-wrap items-center justify-center gap-3">
        <div>
          <h1 className="text-xl font-bold text-ink">Terms, privacy & consent<InfoTip title="Terms, privacy & consent"
            how={<>Role-specific documents. Users must accept the published version before they continue; a new version asks them again. Each acceptance records the user, version, time and device.</>}
            affects="Only published documents are available to users. Drafts are not shown to users or enforced."
            caution="Starter text must be reviewed and edited for how NESAM operates before publishing. Templates are previews, not saved policies." /></h1>
        </div>
        {access.isSuper && missingTemplates.length > 0 && <button onClick={seed} disabled={seeding || docs === null || !!error} className={secondaryBtn}>{seeding ? "Creating drafts…" : `Create ${missingTemplates.length} missing drafts`}</button>}
      </div>

      {docs === null && !error && <p className="text-sm text-muted" role="status">Loading documents…</p>}
      {!canEdit && docs !== null && !error && <p className="text-sm text-muted">A staff member with system and Settings edit access must save or publish them.</p>}

      {docs !== null && !error && (
        <div className="lgd-sheet">
          <dl className="lgd-figures">
            <div><dt>Published</dt><dd>{publishedCount}</dd></div>
            <div><dt>Drafts</dt><dd>{draftCount}</dd></div>
            <div><dt>Not saved</dt><dd>{missingTemplates.length}</dd></div>
          </dl>
          {grouped.filter((g) => g.items.length).map((g) => (
            <section key={g.role}>
              <h2 className="lgd-role">{ROLE_LABEL[g.role] ?? g.role}</h2>
              <ul>
                {g.items.map((d) => (
                  <li key={d.id} className="lgd-row">
                    <div className="lgd-name">
                      <b>{shortTitle(d.title)}</b>
                      {d.status === "Published" && <small>{`v${d.version} · ${formatDateTime12(toDate(d.publishedAt as never))}${d.publishedByName ? ` · ${d.publishedByName}` : ""}`}</small>}
                    </div>
                    <span className="lgd-need">{d.requiresAcceptance ? "Must accept" : "Information only"}</span>
                    <span className={`lgd-state lgd-state--${d.status.toLowerCase()}`}>{d.status === 'Template' ? 'Not saved' : d.status}</span>
                    <button onClick={() => setEditing(d)} disabled={seeding} className="lgd-open">{canEdit ? d.status === 'Template' ? 'Review' : "Edit / publish" : "View"}</button>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}
      {editing && <Editor key={editing.id} doc={editing} canEdit={canEdit} onClose={() => setEditing(null)} onDone={(t) => { setEditing(null); setRetry(current => current + 1); show(t); }} />}
    </div>
  );
}

function Editor({ doc, canEdit, onClose, onDone }: { doc: LegalDoc; canEdit: boolean; onClose: () => void; onDone: (t: string) => void }) {
  const [title, setTitle] = useState(doc.title);
  const [body, setBody] = useState(doc.body);
  const [checkbox, setCheckbox] = useState(doc.checkboxText);
  const [required, setRequired] = useState(doc.requiresAcceptance);
  const [summary, setSummary] = useState("");
  const [busy, setBusy] = useState<'draft' | 'publish' | null>(null);
  const saving = useRef(false);
  const [reviewed, setReviewed] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const changed = title !== doc.title || body !== doc.body || checkbox !== doc.checkboxText || required !== doc.requiresAcceptance;
  // The text shipped with this version of the system; a saved document does not change by itself.
  const latest = LEGAL_DEFAULTS.find((d) => d.key === doc.id)?.body ?? "";

  useEffect(() => { setReviewed(false); }, [title, body, checkbox, required]);
  const save = async (mode: 'draft' | 'publish') => {
    if (!canEdit || saving.current) return;
    if (title.trim().length < 3) return setError("Enter a title.");
    if (!body.trim() || body.trim().length > 60000) return setError('Enter draft text up to 60,000 characters.');
    if (mode === 'publish' && body.trim().length < 40) return setError("The text is too short to publish.");
    if (mode === 'publish' && required && checkbox.trim().length < 10) return setError("Enter the text shown next to the checkbox.");
    if (mode === 'publish' && !reviewed) return setError('Confirm that the document has been reviewed before publishing.');
    if (mode === 'publish' && doc.status === "Published" && summary.trim().length < 5) return setError("Say briefly what changed — users will see that they must accept a new version.");
    const expectedStatus: 'Missing' | 'Draft' | 'Published' = doc.status === 'Template' ? 'Missing' : doc.status;
    const input = { type: doc.type, role: doc.role, title: title.trim(), body, checkboxText: checkbox.trim(), requiresAcceptance: required,
      changeSummary: summary.trim(), expectedVersion: doc.version, expectedRevision: doc.draftRevision ?? 0, expectedStatus };
    saving.current = true;
    setBusy(mode);
    setError(null);
    try {
      if (mode === 'draft') {
        await saveLegalDraft(input);
        onDone('Draft saved. It is not published or enforced.');
      } else {
        const r = await publishLegalDocument({ ...input, reviewed });
        onDone(`Published version ${r.version}. ${required ? "Users are asked to accept it." : ""}`);
      }
    } catch (e) {
      setError(e instanceof ActionError ? e.message : "Could not save the document.");
    } finally {
      saving.current = false;
      setBusy(null);
    }
  };

  return (
    <Modal title={doc.title} subtitle={`${ROLE_LABEL[doc.role] ?? doc.role} · ${doc.status === "Published" ? `version ${doc.version}` : doc.status === 'Template' ? 'unsaved starter template' : "saved draft"}`} onClose={onClose} busy={!!busy} size="xl"
      footer={<><button onClick={onClose} disabled={!!busy} className={secondaryBtn}>Close</button>{canEdit && doc.status !== 'Published' && <button onClick={() => void save('draft')} disabled={!!busy || (doc.status === 'Draft' && !changed)} className={secondaryBtn}>{busy === 'draft' ? 'Saving draft…' : 'Save draft'}</button>}{canEdit && <button onClick={() => void save('publish')} disabled={!!busy || (doc.status === "Published" && !changed)} className={primaryBtn}>{busy === 'publish' ? "Publishing…" : doc.status === "Published" ? "Publish new version" : "Publish reviewed document"}</button>}</>}>
      <div className="space-y-3">
        {error && <Notice tone="error">{error}</Notice>}
        {doc.status === 'Template' && <Notice tone="info">This is an unsaved starter template. Saving a draft keeps it private to staff. Publishing makes this version available to users.</Notice>}
        <Field label="Title"><input value={title} onChange={(e) => setTitle(e.target.value)} disabled={!canEdit || !!busy} maxLength={140} className={inputCls} /></Field>
        {canEdit && latest && latest !== body ? (
          <button type="button" className={secondaryBtn} disabled={!!busy} onClick={() => setBody(latest)}>Use the latest text (nothing is saved until you press Save or Publish)</button>
        ) : null}
        <Field label="Text" hint="Plain text. Blank lines separate paragraphs."><textarea value={body} onChange={(e) => setBody(e.target.value)} disabled={!canEdit || !!busy} maxLength={60000} rows={16} className={`${inputCls} font-mono`} /></Field>
        <Field label="Checkbox text" hint="Exactly what the user ticks. Keep it honest: it should say only that they have read / agree to this document."><input value={checkbox} onChange={(e) => setCheckbox(e.target.value)} disabled={!canEdit || !!busy} maxLength={300} className={inputCls} /></Field>
        <label className="flex items-center gap-2 text-sm font-semibold text-body"><input type="checkbox" checked={required} onChange={(e) => setRequired(e.target.checked)} disabled={!canEdit || !!busy} className="w-4 h-4 accent-brand" />Users must accept this before continuing</label>
        {canEdit && doc.status === "Published" && <Field label="What changed" required><input value={summary} onChange={(e) => setSummary(e.target.value)} disabled={!!busy} maxLength={300} className={inputCls} /></Field>}
        {canEdit && <label className="flex items-center gap-2 text-sm text-body"><input type="checkbox" checked={reviewed} onChange={e => setReviewed(e.target.checked)} disabled={!!busy} />This document and its acceptance settings have been reviewed for our business and are ready to publish.</label>}
      </div>
    </Modal>
  );
}
