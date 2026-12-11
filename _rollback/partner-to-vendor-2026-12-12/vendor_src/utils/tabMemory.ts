// What a browser tab remembers across a page refresh (sessionStorage): the agent's open "New booking" page and what was typed on
// it. It is gone when the tab is closed, and cleared when the booking is finished, cancelled or the agent signs out. In the
// phone app there is no page refresh, so every call does nothing there.
const read = (key: string): string | null => {
  try { return typeof sessionStorage === 'undefined' ? null : sessionStorage.getItem(key); } catch { return null; }
};

export const tabMemory = {
  get<T>(key: string): T | null {
    const raw = read(key);
    if (!raw) return null;
    try { return JSON.parse(raw) as T; } catch { return null; }
  },
  set(key: string, value: unknown): void {
    try { if (typeof sessionStorage !== 'undefined') sessionStorage.setItem(key, JSON.stringify(value)); } catch { /* storage blocked or full */ }
  },
  remove(...keys: string[]): void {
    try { if (typeof sessionStorage !== 'undefined') keys.forEach((k) => sessionStorage.removeItem(k)); } catch { /* storage blocked */ }
  },
};

export const AGENT_BOOKING_OPEN = 'nesam.agent.booking.open';
export const AGENT_BOOKING_DRAFT = 'nesam.agent.booking.draft';
