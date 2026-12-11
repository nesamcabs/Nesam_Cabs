import { revealRequestContact } from "../../services/customerDirectoryService";
import LockedContact from "./LockedContact";

export type RequestSource = "ticket" | "sos" | "partner";

/** A Nesam driver or partner writing in is not a customer, so their own number stays as it was. */
export const isPartnerAccount = (accountRole: unknown) => accountRole === "driver" || accountRole === "vendor";

/** The customer's number and email on a help request, locked until View. An SOS opens with one press. */
export default function RequestContact({ source, id, name, phone, email, accountRole }: {
  source: RequestSource; id: string; name: string; phone: string; email?: string; accountRole?: unknown;
}) {
  if (!phone && !email) return null;
  if (isPartnerAccount(accountRole)) {
    return (
      <div onClick={(e) => e.stopPropagation()}>
        {phone && <small className="sup-one"><a className="ds-link" href={`tel:${phone.replace(/[^\d+]/g, "")}`}>{phone}</a></small>}
        {email && <small>{email}</small>}
      </div>
    );
  }
  return (
    <LockedContact id={`${source}:${id}`} who={name || "Customer"} phone={phone} email={email} instant={source === "sos"}
      reveal={(category, note) => revealRequestContact(source, id, category, note)} />
  );
}
