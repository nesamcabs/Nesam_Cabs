// DVF-07 (11 Dec 2026): a vendor's (fleet) driver reads its trips, the open duties, its priority offers and its bids through
// the server (getFleetDriverFeed), which leaves out the partner's payout, commission and margin. Owner drivers keep their
// live listeners (services/driverService.ts). The server sends dates as { __ts: ms }: they are turned back into Firestore
// Timestamps here, so the usual mappers read these records exactly as they read live ones.
//
// One poll serves every part: every 20 s while the app is open, at once when the app comes back to the screen or a new
// notification arrives (refreshFleetFeed), and the closed trips (history) every 5 minutes or when a trip leaves the list.
import { AppState } from 'react-native';
import { Timestamp } from 'firebase/firestore';
import { callFunction, onCallDone } from './callables';

export type FleetPart = 'trips' | 'offers' | 'dispatch' | 'bids';
export interface FleetRow { id: string; tripId?: string; data: Record<string, unknown> }
type Feed = { serverTime: number; history?: boolean; trips?: FleetRow[]; offers?: FleetRow[]; dispatch?: FleetRow[]; bids?: FleetRow[] };

const POLL_MS = 20_000;
const HISTORY_MS = 5 * 60_000;
const ACTIVE = ['Confirmed', 'Assigned', 'Ongoing'];

/** { __ts: ms } → Timestamp, at any depth. */
export function revive(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(revive);
  if (v && typeof v === 'object') {
    const o = v as Record<string, unknown>;
    if (Object.keys(o).length === 1 && typeof o.__ts === 'number') return Timestamp.fromMillis(o.__ts);
    return Object.fromEntries(Object.entries(o).map(([k, x]) => [k, revive(x)]));
  }
  return v;
}

type Listener = { part: FleetPart; cb: (rows: FleetRow[]) => void; onError?: (e: unknown) => void };
const listeners = new Set<Listener>();
const latest: Partial<Record<FleetPart, FleetRow[]>> = {};
let closedTrips: FleetRow[] = [];
let historyAt = 0;
let timer: ReturnType<typeof setInterval> | null = null;
let appState: { remove(): void } | null = null;
let stopAfterCalls: (() => void) | null = null;
/** Calls that change nothing on the lists (or are this feed itself). */
const QUIET = new Set(['getFleetDriverFeed', 'driverActivityPing', 'recordTripTrack', 'previewTripEnd', 'reportSecurityEvent', 'getIntegrityNonce']);
let running: Promise<void> | null = null;

const reviveRows = (rows: FleetRow[] | undefined): FleetRow[] => (rows ?? []).map((r) => ({ ...r, data: revive(r.data) as Record<string, unknown> }));

async function poll(forceHistory = false): Promise<void> {
  const parts = [...new Set([...listeners].map((l) => l.part))];
  if (!parts.length) return;
  const history = parts.includes('trips') && (forceHistory || Date.now() - historyAt > HISTORY_MS);
  let feed: Feed;
  try {
    feed = await callFunction<{ parts: FleetPart[]; history: boolean }, Feed>('getFleetDriverFeed', { parts, history }, 25000);
  } catch (err) {
    for (const l of listeners) l.onError?.(err);
    return;
  }
  if (feed.trips) {
    const rows = reviveRows(feed.trips);
    const active = rows.filter((r) => ACTIVE.includes(String(r.data.status)));
    if (history) {
      closedTrips = rows.filter((r) => !ACTIVE.includes(String(r.data.status)));
      historyAt = Date.now();
    }
    // A trip that left the active list has just been closed or cancelled: fetch the history at once to show where it went.
    const gone = (latest.trips ?? []).some((r) => ACTIVE.includes(String(r.data.status)) && !active.some((a) => a.id === r.id) && !closedTrips.some((c) => c.id === r.id));
    latest.trips = [...active, ...closedTrips.filter((c) => !active.some((a) => a.id === c.id))];
    if (gone && !history) void refreshFleetFeed(true);
  }
  if (feed.offers) latest.offers = reviveRows(feed.offers);
  if (feed.dispatch) latest.dispatch = reviveRows(feed.dispatch);
  if (feed.bids) latest.bids = reviveRows(feed.bids);
  for (const l of listeners) {
    const rows = latest[l.part];
    if (rows) l.cb(rows);
  }
}

/** Asks the server now (a notification arrived, the app came back to the screen, an action was taken). */
let again = false;
export function refreshFleetFeed(forceHistory = false): Promise<void> {
  if (!listeners.size) return Promise.resolve();
  // One request at a time; a call made meanwhile (a new listener, a notification) gets one more right after it.
  if (running) { again = true; return running; }
  running = poll(forceHistory).finally(() => {
    running = null;
    if (again) { again = false; void refreshFleetFeed(); }
  });
  return running;
}

function start(): void {
  if (timer) return;
  timer = setInterval(() => { if (AppState.currentState === 'active') void refreshFleetFeed(); }, POLL_MS);
  appState = AppState.addEventListener('change', (s) => { if (s === 'active') void refreshFleetFeed(); });
  // After a trip step, an accept, a bid … the lists are fetched again at once, as a live listener would show them.
  stopAfterCalls = onCallDone((name) => { if (!QUIET.has(name)) void refreshFleetFeed(); });
}

function stop(): void {
  if (timer) clearInterval(timer);
  timer = null;
  appState?.remove();
  appState = null;
  stopAfterCalls?.();
  stopAfterCalls = null;
  for (const k of Object.keys(latest) as FleetPart[]) delete latest[k];
  closedTrips = [];
  historyAt = 0;
}

/** Like onSnapshot for one part of the fleet feed. The first answer comes as soon as the server replies. */
export function subscribeFleetPart(part: FleetPart, cb: (rows: FleetRow[]) => void, onError?: (e: unknown) => void): () => void {
  const l: Listener = { part, cb, onError };
  listeners.add(l);
  start();
  const have = latest[part];
  if (have) cb(have);
  void refreshFleetFeed(part === 'trips' && !historyAt);
  return () => {
    listeners.delete(l);
    if (!listeners.size) stop();
  };
}
