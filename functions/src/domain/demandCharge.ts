import type { PriceResult } from '../quote';
import { gstComponents } from './gst';
import type { FareBreakdown } from './types';

// High demand charge of a One Way, Round Trip, Multicity or Airport trip (Local and Rental carry theirs inside the district
// fare, see localPricing.ts demandExtra). Added once, after the trip is priced, the way the hill charge is: it is part of the
// taxable fare, follows the booking's GST setting, is stored in the price snapshot and is kept when the final fare is worked out.
// The driver's part is payout data: it goes into the (private) partner block only.

/** What was billed on one booking (customer-visible). `amount` is before GST. */
export interface DemandChargeSnapshot {
  amount: number;
  /** Set only when GST is included in the fare: the amount with its GST. */
  grossAmount?: number;
  percent: number;
  /** Charged for many bookings on the travel date, not for many just now. */
  byDate?: boolean;
}

const round = (v: number) => Math.round((v + Number.EPSILON) * 100) / 100;
const GST_KEYS = ['gst', 'cgst', 'sgst', 'utgst', 'igst'];
export const DEMAND_LINE_LABEL = 'High demand charge';

export function withDemandChargeFare(source: FareBreakdown, charge?: DemandChargeSnapshot): FareBreakdown {
  if (!charge || !(charge.amount > 0)) return source;
  const extra = round(charge.amount);
  const taxableAmount = round(source.taxableAmount + extra);
  const total = source.gstDetails?.mode === 'included'
    ? round(source.total + (charge.grossAmount ?? round(extra * (1 + source.gstRate))))
    : round(taxableAmount + round(taxableAmount * source.gstRate));
  const gst = round(total - taxableAmount);
  return {
    ...source,
    // Shown wherever a peak charge is shown (bill, invoice); demandCharge says what to call it.
    peakCharge: round((source.peakCharge ?? 0) + extra),
    demandCharge: extra,
    subtotal: round(source.subtotal + extra),
    taxableAmount,
    total,
    gst,
    ...(source.subtotalBeforeAdjustment !== undefined ? { subtotalBeforeAdjustment: round(source.subtotalBeforeAdjustment + extra) } : {}),
    ...(source.gstDetails ? { gstDetails: { ...source.gstDetails, ...gstComponents(gst, source.gstDetails.split) } } : {}),
  };
}

/** Adds the charge to a priced booking: its own line above GST, the snapshot, and the driver's part on the partner block. */
export function withDemandCharge(result: PriceResult, charge: { amount: number; partner: number; percent: number; byDate?: boolean }): PriceResult {
  if (!(charge.amount > 0)) return result;
  // The charge is worked on the fare as the customer sees it; with GST included, its GST is taken out of it.
  const included = result.fare.gstDetails?.mode === 'included';
  const amount = included ? round(charge.amount / (1 + result.fare.gstRate)) : charge.amount;
  const demand: DemandChargeSnapshot = { amount, ...(included ? { grossAmount: charge.amount } : {}), percent: charge.percent, ...(charge.byDate ? { byDate: true } : {}) };
  const fare = withDemandChargeFare(result.fare, demand);
  const lines = result.breakup.lines.map((l) => {
    if (!GST_KEYS.includes(l.key)) return l;
    return { ...l, amount: l.key === 'gst' ? fare.gst : fare.gstDetails?.[l.key as 'cgst' | 'sgst' | 'utgst' | 'igst'] ?? l.amount };
  });
  const insert = lines.findIndex((l) => GST_KEYS.includes(l.key));
  lines.splice(insert < 0 ? lines.length : insert, 0, {
    key: 'peak', label: DEMAND_LINE_LABEL, amount, treatment: 'included' as const, detail: charge.byDate ? 'Many bookings for your travel date' : 'Many bookings from your area right now',
  });
  const partnerPaise = Math.round(charge.partner * 100);
  const partner = result.pricing.partner && partnerPaise > 0
    ? { ...result.pricing.partner, basePaise: result.pricing.partner.basePaise + partnerPaise, demandPaise: partnerPaise }
    : result.pricing.partner;
  return { ...result, fare, pricing: { ...result.pricing, demand, partner }, breakup: { ...result.breakup, lines, packageTotal: fare.total } };
}
