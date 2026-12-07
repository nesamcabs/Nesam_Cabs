import { HttpsError } from 'firebase-functions/v2/https';
import { fareServiceKey } from './fareScope';
import { DEFAULT_GST_RATE, balanceGst, gstPlaceOfSupply, gstSplit, gstState, withFareGst, type FareGstRule, type GstSnapshot, type GstSource } from './domain/gst';
import { hasStateRules, resolveGstRule } from './domain/gstConfig';
import { istDate, matchFixedRoute, paise, r2, scopedTariffForBrand, taxableFromInclusivePaise, type TariffConfig } from './domain/tariff';
import type { FareBreakup } from './domain/fareBreakup';
import type { FareBreakdown } from './domain/types';
import type { PriceInput, PriceResult } from './quote';

export function fareGstFor(i: PriceInput): GstSnapshot | null {
  return fareGstForScope({ ...i, service: fareServiceKey(i.tripType) });
}

export interface GstScope {
  tariff: PriceInput['tariff']; brand?: string; service: string; boardingState?: string; recipientState?: string; recipientAddressState?: string;
  recipientGstinPending?: boolean;
  /**
   * The supplying registration, resolved by the server (see gstSupplier.ts). '' = no usable registration, so the split
   * stays pending. Absent only for callers that predate registrations: the saved rule then names the supplier.
   */
  supplierState?: string; supplierGstin?: string; supplierRegistrationId?: string;
  /** India date the rules are read for; today when absent. */
  asOf?: string;
}

/** The one place a trip's GST settings are chosen, for every service. */
export function fareGstForScope(i: GstScope): GstSnapshot | null {
  const asOf = i.asOf ?? istDate(Date.now());
  const all = i.tariff?.fareGst;
  const boardingState = gstState(i.boardingState);
  if (!boardingState && hasStateRules(all, i.brand, i.service, asOf)) {
    throw new HttpsError('failed-precondition', 'State-specific GST requires a verified pickup state. Select a master location or contact the booking desk.');
  }
  const found = resolveGstRule(all, i.brand, i.service, boardingState, asOf);
  if (!found) return defaultFareGst(i);
  const rule = found.rule;
  // The supplier is whoever bills, never the pickup state.
  const supplierState = i.supplierState !== undefined ? gstState(i.supplierState)
    : gstState(resolveGstRule(all, i.brand, i.service, '', asOf)?.rule.supplierState) || gstState(rule.supplierState);
  return snapshotOf(i, rule, found.source, supplierState, boardingState);
}

function jurisdiction(i: GstScope, classification: GstSnapshot['classification'], supplierState: string, boardingState: string) {
  const recipientState = gstState(i.recipientState);
  const placeOfSupply = gstPlaceOfSupply({ classification, recipientState, recipientAddressState: gstState(i.recipientAddressState), boardingState, supplierState });
  return {
    supplierState, boardingState, placeOfSupply, recipientState, split: gstSplit(supplierState, placeOfSupply),
    ...(i.supplierGstin ? { supplierGstin: i.supplierGstin } : {}), ...(i.supplierRegistrationId ? { supplierRegistrationId: i.supplierRegistrationId } : {}),
    ...(i.recipientGstinPending ? { recipientGstinPending: true } : {}),
  };
}

/** The customer-visible part of a rule; internal references and notes stay with the office. */
function snapshotOf(i: GstScope, rule: FareGstRule, source: GstSource, supplierState: string, boardingState: string): GstSnapshot {
  const exempt = !!rule.supplyType && rule.supplyType !== 'taxable';
  return {
    rate: exempt ? 0 : rule.rate, mode: rule.mode, classification: rule.classification, source,
    ...(rule.supplyType ? { supplyType: rule.supplyType } : {}), ...(rule.discountBasis ? { discountBasis: rule.discountBasis } : {}),
    ...(rule.tollTax ? { tollTax: rule.tollTax } : {}), ...(rule.parkingTax ? { parkingTax: rule.parkingTax } : {}),
    ...(rule.effectiveFrom ? { effectiveFrom: rule.effectiveFrom } : {}),
    ...jurisdiction(i, rule.classification, supplierState, boardingState),
  };
}

/**
 * With no GST rule saved for a service, the tariff's own rate (5%) is still INCLUDED in the fare: the amount worked out
 * from the rates is what the customer pays, and the GST inside it is shown, never added on top. A rule saved in the admin
 * GST settings always wins over this. Only for tariff pricing; the old category engine used while no tariff is saved keeps
 * its own arithmetic. With a supplier registration the GST is also split for the trip's place of supply. A 0% or exempt
 * supply needs a saved, approved rule: a stray 0 in the tariff never removes GST.
 */
function defaultFareGst(i: GstScope): GstSnapshot | null {
  const tariff = i.tariff;
  if (!tariff) return null;
  const supplier = gstState(i.supplierState);
  const classification = supplier && i.service === 'Local Rental' ? 'rental' as const : 'passenger' as const;
  return {
    rate: tariff.gstRate > 0 ? tariff.gstRate : DEFAULT_GST_RATE, mode: 'included', classification, source: 'default',
    ...(supplier ? jurisdiction(i, classification, supplier, gstState(i.boardingState))
      : { supplierState: '', boardingState: '', placeOfSupply: '', split: 'Pending verification' as const, ...(i.recipientGstinPending ? { recipientGstinPending: true } : {}) }),
  };
}

/** True when no GST rule was saved for the trip, so the built-in default (GST included) is in use. */
export function isDefaultFareGst(tax: GstSnapshot): boolean {
  return tax.source === 'default';
}

/** Calculate the entered amounts once, then extract included tax. Never change partner payouts. */
export function gstPricingInput(i: PriceInput, tax: GstSnapshot, klass: Parameters<typeof scopedTariffForBrand>[3]): PriceInput {
  let tariff: TariffConfig | null = i.tariff ? scopedTariffForBrand(i.tariff, i.brand, i.tripType, klass) : null;
  if (tariff) {
    const rentalPackages = Object.fromEntries(Object.entries(tariff.rentalPackages ?? {}).map(([cls, config]) => [cls, { ...config,
      packages: Object.fromEntries(Object.entries(config?.packages ?? {}).map(([hours, pkg]) => [hours, pkg ? { ...pkg, gstMode: 'excluded' as const } : pkg])),
    }]));
    tariff = { ...tariff, gstRate: 0, brandOverrides: undefined, rentalPackages };
  }
  // Route-specific and business contracts explicitly retain their own included/excluded setting.
  const normalizeRule = <T extends { customerFare: number; gstMode: 'included' | 'excluded' }>(r: T): T => ({ ...r,
    customerFare: r.gstMode === 'included' ? taxableFromInclusivePaise(paise(r.customerFare), tax.rate) / 100 : r.customerFare,
    gstMode: 'excluded',
  });
  const fixed = i.businessContract || (i.tripType === 'One Way' && i.pickup.id !== 'pin' && i.drop.id !== 'pin' && i.fixedRoutes?.length
    ? matchFixedRoute(i.fixedRoutes, { originId: i.pickup.id, destinationId: i.drop.id, categoryId: i.category.id, serviceId: i.serviceId ?? '', brand: i.brand, fareService: fareServiceKey(i.tripType), date: istDate(i.pickupAt.getTime()) }) : null);
  // What a rupee of discount is worth on the amounts being calculated: inclusive rates here, or taxable amounts (explicit
  // contracts and GST-added rules). The rule's discount basis says whether it comes off the taxable value or the final price.
  const inclusiveAmounts = tax.mode === 'included' && !fixed;
  const multiplier = tax.discountBasis === 'final_price' ? (inclusiveAmounts ? 1 : 1 / (1 + tax.rate)) : inclusiveAmounts ? 1 + tax.rate : 1;
  return { ...i, tariff,
    ...(i.discount !== undefined ? { discount: r2(i.discount * multiplier) } : {}),
    ...(i.adminDiscount?.type === 'fixed' ? { adminDiscount: { ...i.adminDiscount, value: r2(i.adminDiscount.value * multiplier) } } : {}),
    fixedRoutes: i.fixedRoutes?.map(normalizeRule),
    // The per-km rate and the mode it was entered in are kept: the final bill applies them once to the driven distance.
    businessContract: i.businessContract ? { ...i.businessContract, gstMode: i.businessContract.gstMode ?? i.businessContract.rule.gstMode, rule: normalizeRule(i.businessContract.rule) } : i.businessContract,
  };
}

export function applyFareGst(r: PriceResult, tax: GstSnapshot): PriceResult {
  const explicit = ['fixed_route','business_contract_per_km'].includes(r.pricing.model);
  const included = tax.mode === 'included' && !explicit;
  const fare = withFareGst(r.fare, tax, included);
  const pricing: PriceResult['pricing'] = { ...r.pricing, gstRate: tax.rate, gst: tax, gstInFare: tax.mode === 'included' };
  if (included) {
    pricing.gstInclusiveBase = { packagePaise: r.pricing.packagePaise, customerRatePaise: r.pricing.customerRatePaise, customerBataPaise: r.pricing.customerBataPaise, extraKmRatePaise: r.pricing.extraKmRatePaise, discount: r.pricing.discount, adminAdjustment: r.pricing.adminAdjustment };
    for (const key of ['packagePaise','customerRatePaise','customerBataPaise','extraKmRatePaise','extraHourRatePaise','waitingPerHourPaise'] as const) {
      const value = pricing[key];
      if (typeof value === 'number') pricing[key] = taxableFromInclusivePaise(value, tax.rate);
    }
    pricing.discount = fare.discount;
    pricing.adminAdjustment = fare.adminAdjustment ?? 0;
  }
  return { ...r, fare, pricing };
}

const GST_LINES = ['gst', 'cgst', 'sgst', 'utgst', 'igst'];
/** Equal CGST and SGST / UTGST on a finished quote, with the same figures in its breakup lines. */
export function balanceQuote<T extends { fare: FareBreakdown; breakup: FareBreakup }>(r: T): T {
  if (!r.fare.gstDetails) return r;
  const fare = balanceGst(r.fare as FareBreakdown & { gstDetails: NonNullable<FareBreakdown['gstDetails']> });
  const g = fare.gstDetails!;
  const lines = r.breakup.lines.map((l) => (GST_LINES.includes(l.key) ? { ...l, amount: l.key === 'gst' ? fare.gst : g[l.key as 'cgst' | 'sgst' | 'utgst' | 'igst'] } : l));
  return { ...r, fare, breakup: { ...r.breakup, lines, packageTotal: fare.total } };
}
