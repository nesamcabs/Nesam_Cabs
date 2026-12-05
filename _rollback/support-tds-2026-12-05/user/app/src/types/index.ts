// ─────────────────────────────────────────────────────────────────────────────
// Domain types for the customer (rider) panel.
//
// Bookings follow the platform-wide lifecycle enforced by firestore.rules:
//   status:    Pending → Confirmed (vendor accepted) → Assigned (driver set)
//              → Ongoing (boarding OTP verified) → Completed | Cancelled
//   tripStage: Assigned → En Route Pickup → Reached Pickup → In Progress
//              → Arrived Destination → Completed   (driver-reported detail)
// ─────────────────────────────────────────────────────────────────────────────

export interface UserProfile {
  uid: string;
  name: string;
  phone: string;
  email: string;
  photoUrl: string;
  walletBalance: number;
  emergencyContact: string;
  language: string;
  status: string;
  /** The customer's GSTIN when the office has saved one: fares are priced for its state. */
  gstin?: string;
}

export interface LatLng {
  lat: number;
  lng: number;
}

export type PlaceType = 'home' | 'work' | 'favorite' | 'recent' | 'airport' | 'other' | 'current';

export interface LocationItem {
  id: string;
  name: string;
  address: string;
  type: PlaceType;
  lat?: number;
  lng?: number;
}

/** A place with confirmed coordinates — required for pickup/drop. */
export interface GeoPlace extends LocationItem {
  lat: number;
  lng: number;
}

export interface RouteInfo {
  distanceKm: number;
  durationMin: number;
  /** [lat, lng] pairs for drawing; empty when only an estimate is available. */
  path: [number, number][];
  /** true when OSRM was unreachable and distance is a straight-line estimate. */
  estimated: boolean;
  /** Round Trip only: the whole running distance, out through every stop to the drop and back to the pickup. */
  totalDistanceKm?: number;
  totalDurationMin?: number;
}

export interface RideCategory {
  id: string;
  name: string;
  description: string;
  seats: number;
  luggageCapacity?: number;
  imageUrl?: string;
  iconUrl?: string;
  /** Driver `vehicleType` values that can serve this category. */
  matchVehicleTypes: string[];
  displayOrder: number;
}

export interface DiscountDetail {
  type: 'percentage' | 'fixed' | 'coupon';
  value: number;
  amount: number;
  source: 'admin' | 'coupon';
  reason: string;
}

export interface FareBreakdown {
  addOns?: { roofCarrier: boolean; pets: boolean; carrierCharge: number; petCharge: number };
  /** Package total before the global % adjustment. */
  subtotalBeforeAdjustment?: number;
  globalAdjustment?: { id: string; name: string; direction: 'increase' | 'decrease'; percent: number; amount: number } | null;
  discountDetail?: DiscountDetail | null;
  baseFare: number;
  distanceFare: number;
  timeFare: number;
  nightCharge: number;
  /** Platform fee included in the taxable amount (before GST); absent when there is none. */
  platformFee?: number;
  /** Hill Station Allowance / Charge included in the taxable amount (before GST). */
  hillCharge?: number;
  driverAllowance: number;
  minimumFareAdjustment: number;
  /** Pre-GST difference when NESAM agreed a different fare (set only by the booking server). */
  adminAdjustment?: number;
  subtotal: number;
  discount: number;
  taxableAmount: number;
  gstRate: number;
  gst: number;
  /** The server's GST determination (place of supply and CGST / SGST / UTGST / IGST); absent on older records. */
  gstDetails?: GstDetails;
  total: number;
  distanceKm: number;
  durationMin: number;
  perKmRate: number;
  perMinuteRate: number;
}

export type PaymentMethod = 'Cash' | 'UPI' | 'Wallet' | 'Card';
export type TripType = 'One Way' | 'Round Trip' | 'Local Rental' | 'Airport Taxi';

export type BookingStatus = 'Pending' | 'Approved' | 'Confirmed' | 'Assigned' | 'Ongoing' | 'Completed' | 'Cancelled' | 'Rejected';

export interface GstDetails {
  /** GST state codes; '' while not determined. */
  supplierState: string;
  boardingState: string;
  placeOfSupply: string;
  split: 'CGST + SGST' | 'CGST + UTGST' | 'IGST' | 'Pending verification';
  supplyType?: 'taxable' | 'exempt' | 'non_gst';
  rate: number;
  mode: 'included' | 'excluded';
  cgst: number;
  sgst: number;
  utgst: number;
  igst: number;
}

/** One line of the fare breakup the booking server stores (functions/src/domain/fareBreakup.ts). */
export interface FareLine {
  key: string;
  label: string;
  /** Rupees; negative for reductions; null = billed at actuals / rate only. */
  amount: number | null;
  treatment: 'included' | 'extra' | 'not_applicable';
  detail: string;
}
export type TripStage =
  | 'Assigned'
  | 'En Route Pickup'
  | 'Reached Pickup'
  | 'In Progress'
  | 'Arrived Destination'
  | 'Completed';

/** What the rider should be looking at right now, derived from status + stage. */
export type RidePhase =
  | 'awaiting_review'
  | 'arranging'
  | 'partner_confirmed'
  | 'driver_assigned'
  | 'driver_en_route'
  | 'driver_arrived'
  | 'in_trip'
  | 'completed'
  | 'cancelled';

export interface DriverCard {
  id: string;
  name: string;
  phone: string;
  photoUrl: string;
  rating: number | null;
  vehicleModel: string;
  vehicleNumber: string;
  /** When the driver's pre-trip selfie and cab photos were taken (empty until then); the card reloads them when it changes. */
  checkedAt?: string;
}

export interface DriverPresence {
  id: string;
  online: boolean;
  onTrip: boolean;
  lat: number;
  lng: number;
  heading: number | null;
  vehicleCategory: string;
  updatedAt: Date | null;
}

export interface NearbyDriver extends DriverPresence {
  distanceKm: number;
}

export interface DriverLocation extends LatLng {
  heading: number | null;
  updatedAt: Date | null;
}

export interface TripRecord {
  /** Complete ordered route for a travel-desk Multicity booking. */
  itinerary?: GeoPlace[];
  id: string;
  bookingId: string;
  customerId: string;
  pickup: GeoPlace;
  drop: GeoPlace;
  service: string;
  tripType: TripType;
  /** The name the app shows (utils/tripLabel.ts), read from all the booking stores. Display only. */
  serviceLabel?: 'Local' | 'Rental' | 'One Way' | 'Round Trip' | 'Multicity' | 'Airport';
  categoryId: string;
  categoryName: string;
  status: BookingStatus;
  tripStage: TripStage | null;
  phase: RidePhase;
  fare: number;
  fareBreakdown: FareBreakdown | null;
  /** The server's breakup (included / extra lines); empty on bookings made before it existed. */
  fareLines: FareLine[];
  /** The trip's issued GST invoice, once there is one. */
  invoiceId?: string;
  /** Server-derived payment picture; null on bookings from before payments were recorded one by one. */
  paid: { totalPaid: number; balanceDue: number; status: string } | null;
  /** Refund recorded on a cancelled booking (status Pending / Processing / Completed …). */
  refund: { status: string; amount: number } | null;
  tollCharges: number;
  /** Set when the trip ended: what was actually run against what was booked. The bill is then the final one. */
  finalBill?: { totalKm: number; bookedKm: number; extraKm: number; days: number } | null;
  /** GST added on the toll / parking receipts, when the booking's GST rule says so. */
  tollGst?: number;
  /** Extra charges (waiting / hill / roof carrier) the office approved for this trip, incl. any GST, in rupees; 0 until then. */
  extraCharges?: number;
  couponCode: string;
  paymentMethod: PaymentMethod | string;
  paymentStatus: string;
  distanceKm: number;
  durationMin: number;
  notes: string;
  isScheduled: boolean;
  scheduledAt: Date | null;
  createdAt: Date | null;
  /** When NESAM approved the booking (it then becomes visible to partners). */
  approvedAt: Date | null;
  assignedAt: Date | null;
  startedAt: Date | null;
  completedAt: Date | null;
  cancelledAt: Date | null;
  cancelReason: string;
  cancelledBy: string;
  cancellationFee: number;
  /** This rider said the assigned driver is not at the pickup; the office is checking. */
  driverMissingReported?: boolean;
  driver: DriverCard | null;
  /** Live position the assigned driver's app writes to the booking (rules: driverProgressOk). */
  driverLocation: DriverLocation | null;
  assignedVendorName: string;
  source?: string;
  bookingSource?: string;
  brand?: string;
  rating: number | null;
  reviewComment: string;
  /** Display strings kept for admin/driver compatibility. */
  date: string;
  time: string;
}

export interface NotificationItem {
  id: string;
  title: string;
  message: string;
  time: string;
  category: 'Bookings' | 'Driver' | 'Payments' | 'Offers' | 'Support' | 'System';
  read: boolean;
}

export interface SupportTicket {
  id: string;
  category: string;
  bookingId?: string;
  description: string;
  status: 'Open' | 'In Progress' | 'Resolved' | 'Closed';
  createdAt: string;
}

export interface Coupon {
  id: string;
  code: string;
  name: string;
  description: string;
  discountType: 'FIXED_AMOUNT' | 'PERCENTAGE';
  discountValue: number;
  maximumDiscount: number;
  minimumBookingAmount: number;
  validFrom: string;
  validUntil: string;
  firstBookingOnly: boolean;
  vehicleCategoryIds: string[];
  serviceNames: string[];
  totalUsageLimit: number;
  usedCount: number;
  perCustomerLimit: number;
  status: string;
  adminBookingOnly: boolean;
}

export interface AppliedCoupon {
  code: string;
  discount: number;
  message: string;
}
