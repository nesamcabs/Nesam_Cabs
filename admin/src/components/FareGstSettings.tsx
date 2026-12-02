import { useCallback, useEffect, useRef, useState } from 'react';
import { collection, limit, onSnapshot, orderBy, query } from 'firebase/firestore';
import { gstSplit, gstStateLabel, PRIORITY_GST_STATES, stateOfGstin } from '../domain/gstStates';
import { gstinProblem } from '../domain/gstin';
import { BRAND_LABELS, serviceLabel, useTariff, type FareGstPolicy, type FareGstRule, type FareWorkspaceScope } from '../services/tariffService';
import { saveTariffSection } from '../services/bookingOpsService';
import { subscribeSettings } from '../services/adminFirestoreService';
import { callFunction } from '../services/callables';
import { db } from '../services/firebase';
import { phaseOf, type ServiceRule } from '../services/serviceRulesService';
import { companyFromSettings } from '../services/invoiceService';
import GstStateOptions from './GstStateOptions';
import GstRegistrations, { type GstRegistrationRow } from './GstRegistrations';
import { Badge, Button } from './ui';
import { useCan, useCanDo } from './AccessContext';
import { DateField } from "./DateTimePicker";
import InfoTip from "./ui/InfoTip";

interface GstStatus {
  mapsKeyConfigured: boolean; companyProblems: string[]; registrations: (GstRegistrationRow & { problem: string; state: string })[];
  assignments: Record<string, string>; taxPolicyApproved: boolean; missingRules: { brand: string; service: string }[]; districtNeedsRule: boolean; today: string;
}
interface HistoryRow { id: string; kind?: string; brand?: string; service?: string; state?: string; clear?: boolean; reason?: string; byName?: string; at?: { toDate?: () => Date }; next?: Partial<FareGstRule> | null }

const empty = (): FareGstRule => ({ supplierState: '', rate: 0.05, mode: 'included', classification: 'passenger', reference: '' });
const todayIst = () => new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
const percent = (rate: number) => `${Math.round(rate * 10000) / 100}%`;
const describe = (r: FareGstRule) => r.supplyType === 'exempt' ? 'Exempt (no GST)' : r.supplyType === 'non_gst' ? 'Non-GST supply' : `${percent(r.rate)} · GST ${r.mode === 'included' ? 'included' : 'added'} · ${r.classification === 'rental' ? 'Vehicle rental' : 'Passenger transport'}`;

/** The same order the server uses (functions/src/domain/gstConfig.ts). */
function inForce(policy: FareGstPolicy | undefined, state: string, asOf: string): FareGstRule | undefined {
  if (!policy) return undefined;
  let rule = state ? policy.states?.[state] : policy.default;
  if (rule?.effectiveFrom && rule.effectiveFrom > asOf) rule = undefined;
  for (const s of [...(policy.scheduled ?? [])].sort((a, b) => (a.rule.effectiveFrom ?? '').localeCompare(b.rule.effectiveFrom ?? ''))) {
    if (s.state === state && s.rule.effectiveFrom && s.rule.effectiveFrom <= asOf && (!rule?.effectiveFrom || s.rule.effectiveFrom >= rule.effectiveFrom)) rule = s.rule;
  }
  return rule;
}

/** GST rules: who bills (supplier registrations), where the service runs (coverage) and what is charged. */
export default function FareGstSettings({ scope, onDirtyChange, onBusyChange, rules, onCompanySettings, onCoverage }: {
  scope: FareWorkspaceScope; onDirtyChange: (value: boolean) => void; onBusyChange: (value: boolean) => void;
  /** The booking rules that apply to this brand and service. */
  rules: ServiceRule[]; onCompanySettings: () => void; onCoverage: () => void;
}) {
  const { tariff, error: loadError } = useTariff();
  const [state, setState] = useState('');
  const [rule, setRule] = useState<FareGstRule>(empty);
  const [dirty, setDirty] = useState(false), [busy, setBusy] = useState(false);
  const [message, setMessage] = useState(''), [reason, setReason] = useState('');
  const [version, setVersion] = useState(0);
  const [company, setCompany] = useState<ReturnType<typeof companyFromSettings> | null>(null);
  const [status, setStatus] = useState<GstStatus | null>(null), [statusError, setStatusError] = useState(''), [statusRound, setStatusRound] = useState(0);
  const [history, setHistory] = useState<HistoryRow[]>([]);
  const loaded = useRef('');
  const pricing = useCan('pricing');
  const settings = useCanDo('Settings', 'edit');
  const canEdit = pricing && settings;
  const today = status?.today ?? todayIst();
  const policy = tariff?.fareGst?.[scope.brand]?.[scope.service];
  const common = scope.brand === 'common' ? undefined : tariff?.fareGst?.common?.[scope.service];
  const own = inForce(policy, state, today);
  const inherited = state ? inForce(policy, '', today) ?? inForce(common, state, today) ?? inForce(common, '', today) : inForce(common, '', today);
  const active = own ?? inherited;
  const activeFrom = own ? (state ? `this brand's rate for ${gstStateLabel(state)}` : 'this brand and service') : inForce(policy, '', today) && state ? 'the all-states default of this brand' : inherited ? 'the shared (all brands) setting' : '';
  const scheduled = (policy?.scheduled ?? []).filter((s) => s.state === state && (s.rule.effectiveFrom ?? '') > today);
  const gstin = company && !gstinProblem(company.gstin) ? company.gstin : '';
  const supplierState = gstin ? stateOfGstin(gstin) ?? '' : '';
  const assigned = status?.assignments[`${scope.brand}|${scope.service}`] ?? status?.assignments[`${scope.brand}|*`] ?? status?.assignments[`*|${scope.service}`];
  const billedBy = assigned && assigned !== 'primary' ? status?.registrations.find((r) => r.id === assigned) : undefined;
  const billingState = billedBy ? billedBy.state : supplierState;
  const defaultRate = percent(tariff?.gstRate || 0.05);
  useEffect(() => subscribeSettings(data => setCompany(companyFromSettings(data ?? {}))), []);
  const reloadStatus = useCallback(() => setStatusRound((n) => n + 1), []);
  useEffect(() => {
    let live = true;
    callFunction<Record<string, never>, GstStatus>('getGstStatus', {})
      .then((s) => { if (live) { setStatus(s); setStatusError(''); } })
      .catch((e: unknown) => { if (live) setStatusError(e instanceof Error ? e.message : 'The setup check is not available.'); });
    return () => { live = false; };
  }, [statusRound, company?.gstin, tariff?.version]);
  useEffect(() => {
    try {
      return onSnapshot(query(collection(db, 'gst_config_history'), orderBy('at', 'desc'), limit(50)),
        (s) => setHistory(s.docs.map((d) => ({ ...(d.data() as Omit<HistoryRow, 'id'>), id: d.id }))), () => setHistory([]));
    } catch { return undefined; }
  }, []);
  useEffect(() => { onDirtyChange(dirty); }, [dirty, onDirtyChange]);
  useEffect(() => { onBusyChange(busy); }, [busy, onBusyChange]);
  useEffect(() => {
    const unload = (event: BeforeUnloadEvent) => { if (dirty || busy) { event.preventDefault(); event.returnValue = ''; } };
    window.addEventListener('beforeunload', unload);
    return () => window.removeEventListener('beforeunload', unload);
  }, [dirty, busy]);
  useEffect(() => {
    if (tariff === undefined || dirty || busy || (tariff?.version ?? 0) < version) return;
    const key = `${scope.brand}:${scope.service}:${state}:${tariff?.version ?? 0}`;
    if (loaded.current === key) return;
    loaded.current = key;
    const shown = own ?? inherited ?? { ...empty(), classification: scope.service === 'Local Rental' ? 'rental' as const : 'passenger' as const };
    setRule({ ...shown, effectiveFrom: undefined });
    setVersion(tariff?.version ?? 0);
  }, [tariff, scope.brand, scope.service, state, dirty, busy, version, own, inherited]);
  const edit = (patch: Partial<FareGstRule>) => { setRule(value => ({ ...value, ...patch })); setDirty(true); setMessage(''); };
  const changeState = (next: string) => {
    if (busy || (dirty && !window.confirm('Discard unsaved GST changes?'))) return;
    setDirty(false); setState(next); setMessage(''); setReason(''); loaded.current = '';
  };
  const exempt = rule.supplyType === 'exempt' || rule.supplyType === 'non_gst';
  const save = async (clear = false) => {
    if (!canEdit || busy || tariff === undefined || loadError) return;
    if (!clear && !billingState) return setMessage('Save a valid company GSTIN (or the assigned registration) first.');
    if (!clear && !exempt && (!Number.isFinite(rule.rate) || rule.rate < 0 || rule.rate > 0.4)) return setMessage('Enter a rate from 0 to 40%.');
    if (!clear && rule.reference.trim().length < 5) return setMessage('Enter the approval reference your accountant gave (at least 5 characters).');
    if (!clear && state && (rule.policyBasis?.trim().length ?? 0) < 10) return setMessage('A pickup-state rate needs its tax-policy basis (at least 10 characters).');
    if (reason.trim().length < 5) return setMessage('Enter a change reason (at least 5 characters).');
    if (clear && !window.confirm('Remove this GST setting and use the inherited/default calculation for new bookings?')) return;
    setBusy(true); setMessage('');
    try {
      const result = await saveTariffSection({ section: 'fareGst', brand: scope.brand, service: scope.service, expectedVersion: version, reason, clearOverride: clear, data: { state, rule: { ...rule, rate: exempt ? 0 : rule.rate, supplierState: billingState } } });
      setVersion(result.version); setDirty(false); loaded.current = ''; setReason(''); setMessage(rule.effectiveFrom && rule.effectiveFrom > today && !clear ? `Saved. New quotes use it from ${rule.effectiveFrom}.` : 'GST settings saved. Existing bookings keep their quoted tax.');
    } catch (e) { setMessage(e instanceof Error ? e.message : 'GST settings could not be saved.'); }
    finally { setBusy(false); }
  };

  // Coverage is decided by the Booking availability rules; this is a read-only summary of the standing ones that restrict it.
  const limits = rules.filter(r => r.kind === 'availability' && r.availability && r.availability !== 'Available' && phaseOf(r) === 'Active');
  const wholeStates = limits.filter(r => r.scope.state && !r.scope.city && !r.scope.area);
  const everywhere = limits.filter(r => !r.scope.state && !r.scope.city && !r.scope.area);
  const smaller = limits.length - wholeStates.length - everywhere.length;

  const pct = Math.round(rule.rate * 10000) / 100;
  const scopeName = scope.brand === 'common' ? 'All brands (shared)' : BRAND_LABELS[scope.brand];
  const problems: string[] = status ? [
    ...(status.companyProblems.length ? [`Settings → Company needs ${status.companyProblems.join(', ')}.`] : []),
    ...(status.mapsKeyConfigured ? [] : ['The server has no Google Maps key: pickups not matching a master location get no CGST / IGST split until the office confirms them.']),
    ...(status.taxPolicyApproved ? [] : ['Invoices → Tax automation is not approved, so no bill is issued automatically.']),
    ...(status.districtNeedsRule ? ['District fares (Hourly Rental / Pickup & Drop) use their own old GST setting until a rule is saved here for Local Rental and One Way.'] : []),
    ...(status.missingRules.length ? [`${status.missingRules.length} brand / service combinations have no saved rule and use the built-in ${defaultRate} included.`] : []),
    ...status.registrations.filter((r) => r.active && r.id !== 'primary' && r.problem).map((r) => `${r.gstin}: ${r.problem}`),
  ] : [];
  const rows = history.filter((h) => h.kind === 'registrations' || (h.brand === scope.brand && h.service === scope.service)).slice(0, 10);
  const selectClass = 'ds-select';

  return <div id="fare-gst-settings" className="space-y-4">
    <section className="ds-panel ds-panel-pad" aria-label="GST setup check">
      <div className="flex flex-wrap items-center justify-between gap-2 mb-1">
        <h2 className="text-[17px] font-bold">Setup check</h2>
        {status && <Badge tone={problems.length ? 'amber' : 'green'}>{problems.length ? `${problems.length} to review` : 'Complete'}</Badge>}
      </div>
      {statusError ? <p className="text-[12px] text-warn">{statusError}</p> : !status ? <p className="text-[12px] text-muted">Checking…</p>
        : problems.length ? <ul className="text-[12px] list-disc ml-4">{problems.map((p) => <li key={p}>{p}</li>)}</ul> : <p className="text-[12px] text-muted">Registrations, rules, tax automation and the map key are in place.</p>}
      <p className="text-[11px] text-faint mt-2">Needs accountant (CA) approval, not decided by this system: the rate and its input tax credit option, rental or passenger classification, toll and parking tax, reverse charge, whether the platform is an e-commerce operator (CGST s.9(5)), return-journey place of supply and rounding.</p>
    </section>

    <section className="ds-panel ds-panel-pad" aria-label="Supplier billing profile">
      <div className="flex flex-wrap items-center justify-between gap-2 mb-1">
        <h2 className="text-[17px] font-bold">1. Supplier GST registrations</h2>
        {company && <Badge tone={supplierState ? 'green' : 'amber'}>{supplierState ? 'Configured' : 'GSTIN needed'}</Badge>}
      </div>
      <p className="text-[12px] text-muted mb-2">The company GSTIN bills every fare unless another registration is assigned below. A pickup state never changes it.</p>
      <dl className="ds-facts" data-cols={3}>
        <div><dt>Legal name</dt><dd>{company ? company.name || 'Not saved' : 'Loading…'}</dd></div>
        <div><dt>Company GSTIN</dt><dd>{company ? company.gstin ? `${company.gstin}${gstin ? '' : ' · check the number'}` : 'Not saved' : 'Loading…'}</dd></div>
        <div><dt>Supplier state</dt><dd>{company ? gstStateLabel(supplierState) : 'Loading…'}</dd></div>
      </dl>
      <div className="mt-3"><Button onClick={onCompanySettings}>Edit in Settings → Company</Button></div>
      {status && <GstRegistrations key={statusRound} registrations={status.registrations.filter((r) => r.id !== 'primary')} assignments={status.assignments} onSaved={reloadStatus} />}
    </section>

    <section className="ds-panel ds-panel-pad" aria-label="Service coverage">
      <div className="flex flex-wrap items-center justify-between gap-2 mb-1">
        <h2 className="text-[17px] font-bold">2. Service coverage</h2>
        <Badge tone={limits.length ? 'amber' : 'green'}>{limits.length ? 'Some places restricted' : 'All India'}</Badge>
      </div>
      <p className="text-[12px] text-muted mb-2">Where {scope.brand === 'common' ? 'the shared rules let' : `${BRAND_LABELS[scope.brand]} lets`} customers book {serviceLabel(scope.service)}. Separate from billing: pausing or opening a state changes no GSTIN.</p>
      <ul className="text-[12px] list-disc ml-4">
        {!limits.length && <li>Every state and union territory is open for booking.</li>}
        {everywhere.map(r => <li key={r.id}>Everywhere: {r.availability}</li>)}
        {wholeStates.map(r => <li key={r.id}>{r.scope.state}: {r.availability}{r.scope.side !== 'Pickup or drop' ? ` (${r.scope.side.toLowerCase()})` : ''}</li>)}
        {smaller > 0 && <li>{smaller} city or area rule{smaller === 1 ? '' : 's'} also restrict bookings.</li>}
      </ul>
      <div className="mt-3"><Button onClick={onCoverage}>Manage in Booking availability</Button></div>
    </section>

    <section className="ds-panel ds-panel-pad" aria-label="GST rate rules">
      <h2 className="text-[17px] font-bold">3. GST rate and treatment</h2>
      <p className="text-[12px] text-muted mb-2">{scopeName} → {serviceLabel(scope.service)} · every vehicle<InfoTip title="GST rate and treatment" how="Order used: this brand's pickup-state rate, then this brand's default, then the shared pickup-state rate, then the shared default." /></p>
      <p className="ds-note mb-3"><strong>Active now:</strong> {active ? `${describe(active)} (from ${activeFrom}${active.effectiveFrom ? `, effective ${active.effectiveFrom}` : ''})` : `No saved rule: ${defaultRate} GST included in the fare (district fares keep their own setting).`}
        {scheduled.map((s) => <span key={s.rule.effectiveFrom} className="block">Scheduled from {s.rule.effectiveFrom}: {describe(s.rule)}</span>)}</p>
      <fieldset disabled={busy || !canEdit || tariff === undefined || !!loadError}>
        <label className="ds-field"><span>Rate applies to pickup state / union territory</span>
          <select className={selectClass} value={state} onChange={event => changeState(event.target.value)}><option value="">All pickup states — default</option><GstStateOptions suffix={code => (policy?.states?.[code] ? ' · Own rate' : '')} /></select>
        </label>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 mt-3">
          <label className="ds-field"><span>Type of supply *</span><select className={selectClass} value={rule.supplyType ?? 'taxable'} onChange={e => edit({ supplyType: e.target.value === 'taxable' ? undefined : e.target.value as 'exempt' | 'non_gst' })}><option value="taxable">Taxable (0% is "zero rate")</option><option value="exempt">Exempt — bill of supply</option><option value="non_gst">Not a GST supply — bill of supply</option></select></label>
          <label className="ds-field"><span>Fare amounts *</span><select className={selectClass} value={rule.mode} onChange={e => edit({ mode: e.target.value as FareGstRule['mode'] })}><option value="excluded">GST excluded — add GST to fare</option><option value="included">GST included — extract GST from fare</option></select></label>
          <label className="ds-field"><span>Total GST rate (%) *</span><input className="ds-input" type="number" min="0" max="40" step="0.01" disabled={exempt} value={exempt ? 0 : Number.isFinite(pct) ? pct : ''} onChange={e => edit({ rate: e.target.value === '' ? NaN : Number(e.target.value) / 100 })} /><small>The approved total rate, not each component.</small></label>
          <label className="ds-field"><span>Service classification * (CA)</span><select className={selectClass} value={rule.classification} onChange={e => edit({ classification: e.target.value as FareGstRule['classification'] })}><option value="passenger">Passenger transportation</option><option value="rental">Vehicle rental</option></select></label>
          <label className="ds-field"><span>Input tax credit option of this rate (CA)</span><select className={selectClass} value={rule.itcOption ?? 'not_set'} onChange={e => edit({ itcOption: e.target.value as FareGstRule['itcOption'] })}><option value="not_set">Not recorded</option><option value="restricted">Restricted ITC option</option><option value="full">Full ITC option</option></select><small>Recorded only: changes no amount.</small></label>
          <label className="ds-field"><span>Discounts come off</span><select className={selectClass} value={rule.discountBasis ?? 'before_gst'} onChange={e => edit({ discountBasis: e.target.value as FareGstRule['discountBasis'] })}><option value="before_gst">The value before GST (₹100 off saves ₹105 at 5%)</option><option value="final_price">The price the customer pays (₹100 off saves ₹100)</option></select></label>
          <label className="ds-field"><span>Toll receipts (CA)</span><select className={selectClass} value={rule.tollTax ?? 'not_taxable'} onChange={e => edit({ tollTax: e.target.value as FareGstRule['tollTax'] })}><option value="not_taxable">No GST — reimbursement</option><option value="taxable_included">Taxable — GST inside the receipt</option><option value="taxable_added">Taxable — add GST</option></select></label>
          <label className="ds-field"><span>Parking and entry receipts (CA)</span><select className={selectClass} value={rule.parkingTax ?? 'not_taxable'} onChange={e => edit({ parkingTax: e.target.value as FareGstRule['parkingTax'] })}><option value="not_taxable">No GST — reimbursement</option><option value="taxable_included">Taxable — GST inside the receipt</option><option value="taxable_added">Taxable — add GST</option></select></label>
          <label className="ds-field"><span>Effective from</span><DateField label="Effective from" min={today} value={rule.effectiveFrom ?? ''} onChange={v => edit({ effectiveFrom: v || undefined })} /><small>Empty = new quotes use it now.</small></label>
          <label className="ds-field"><span>Approved tax reference *</span><input className="ds-input" value={rule.reference} maxLength={300} onChange={e => edit({ reference: e.target.value })} /><small>Your accountant's letter / note and its date.</small></label>
          {state && <label className="ds-field"><span>Why this state has its own rate (tax-policy basis) *</span><input className="ds-input" value={rule.policyBasis ?? ''} maxLength={300} onChange={e => edit({ policyBasis: e.target.value })} /></label>}
          <label className="ds-field"><span>Reason for change *</span><input className="ds-input" value={reason} maxLength={300} onChange={e => { setReason(e.target.value); setDirty(true); }} /></label>
        </div>
        {billingState && own && own.supplierState !== billingState && <p className="text-[12px] text-warn mt-3">This setting was saved with {gstStateLabel(own.supplierState)}. The registration billing this service ({gstStateLabel(billingState)}) is what is used; saving updates it.</p>}
        <div className="flex gap-2 mt-3"><Button onClick={() => save()} disabled={!dirty || !billingState}>{busy ? 'Saving…' : 'Save GST settings'}</Button>{(state ? policy?.states?.[state] : policy?.default) && <Button variant="ghost" onClick={() => save(true)}>Remove this GST override</Button>}</div>
        {!dirty && <p className="text-[11px] text-faint mt-1">Change a field to enable Save.</p>}
      </fieldset>
      {(loadError || message) && <p className="text-[12px] mt-3" role="status">{loadError || message}</p>}
    </section>

    <section className="ds-panel ds-panel-pad" aria-label="How the GST is split">
      <h2 className="text-[17px] font-bold">How the GST is split</h2>
      <p className="text-[12px] text-muted mb-2">The server compares the place of supply with the supplier state. A customer with a verified GSTIN → the state of that GSTIN. Otherwise {(active ?? rule).classification === 'rental' ? "(vehicle rental) → the customer's address state on record, else the supplier's state." : 'passenger transport → the pickup state. The destination never decides it.'}</p>
      {!billingState ? <p className="text-[12px] text-warn">Add the supplier GSTIN to see the split.</p> : (active ?? rule).classification === 'rental'
        ? <p className="text-[12px]">Unregistered customer with no address state: {gstSplit(billingState, billingState)}.</p>
        : <dl className="ds-facts" data-cols={3}>
          {PRIORITY_GST_STATES.map(code => <div key={code}><dt>Pickup {gstStateLabel(code)} · no GSTIN</dt><dd>{gstSplit(billingState, code)} · {active ? describe(active).split(' · ')[0] : defaultRate}</dd></div>)}
        </dl>}
      <p className="text-[12px] text-muted mt-3">Fixed route fares and business contracts keep their own included / excluded choice. Extra charges follow <strong>Rules for extra charges</strong> on the Fares page. A pickup state is taken from a master location or the server's Google check, never from typed address text.</p>
    </section>

    <section className="ds-panel ds-panel-pad" aria-label="GST configuration history">
      <h2 className="text-[17px] font-bold">Configuration history</h2>
      {!rows.length ? <p className="text-[12px] text-muted">No changes recorded for this brand and service yet.</p> : <ul className="text-[12px] list-disc ml-4">
        {rows.map((h) => <li key={h.id}>{h.at?.toDate?.().toLocaleString('en-IN') ?? ''} · {h.byName || 'Staff'} · {h.kind === 'registrations' ? 'Registrations changed' : `${h.state && h.state !== 'all' ? gstStateLabel(h.state) : 'All states'}: ${h.clear || !h.next ? 'removed' : describe(h.next as FareGstRule)}${h.next?.effectiveFrom ? ` from ${h.next.effectiveFrom}` : ''}`} — {h.reason}</li>)}
      </ul>}
    </section>
  </div>;
}
