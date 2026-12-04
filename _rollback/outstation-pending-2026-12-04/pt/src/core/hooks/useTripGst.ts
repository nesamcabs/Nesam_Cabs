import { useEffect, useState } from 'react';
import type { TripRecord } from '../types';
import { fetchInvoiceGst } from '../services/rideService';
import { gstViewOfFare, type GstView } from '../utils/gst';

/** The trip's GST breakdown: the issued invoice's once there is one, else the one the booking was priced with. */
export function useTripGst(trip: TripRecord | null | undefined): GstView | null {
  const invoiceId = trip?.invoiceId ?? '';
  const [invoice, setInvoice] = useState<{ id: string; view: GstView | null }>({ id: '', view: null });
  useEffect(() => {
    if (!invoiceId) return undefined;
    let live = true;
    fetchInvoiceGst(invoiceId)
      .then((view) => { if (live) setInvoice({ id: invoiceId, view }); })
      .catch(() => undefined); // the booking's own breakdown stays on screen
    return () => { live = false; };
  }, [invoiceId]);
  return (invoiceId && invoice.id === invoiceId ? invoice.view : null) ?? gstViewOfFare(trip?.fareBreakdown);
}
