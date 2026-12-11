/**
 * Who is buying a booking (B2C / Corporate / Agent) and how it is paid. Pure and read-only: it works out both from fields the
 * booking already stores (agentBooking / agentCode, businessAccountId, businessBilledTo, paymentSummary, paymentMethod), so old
 * bookings are classified too and nothing has to be saved or migrated. The Bookings table, its filters and Booking Details read this one rule.
 */
export type CustomerType = "b2c" | "corporate" | "agent";

type TypeFields = {
  agentBooking?: boolean; agentCode?: string; agentName?: string;
  businessAccountId?: string; businessBilledTo?: string;
} | null | undefined;
/** Booking records are wider than these fields, so the helpers take any object and read only what they need. */
type AnyRecord = object | null | undefined;

export const CUSTOMER_TYPES: readonly CustomerType[] = ["b2c", "corporate", "agent"];

export const CUSTOMER_TYPE_LABEL: Record<CustomerType, string> = { b2c: "B2C", corporate: "Corporate", agent: "Agent" };

export function customerTypeOf(rec: AnyRecord): CustomerType {
  const b = rec as TypeFields;
  if (!b) return "b2c";
  if (b.agentBooking === true || b.agentCode) return "agent";
  if (b.businessAccountId) return "corporate";
  return "b2c";
}

/** The small grey line under the type: which agent, or who pays for a company booking. */
export function customerTypeNote(rec: AnyRecord): string {
  const b = rec as TypeFields;
  const t = customerTypeOf(b);
  if (t === "agent") return b?.agentCode ? `Agent ${b.agentCode}` : "Agent booking";
  if (t === "corporate") return b?.businessBilledTo === "Passenger pays" ? "Passenger pays" : "Company pays";
  return "";
}

export type PaymentMode = "Company credit" | "Agent wallet" | "Prepaid" | "Cash" | "UPI" | "Card" | "Not set";

type PayFields = TypeFields & {
  paymentMethod?: string; payment?: unknown; paymentStatus?: unknown;
  paymentSummary?: { totalPaid?: number; advancePaid?: number } | null;
};

/** How the money moves: company credit and agent wallet are decided by who books; otherwise advance paid = Prepaid, else the method chosen. */
export function paymentModeOf(rec: AnyRecord): PaymentMode {
  const b = rec as PayFields;
  if (!b) return "Not set";
  const t = customerTypeOf(b);
  if (t === "agent") return "Agent wallet";
  if (t === "corporate" && b.businessBilledTo !== "Passenger pays") return "Company credit";
  const paidOnline = (b.paymentSummary?.advancePaid ?? 0) > 0 || ((b.paymentSummary?.totalPaid ?? 0) > 0 && !/cash/i.test(b.paymentMethod ?? ""));
  if (paidOnline) return "Prepaid";
  const m = (b.paymentMethod ?? "").trim().toLowerCase();
  if (m === "cash") return "Cash";
  if (m === "upi") return "UPI";
  if (m === "card") return "Card";
  return "Not set";
}

/** Who rides when it is not the person who booked ("Self" when no passenger was entered). */
export function bookedForOf(rec: AnyRecord): { self: boolean; name: string } {
  const name = ((rec as { passenger?: { name?: string } | null } | null | undefined)?.passenger?.name ?? "").trim();
  return name ? { self: false, name } : { self: true, name: "Self" };
}
