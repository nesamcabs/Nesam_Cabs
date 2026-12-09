import { createHash } from 'crypto';
import { gstComponents, type GstSnapshot } from './gst';
import { istDate, paise, taxableFromInclusivePaise, type MulticityQuote, type PricingSnapshot } from './tariff';
import type { FareBreakdown } from './types';

/** Ordered route and schedule identity; quote/status changes do not change the itinerary. */
export function multicityFingerprint(e: Record<string, any>): string {
  const point = (p: any) => p ? [p.id || '', p.name || '', p.address || '', p.lat, p.lng] : null;
  return createHash('sha256').update(JSON.stringify({
    brand: e.brand || 'nesam', customerId: e.customerId || '', pickup: point(e.pickupPoint), drop: point(e.dropPoint),
    stops: (e.stops || []).map(point), itinerary: (e.itinerary || []).map(point),
    pickupAt: e.pickupAt?.toMillis?.() ?? null, tripEndAt: e.tripEndAt?.toMillis?.() ?? null,
  })).digest('hex');
}

export function multicityBookingAmounts(q: MulticityQuote, meta: {
  tariffVersion: number; tariffClass: PricingSnapshot['tariffClass']; brand: string; pickupMs: number; endMs: number; durationMin: number; gst: GstSnapshot | null; fuel?: 'cng';
}): { pricing: PricingSnapshot; fare: FareBreakdown } {
  const net = (value: number) => q.gstIncluded ? taxableFromInclusivePaise(value, q.gstRate) : value;
  const extraKmRatePaise = paise(q.rates.extraKmRate);
  const customerRatePaise = paise(q.rates.customerRate);
  const customerBataPaise = paise(q.rates.customerBata);
  const baseLine = q.baseFare ? net(Math.round(q.baseFare.customer * 100)) / 100 : 0;
  const distanceFare = q.baseFare ? Math.round(net(q.distancePaise) - baseLine * 100) / 100 : net(q.distancePaise) / 100;
  const fare: FareBreakdown = {
    baseFare: baseLine, distanceFare, timeFare: 0, nightCharge: 0,
    driverAllowance: Math.round(q.taxablePaise - net(q.distancePaise)) / 100, minimumFareAdjustment: 0,
    subtotal: q.taxablePaise / 100, discount: 0, taxableAmount: q.taxablePaise / 100, gstRate: q.gstRate,
    gst: q.gstPaise / 100, total: q.totalPaise / 100, distanceKm: q.totalKm, durationMin: meta.durationMin,
    perKmRate: net(customerRatePaise) / 100, perMinuteRate: 0,
    // Stored on the booking as they are, and Firestore refuses `undefined`: none applies to a plain tour, so they are null.
    discountDetail: null, globalAdjustment: null,
    ...(meta.gst ? { gstDetails: { ...meta.gst, ...gstComponents(q.gstPaise / 100, meta.gst.split) } } : {}),
  };
  const pricing: PricingSnapshot = {
    schema: 2, source: 'tariff_v2', model: 'round_trip_calendar', tariffVersion: meta.tariffVersion,
    tariffClass: meta.tariffClass, brand: meta.brand, gstRate: q.gstRate, gstInFare: q.gstIncluded,
    // Keep the entered GST-inclusive rates so quote displays and trip-end finalizeFare match every other tariff service.
    ...(q.gstIncluded ? {
      gstInclusiveBase: {
        packagePaise: q.packagePaise,
        customerRatePaise,
        customerBataPaise,
        extraKmRatePaise,
        discount: 0,
        adminAdjustment: 0,
      },
    } : {}),
    ...(meta.gst ? { gst: meta.gst } : {}),
    ...(meta.fuel === 'cng' ? { fuelType: 'cng' as const } : {}),
    ...(q.baseFare ? { baseFare: q.baseFare } : {}),
    quotedKm: q.totalKm, includedKm: q.billableKm, extraKmRatePaise: net(extraKmRatePaise),
    customerRatePaise: net(customerRatePaise), customerBataPaise: net(customerBataPaise),
    days: q.days, minKmPerDay: q.rates.minKmPerDay, packagePaise: q.taxablePaise,
    discount: 0, adminAdjustment: 0, adjustmentPercent: 0, adjustmentDirection: 'increase',
    partner: { mode: 'NORMAL_RATE', ratePaise: paise(q.rates.partnerRate), bataPaise: paise(q.rates.partnerBata), minKm: q.rates.minKmPerDay, days: q.days, basePaise: q.partnerPaise },
    ...(q.rates.waitingPerHour !== undefined ? { waitingPerHourPaise: net(paise(q.rates.waitingPerHour)) } : {}),
    pickupDate: istDate(meta.pickupMs), endDate: istDate(meta.endMs), gates: [],
  };
  return { pricing, fare };
}
