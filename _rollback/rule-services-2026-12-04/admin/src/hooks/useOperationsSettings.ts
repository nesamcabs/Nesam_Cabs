import { useEffect, useState } from "react";
import { subscribeToDocument } from "../services/adminFirestoreService";
import { DEFAULT_UNASSIGNED_THRESHOLDS, normalizeThresholds, type UnassignedThresholds } from "../domain/bookingFlow";
import { bookingRulesOf, type BookingRules } from "../domain/bookingRules";
import { rulesInForce } from "../domain/partnerRules";
import { fuelRuleOf, type FuelRuleForm } from "../domain/fuelRule";

export interface PartnerCancellationPolicy { lastMinuteHours: number; lastMinuteCharge: number; graceHours: number; afterGraceCharge: number }
export const DEFAULT_PARTNER_CANCELLATION: PartnerCancellationPolicy = { lastMinuteHours: 4, lastMinuteCharge: 1000, graceHours: 4, afterGraceCharge: 500 };

export interface OperationsSettings extends UnassignedThresholds {
  /** True once the settings document has been read (or failed to). */
  loaded: boolean;
  /** Booking Rules & Penalties in force (defaults until saved). The server reads the same document. */
  rules: BookingRules;
  /** The partner cancellation charges (settings/operations.partnerCancellation, same fallbacks as the server). */
  partnerCancellation: PartnerCancellationPolicy;
  /** Rules & Limits in force (Service & Fare Settings → Rules & Limits). */
  partnerRules: Record<string, number>;
  /** Which fuel may serve a duty (Service & Fare Settings → Rules & penalties → Vehicle fuel rule). */
  fuelRule: FuelRuleForm;
}

const hours = (v: unknown, d: number) => (typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= 72 ? v : d);
const rupees = (v: unknown, d: number) => (Number.isSafeInteger(v) && (v as number) >= 0 && (v as number) <= 100000 ? (v as number) : d);

function cancellationOf(v: unknown): PartnerCancellationPolicy {
  const p = (v && typeof v === "object" ? v : {}) as Record<string, unknown>;
  const d = DEFAULT_PARTNER_CANCELLATION;
  return { lastMinuteHours: hours(p.lastMinuteHours, d.lastMinuteHours), lastMinuteCharge: rupees(p.lastMinuteCharge, d.lastMinuteCharge), graceHours: hours(p.graceHours, d.graceHours), afterGraceCharge: rupees(p.afterGraceCharge, d.afterGraceCharge) };
}

/** settings/operations — the unassigned-pickup alert windows and the booking rules, with safe defaults. */
export function useOperationsSettings(): OperationsSettings {
  const [s, setS] = useState<OperationsSettings>({ ...DEFAULT_UNASSIGNED_THRESHOLDS, loaded: false, rules: bookingRulesOf(null), partnerCancellation: DEFAULT_PARTNER_CANCELLATION, partnerRules: rulesInForce(null), fuelRule: fuelRuleOf(null) });
  useEffect(
    () =>
      subscribeToDocument<Record<string, unknown>>(
        "settings/operations",
        (d) => setS({
          ...normalizeThresholds({ warningHours: d?.unassignedAlertHours, criticalHours: d?.unassignedCriticalHours }),
          loaded: true, rules: bookingRulesOf(d ?? null), partnerCancellation: cancellationOf(d?.partnerCancellation), partnerRules: rulesInForce(d), fuelRule: fuelRuleOf(d),
        }),
        () => setS((p) => ({ ...p, loaded: true })),
      ),
    [],
  );
  return s;
}
