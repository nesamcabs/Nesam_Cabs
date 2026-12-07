// Rules & Limits (Admin → Administration → Rules & Limits): the driver and vendor rules saved in settings/operations under
// `partnerRules` (domain/partnerRules.ts). They are saved only here, never from a browser (firestore.rules), so every change
// is checked against its limits and recorded in the audit log with the old value, the new value, the staff member and the
// time. Saving needs the settings permission, as the other office settings do.
import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { FieldValue } from 'firebase-admin/firestore';
import { db } from './admin';
import { auditInTx } from './audit';
import { PARTNER_RULE_LIMITS, PartnerRuleKey, PartnerRules, partnerRulesOf } from './domain/partnerRules';
import { requireAction, requirePermission } from './shared';

const OPERATIONS_DOC = 'settings/operations';
const KEYS = Object.keys(PARTNER_RULE_LIMITS) as PartnerRuleKey[];
/** Rules that no longer exist: an admin page loaded before the update may still send them. */
const RETIRED = ['bidCeilingTimes'];

/** The complete set of rules from a save request. Anything missing, unknown or outside its limits refuses the whole save. */
export function requestedRules(input: unknown): { rules: PartnerRules } | { problem: string } {
  const sent = (input && typeof input === 'object' && !Array.isArray(input) ? input : null) as Record<string, unknown> | null;
  if (!sent) return { problem: 'No rules were sent.' };
  const unknown = Object.keys(sent).filter((k) => !(KEYS as string[]).includes(k) && !RETIRED.includes(k));
  if (unknown.length) return { problem: `Unknown rule: ${unknown.slice(0, 3).join(', ')}.` };
  for (const key of KEYS) {
    const limit: { min: number; max: number; whole?: boolean } = PARTNER_RULE_LIMITS[key];
    const v = sent[key];
    if (typeof v !== 'number' || !Number.isFinite(v) || v < limit.min || v > limit.max || (limit.whole && !Number.isInteger(v))) {
      return { problem: `${key}: enter ${limit.whole ? 'a whole number' : 'a number'} from ${limit.min} to ${limit.max}.` };
    }
  }
  const rules = Object.fromEntries(KEYS.map((k) => [k, sent[k] as number])) as PartnerRules;
  if (rules.topupMin > rules.topupMax) return { problem: 'The smallest payment cannot be more than the largest.' };
  return { rules };
}

export const savePartnerRules = onCall(async (request) => {
  const actor = await requirePermission(request.auth, 'system');
  requireAction(actor, 'Settings', 'edit');
  const input = (request.data ?? {}) as Record<string, unknown>;
  const asked = requestedRules(input.rules);
  if ('problem' in asked) throw new HttpsError('invalid-argument', asked.problem);
  if (!Number.isInteger(input.expectedVersion)) throw new HttpsError('invalid-argument', 'Reload the page and try again.');
  const reason = String(input.reason ?? '').trim().slice(0, 300);
  const ref = db.doc(OPERATIONS_DOC);
  return db.runTransaction(async (tx) => {
    const ops = (await tx.get(ref)).data() ?? {};
    const version = Number.isInteger(ops.partnerRulesVersion) ? (ops.partnerRulesVersion as number) : 0;
    if (input.expectedVersion !== version) {
      throw new HttpsError('failed-precondition', 'These rules were changed by someone else. Reload and review them before saving.');
    }
    // What was in force before, as the server applied it (the usual value where nothing usable was saved).
    const before = partnerRulesOf(ops);
    const changed = KEYS.filter((k) => before[k] !== asked.rules[k]);
    if (!changed.length) throw new HttpsError('failed-precondition', 'Nothing was changed.');
    tx.set(ref, {
      partnerRules: asked.rules, partnerRulesVersion: version + 1, partnerRulesUpdatedBy: actor.uid, partnerRulesUpdatedByName: actor.name,
      partnerRulesUpdatedAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp(),
    }, { merge: true });
    // The customer websites show "Add stop" by these, to visitors who have not signed in too.
    tx.set(db.doc('public_content/booking_stops'), {
      kind: 'booking_stops', oneWay: asked.rules.stopsPerDayOneWay, roundTrip: asked.rules.stopsPerDayRoundTrip, multicity: asked.rules.stopsPerDayMulticity,
      updatedAt: FieldValue.serverTimestamp(),
    });
    const pick = (from: PartnerRules) => Object.fromEntries(changed.map((k) => [k, from[k]]));
    auditInTx(tx, {
      action: 'partner_rules_saved', entity: 'settings', entityId: 'operations.partnerRules', performedBy: actor.uid, performedByName: actor.name, role: 'admin',
      previous: pick(before), next: pick(asked.rules), reason: reason || 'Rules & Limits changed', meta: { version: version + 1, changed },
    });
    return { version: version + 1, changed };
  });
});
