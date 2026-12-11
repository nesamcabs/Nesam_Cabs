import { useState } from "react";
import type { Booking } from "../../types";
import { callFunction } from "../../services/callables";
import { requestReveal } from "../../services/privacyService";
import { useAccess, useStaffFlag } from "../AccessContext";
import LockedContact from "../contact/LockedContact";
import type { ShownContact } from "../contact/viewStore";
import { Button } from "../ui";

/**
 * A booking's customer contact, locked for everyone in the office. getCustomerContact asks why, records who looked and
 * then returns it. A Staff ID additionally needs a booking it handled (when granted) or a Master-approved request that
 * is used once (the rules refuse it booking_contacts altogether).
 */
export default function ContactReveal({ booking }: { booking: Booking }) {
  const staff = useAccess().kind === "staff";
  const canRequest = useStaffFlag("privacy", "requestApproval");
  const canCopy = useStaffFlag("privacy", "copyAfterReveal");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [purpose, setPurpose] = useState("");
  const [asking, setAsking] = useState(false);
  const code = booking.bookingId || booking.id;

  const ask = async () => {
    if (busy) return;
    if (purpose.trim().length < 5) { setMessage("Give the purpose (at least 5 characters)."); return; }
    setBusy(true);
    setMessage(null);
    try {
      await requestReveal({ bookingId: booking.id, bookingCode: code, customerId: booking.customerId, field: "phone", purpose: purpose.trim() });
      setAsking(false);
      setPurpose("");
      setMessage("Request sent to the Master account. View the number here once it is approved.");
    } catch {
      setMessage("The request was not sent. Your Staff ID may not include requesting customer access.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mt-3 text-xs space-y-2">
      <LockedContact
        id={`booking:${booking.id}`}
        who={[booking.customer || booking.customerName, code].filter(Boolean).join(" · ")}
        phone={booking.phoneMasked || booking.phone || booking.customerPhone}
        email={booking.customerEmail}
        copy={!staff || canCopy}
        reveal={(category, note) => callFunction<{ bookingId: string; platform: string; category: string; note: string }, ShownContact>("getCustomerContact", { bookingId: booking.id, platform: "admin", category, note })}
      >
        {staff && canRequest && !asking && <Button size="sm" variant="ghost" onClick={() => setAsking(true)}>Request access</Button>}
      </LockedContact>
      {asking && (
        <div className="flex flex-wrap items-center gap-2">
          <input value={purpose} onChange={(e) => setPurpose(e.target.value)} maxLength={200} placeholder="Purpose, e.g. confirm pickup point" className="flex-1 min-w-[200px] p-2 border border-line rounded-lg" />
          <Button size="sm" variant="primary" loading={busy} onClick={() => void ask()}>Send request</Button>
          <Button size="sm" variant="ghost" onClick={() => setAsking(false)}>Cancel</Button>
        </div>
      )}
      {message && <p role="status" className="text-muted">{message}</p>}
    </div>
  );
}
