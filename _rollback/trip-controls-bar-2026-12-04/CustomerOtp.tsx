// The customer's boarding OTP for the office (booking_secrets, readable with operations access). Hidden until asked for,
// and each look is written to the staff activity log.
import { useState } from "react";
import { doc, getDoc } from "firebase/firestore";
import { db } from "../../services/firebase";
import { logActivity } from "../../services/staffSessionService";
import type { Booking } from "../../types";
import { Button } from "../ui";

export default function CustomerOtp({ booking }: { booking: Booking }) {
  const [otp, setOtp] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  if (["Completed", "Cancelled", "Rejected"].includes(booking.status)) return null;

  const show = async () => {
    setBusy(true);
    setError("");
    try {
      const value = String((await getDoc(doc(db, "booking_secrets", booking.id))).data()?.otp ?? "");
      if (value) {
        setOtp(value);
        logActivity("View customer OTP", "Bookings", booking.bookingId || booking.id);
      } else setError("This booking has no boarding OTP.");
    } catch {
      setError("The OTP could not be read. Your ID may not have operations access.");
    }
    setBusy(false);
  };

  return (
    <div className="mt-3 flex flex-wrap items-center justify-center gap-2 rounded-lg border border-line bg-surface-2 p-3 text-xs">
      <span className="text-muted">Customer OTP</span>
      <strong className="text-[16px] tracking-[0.3em] text-ink">{otp || "••••"}</strong>
      {otp
        ? <Button size="sm" variant="ghost" onClick={() => setOtp("")}>Hide</Button>
        : <Button size="sm" icon="eye" loading={busy} onClick={() => void show()}>Show OTP</Button>}
      {booking.boardingVerifiedAt ? <span className="font-semibold text-[#15803d]">Already entered by the driver</span> : null}
      {error && <span role="alert" className="text-red-700">{error}</span>}
    </div>
  );
}
