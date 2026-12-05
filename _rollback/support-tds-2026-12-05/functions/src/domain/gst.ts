/**
 * The GST engine's arithmetic and vocabulary: rules, snapshots, place of supply, the CGST / SGST / UTGST / IGST split and
 * rounding. Configuration lookup is in gstConfig.ts, the supplier's registrations in gstSupplier.ts and GSTIN validation
 * in gstin.ts. Fare GST is separate from permit taxes and partner payouts.
 *
 * Items marked "CA approval" are policy choices the office configures; this file never decides them.
 */
export { GSTIN_PATTERN, gstinState } from './gstin';

/** The rate used only where nothing is configured (existing behaviour: 5% already inside the fare). CA approval. */
export const DEFAULT_GST_RATE = 0.05;

export type SupplyType = 'taxable' | 'exempt' | 'non_gst';
/** How toll or parking receipts collected with a fare are taxed. CA approval. */
export type PassTax = 'not_taxable' | 'taxable_included' | 'taxable_added';
export const PASS_TAXES: readonly PassTax[] = ['not_taxable', 'taxable_included', 'taxable_added'];

export interface FareGstRule {
  supplierState: string;
  rate: number;
  mode: 'included' | 'excluded';
  classification: 'passenger' | 'rental';
  reference: string;
  /** Exempt and non-GST supplies carry no tax and are billed on a bill of supply. Absent = taxable. CA approval. */
  supplyType?: SupplyType;
  /** Which input-tax-credit option the approved rate assumes. Recorded for the office; it changes no amount. CA approval. */
  itcOption?: 'not_set' | 'restricted' | 'full';
  /** A fixed discount is taken off the taxable value (default) or off the final price the customer pays. */
  discountBasis?: 'before_gst' | 'final_price';
  tollTax?: PassTax;
  parkingTax?: PassTax;
  /** Why a pickup state has its own rate. Required to save a state rate. */
  policyBasis?: string;
  /** First India date (YYYY-MM-DD) on which new quotes use this rule. Absent = from when it was saved. */
  effectiveFrom?: string;
}
export interface ScheduledGstRule { state: string; rule: FareGstRule }
export interface FareGstPolicy { default?: FareGstRule; states?: Record<string, FareGstRule>; scheduled?: ScheduledGstRule[] }
export type FareGstPolicies = Record<string, Record<string, FareGstPolicy>>;

/** Where a booking's GST settings came from. */
export type GstSource = 'brand_state' | 'brand_default' | 'common_state' | 'common_default' | 'default' | 'district_legacy';

export interface GstSnapshot {
  supplierState: string;
  rate: number;
  mode: 'included' | 'excluded';
  classification: 'passenger' | 'rental';
  boardingState: string;
  placeOfSupply: string;
  split: 'CGST + SGST' | 'CGST + UTGST' | 'IGST' | 'Pending verification';
  /** State of the recipient's verified GSTIN when the fare was priced; '' = billed as unregistered; absent on older bookings. */
  recipientState?: string;
  /** A GSTIN was on the customer's record but not verified, so it was not used. */
  recipientGstinPending?: boolean;
  /** The registration that supplies this booking (absent on older bookings). */
  supplierGstin?: string;
  supplierRegistrationId?: string;
  source?: GstSource;
  supplyType?: SupplyType;
  discountBasis?: 'before_gst' | 'final_price';
  tollTax?: PassTax;
  parkingTax?: PassTax;
  effectiveFrom?: string;
}

export const GST_STATES: ReadonlyArray<readonly [string, string]> = [
  ['01','Jammu and Kashmir'],['02','Himachal Pradesh'],['03','Punjab'],['04','Chandigarh'],['05','Uttarakhand'],['06','Haryana'],['07','Delhi'],['08','Rajasthan'],['09','Uttar Pradesh'],['10','Bihar'],['11','Sikkim'],['12','Arunachal Pradesh'],['13','Nagaland'],['14','Manipur'],['15','Mizoram'],['16','Tripura'],['17','Meghalaya'],['18','Assam'],['19','West Bengal'],['20','Jharkhand'],['21','Odisha'],['22','Chhattisgarh'],['23','Madhya Pradesh'],['24','Gujarat'],['26','Dadra and Nagar Haveli and Daman and Diu'],['27','Maharashtra'],['29','Karnataka'],['30','Goa'],['31','Lakshadweep'],['32','Kerala'],['33','Tamil Nadu'],['34','Puducherry'],['35','Andaman and Nicobar Islands'],['36','Telangana'],['37','Andhra Pradesh'],['38','Ladakh'],
];
/** Union territories without a legislature charge UTGST on a supply within them. */
export const UTGST_STATES: readonly string[] = ['04', '26', '31', '35', '38'];
/** Other spellings of a state or union territory that addresses and map providers use. */
export const GST_STATE_ALIASES: Readonly<Record<string, string>> = {
  'pondicherry': '34', 'tamilnadu': '33', 'orissa': '21', 'uttaranchal': '05', 'jammu & kashmir': '01', 'andaman & nicobar': '35',
  'andaman & nicobar islands': '35', 'dadra and nagar haveli': '26', 'daman and diu': '26', 'dadra & nagar haveli and daman & diu': '26',
  'national capital territory of delhi': '07', 'nct of delhi': '07',
};
export function gstState(value: unknown): string {
  const key = typeof value === 'string' ? value.trim().toLowerCase() : '';
  return GST_STATES.find(([code, name]) => code === key || name.toLowerCase() === key)?.[0] ?? GST_STATE_ALIASES[key] ?? '';
}
/**
 * Place of supply. Passenger transport: a registered recipient's registration state, otherwise where the passenger boards.
 * Vehicle rental: the recipient's registration (or address) state, otherwise the supplier's state. The destination never
 * decides it.
 */
export function gstPlaceOfSupply(i: { classification: FareGstRule['classification']; recipientState: string; recipientAddressState: string; boardingState: string; supplierState: string }): string {
  return i.recipientState || (i.classification === 'rental' ? i.recipientAddressState || i.supplierState : i.boardingState);
}
export function gstSplit(supplier: string, place: string): GstSnapshot['split'] {
  return !supplier || !place ? 'Pending verification' : supplier !== place ? 'IGST' : UTGST_STATES.includes(supplier) ? 'CGST + UTGST' : 'CGST + SGST';
}
export const isIntraState = (split: string | undefined): boolean => !!split && split.startsWith('CGST');
export function gstComponents(total: number, split: GstSnapshot['split']) {
  const paise = Math.round(total * 100), half = Math.round(paise / 2);
  return { cgst: split.startsWith('CGST') ? half / 100 : 0, sgst: split === 'CGST + SGST' ? (paise - half) / 100 : 0,
    utgst: split === 'CGST + UTGST' ? (paise - half) / 100 : 0, igst: split === 'IGST' ? paise / 100 : 0 };
}
/**
 * GST in paise on a taxable amount. Within a state the central and state halves are each rounded and added, so they are
 * always equal; between states the single tax is rounded once.
 */
export function gstPaiseFor(taxablePaise: number, rate: number, split?: string): number {
  const basisPoints = Math.round(rate * 10000);
  return isIntraState(split) ? 2 * Math.floor((taxablePaise * basisPoints + 10000) / 20000) : Math.floor((taxablePaise * basisPoints + 5000) / 10000);
}

type Balanceable = { taxableAmount: number; gst: number; total: number; subtotal: number; gstDetails?: GstSnapshot & { cgst: number; sgst: number; utgst: number; igst: number } };
/**
 * Makes CGST equal SGST / UTGST on a freshly calculated fare. A price that includes GST keeps its total (the taxable value
 * moves by one paisa); a price with GST added moves the tax, and so the total, by one paisa. Inter-state and pending fares
 * only get their components refreshed. Never call this on a stored historical fare.
 */
export function balanceGst<T extends Balanceable>(fare: T): T {
  const g = fare.gstDetails;
  if (!g) return fare;
  const p = (n: number) => Math.round(n * 100);
  const tax = p(fare.gst);
  if (!isIntraState(g.split) || tax % 2 === 0) return { ...fare, gstDetails: { ...g, ...gstComponents(fare.gst, g.split) } };
  const ideal = gstPaiseFor(p(fare.taxableAmount), g.rate, g.split);
  const even = Math.abs(ideal - tax) <= 1 ? ideal : tax - 1;
  const included = g.mode === 'included';
  const total = included ? p(fare.total) : p(fare.total) + (even - tax);
  const taxable = included ? total - even : p(fare.taxableAmount);
  const moved = taxable - p(fare.taxableAmount);
  return { ...fare, taxableAmount: taxable / 100, gst: even / 100, total: total / 100, subtotal: (p(fare.subtotal) + moved) / 100,
    gstDetails: { ...g, ...gstComponents(even / 100, g.split) } };
}
/** The jurisdiction a customer was shown ('' when the fare has none): the apps send it back so a change is never booked unseen. */
export function gstSignature(fare: { gstDetails?: Pick<GstSnapshot, 'supplierState' | 'placeOfSupply' | 'split' | 'rate'> }): string {
  const g = fare.gstDetails;
  return g ? [g.supplierState, g.placeOfSupply, g.split, g.rate].join('|') : '';
}
export function validGstRule(v: unknown): v is FareGstRule {
  const r = v as FareGstRule | null;
  return !!r && !!gstState(r.supplierState) && typeof r.rate === 'number' && Number.isFinite(r.rate) && r.rate >= 0 && r.rate <= 0.4
    && ['included','excluded'].includes(r.mode) && ['passenger','rental'].includes(r.classification) && typeof r.reference === 'string' && r.reference.trim().length >= 5
    && (r.supplyType === undefined || ['taxable', 'exempt', 'non_gst'].includes(r.supplyType)) && (!r.supplyType || r.supplyType === 'taxable' || r.rate === 0)
    && (r.itcOption === undefined || ['not_set', 'restricted', 'full'].includes(r.itcOption))
    && (r.discountBasis === undefined || ['before_gst', 'final_price'].includes(r.discountBasis))
    && [r.tollTax, r.parkingTax].every((t) => t === undefined || PASS_TAXES.includes(t))
    && (r.effectiveFrom === undefined || /^\d{4}-\d{2}-\d{2}$/.test(r.effectiveFrom));
}

/** Extract inclusive tax in paise; both quote and final kilometre billing use this once. */
export function inclusiveTaxable(paise: number, rate: number): number {
  let net = Math.round(paise / (1 + rate));
  const gross = (n: number) => n + Math.round(n * rate);
  while (gross(net) < paise) net++;
  while (net > 0 && gross(net) > paise) net--;
  return net;
}
export function withFareGst(source: import('./types').FareBreakdown, tax: GstSnapshot, included: boolean): import('./types').FareBreakdown {
  const round = (n: number) => Math.round(n * 100) / 100;
  const net = (v: number) => included ? Math.sign(v) * inclusiveTaxable(Math.round(Math.abs(v) * 100), tax.rate) / 100 : round(v);
  const fare = { ...source };
  for (const key of ['baseFare','distanceFare','timeFare','nightCharge','peakCharge','driverAllowance','minimumFareAdjustment','subtotalBeforeAdjustment','subtotal','discount','adminAdjustment','perKmRate','perMinuteRate'] as const) {
    const value = fare[key];
    if (typeof value === 'number') fare[key] = net(value);
  }
  fare.taxableAmount = net(source.taxableAmount);
  fare.discount = round(fare.subtotal - fare.taxableAmount);
  fare.gstRate = tax.rate;
  if (included) {
    // GST inside the price: the total stays exactly the amount worked out from the rates, and GST is what remains above
    // the taxable value. Re-adding a separately rounded GST could leave the total a paisa short (₹3,651.99 for ₹3,652).
    fare.total = round(source.total);
    fare.gst = round(fare.total - fare.taxableAmount);
  } else {
    fare.gst = Math.round(Math.round(fare.taxableAmount * 100) * tax.rate) / 100;
    fare.total = round(fare.taxableAmount + fare.gst);
  }
  if (fare.globalAdjustment) fare.globalAdjustment = { ...fare.globalAdjustment, amount: net(fare.globalAdjustment.amount) };
  if (fare.discountDetail) fare.discountDetail = { ...fare.discountDetail, amount: fare.discount,
    value: fare.discountDetail.type === 'coupon' ? fare.discount : included && fare.discountDetail.type === 'fixed' ? net(fare.discountDetail.value) : fare.discountDetail.value };
  fare.gstDetails = { ...tax, ...gstComponents(fare.gst, tax.split) };
  return fare;
}
