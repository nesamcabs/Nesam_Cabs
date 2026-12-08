import { collection, limit, orderBy, query, where, type Query } from "firebase/firestore";
import { db } from "./firebase";
import { hasFlag, type AdminAccess } from "../config/permissions";

/**
 * Partner requests the signed-in staff member may read. A bank change request holds the partner's full account
 * number, so firestore.rules give it only to staff with the bank-details right; everyone else asks for the other
 * two kinds only (the rules accept that query because it excludes bank changes). No orderBy on the restricted
 * query, so it needs no extra index: the caller sorts the rows.
 */
export const canReadBankRequests = (access: AdminAccess): boolean => hasFlag(access, "sensitive", "bankDetails");

export function partnerRequestsQuery(access: AdminAccess, max = 400): Query {
  const col = collection(db, "partner_requests");
  return canReadBankRequests(access)
    ? query(col, orderBy("createdAt", "desc"), limit(max))
    : query(col, where("type", "in", ["cancellation", "document_renewal"]), limit(max));
}
