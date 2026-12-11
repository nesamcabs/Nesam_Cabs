// Contacts that are open right now. Each one closes itself when its time is up. Held outside the pages, so a list that
// redraws does not close a number the person has just opened (and logged).
import { useSyncExternalStore } from "react";

export interface ShownContact {
  phone: string;
  email?: string;
  whatsapp?: string;
  passengerPhone?: string;
  revealSeconds?: number;
}

const open = new Map<string, ShownContact>();
const listeners = new Set<() => void>();
const changed = () => listeners.forEach((l) => l());
const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };

export function showContact(key: string, c: ShownContact) {
  open.set(key, c);
  changed();
  window.setTimeout(() => {
    if (open.get(key) !== c) return;
    open.delete(key);
    changed();
  }, (c.revealSeconds || 60) * 1000);
}

export const useShownContact = (key: string): ShownContact | undefined => useSyncExternalStore(subscribe, () => open.get(key));
