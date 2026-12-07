/**
 * Which saved GST rule applies to a trip. One precedence for every service:
 *   1. this brand's rate for the pickup state   2. this brand's default
 *   3. the shared (all brands) pickup-state rate 4. the shared default
 * and within each of those, the newest rule whose effective date has arrived. Nothing saved = the built-in default.
 */
import type { FareGstPolicies, FareGstPolicy, FareGstRule, GstSource } from './gst';

/** The rule in force on a date for one slot of a policy ('' = the all-states default, else a pickup state code). */
export function ruleInForce(policy: FareGstPolicy | undefined, state: string, asOf: string): FareGstRule | undefined {
  if (!policy) return undefined;
  let rule = state ? policy.states?.[state] : policy.default;
  if (rule?.effectiveFrom && rule.effectiveFrom > asOf) rule = undefined;
  for (const s of [...(policy.scheduled ?? [])].sort((a, b) => (a.rule.effectiveFrom ?? '').localeCompare(b.rule.effectiveFrom ?? ''))) {
    if (s.state === state && s.rule.effectiveFrom && s.rule.effectiveFrom <= asOf && (!rule?.effectiveFrom || s.rule.effectiveFrom >= rule.effectiveFrom)) rule = s.rule;
  }
  return rule;
}

/** Whether any pickup state has its own rate in force for this brand and service (then a verified state is required). */
export function hasStateRules(all: FareGstPolicies | undefined, brand: string | undefined, service: string, asOf: string): boolean {
  return [brand ? all?.[brand]?.[service] : undefined, all?.common?.[service]].some((p) => {
    const states = new Set([...Object.keys(p?.states ?? {}), ...(p?.scheduled ?? []).map((s) => s.state).filter(Boolean)]);
    return [...states].some((state) => !!ruleInForce(p, state, asOf));
  });
}

export function resolveGstRule(all: FareGstPolicies | undefined, brand: string | undefined, service: string, boardingState: string, asOf: string): { rule: FareGstRule; source: GstSource } | null {
  const own = brand ? all?.[brand]?.[service] : undefined, common = all?.common?.[service];
  const order: [FareGstPolicy | undefined, string, GstSource][] = [
    [own, boardingState, 'brand_state'], [own, '', 'brand_default'], [common, boardingState, 'common_state'], [common, '', 'common_default'],
  ];
  for (const [policy, state, source] of order) {
    if (source.endsWith('_state') && !state) continue;
    const rule = ruleInForce(policy, state, asOf);
    if (rule) return { rule, source };
  }
  return null;
}
