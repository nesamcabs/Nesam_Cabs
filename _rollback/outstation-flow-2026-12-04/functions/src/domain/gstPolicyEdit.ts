// One change to a saved GST policy slot ('' = all pickup states, else a state code). Pure: tariffSections.ts saves it.
import { ruleInForce } from './gstConfig';
import { PASS_TAXES, gstState, validGstRule, type FareGstPolicy, type FareGstRule, type PassTax } from './gst';

const text = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

/** The rule as it will be stored, from the office's input. Throws a message safe to show. */
export function gstRuleFromInput(raw: Record<string, unknown>, supplierState: string, state: string): FareGstRule {
  const supplyType = raw.supplyType === 'exempt' || raw.supplyType === 'non_gst' ? raw.supplyType : undefined;
  const effectiveFrom = text(raw.effectiveFrom, 10);
  if (effectiveFrom && (!/^\d{4}-\d{2}-\d{2}$/.test(effectiveFrom) || Number.isNaN(Date.parse(effectiveFrom)))) throw new Error('Enter the effective date as YYYY-MM-DD.');
  const policyBasis = text(raw.policyBasis, 300);
  // A rate that differs by pickup state changes what customers pay by place: it needs a recorded tax-policy basis.
  if (state && policyBasis.length < 10) throw new Error('A pickup-state rate needs its approved tax-policy basis (at least 10 characters). Without one, use the all-states default.');
  const candidate = {
    supplierState: gstState(supplierState || raw.supplierState),
    rate: supplyType ? 0 : typeof raw.rate === 'number' ? Math.round(raw.rate * 10000) / 10000 : NaN,
    mode: raw.mode, classification: raw.classification, reference: text(raw.reference, 300),
    ...(supplyType ? { supplyType } : {}),
    ...(raw.itcOption === 'restricted' || raw.itcOption === 'full' ? { itcOption: raw.itcOption } : {}),
    ...(raw.discountBasis === 'final_price' ? { discountBasis: 'final_price' as const } : {}),
    ...(PASS_TAXES.includes(raw.tollTax as PassTax) && raw.tollTax !== 'not_taxable' ? { tollTax: raw.tollTax as PassTax } : {}),
    ...(PASS_TAXES.includes(raw.parkingTax as PassTax) && raw.parkingTax !== 'not_taxable' ? { parkingTax: raw.parkingTax as PassTax } : {}),
    ...(policyBasis ? { policyBasis } : {}),
    ...(effectiveFrom ? { effectiveFrom } : {}),
  };
  if (!candidate.supplierState) throw new Error('Save a valid company GSTIN in Settings → Company (or the registration assigned to this service) first.');
  if (!validGstRule(candidate)) throw new Error('Choose included/excluded mode, classification, a GST rate from 0 to 40%, and an approval reference (at least 5 characters).');
  return candidate;
}

/**
 * Saves or removes a rule. A rule with a future effective date is kept beside the current one until that India date; a rule
 * effective now replaces the current one (and any already started scheduled rule of the same slot).
 */
export function changeGstPolicy(policy: FareGstPolicy | undefined, state: string, rule: FareGstRule | null, today: string): { policy: FareGstPolicy | undefined; previous: FareGstRule | null } {
  const previous = ruleInForce(policy, state, today) ?? null;
  const next: FareGstPolicy = { ...policy, states: { ...policy?.states }, scheduled: [...(policy?.scheduled ?? [])] };
  const scheduled = next.scheduled!;
  const current = state ? next.states![state] : next.default;
  const keep = (when: (from: string) => boolean) => scheduled.filter((s) => s.state !== state || when(s.rule.effectiveFrom ?? ''));
  if (rule && rule.effectiveFrom && rule.effectiveFrom > today) {
    next.scheduled = [...keep((from) => from !== rule.effectiveFrom), { state, rule }];
  } else {
    next.scheduled = rule ? keep((from) => from > today) : scheduled.filter((s) => s.state !== state);
    if (rule) { if (state) next.states![state] = rule; else next.default = rule; }
    else if (current) { if (state) delete next.states![state]; else delete next.default; }
  }
  if (!Object.keys(next.states!).length) delete next.states;
  if (!next.scheduled!.length) delete next.scheduled;
  const empty = !next.default && !next.states && !next.scheduled;
  return { policy: empty ? undefined : next, previous };
}
