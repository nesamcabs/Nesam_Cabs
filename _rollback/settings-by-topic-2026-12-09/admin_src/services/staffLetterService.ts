/**
 * Office staff letters. Only the owner (Master account) can read or write them: the rules for
 * `staff_letters` allow nobody else, a draft can be changed or deleted, and an approved letter is locked.
 */
import { addDoc, collection, deleteDoc, doc, limit, onSnapshot, orderBy, query, serverTimestamp, updateDoc } from "firebase/firestore";
import { auth, db } from "./firebase";
import { describeDataError } from "./adminFirestoreService";
import type { Values } from "../domain/staffLetters";

export type LetterStatus = "draft" | "approved";

export interface StaffLetter {
  id: string;
  type: string;
  refNo: string;
  name: string;
  values: Values;
  status: LetterStatus;
  createdAt: Date | null;
  createdByName: string;
  approvedAt: Date | null;
  approvedByName: string;
}

const str = (v: unknown) => (typeof v === "string" ? v : "");
const toDate = (v: unknown): Date | null => (v && typeof (v as { toDate?: unknown }).toDate === "function" ? (v as { toDate: () => Date }).toDate() : null);
const COLLECTION = "staff_letters";

export function subscribeStaffLetters(cb: (rows: StaffLetter[]) => void, onError: (message: string) => void) {
  return onSnapshot(
    query(collection(db, COLLECTION), orderBy("createdAt", "desc"), limit(500)),
    (snap) =>
      cb(snap.docs.map((d) => {
        const x = d.data();
        const values: Values = {};
        if (x.values && typeof x.values === "object") for (const [k, v] of Object.entries(x.values as Record<string, unknown>)) values[k] = str(v);
        return {
          id: d.id, type: str(x.type), refNo: str(x.refNo), name: str(x.name), values,
          status: x.status === "approved" ? "approved" : "draft",
          createdAt: toDate(x.createdAt), createdByName: str(x.createdByName), approvedAt: toDate(x.approvedAt), approvedByName: str(x.approvedByName),
        } as StaffLetter;
      })),
    (err) => onError(describeDataError(err)),
  );
}

const who = () => ({ uid: auth.currentUser?.uid || "", name: auth.currentUser?.displayName || auth.currentUser?.email || "Owner" });

export async function createLetter(input: { type: string; refNo: string; values: Values }): Promise<string> {
  const me = who();
  const ref = await addDoc(collection(db, COLLECTION), {
    type: input.type, refNo: input.refNo, name: (input.values.name || "").trim(), values: input.values, status: "draft",
    createdAt: serverTimestamp(), createdBy: me.uid, createdByName: me.name,
  });
  return ref.id;
}

export const updateLetter = (id: string, values: Values) =>
  updateDoc(doc(db, COLLECTION, id), { values, name: (values.name || "").trim(), status: "draft", updatedAt: serverTimestamp() });

/** The owner's approval: the letter is stamped with their name and the time, and cannot be edited after. */
export function approveLetter(id: string, ownerName: string) {
  const me = who();
  return updateDoc(doc(db, COLLECTION, id), { status: "approved", approvedAt: serverTimestamp(), approvedBy: me.uid, approvedByName: ownerName || me.name });
}

export const deleteLetter = (id: string) => deleteDoc(doc(db, COLLECTION, id));
