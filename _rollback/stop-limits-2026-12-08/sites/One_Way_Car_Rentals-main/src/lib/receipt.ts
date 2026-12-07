// Receipt as a printable page (the browser's print dialog also offers "Save as PDF").
import type { TripRecord } from '@core/types';
import { COMPANY_NAME, GST_RATE } from '@core/config/constants';
import { escapeHtml, formatDateTime, formatDistance, formatDuration } from '@core/utils/format';
import { tripFareLines } from './fareLines';
import { GST_LINE_KEYS, gstReceiptHtml, gstViewOfFare, type GstView } from '@core/utils/gst';
import { isPaid, payableAmount } from './tripMoney';

const money = (n: number) => `${n < 0 ? '−' : ''}₹${Math.abs(Math.round(n * 100) / 100).toLocaleString('en-IN', Number.isInteger(Math.round(Math.abs(n) * 100) / 100) ? { maximumFractionDigits: 0 } : { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const policyUrl = (id: string) => `${window.location.origin}/legal#${id}`;

/** Receipt HTML — every interpolated value is escaped. */
export function receiptHtml(trip: TripRecord, customerName: string, gst: GstView | null = gstViewOfFare(trip.fareBreakdown)): string {
  const f = trip.fareBreakdown;
  const lines = tripFareLines(trip);
  const rows = [
    ...lines.filter((l) => l.treatment === 'included' && l.amount !== null && !(gst && GST_LINE_KEYS.includes(l.key))).map((l) => [l.label, l.amount ?? 0] as [string, number]),
    ...(trip.tollCharges ? [['Tolls & parking', trip.tollCharges + (trip.tollGst ?? 0)] as [string, number]] : []),
    ...(trip.extraCharges ? [['Waiting / hill / roof carrier (approved)', trip.extraCharges] as [string, number]] : []),
  ]
    .map(([label, amount]) => `<tr><td>${escapeHtml(label)}</td><td class="r">${escapeHtml(money(amount))}</td></tr>`)
    .join('');
  const extras = lines.filter((l) => l.treatment === 'extra');
  // Only money that is on record: a trip with none recorded prints no "balance due" (a cash trip is paid to the driver).
  const paidRows = trip.paid && trip.paid.totalPaid > 0
    ? `<table class="paid"><tr><td>Paid so far</td><td class="r">${escapeHtml(money(trip.paid.totalPaid))}</td></tr><tr><td>Balance due</td><td class="r">${escapeHtml(money(trip.paid.balanceDue))}</td></tr></table>`
    : '';
  const extrasBox = extras.length
    ? `<div class="box"><b>Not included in the fare — payable separately:</b><br>${extras
        .map((e) => `${escapeHtml(e.label)} ${e.amount ? escapeHtml(money(e.amount)) : '(at actuals)'} — ${escapeHtml(e.detail)}`)
        .join('<br>')}</div>`
    : '';
  const gstBox = gst ? gstReceiptHtml(gst) : '';
  const gstNote = gst ? '' : f
    ? `GST @ ${Math.round(f.gstRate * 100)}% on taxable value ${escapeHtml(money(f.taxableAmount))}.`
    : `Fare inclusive of GST @ ${Math.round(GST_RATE * 100)}%.`;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Receipt ${escapeHtml(trip.bookingId)}</title>
<style>
body{font-family:'Poppins',system-ui,-apple-system,Helvetica,Arial,sans-serif;margin:32px;color:#111;max-width:640px}
h1{font-size:20px;margin:0;color:#0d8a45}.muted{color:#666;font-size:12px}
.box{border:1px solid #e5e5e5;border-radius:8px;padding:12px;margin:14px 0;font-size:13px;line-height:1.6}
table{width:100%;border-collapse:collapse;font-size:13px}td{padding:6px 0;border-bottom:1px solid #eee}.r{text-align:right}
.paid{margin-top:8px}.total td{font-weight:700;font-size:15px;border-top:2px solid #111;border-bottom:none}
</style></head><body>
<h1>${escapeHtml(COMPANY_NAME)}</h1><div class="muted">Ride receipt · Booking ${escapeHtml(trip.bookingId)}</div>
<div class="box"><b>Customer:</b> ${escapeHtml(customerName)}<br>
<b>Trip:</b> ${escapeHtml(trip.pickup.name)} → ${escapeHtml(trip.drop.name)}<br>
<b>Service:</b> ${escapeHtml(trip.service)} · ${escapeHtml(trip.tripType)} · ${escapeHtml(trip.categoryName)}<br>
<b>Started:</b> ${escapeHtml(formatDateTime(trip.startedAt))} · <b>Completed:</b> ${escapeHtml(formatDateTime(trip.completedAt))}<br>
${trip.driver ? `<b>Driver:</b> ${escapeHtml(trip.driver.name)} · ${escapeHtml(trip.driver.vehicleNumber)}<br>` : ''}
<b>Payment:</b> ${escapeHtml(trip.paymentMethod)}${isPaid(trip) ? ' (Paid)' : ''}</div>
<table>${rows}<tr class="total"><td>Total</td><td class="r">${escapeHtml(money(payableAmount(trip)))}</td></tr></table>
${gstBox}${paidRows}${extrasBox}
<p class="muted">${gstNote} ${trip.finalBill
    ? `Final bill: ${escapeHtml(String(trip.finalBill.totalKm))} km run${trip.finalBill.bookedKm > 0 ? `, ${escapeHtml(String(Math.round(trip.finalBill.bookedKm)))} km booked` : ''}${trip.finalBill.extraKm > 0 ? `, ${escapeHtml(String(Math.round(trip.finalBill.extraKm * 10) / 10))} km extra` : ''}.`
    : `Upfront fare based on ${escapeHtml(formatDistance(trip.distanceKm))} / ${escapeHtml(formatDuration(trip.durationMin))} estimated.`} Thank you for riding with One Way Car Rentals.</p>
<p class="muted">Fare &amp; Payment Policy: ${escapeHtml(policyUrl('payment'))} · Refund Policy: ${escapeHtml(policyUrl('refund'))}</p>
</body></html>`;
}

/** Opens the print dialog for the receipt without leaving the page. */
export function printReceipt(trip: TripRecord, customerName: string, gst?: GstView | null): void {
  const frame = document.createElement('iframe');
  frame.setAttribute('aria-hidden', 'true');
  frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;';
  document.body.appendChild(frame);
  const doc = frame.contentDocument;
  const win = frame.contentWindow;
  if (!doc || !win) {
    frame.remove();
    throw new Error('Printing is not available in this browser.');
  }
  doc.open();
  doc.write(receiptHtml(trip, customerName, gst ?? undefined));
  doc.close();
  const cleanup = () => window.setTimeout(() => frame.remove(), 1000);
  win.addEventListener('afterprint', cleanup);
  window.setTimeout(() => {
    win.focus();
    win.print();
    // Browsers that never fire afterprint.
    window.setTimeout(cleanup, 60000);
  }, 150);
}
