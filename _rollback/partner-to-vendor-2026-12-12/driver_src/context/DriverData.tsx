// Live data for an approved driver, subscribed once per session (mirrors
// driver/web/src/DriverWorkspace.tsx). Screens read from here; every listener
// is torn down on sign-out because the provider is keyed by uid.
import { setPartnerRules } from '../utils/partnerRules';
import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { refreshFleetFeed } from '../services/fleetFeed';
import type {
  DriverAccount,
  DriverEarningsSummary,
  DriverNotification,
  DriverPenalty,
  DriverWallet,
  LedgerEntry,
  LocalShift,
  MarketplaceOffer,
  PayoutRequest,
  TripDetails,
} from '../types/driver';
import {
  setDriverPresence,
  subscribeToDriverBookings,
  subscribeToDriverLedger,
  subscribeToDriverNotifications,
  subscribeToDriverPenalties,
  subscribeToDriverWallet,
  subscribeToDutyVisibility,
  subscribeToOfficeDuties,
  subscribeToPartnerRules,
  subscribeToOpenMarketplace,
  subscribeToFleetSwitches,
  subscribeToCategoryNames,
  subscribeToLinkedVehicle,
  type CategoryNames,
  subscribeToPayoutRequests,
  subscribeToTripRules,
  subscribeToMyOpenTripRequests,
  isScheduledOffer,
  sendActivityPing,
  subscribeToMyDispatchOffers,
  tickPriorityDispatch,
  type DriverTripRequest,
  type TripRules,
} from '../services/driverService';
import { EMPTY_WALLET, summarizeEarnings } from '../utils/ledger';
import { driverDutyAccess, type VehicleFacts, vehicleTierOf } from '../utils/cabTier';
import { fuelRuleHides } from '../utils/fuelRule';
import { offerKind, panelOfDriver, panelShows } from '../utils/dutyVisibility';
import { describeError } from '../utils/retry';
import { describeSignals, runDeviceChecks } from '../services/deviceSecurity';
import { registerForPush } from '../services/notificationService';
import { DEFAULT_POLICY, subscribeToCancellationPolicy, subscribeToDriverCancellations, type CancellationPolicy, type DriverCancellation } from '../services/partnerRequests';
import { subscribeToMyShifts } from '../services/localDutyService';
import { useRiderPings } from '../services/riderVisibility';
import { goToPlace, releaseGoTo, updateDrivePrefs, useDrivePrefs } from '../services/drivePrefs';
import { useOwnPosition } from '../hooks/useOwnPosition';
import { isOnTheWay, noticesOnTheWay } from '../utils/goTo';
import { isTripInHand, onDutyFor } from '../utils/dispatch';
import { DEFAULT_REPORTING_MINUTES, minutesForService, reportingMs, tripReportAt } from '../utils/reporting';
import { useDutySince } from '../services/dutyClock';
import { useNow } from '../hooks/useNow';
import { watchDeposit, watchDepositPolicy, type DepositState } from '../services/partnerPayments';
import { depositDue, NO_DEPOSIT_POLICY, waitsForDeposit } from '../utils/depositPriority';
import { useDutyKeeper } from '../hooks/useDutyKeeper';
import { offeredToDriver } from '../utils/driverRole';
import { tripName } from '../utils/tripName';
import { inInbox } from '../utils/notificationModel';
import { pairedCarOf, type PairedCar } from '../utils/pairedCar';
import { officeDutiesOff, officeTypeName } from '../utils/officeDuties';

interface DriverDataValue {
  account: DriverAccount;
  /** When the current duty began on this phone (ms); null while off duty. */
  dutySince: number | null;
  bookings: TripDetails[];
  bookingsLoaded: boolean;
  bookingsError: string;
  activeTrip: TripDetails | null;
  /** A trip is under way or about to begin, so no new requests are offered. */
  requestsPaused: boolean;
  /** Every assigned / ongoing trip, earliest pickup first. */
  upcomingTrips: TripDetails[];
  /** The trip already in progress, else the earliest pickup; null when nothing is assigned. */
  nextTrip: TripDetails | null;
  completedTrips: TripDetails[];
  cancelledTrips: TripDetails[];
  /** Immediate Local / Rental offers: only while online on a running Local Duty that serves them, with no active trip. */
  offers: MarketplaceOffer[];
  offersError: string;
  /** Bookings: everything but an immediate Local / Rental duty — visible regardless of online status. */
  myBookingsOffers: MarketplaceOffer[];
  /** This vendor driver's own round-trip requests still awaiting their vendor's decision (requestRoundTripDuty), by booking id. */
  pendingTripRequestBookingIds: Set<string>;
  payouts: PayoutRequest[];
  notifications: DriverNotification[];
  penalties: DriverPenalty[];
  /** Plain-language warning when this phone shows signs of being unsafe for trips; empty otherwise. */
  deviceWarning: string;
  /** Unread notices on the Notifications page (booking and trip notices are not listed there). */
  unreadCount: number;
  /** Earnings the server has credited (wallet_ledger). */
  earnings: DriverEarningsSummary;
  /** The server wallet (wallets/driver_{uid}); the app never computes a balance. */
  wallet: DriverWallet;
  ledger: LedgerEntry[];
  walletError: string;
  /** Server limits for trip steps; null when they could not be read. */
  rules: TripRules | null;
  /** Owner-driver duty cancellation requests and the policy that prices them. */
  cancellations: DriverCancellation[];
  cancelPolicy: CancellationPolicy;
  /** A vendor driver whose vendor has paired no vehicle yet: no duty can be shown. */
  vehicleMissing?: boolean;
  /** Counts changes to the office's partner rules, so screens that show one are drawn again. */
  rulesVersion?: number;
  /** The vehicle driven is an auto or a bike: local rides only, with no Bookings or My Trips pages. */
  autoOrBike: boolean;
  /** Trip types not offered to this driver: the office's switches, and for an owner driver the phone's own too. */
  dutyTypesOff: string[];
  /** The types the office has switched off: an owner driver cannot switch these on. */
  officeDutyOff: string[];
  /** A fleet driver may bid only while their partner has driver bidding on; an owner driver always may. */
  canBid: boolean;
  /** The car a vendor driver's vendor paired, to show on screen; null until there is one. Unused for an owner driver. */
  pairedCar?: PairedCar | null;
  /** This driver's local duties (the On Duty switch starts them), newest first. */
  shifts: LocalShift[];
  shiftsLoaded: boolean;
  refreshShifts: () => void;
  /** Priority duties this driver was offered that another driver took in the last 10 minutes ("Duty already taken"). */
  takenPriority: { id: string; bookingId: string; atMs: number }[];
}

const Ctx = createContext<DriverDataValue | null>(null);
const NO_SHIFTS: LocalShift[] = [];

export function useDriverData(): DriverDataValue {
  const v = useContext(Ctx);
  if (!v) throw new Error('DriverDataProvider is missing');
  return v;
}

export function DriverDataProvider({ account, children }: { account: DriverAccount; children: React.ReactNode }) {
  const driverId = account.driver.id;
  // DVF-07: a vendor's driver reads trips, duties, offers and bids through the server (no partner money in them).
  const fleet = !!account.driver.vendorId;
  const presence = account.driver.presenceStatus;
  const dutySince = useDutySince(driverId, presence !== 'Offline');
  // An online driver is shown on riders' maps, whichever page is open.
  useRiderPings(presence !== 'Offline');
  // Login / Online / Active Duty / Trip hours (Driver priority score): a heartbeat a minute while the app is open. The server
  // reads the state itself and counts each minute once, however many phones are signed in.
  useEffect(() => {
    void sendActivityPing();
    const timer = setInterval(() => { if (AppState.currentState === 'active') void sendActivityPing(); }, 60_000);
    const back = AppState.addEventListener('change', (s) => { if (s === 'active') void sendActivityPing(); });
    return () => { clearInterval(timer); back?.remove(); };
  }, [driverId]);
  // Driver Priority Dispatch offers: this driver's own (dispatch_offers), never the public feed.
  const [priorityOffers, setPriorityOffers] = useState<(MarketplaceOffer & { updatedMs: number })[]>([]);
  const [dispatchOffersError, setDispatchOffersError] = useState('');
  useEffect(
    () =>
      subscribeToMyDispatchOffers(
        driverId,
        (o) => {
          setPriorityOffers(o);
          setDispatchOffersError('');
        },
        (e) => setDispatchOffersError(describeError(e, 'Open trips are unavailable right now.')),
        fleet,
      ),
    [driverId, fleet],
  );
  // When a first-stage countdown ends on this phone, the server is asked to open the duty (it decides by its own clock).
  const priorityDeadlines = priorityOffers.filter((o) => o.priority?.status === 'Offered' && o.priority.stage === 1 && o.priority.endsAtMs > 0).map((o) => `${o.id}:${o.priority!.endsAtMs}`).join(',');
  useEffect(() => {
    if (!priorityDeadlines) return undefined;
    const timers = priorityDeadlines.split(',').map((x) => {
      const [id, at] = x.split(':');
      return setTimeout(() => void tickPriorityDispatch(id), Math.max(0, Number(at) - Date.now()) + 1500);
    });
    return () => timers.forEach(clearTimeout);
  }, [priorityDeadlines]);
  const [bookedTrips, setBookings] = useState<TripDetails[]>([]);
  const [bookingsLoaded, setBookingsLoaded] = useState(false);
  const [bookingsError, setBookingsError] = useState('');
  const [rawOffers, setOffers] = useState<MarketplaceOffer[]>([]);
  const [offersError, setOffersError] = useState('');
  const [payouts, setPayouts] = useState<PayoutRequest[]>([]);
  const [notifications, setNotifications] = useState<DriverNotification[]>([]);
  const [penalties, setPenalties] = useState<DriverPenalty[]>([]);
  const [deviceWarning, setDeviceWarning] = useState('');
  const [wallet, setWallet] = useState<DriverWallet>(EMPTY_WALLET);
  const [ledger, setLedger] = useState<LedgerEntry[]>([]);
  const [walletError, setWalletError] = useState('');
  const [rules, setRules] = useState<TripRules | null>(null);
  const reportingMinutes = rules?.reportingMinutes ?? DEFAULT_REPORTING_MINUTES;
  const reportingOff = rules?.reportingOff;
  const bookings = useMemo(() => bookedTrips.map((t) => ({ ...t, reportAt: tripReportAt(t, minutesForService(reportingMinutes, reportingOff, t)) })), [bookedTrips, reportingMinutes, reportingOff]);

  useEffect(
    () =>
      subscribeToDriverBookings(
        driverId,
        (b) => {
          setBookings(b);
          setBookingsLoaded(true);
          setBookingsError('');
        },
        (e) => {
          setBookingsLoaded(true);
          setBookingsError(describeError(e, 'We couldn’t load your trips.'));
        },
        fleet,
      ),
    [driverId, fleet],
  );
  useEffect(() => subscribeToPayoutRequests(driverId, setPayouts), [driverId]);
  useEffect(() => subscribeToTripRules(setRules), []);
  const [cancellations, setCancellations] = useState<DriverCancellation[]>([]);
  const [cancelPolicy, setCancelPolicy] = useState<CancellationPolicy>(DEFAULT_POLICY);
  useEffect(() => subscribeToDriverCancellations(driverId, setCancellations), [driverId]);
  useEffect(() => subscribeToCancellationPolicy(setCancelPolicy), []);
  useEffect(
    () =>
      subscribeToDriverWallet(
        driverId,
        (w) => {
          setWallet(w);
          setWalletError('');
        },
        (e) => setWalletError(describeError(e, 'We couldn’t load your wallet.')),
      ),
    [driverId],
  );
  useEffect(() => subscribeToDriverLedger(driverId, setLedger, (e) => setWalletError(describeError(e, 'We couldn’t load your earnings.'))), [driverId]);
  useEffect(() => subscribeToDriverNotifications(driverId, setNotifications), [driverId]);
  // DVF-07: a fleet driver's lists are fetched, not live: a new notification (an assignment, a priority offer) fetches them now.
  const newestNotice = notifications[0]?.id ?? '';
  useEffect(() => { if (fleet && newestNotice) void refreshFleetFeed(); }, [fleet, newestNotice]);
  useEffect(() => subscribeToDriverPenalties(driverId, setPenalties), [driverId]);
  // The vehicle this driver drives decides which duties they see. The paired record comes first; an owner driver whose
  // vehicle is not linked yet is judged by the one on their profile, a vendor driver only by the one their vendor paired.
  const pairedId = account.driver.assignedVehicleId ?? '';
  const [linked, setLinked] = useState<{ id: string; vehicle: VehicleFacts | null }>({ id: '', vehicle: null });
  useEffect(() => (pairedId ? subscribeToLinkedVehicle(pairedId, (vehicle) => setLinked({ id: pairedId, vehicle })) : undefined), [pairedId]);
  const paired = linked.id === pairedId ? linked.vehicle : null;
  const fleetVendor = account.driver.vendorId ?? '';
  const profile = account.vehicle;
  const myVehicle = useMemo<VehicleFacts | null>(
    () => paired ?? (fleetVendor ? null : { category: profile.vehicleType, make: profile.make, model: profile.model, seatingCapacity: profile.capacity, fuelType: profile.fuelType }),
    [paired, fleetVendor, profile.vehicleType, profile.make, profile.model, profile.capacity, profile.fuelType],
  );
  const fleetDriver = true; // every driver can run local duty (fleet drivers for their partner, owner-drivers for themselves)
  const [fleetShifts, setShifts] = useState<LocalShift[]>([]);
  const [fleetShiftsLoaded, setShiftsLoaded] = useState(false);
  const shifts = fleetDriver ? fleetShifts : NO_SHIFTS;
  const shiftsLoaded = fleetDriver ? fleetShiftsLoaded : true;
  const [shiftsKey, setShiftsKey] = useState(0);
  // Stable on purpose: screens call this from an effect that depends on it, so a new function per change would loop forever.
  const refreshShifts = useCallback(() => setShiftsKey((k) => k + 1), []);
  useEffect(() => {
    if (!fleetDriver) return undefined;
    return subscribeToMyShifts(
      driverId,
      (list) => {
        setShifts(list);
        setShiftsLoaded(true);
      },
      () => setShiftsLoaded(true),
    );
  }, [driverId, fleetDriver, shiftsKey]);

  // Once per session: register this phone for push, log device signals, refresh the Play Integrity verdict.
  useEffect(() => {
    void registerForPush(driverId, 'driver');
    void runDeviceChecks()
      .then((r) => setDeviceWarning(describeSignals(r.signals) || (r.integrity === 'failed' ? 'This phone or app could not be verified as secure. Install NESAM Driver from Google Play on an unmodified phone.' : '')))
      .catch(() => undefined);
  }, [driverId]);

  const activeTrip = useMemo(
    () => bookings.find((b) => b.status === 'Ongoing') ?? bookings.find((b) => b.status === 'Assigned' && b.subStatus !== 'Not Started') ?? bookings.find((b) => b.status === 'Assigned') ?? null,
    [bookings],
  );

  // Ticks so a booked-ahead local duty moves from Bookings to live when its pickup comes near.
  const clock = useNow(15000);
  const drivePrefs = useDrivePrefs(driverId);
  // A Go-To duty that is cancelled (by anyone) was not driven: it stops counting against today's two.
  useEffect(() => {
    const taken = drivePrefs.goToDay?.trips;
    if (!taken?.length) return;
    const cancelled = [
      ...bookings.filter((b) => b.status === 'Cancelled' || b.status === 'Rejected').map((b) => b.id),
      ...cancellations.filter((c) => c.status === 'Approved').map((c) => c.bookingId),
    ].filter((id) => taken.includes(id));
    if (cancelled.length) void updateDrivePrefs(driverId, (p) => releaseGoTo(p, cancelled)).catch(() => undefined);
  }, [driverId, drivePrefs.goToDay, bookings, cancellations]);
  // A vendor driver's trip types are the office's to set (the server holds to them too); switches once saved on the phone
  // no longer count for them. An owner driver keeps their own, except for the types the office has switched off.
  const [rulesVersion, setRulesVersion] = useState(0);
  const [operations, setOperations] = useState<unknown>(null);
  useEffect(() => subscribeToPartnerRules((ops) => {
    setPartnerRules(ops);
    setOperations(ops);
    setRulesVersion((n) => n + 1);
  }), []);
  // Security deposit "paid first": an owner driver who has not paid sees a new duty only after the office's minutes. A
  // fleet driver's partner pays, so for them the server alone holds it back.
  const [depositPolicy, setDepositPolicy] = useState(NO_DEPOSIT_POLICY);
  const [myDeposit, setMyDeposit] = useState<DepositState | null>(null);
  useEffect(() => watchDepositPolicy(setDepositPolicy), []);
  useEffect(() => (fleetVendor ? undefined : watchDeposit(driverId, setMyDeposit)), [driverId, fleetVendor]);
  const unpaid = !fleetVendor && !!myDeposit && depositDue(depositPolicy, myDeposit) > 0;
  const [fleetSwitches, setFleetSwitches] = useState({ bidding: false, duties: true });
  useEffect(() => (fleetVendor ? subscribeToFleetSwitches(fleetVendor, setFleetSwitches) : undefined), [fleetVendor]);
  const canBid = !fleetVendor || fleetSwitches.bidding;
  // The partner's "Driver duties" switch: off, a fleet driver is shown no new duty.
  const dutiesOff = !!fleetVendor && !fleetSwitches.duties;
  const [officeDuties, setOfficeDuties] = useState<unknown>(null);
  useEffect(() => subscribeToOfficeDuties(setOfficeDuties), []);
  // Rules & Limits → who sees which duty, and which lower cab categories a driver gets (both kinds of driver).
  const [visibility, setVisibility] = useState<unknown>(null);
  useEffect(() => subscribeToDutyVisibility(setVisibility), []);
  const officeOff = useMemo(() => officeDutiesOff(officeDuties, driverId, !!fleetVendor), [fleetVendor, officeDuties, driverId]);
  const typesOff = useMemo(() => (fleetVendor ? officeOff : [...new Set([...drivePrefs.off, ...officeOff])]), [fleetVendor, officeOff, drivePrefs.off]);
  // Go-To narrows an owner-driver's open duties to the ones on the way; a fleet driver's trips come from the fleet.
  const heading = account.driver.vendorId ? null : goToPlace(drivePrefs);
  const here = useOwnPosition(!!heading);
  const [categoryNames, setCategoryNames] = useState<CategoryNames>({ byId: {}, byName: {} });
  useEffect(() => subscribeToCategoryNames(setCategoryNames), []);

  // Open duties this driver may read at all (firestore.rules): Drivers-only and All partners, for both kinds of driver.
  // Subscribed regardless of presence so advance bookings stay listed while offline; only the live duties below are presence-gated.
  useEffect(
    () =>
      subscribeToOpenMarketplace(
        (o) => {
          setOffers(o);
          setOffersError('');
        },
        (e) => setOffersError(describeError(e, 'Open trips are unavailable right now.')),
        fleet,
      ),
    [fleet],
  );
  // The live duties (on-demand local/rental) is only shown while the driver can take a trip right now: on duty, with no
  // trip in hand. (A booking for later also marks the driver "On Trip", so the status alone cannot tell.)
  const requestsPaused = bookings.some((b) => isTripInHand(b, clock));
  const canBrowse = presence !== 'Offline' && !requestsPaused;
  // On duty must mean orders can reach the driver: the app starts or resumes the duty behind the switch by itself.
  useDutyKeeper({ status: presence, city: account.driver.city ?? '', shifts, shiftsLoaded, busyWithTrip: requestsPaused });

  const [myTripRequests, setMyTripRequests] = useState<DriverTripRequest[]>([]);
  useEffect(() => subscribeToMyOpenTripRequests(driverId, setMyTripRequests), [driverId]);

  // Presence follows the trip: On Trip while one is active, Online after.
  // Written only when the trip state flips, never on every snapshot.
  const hasTrip = !!activeTrip;
  const lastSynced = useRef<string>('');
  useEffect(() => {
    if (!bookingsLoaded) return;
    const want = hasTrip && presence !== 'On Trip' ? 'On Trip' : !hasTrip && presence === 'On Trip' ? 'Online' : null;
    if (!want || lastSynced.current === want) return;
    lastSynced.current = want;
    setDriverPresence(driverId, want).catch(() => {
      lastSynced.current = '';
    });
  }, [hasTrip, presence, driverId, bookingsLoaded]);

  const value = useMemo<DriverDataValue>(() => {
    const completedTrips = bookings
      .filter((b) => b.status === 'Completed')
      .sort((a, b) => (b.completedAt?.getTime() ?? 0) - (a.completedAt?.getTime() ?? 0));
    const earnings = summarizeEarnings(ledger);
    const byPickup = (a: TripDetails, b: TripDetails) => (a.pickupAt?.getTime() ?? Infinity) - (b.pickupAt?.getTime() ?? Infinity);
    const upcomingTrips = bookings.filter((b) => b.status === 'Assigned' || b.status === 'Ongoing').sort(byPickup);
    const nextTrip = upcomingTrips.find((t) => t.subStatus !== 'Not Started' || t.verificationSubmitted) ?? upcomingTrips[0] ?? null;
    const cancelledTrips = bookings.filter((b) => b.status === 'Cancelled' || b.status === 'Rejected').sort(byPickup);
    // Each duty carries the car name the admin gave its category, falling back to the one it was published with.
    // Go-To on: only a duty on the way to the saved place is listed, rings or is announced; a priority offer too.
    const onWay = (o: MarketplaceOffer) => !heading || isOnTheWay(o, heading, here);
    // A live priority offer joins the list (the server already checked this driver for it, so the trip-type filter does not hide it).
    const livePriority = priorityOffers.filter((o) => o.priority?.status === 'Offered' && onWay(o));
    const priorityIds = new Set(livePriority.map((o) => o.id));
    const named = (o: MarketplaceOffer) => ({ ...o, reportMs: o.pickupMs ? reportingMs(o.pickupMs, minutesForService(reportingMinutes, rules?.reportingOff, o), clock) : undefined, carName: categoryNames.byId[o.vehicleCategoryId ?? ''] || categoryNames.byName[o.vehicleCategory.trim().toLowerCase()] || o.carName });
    // A duty the office sent to the other kind of driver only is not listed (the server refuses it too).
    const namedOffers = rawOffers.filter((o) => !priorityIds.has(o.id) && offeredToDriver(account.driver, o) && !(unpaid && waitsForDeposit(depositPolicy, o.publishedMs, clock))).map(named);
    // A trip type the driver switched off (Drive page → car button) is not offered; a request already sent stays listed.
    const requested = new Set(myTripRequests.map((r) => r.bookingId));
    // The category rule (utils/cabTier.ts): a higher category is not listed at all (one step above an Ertiga, Carens or
    // Innova owner is listed to look at only, when the office allows it), and the office may switch whole kinds of duty off.
    // A priority offer and a request already sent were checked by the server.
    const shown = (o: MarketplaceOffer) => panelShows(visibility, panelOfDriver(account.driver), offerKind(o, clock));
    const forMyVehicle = namedOffers.flatMap((o) => {
      if (requested.has(o.bookingId)) return [o];
      if (!shown(o)) return [];
      // A CNG car is not shown a Diesel / Petrol duty (utils/fuelRule.ts).
      if (fuelRuleHides(operations, o, myVehicle)) return [];
      const access = driverDutyAccess(account.driver, myVehicle, o, visibility);
      return access === 'none' ? [] : [access === 'view' ? { ...o, viewOnly: true } : o];
    });
    const wanted: MarketplaceOffer[] = dutiesOff ? forMyVehicle.filter((o) => requested.has(o.bookingId)) : [
      ...livePriority.map(({ updatedMs: _u, ...o }) => named(o)).filter(shown),
      ...forMyVehicle.filter((o) => requested.has(o.bookingId) || (!officeOff.includes(officeTypeName(o)) && (!!fleetVendor || !drivePrefs.off.includes(tripName(o))) && onWay(o))),
    ];
    const shownNotices = heading ? noticesOnTheWay(notifications, new Set(wanted.flatMap((o) => [o.id, o.bookingId]))) : notifications;
    const takenPriority = priorityOffers.filter((o) => o.priority?.status === 'Taken' && onWay(o) && clock - o.updatedMs < 10 * 60_000).map((o) => ({ id: o.id, bookingId: o.bookingId, atMs: o.updatedMs }));
    // Immediate Local / Rental duties show and ring only on a running Local Duty that serves them (online: canBrowse below).
    const activeShift = shifts.find((s) => s.status === 'Active');
    // Only a duty that can be accepted is ever live (and rings).
    const liveOffers = wanted.filter((o) => !o.viewOnly && !isScheduledOffer(o, clock) && onDutyFor(o, activeShift, clock));
    const myBookingsOffers = wanted.filter((o) => isScheduledOffer(o, clock));
    return {
      account,
      dutySince,
      bookings,
      bookingsLoaded,
      bookingsError,
      activeTrip,
      requestsPaused,
      upcomingTrips,
      nextTrip,
      completedTrips,
      cancelledTrips,
      offers: canBrowse ? liveOffers : [],
      offersError: canBrowse ? (offersError || dispatchOffersError) : '',
      myBookingsOffers,
      pendingTripRequestBookingIds: new Set(myTripRequests.map((r) => r.bookingId)),
      payouts,
      notifications: shownNotices,
      penalties,
      deviceWarning,
      unreadCount: shownNotices.filter((n) => !n.read && inInbox(n)).length,
      earnings,
      wallet,
      ledger,
      walletError,
      rules,
      cancellations,
      cancelPolicy,
      shifts,
      shiftsLoaded,
      refreshShifts,
      takenPriority,
      vehicleMissing: !!fleetVendor && !myVehicle && (!pairedId || linked.id === pairedId),
      pairedCar: fleetVendor && myVehicle ? pairedCarOf(myVehicle) : null,
      dutyTypesOff: typesOff,
      officeDutyOff: officeOff,
      canBid,
      rulesVersion,
      autoOrBike: !!myVehicle && ['auto', 'bike'].includes(String(vehicleTierOf(myVehicle))),
    };
  }, [visibility, operations, rulesVersion, account, clock, dutySince, requestsPaused, bookings, bookingsLoaded, bookingsError, activeTrip, canBrowse, rawOffers, priorityOffers, categoryNames, typesOff, officeOff, drivePrefs.off, heading, here, offersError, dispatchOffersError, myTripRequests, payouts, notifications, penalties, deviceWarning, wallet, ledger, walletError, rules, cancellations, cancelPolicy, shifts, shiftsLoaded, refreshShifts, myVehicle, fleetVendor, pairedId, linked.id, reportingMinutes, canBid, dutiesOff, unpaid, depositPolicy]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
