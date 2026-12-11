// Live data for an approved vendor, subscribed once per session (the Vendor
// Web dashboard mounted the same listeners in App.tsx). Torn down on sign-out
// because the provider is keyed by uid.
import React, { createContext, useContext, useEffect, useMemo, useState } from 'react';
import type { VendorProfile, VendorRecord } from '../types/vendor';
import type {
  DriverInviteRecord,
  FleetDriver,
  FleetVehicle,
  LedgerRecord,
  MarketTrip,
  VendorBid,
  VendorBooking,
  VendorPayoutRequest,
  WalletDetails,
} from '../types/operations';
import {
  subscribeToFleetDrivers,
  subscribeToFleetVehicles,
  subscribeToInvites,
  subscribeToMarketplace,
  subscribeToMyPriorityOffers,
  tickPriorityDispatch,
  type TakenPriorityOffer,
  subscribeToCategoryNames,
  subscribeToDutyVisibility,
  subscribeToCardVisibility,
  subscribeToMyBids,
  subscribeToVendorBookings,
  subscribeToVendorLedger,
  subscribeToVendorPayouts,
  subscribeToVendorWallet,
  isActiveBooking,
  type VendorIdentity,
} from '../services/vendorService';
import { EMPTY_WALLET, monthEarnings } from '../utils/wallet';
import { describeDataError } from '../utils/retry';
import { linkIsOpen, subscribeToMyLinks, type PartnerLink } from '../services/partnerLinks';
import { requestIsOpen, subscribeToDriverTripRequests, type DriverTripRequest } from '../services/driverTripRequests';
import {
  mapOperations, NO_DEPOSIT_POLICY, subscribeToDeposit, subscribeToDepositPolicy, subscribeToOperations, subscribeToPartnerRequests, subscribeToSettlementDues,
  type DepositPolicy, type OperationsConfig, type PartnerRequestRecord, type SecurityDeposit, type SettlementDue,
} from '../services/partnerOps';

interface VendorDataValue {
  profile: VendorProfile;
  record: VendorRecord;
  identity: VendorIdentity;
  vehicles: FleetVehicle[];
  drivers: FleetDriver[];
  bookings: VendorBooking[];
  activeBookings: VendorBooking[];
  awaitingDispatch: VendorBooking[];
  marketTrips: MarketTrip[];
  /** The office's "who sees which duty" switches (utils/dutyVisibility.ts). */
  dutyVisibility?: unknown;
  /** Which Profile switches the office shows this partner (utils/vendorCardVisibility.ts). */
  cardVisibility?: unknown;
  /** Priority duties offered to this vendor that another partner took in the last 10 minutes ("Duty already taken"). */
  takenPriority: TakenPriorityOffer[];
  bids: VendorBid[];
  invites: DriverInviteRecord[];
  /** Driver / vehicle linking requests that touch this fleet. */
  links: PartnerLink[];
  /** Requests this vendor still has to act on (a code to enter, or waiting for the office). */
  openLinks: PartnerLink[];
  /** Requests this vendor made that are waiting for its own action: a code to enter. */
  actionLinks: PartnerLink[];
  payouts: VendorPayoutRequest[];
  /** The server wallet (wallets/vendor_{uid}); the app never computes a balance. */
  wallet: WalletDetails;
  ledger: LedgerRecord[];
  /** Earnings the server credited this month. */
  monthEarnings: number;
  errors: { bookings: string; market: string; bids: string; wallet: string; links: string; tripRequests: string };
  /** Cancellation, bank and renewal requests sent to the office. */
  requests: PartnerRequestRecord[];
  deposit: SecurityDeposit | null;
  /** What the office requires: the deposit is mandatory when `required`. */
  depositPolicy: DepositPolicy;
  /** Settlement records of completed trips (statements). */
  dues: SettlementDue[];
  ops: OperationsConfig;
  /** Round-trip requests this fleet's drivers filed (requestRoundTripDuty), newest first. */
  tripRequests: DriverTripRequest[];
  /** Ones still waiting on this vendor's decision. */
  openTripRequests: DriverTripRequest[];
}

const Ctx = createContext<VendorDataValue | null>(null);

export function useVendorData(): VendorDataValue {
  const v = useContext(Ctx);
  if (!v) throw new Error('VendorDataProvider is missing');
  return v;
}

export function VendorDataProvider({ profile, record, children }: { profile: VendorProfile; record: VendorRecord; children: React.ReactNode }) {
  const vendorId = profile.id;
  const [vehicles, setVehicles] = useState<FleetVehicle[]>([]);
  const [drivers, setDrivers] = useState<FleetDriver[]>([]);
  const [bookings, setBookings] = useState<VendorBooking[]>([]);
  const [marketTrips, setMarketTrips] = useState<MarketTrip[]>([]);
  // Priority Dispatch offers to this vendor: not on the open list while they are being dispatched.
  const [priority, setPriority] = useState<{ offered: MarketTrip[]; taken: TakenPriorityOffer[] }>({ offered: [], taken: [] });
  useEffect(() => subscribeToMyPriorityOffers(vendorId, (offered, taken) => setPriority({ offered, taken })), [vendorId]);
  // When a first-group countdown ends on this device, the server is asked to open the duty (it decides by its own clock).
  const priorityDeadlines = priority.offered.filter((t) => t.priority?.stage === 1 && t.priority.endsAtMs > 0).map((t) => `${t.id}:${t.priority!.endsAtMs}`).join(',');
  useEffect(() => {
    if (!priorityDeadlines) return undefined;
    const timers = priorityDeadlines.split(',').map((x) => {
      const [id, at] = x.split(':');
      return setTimeout(() => void tickPriorityDispatch(id!), Math.max(0, Number(at) - Date.now()) + 1500);
    });
    return () => timers.forEach(clearTimeout);
  }, [priorityDeadlines]);
  const [categoryNames, setCategoryNames] = useState<{ byId: Record<string, string>; byName: Record<string, string> }>({ byId: {}, byName: {} });
  const [bids, setBids] = useState<VendorBid[]>([]);
  const [invites, setInvites] = useState<DriverInviteRecord[]>([]);
  const [links, setLinks] = useState<PartnerLink[]>([]);
  const [payouts, setPayouts] = useState<VendorPayoutRequest[]>([]);
  const [wallet, setWallet] = useState<WalletDetails>(EMPTY_WALLET);
  const [ledger, setLedger] = useState<LedgerRecord[]>([]);
  const [errors, setErrors] = useState({ bookings: '', market: '', bids: '', wallet: '', links: '', tripRequests: '' });
  const [tripRequests, setTripRequests] = useState<DriverTripRequest[]>([]);

  useEffect(() => subscribeToFleetVehicles(vendorId, setVehicles), [vendorId]);
  useEffect(() => subscribeToFleetDrivers(vendorId, setDrivers), [vendorId]);
  useEffect(
    () =>
      subscribeToVendorBookings(
        vendorId,
        (b) => {
          setBookings(b);
          setErrors((e) => (e.bookings ? { ...e, bookings: '' } : e));
        },
        (err) => setErrors((e) => ({ ...e, bookings: describeDataError(err) })),
      ),
    [vendorId],
  );
  useEffect(() => subscribeToCategoryNames(setCategoryNames), []);
  useEffect(
    () =>
      subscribeToMarketplace(
        (t) => {
          setMarketTrips(t);
          setErrors((e) => (e.market ? { ...e, market: '' } : e));
        },
        (err) => setErrors((e) => ({ ...e, market: describeDataError(err) })),
      ),
    [],
  );
  useEffect(
    () =>
      subscribeToMyBids(
        vendorId,
        (b) => {
          setBids(b);
          setErrors((e) => (e.bids ? { ...e, bids: '' } : e));
        },
        (err) => setErrors((e) => ({ ...e, bids: describeDataError(err) })),
      ),
    [vendorId],
  );
  useEffect(() => subscribeToInvites(vendorId, setInvites), [vendorId]);
  const [requests, setRequests] = useState<PartnerRequestRecord[]>([]);
  const [deposit, setDeposit] = useState<SecurityDeposit | null>(null);
  const [depositPolicy, setDepositPolicy] = useState<DepositPolicy>(NO_DEPOSIT_POLICY);
  const [dues, setDues] = useState<SettlementDue[]>([]);
  const [ops, setOps] = useState<OperationsConfig>(() => mapOperations(undefined));
  useEffect(() => subscribeToPartnerRequests(vendorId, setRequests), [vendorId]);
  useEffect(() => subscribeToDeposit(vendorId, setDeposit), [vendorId]);
  useEffect(() => subscribeToDepositPolicy(setDepositPolicy), []);
  // Security deposit "paid first": while some is due, a new duty is listed only after the office's minutes (the server
  // refuses an earlier accept or bid). The clock runs only while that rule is on.
  const [clock, setClock] = useState(() => Date.now());
  useEffect(() => {
    if (!depositPolicy.priorityOn) return undefined;
    setClock(Date.now());
    const timer = setInterval(() => setClock(Date.now()), 15000);
    return () => clearInterval(timer);
  }, [depositPolicy.priorityOn]);
  useEffect(() => subscribeToSettlementDues(vendorId, setDues), [vendorId]);
  useEffect(() => subscribeToOperations(setOps), []);
  const [dutyVisibility, setDutyVisibility] = useState<unknown>(null);
  useEffect(() => subscribeToDutyVisibility(setDutyVisibility), []);
  const [cardVisibility, setCardVisibility] = useState<unknown>(null);
  useEffect(() => subscribeToCardVisibility(setCardVisibility), []);
  useEffect(
    () =>
      subscribeToMyLinks(
        vendorId,
        (l) => {
          setLinks(l);
          setErrors((e) => (e.links ? { ...e, links: '' } : e));
        },
        (message) => setErrors((e) => ({ ...e, links: message })),
      ),
    [vendorId],
  );
  useEffect(() => subscribeToVendorPayouts(vendorId, setPayouts), [vendorId]);
  useEffect(
    () =>
      subscribeToVendorWallet(
        vendorId,
        (w) => {
          setWallet(w);
          setErrors((e) => ({ ...e, wallet: '' }));
        },
        (err) => setErrors((e) => ({ ...e, wallet: describeDataError(err) })),
      ),
    [vendorId],
  );
  useEffect(() => subscribeToVendorLedger(vendorId, setLedger, (err) => setErrors((e) => ({ ...e, wallet: describeDataError(err) }))), [vendorId]);
  useEffect(
    () => subscribeToDriverTripRequests(vendorId, setTripRequests, (message) => setErrors((e) => ({ ...e, tripRequests: message }))),
    [vendorId],
  );

  const value = useMemo<VendorDataValue>(() => {
    // This partner's own amount, when the office set one, replaces the common one everywhere in the app.
    const myPolicy = deposit?.requiredAmount ? { ...depositPolicy, required: true, amount: deposit.requiredAmount } : depositPolicy;
    const unpaid = myPolicy.required && (deposit?.status === 'Active' ? deposit.amount : 0) < myPolicy.amount;
    const waiting = (t: MarketTrip) => unpaid && !!myPolicy.priorityOn && !!t.publishedMs && clock < t.publishedMs + (myPolicy.minutes ?? 5) * 60000;
    const sorted = [...bookings].sort((a, b) => (b.confirmedAt?.getTime() ?? 0) - (a.confirmedAt?.getTime() ?? 0));
    const activeBookings = sorted.filter(isActiveBooking);
    return {
      profile,
      record,
      identity: { id: profile.id, companyName: profile.companyName, phone: profile.phone },
      vehicles,
      drivers,
      bookings: sorted,
      activeBookings,
      awaitingDispatch: activeBookings.filter((b) => b.status === 'Confirmed' || (b.status === 'Assigned' && !b.driverId)),
      // Each duty carries the car name the admin gave its category ("Wagon R or Similar"), falling back to the class ("Hatchback").
      takenPriority: priority.taken.filter((t) => Date.now() - t.atMs < 10 * 60_000),
      marketTrips: [...priority.offered, ...marketTrips.filter((t) => !priority.offered.some((o) => o.id === t.id) && !waiting(t))].map((t) => ({ ...t, carName: categoryNames.byId[t.vehicleCategoryId] || categoryNames.byName[t.vehicleCategory.trim().toLowerCase()] || t.carName || t.vehicleCategory })),
      bids,
      invites,
      links,
      openLinks: links.filter((l) => linkIsOpen(l) && l.toVendorId === vendorId),
      actionLinks: links.filter((l) => l.status === 'Awaiting OTP' && l.toVendorId === vendorId),
      payouts,
      wallet,
      ledger,
      monthEarnings: monthEarnings(ledger),
      errors,
      requests,
      deposit,
      depositPolicy: myPolicy,
      dues,
      ops,
      dutyVisibility,
      cardVisibility,
      tripRequests,
      openTripRequests: tripRequests.filter(requestIsOpen),
    };
  }, [profile, record, vehicles, drivers, bookings, marketTrips, priority, categoryNames, bids, invites, links, vendorId, payouts, wallet, ledger, errors, requests, deposit, depositPolicy, clock, dues, ops, dutyVisibility, cardVisibility, tripRequests]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
