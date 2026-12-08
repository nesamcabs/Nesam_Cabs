import { useCallback, useEffect, useMemo, useState } from "react";
import { addDoc, collection, doc, serverTimestamp, setDoc, updateDoc } from "firebase/firestore";
import { auth, db } from "../../services/firebase";
import { COLLECTIONS, subscribeDrivers, subscribeToCollection, subscribeToDocument, subscribeVehicles, subscribeVendors } from "../../services/adminFirestoreService";
import { useCan, useCanDo } from "../AccessContext";
import { ENTRIES, OWN_FLEET_SETTINGS, PAY, paySetupOf, type Entry, type PaySetup } from "../../domain/ownFleet";
import { bookingPickupDate, isoDateIST, toDate } from "../../utils/time";
import type { Booking, Driver, Vehicle, Vendor } from "../../types";

/** The day (India time) a finished trip counts for: when it ended, else its pickup day. */
export function doneDay(b: Booking): string {
  const at = toDate(b.tripEndedAt ?? b.completedAt) ?? bookingPickupDate(b);
  return at ? isoDateIST(at) : "";
}

export const today = () => isoDateIST(new Date());

const who = () => auth.currentUser?.displayName || auth.currentUser?.email?.split("@")[0] || "Staff";

export interface NewEntry extends Omit<Entry, "id" | "month" | "voided" | "byName"> { month?: string }

/**
 * The company's own fleet: the vendor account chosen as "NESAM Own", its drivers and vehicles, the finished trips of those
 * drivers (when a page asks for them), and the entries the office typed. Writes go straight to Firestore under the rules
 * for the own-fleet collections (system access with edit right).
 */
export function useOwnFleet(options: { bookings?: boolean } = {}) {
  const wantBookings = !!options.bookings;
  const holdsSystem = useCan("system");
  const editsSettings = useCanDo("Settings", "edit");
  const [setting, setSetting] = useState<{ vendorId?: string } | null | undefined>(undefined);
  const [vendors, setVendors] = useState<Vendor[]>([]);
  const [drivers, setDrivers] = useState<Driver[]>([]);
  const [vehicles, setVehicles] = useState<Vehicle[]>([]);
  const [bookings, setBookings] = useState<Booking[] | null>(null);
  const [entries, setEntries] = useState<Entry[] | null>(null);
  const [pays, setPays] = useState<(PaySetup & { id: string })[]>([]);
  const [error, setError] = useState("");

  useEffect(() => subscribeToDocument<{ vendorId?: string }>(`settings/${OWN_FLEET_SETTINGS}`, setSetting, setError), []);
  useEffect(() => subscribeVendors(setVendors), []);
  useEffect(() => subscribeDrivers(setDrivers), []);
  useEffect(() => subscribeVehicles(setVehicles), []);
  useEffect(() => subscribeToCollection<Entry>(ENTRIES, setEntries, setError), []);
  useEffect(() => subscribeToCollection<PaySetup & { id: string }>(PAY, setPays, setError), []);
  useEffect(() => {
    if (!wantBookings) return undefined;
    return subscribeToCollection<Booking>(COLLECTIONS.BOOKINGS, setBookings, setError);
  }, [wantBookings]);

  const vendorId = setting?.vendorId ?? "";
  const vendor = useMemo(() => vendors.find((v) => v.id === vendorId), [vendors, vendorId]);
  const ownDrivers = useMemo(() => (vendorId ? drivers.filter((d) => d.vendorId === vendorId).sort((a, b) => (a.name || "").localeCompare(b.name || "")) : []), [drivers, vendorId]);
  const ownVehicles = useMemo(() => (vendorId ? vehicles.filter((v) => v.vendorId === vendorId).sort((a, b) => (a.vehicleNumber || a.number || "").localeCompare(b.vehicleNumber || b.number || "")) : []), [vehicles, vendorId]);
  const driverIds = useMemo(() => new Set(ownDrivers.map((d) => d.id)), [ownDrivers]);
  /** Finished trips of the own drivers. */
  const trips = useMemo(() => (bookings ?? []).filter((b) => b.status === "Completed" && !!b.assignedDriverId && driverIds.has(b.assignedDriverId)), [bookings, driverIds]);
  const payOf = useCallback((driverId: string) => paySetupOf(pays.find((p) => p.id === driverId)), [pays]);
  const live = useMemo(() => (entries ?? []).filter((e) => !e.voided), [entries]);

  const canEdit = holdsSystem && editsSettings && !!vendorId;

  const choose = (id: string) => setDoc(doc(db, "settings", OWN_FLEET_SETTINGS), { vendorId: id, updatedAt: serverTimestamp(), updatedBy: auth.currentUser?.uid ?? "" }, { merge: true });

  const addEntry = (e: NewEntry) => addDoc(collection(db, ENTRIES), {
    ...e, month: e.month ?? e.date.slice(0, 7), byUid: auth.currentUser?.uid ?? "", byName: who(), at: serverTimestamp(),
  });
  const voidEntry = (id: string) => updateDoc(doc(db, ENTRIES, id), { voided: true, voidedBy: who(), voidedAt: serverTimestamp() });
  const savePay = (driverId: string, setup: PaySetup) => setDoc(doc(db, PAY, driverId), { ...setup, updatedBy: who(), updatedAt: serverTimestamp() });

  return {
    ready: setting !== undefined && entries !== null && (!wantBookings || bookings !== null),
    error,
    canEdit, vendors, vendorId, vendor, ownDrivers, ownVehicles, trips, entries: entries ?? [], live, payOf, pays,
    choose, addEntry, voidEntry, savePay,
  };
}

export type OwnFleet = ReturnType<typeof useOwnFleet>;
