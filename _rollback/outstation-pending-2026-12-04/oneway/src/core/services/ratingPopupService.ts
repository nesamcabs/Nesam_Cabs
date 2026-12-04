// The office's rating popup rules (settings/operations, signed-in riders may read it).
import { doc, onSnapshot } from 'firebase/firestore';
import { db } from '../config/firebase';
import { ratingPopupRulesOf, type RatingPopupRules } from '../data/ratingPopup';

/** Live rules; null while they cannot be read, so a popup the office switched off is never shown by mistake. */
export function subscribeToRatingPopupRules(cb: (rules: RatingPopupRules | null) => void): () => void {
  return onSnapshot(
    doc(db, 'settings', 'operations'),
    (snap) => cb(ratingPopupRulesOf(snap.data())),
    () => cb(null),
  );
}
