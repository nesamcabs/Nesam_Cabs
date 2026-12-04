import { categoryTitle } from "../domain/categoryLabel";
import FareGstSettings from '../components/FareGstSettings';
import FareAdjustmentCard from '../components/FareAdjustmentCard';
import PlatformFeeCard from '../components/PlatformFeeCard';
import PaymentOptionsCard from '../components/PaymentOptionsCard';
import BookingRulesCard from '../components/BookingRulesCard';
import FuelRuleCard from '../components/FuelRuleCard';
import UnallocationReasonsCard from '../components/UnallocationReasonsCard';
import PriorityDispatchSettings from '../components/priority/PriorityDispatchSettings';
import DriverSelfieSettings from '../components/DriverSelfieSettings';
import NightAllowanceCard from '../components/NightAllowanceCard';
import ExtraChargesPage, { type ExtraKey } from '../components/extraCharges/ExtraChargesPage';
import { BrandLogo } from '../components/booking/BrandLogo';
import { ServicePick } from '../components/extraCharges/ScopeToggles';
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { MasterLocation, TravelService, VehicleCategory } from "../types";
import { subscribeLocations, subscribeServices, subscribeVehicleCategories } from "../services/adminFirestoreService";
import { subscribeServiceRules, type ServiceRule } from "../services/serviceRulesService";
import { useCan, useCanDo } from "../components/AccessContext";
import { InlineModals, Modal, Toast, useToast } from "../components/Feedback";
import { Button, DataTable, EmptyState, Icon, PageHeader } from "../components/ui";
import type { IconName } from "../components/ui/Icon";
import FixedRouteFares from "../components/FixedRouteFares";
import LocalFares from "../components/LocalFares";
import LocalPricingManager, { type LocalMode } from "../components/localFares/LocalPricingManager";
import "./pricingReference.css";
import Services from "./Services";
import DispatchRulesCard from "../components/DispatchRulesCard";
import VehicleCategoriesPage from "./VehicleCategories";
import PartnerRules from "./PartnerRules";
import { localOnlyClassOf } from "../domain/localPricing";
import FareMatrix from "../components/FareMatrix";
import BookingRulesGrid, { specialRules } from "../components/BookingRulesGrid";
import DateRules from "../components/DateRules";
import PriceChangeRules from "../components/PriceChangeRules";
import type { VehicleCol } from "../components/RateTable";
import { ALL_BRAND_KEYS, categoryOffersBrand, categoryStatusForBrand } from "../services/categoryService";
import { registerFareWorkspaceGuard } from "../services/fareWorkspaceGuard";
import { BRANDS, BRAND_LABELS, BRAND_SUPPORTED_SERVICES, CLASS_LABEL, TARIFF_CLASSES, WORKSPACE_SERVICES, PICKUP_DROP, serviceLabel, tariffClassOfCategory, type FareWorkspaceScope, type TariffClass } from "../services/tariffService";
import { GST_STATES } from "../domain/gstStates";
import { directoryCities } from "../domain/placeDirectory";
import DisplayMarkupCard from "../components/DisplayMarkupCard";
import ScopeSelect from "../components/ScopeSelect";
import InfoTip from "../components/ui/InfoTip";
import "../styles/fareScopeBar.css";
import "../styles/fareSettingsRefine.css";
import { useStickyFareMenu } from "../components/useStickyFareMenu";
import TimeBasedRoundTripCard from "../components/TimeBasedRoundTripCard";
import { refDateTime } from "../domain/officeStage";
import { displayName } from "../utils/displayFormat";

type Tab = "Brand & service fares" | "Booking availability" | "Cab types" | "Pricing rules" | "GST calculation" | "Platform fee" | "Payment options" | "Rules & penalties" | "Driver priority" | "Driver verification" | "Rules & Limits";
type Sel = { state: string; city: string; area: string };
const locationKey = (value: string) => value.trim().toLocaleLowerCase();
const stateKey = (value: string) => {
  const key = locationKey(value);
  return GST_STATES.find(([code, name]) => code === key || locationKey(name) === key)?.[0] ?? key;
};
const locationOptions = (values: string[]) => [...new Map(values.map(value => value.trim()).filter(Boolean).map(value => [locationKey(value), value])).values()].sort((a, b) => a.localeCompare(b));

/** Admin scope includes inactive places too, so their availability can be configured. */
function pricingLocations(locations: MasterLocation[]) {
  const byId = new Map(locations.map(location => [location.id, location]));
  return locations.map(location => {
    let state = location.state?.trim() || "";
    let city = location.city?.trim() || (location.type === "City" ? location.name.trim() : "");
    const seen = new Set([location.id]);
    let parent = byId.get(location.parentLocationId || "");
    while (parent && !seen.has(parent.id)) {
      seen.add(parent.id);
      state ||= parent.state?.trim() || "";
      city ||= parent.city?.trim() || (parent.type === "City" ? parent.name.trim() : "");
      parent = byId.get(parent.parentLocationId || "");
    }
    return { state, city, area: location.area?.trim() || (location.type !== "City" ? location.name.trim() : "") };
  });
}
const STATUS_FILTERS = ["All", "Active", "Scheduled", "Ended", "Disabled", "Removed"] as const;

/** Tamil helper line under an English heading (reference bilingual headings). */

/** What the page shows, kept by the app while the Pricing & Fare Management page is open so Back can put it back. */
/** Inside Cab types: the customer-visibility rules, or the master Vehicle Categories management. */
export type CabSection = "Customer cab rules" | "Vehicle categories";
export type PricingView = { tab: Tab; sel: Sel; filter: (typeof STATUS_FILTERS)[number]; scrollY: number; fareScope?: FareWorkspaceScope; cabSection?: CabSection; pickupDrop?: boolean };
/** Where the older Vehicle Categories entry points land: Service & Fare Settings → Vehicles → Vehicle categories. */
export const CATEGORIES_VIEW: PricingView = { tab: "Cab types", sel: { state: "", city: "", area: "" }, filter: "All", scrollY: 0, cabSection: "Vehicle categories", fareScope: { brand: "common", service: "One Way" } };

/** The icon and short line of each choice in the Service list. */
const SERVICE_LOOK: Record<string, { icon: IconName; hint: string }> = {
  [PICKUP_DROP]: { icon: "map-pin", hint: "City pickup and drop fares" },
  "Local Rental": { icon: "clock", hint: "Hourly packages" },
  "One Way": { icon: "arrow-right", hint: "Outstation, one direction" },
  "Round Trip": { icon: "arrow-left-right", hint: "Outstation and return" },
  "Multicity": { icon: "route", hint: "Several cities in one trip" },
  "Airport Taxi": { icon: "plane", hint: "Airport pickup and drop" },
};

/** The fuel icons of the People Taxi cab page: a pump for Diesel / Petrol, two leaves for CNG. */
function FuelGlyph({ kind }: { kind: "petrol" | "cng" }) {
  return (
    <svg className="fs-fuel__ico" viewBox="0 0 24 24" width={18} height={18} fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      {kind === "cng" ? <>
        <path d="M10.3 15.6C9.6 10.1 13 5.4 20.2 3.8c.6 7.1-3.3 11.3-9.9 11.8Z" />
        <path d="M10.3 15.6c2.2-3.4 4.4-6 6.9-8.3" />
        <path d="M9.3 18.4C8.7 14.8 6.1 12.5 2.5 12.8c-.2 3.6 2.7 6 6.8 5.6Z" />
        <path d="M8.3 17.3C7.3 16.1 6.2 15.2 4.9 14.6" />
        <path d="M8.4 21.2c.6-1.5 1.1-3.3 1.9-5.6" />
      </> : <path d="M4 21V5a2 2 0 0 1 2-2h6a2 2 0 0 1 2 2v16M3 21h12M7 8h4M14 10h2a2 2 0 0 1 2 2v4.5a1.5 1.5 0 0 0 3 0V8.5L18 5.5" />}
    </svg>
  );
}

/** Master Admin "Service & Fare Settings": fares, GST, booking rules and vehicles for every brand and service. */
export default function Pricing({ onNavigate, restore, onRestored }: {
  onNavigate: (page: string, tab?: string) => void;
  restore: PricingView | null;
  onRestored: () => void;
}) {
  const [fareScope, setFareScope] = useState<FareWorkspaceScope>(restore?.fareScope ?? { brand: "nesam", service: "One Way" });
  // Which vehicles the base rates are for: Diesel / Petrol (the normal rates) or CNG (its own rate card; every service except Hourly Rental).
  const [fareFuel, setFareFuel] = useState<"petrol" | "cng">("petrol");
  const fuelApplies = fareScope.service !== "Local Rental";
  // The Extra charges page, opened by its own tile beside Fares in the top menu: night allowance, strike out price, trip add-ons.
  const [extrasOpen, setExtrasOpen] = useState(false);
  const [extraStatus, setExtraStatus] = useState<Partial<Record<ExtraKey, boolean>>>({});
  const noteExtra = (key: ExtraKey) => (on: boolean | undefined) => setExtraStatus((s) => (s[key] === on ? s : { ...s, [key]: on }));
  const changeFuel = (next: "petrol" | "cng") => {
    // The Diesel / Petrol and CNG boxes share one form, so edits made on one are kept when switching and saved together.
    if (workspaceBusy.current || next === fareFuel) return;
    setFareFuel(next);
  };
  // The "Pickup & Drop" choice of the Service list shows the city-wise fares. Its rules, GST and display price follow One Way.
  const [pickupDrop, setPickupDrop] = useState(restore?.pickupDrop ?? false);
  const gstDirty = useRef(false), gstBusy = useRef(false);
  const workspaceDirty = useRef(false);
  const workspaceBusy = useRef(false);
  // The local page and the older rate card folded under it each have their own unsaved edits.
  const localDirty = useRef(false), olderDirty = useRef(false), localBusy = useRef(false), olderBusy = useRef(false);
  const noteLocal = () => { workspaceDirty.current = localDirty.current || olderDirty.current; workspaceBusy.current = localBusy.current || olderBusy.current; };
  const localHandlers = useRef({
    dirty: (v: boolean) => { localDirty.current = v; noteLocal(); }, busy: (v: boolean) => { localBusy.current = v; noteLocal(); },
    olderDirty: (v: boolean) => { olderDirty.current = v; noteLocal(); }, olderBusy: (v: boolean) => { olderBusy.current = v; noteLocal(); },
  }).current;
  useEffect(() => registerFareWorkspaceGuard(() => !workspaceBusy.current && !gstBusy.current && (!(workspaceDirty.current || gstDirty.current) || window.confirm("Discard your unsaved fare changes before leaving?"))), []);
  const [tab, setTab] = useState<Tab>(restore?.tab ?? "Brand & service fares");
  const [now, setNow] = useState(Date.now);
  const [cabSection, setCabSection] = useState<CabSection>(restore?.cabSection ?? "Customer cab rules");
  const [sel, setSel] = useState<Sel>(restore?.sel ?? { state: "", city: "", area: "" });
  const [rules, setRules] = useState<ServiceRule[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [locations, setLocations] = useState<MasterLocation[]>([]);
  const [locationsLoaded, setLocationsLoaded] = useState(false);
  const [locationError, setLocationError] = useState<string | null>(null);
  const [categories, setCategories] = useState<VehicleCategory[]>([]);
  const [services, setServices] = useState<TravelService[]>([]);
  const [filter, setFilter] = useState<(typeof STATUS_FILTERS)[number]>(restore?.filter ?? "All");
  // Change history and Fixed route fares open in the page itself. Nothing on this screen opens a side drawer.
  const [sheet, setSheet] = useState<{ kind: "history" | "fixed" | "older" } | null>(null);
  const inlineKind = sheet ? sheet.kind : null;
  useStickyFareMenu(`${inlineKind ?? tab}|${extrasOpen}|${cabSection}`);
  const pricingAccess = useCan("pricing");
  const settingsEdit = useCanDo("Settings", "edit");
  const canEdit = pricingAccess && settingsEdit;
  const contentAccess = useCan("content");
  const settingsView = useCanDo("Settings", "view");
  const canViewLocations = contentAccess && settingsView;
  // Rules & Limits keeps its own right: the System permission, as when it was an Administration page.
  const systemAccess = useCan("system");
  const canSeeRules = systemAccess && settingsView;
  const { toast, show } = useToast(6000);
  const scopeLabel = (fareScope.brand === "common" ? "Common — all brands" : BRAND_LABELS[fareScope.brand]) + " → " + serviceLabel(fareScope.service);
  const scopeBrand = fareScope.brand === "common" ? "" : fareScope.brand;
  const availableServices = fareScope.brand === "common" ? WORKSPACE_SERVICES : BRAND_SUPPORTED_SERVICES[fareScope.brand];
  const changeScope = (next: FareWorkspaceScope) => {
    if (workspaceBusy.current || gstBusy.current || (next.brand === fareScope.brand && next.service === fareScope.service)) return;
    if ((workspaceDirty.current || gstDirty.current) && !window.confirm("Discard the unsaved rates in " + scopeLabel + "?")) return;
    setFareScope(next);
  };
  // Hourly Rental and Pickup & Drop are one page: moving between them keeps what is typed there.
  const onLocalPage = tab === "Brand & service fares" && (pickupDrop || fareScope.service === "Local Rental");
  // The older rate card belongs to those two services: choosing another one closes it.
  useEffect(() => { if (sheet?.kind === "older" && !onLocalPage) setSheet(null); }, [sheet, onLocalPage]);
  const selectLocalMode = (mode: LocalMode) => {
    if (workspaceBusy.current || gstBusy.current) return;
    const drop = mode === "pickup_drop";
    if (onLocalPage && !inlineKind) {
      if (drop === pickupDrop) return;
      if (olderDirty.current && !window.confirm("Discard the unsaved changes in the city / default fares?")) return;
    } else if ((workspaceDirty.current || gstDirty.current) && !window.confirm("Discard the unsaved rates in " + scopeLabel + "?")) return;
    if (inlineKind) setSheet(null);
    olderDirty.current = false;
    noteLocal();
    setPickupDrop(drop);
    setTab("Brand & service fares");
    setFareScope({ ...fareScope, service: drop ? "One Way" : "Local Rental" });
  };
  const changeTab = (next: Tab) => {
    if (inlineKind === "older" && olderDirty.current && !window.confirm("Discard your unsaved fare changes before switching settings?")) return;
    if (inlineKind) setSheet(null); // leaving an in-page tool view goes back to the page the menu item points at
    if (next === tab || workspaceBusy.current || gstBusy.current) return;
    if ((workspaceDirty.current || gstDirty.current) && !window.confirm("Discard your unsaved fare changes before switching settings?")) return;
    workspaceDirty.current = false;
    gstDirty.current = false;
    setTab(next);
    setFilter("All");
  };
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);
  const inFareScope = (r: ServiceRule) => (!r.brand || r.brand === scopeBrand) && (!r.fareService || r.fareService === fareScope.service)
    && (r.fareService || !r.service || r.service.toLowerCase() === "all" || fareScope.service.toLowerCase().includes(r.service.toLowerCase())
      || (fareScope.service === "One Way" && ["multicity", "outstation", "local", "local pickup & drop"].includes(r.service.toLowerCase())));
  const ownsRule = (r: ServiceRule) => (r.brand ?? "") === scopeBrand && (r.fareService === fareScope.service || (fareScope.brand === "common" && !r.fareService));
  const canEditRule = (r: ServiceRule) => canEdit && ownsRule(r);
  // Coming back from a tool page: the saved view is used once, then the scroll position is put back.
  useEffect(() => {
    if (!restore) return;
    onRestored();
    window.scrollTo(0, restore.scrollY);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const u = [subscribeServiceRules((r) => { setRules(r); setLoaded(true); setLoadError(null); }, (m) => { setLoadError(m); setLoaded(true); }), subscribeLocations((rows) => { setLocations(rows); setLocationsLoaded(true); setLocationError(null); }, (message) => { setLocationError(message); setLocationsLoaded(true); }), subscribeVehicleCategories(setCategories), subscribeServices(setServices)];
    return () => u.forEach((x) => x());
  }, []);

  const stateName = (code: string) => GST_STATES.find(([c]) => c === code)?.[1] ?? code;
  const locationRows = useMemo(() => pricingLocations(locations), [locations]);
  const otherStates = locationOptions(locationRows.map(location => location.state).filter(state => state && !GST_STATES.some(([code]) => code === stateKey(state))));
  // Every rule for this brand & service (including the shared ones it inherits), and the ones that are not table cells.
  const scopedRules = rules.filter(inFareScope);
  const special = specialRules(scopedRules, ownsRule);
  const jump = (id: string) => document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" });
  const stateOptions = [...GST_STATES.map(([c, n]) => ({ value: c, label: n })), ...otherStates.map((st) => ({ value: st, label: st }))];
  const citiesOf = (state: string) => locationOptions([...directoryCities(stateKey(state)), ...locationRows.filter((l) => stateKey(l.state) === stateKey(state)).map((l) => l.city)]);
  const savedView = (): PricingView => ({ tab, sel, filter, scrollY: window.scrollY, fareScope, cabSection, pickupDrop });
  const toggleExtras = (open: boolean) => {
    if (workspaceBusy.current || gstBusy.current) return;
    if (workspaceDirty.current && !window.confirm("Discard your unsaved fare changes?")) return;
    workspaceDirty.current = false;
    localDirty.current = false;
    olderDirty.current = false;
    if (inlineKind) setSheet(null);
    setExtrasOpen(open);
  };
  // The Extra charges tile works from any page of the menu: it goes to the fares page and opens the charges there.
  const openExtras = () => {
    if (workspaceBusy.current || gstBusy.current || (extrasOpen && tab === "Brand & service fares" && !inlineKind)) return;
    if ((workspaceDirty.current || gstDirty.current) && !window.confirm("Discard your unsaved fare changes?")) return;
    workspaceDirty.current = false;
    gstDirty.current = false;
    localDirty.current = false;
    olderDirty.current = false;
    setSheet(null);
    setTab("Brand & service fares");
    setFilter("All");
    setExtrasOpen(true);
  };
  // On the Extra charges page a service button only changes whose amounts are shown.
  const extrasService = (service: (typeof availableServices)[number]) => { setPickupDrop(false); changeScope({ ...fareScope, service }); };
  const selectService = (value: string) => {
    if (value === PICKUP_DROP) return selectLocalMode("pickup_drop");
    const s = availableServices.find((x) => x === value);
    if (!s) return;
    if (s === "Local Rental") return selectLocalMode("hourly_rental");
    if (!pickupDrop) return changeScope({ ...fareScope, service: s });
    // Leaving Pickup & Drop (which shares the One Way key): ask once, then show the chosen service.
    if (workspaceBusy.current || gstBusy.current) return;
    if ((workspaceDirty.current || gstDirty.current) && !window.confirm("Discard your unsaved fare changes before switching service?")) return;
    setPickupDrop(false);
    setFareScope({ ...fareScope, service: s });
  };
  // ── The page: a side menu of tasks, one compact "where does this apply" bar, then the work itself ──────────────────
  const isRuleTab = tab === "Booking availability" || tab === "Cab types" || tab === "Pricing rules";
  const isRuleSection = isRuleTab && cabSection !== "Vehicle categories";
  // A tool view takes the place of the page, so unsaved Rules & Limits are asked about before one opens.
  const leaveRules = () => {
    if (tab !== "Rules & Limits" || inlineKind || !workspaceDirty.current) return true;
    if (!window.confirm("Discard your unsaved rule changes?")) return false;
    workspaceDirty.current = false;
    return true;
  };
  type NavItem = { key: string; label: string; hint: string; icon: IconName; on?: boolean; opens?: boolean; extra?: boolean; go: () => void; disabledReason?: string };
  const fixedOff = fareScope.service !== "One Way" || pickupDrop ? "Fixed route fares are for One Way. Choose Service → One Way." : undefined;
  const navGroups: { title: string; items: NavItem[] }[] = [
    // These four follow the Brand / Service choice above them, so they sit right under it.
    { title: "For this brand & service", items: [
      { key: "base", label: "Fares", hint: "Customer price, partner pay and CNG", icon: "calculator", on: !inlineKind && tab === "Brand & service fares" && !extrasOpen, go: () => { if (extrasOpen) toggleExtras(false); changeTab("Brand & service fares"); } },
      { key: "extras", label: "Extra charges", hint: "Night allowance, strike out price and trip add-ons", icon: "indian-rupee", extra: true, on: !inlineKind && tab === "Brand & service fares" && extrasOpen, go: openExtras },
      { key: "tax", label: "GST & tax", hint: "How GST is worked out and shown", icon: "files", on: !inlineKind && tab === "GST calculation", go: () => changeTab("GST calculation") },
      // The fares behind the district rates: city-wise for Pickup & Drop, one default card for rentals. A district rate wins; these price the rest.
      ...(onLocalPage ? [{ key: "older", label: pickupDrop ? "City fares" : "Default fares", hint: pickupDrop ? "City-wise fares, used where there is no district rate" : "Rental fares for every place without a district rate", icon: "history" as IconName, on: inlineKind === "older", go: () => {
        if (inlineKind === "older" || workspaceBusy.current) return;
        if (workspaceDirty.current && !window.confirm("Discard your unsaved fare changes before opening these fares?")) return;
        setSheet({ kind: "older" });
      } }] : []),
      { key: "fixed", label: "Fixed route fares", hint: "An agreed fare for one route", icon: "route", on: inlineKind === "fixed", go: () => { if (leaveRules()) setSheet({ kind: "fixed" }); }, disabledReason: fixedOff },
      { key: "rules", label: "Booking rules", hint: "Services on or off, places, cabs, price changes and the global adjustment", icon: "toggle-right", on: !inlineKind && isRuleSection, go: () => {
        setCabSection("Customer cab rules");
        changeTab(tab === "Cab types" || tab === "Pricing rules" ? tab : "Booking availability");
      } },
    ] },
    // Common to every brand and service: the Brand / Service choice is not used for these.
    { title: "All brands & services", items: [
      { key: "platformFee", label: "Platform fee", hint: "A common fee on bookings, by service", icon: "wallet", on: !inlineKind && tab === "Platform fee", go: () => changeTab("Platform fee") },
      { key: "paymentOptions", label: "Payment options", hint: "Pay later, pay part now, pay in full: show, hide, dates and districts", icon: "indian-rupee", on: !inlineKind && tab === "Payment options", go: () => changeTab("Payment options") },
      { key: "bookingLifecycle", label: "Rules & penalties", hint: "Auto approve, 30-minute auto-cancel, republish, deadlines, no-show waits and partner penalties", icon: "alarm-clock", on: !inlineKind && tab === "Rules & penalties", go: () => changeTab("Rules & penalties") },
      { key: "driverPriority", label: "Driver priority", hint: "Who gets a duty first: first group, seconds, score weights, preview ranking and release waves", icon: "user-round-check", on: !inlineKind && tab === "Driver priority", go: () => changeTab("Driver priority") },
      { key: "driverVerification", label: "Driver verification", hint: "Live selfie to go On Duty: on or off, and how many times a day for Local and Rental", icon: "shield-check", on: !inlineKind && tab === "Driver verification", go: () => changeTab("Driver verification") },
      ...(canSeeRules ? [{ key: "limits", label: "Rules & Limits", hint: "Who sees which duty, and the driver and Nesam partner limits", icon: "list-checks" as IconName, on: !inlineKind && tab === "Rules & Limits", go: () => changeTab("Rules & Limits") }] : []),
    ] },
    { title: "Vehicles", items: [
      { key: "categories", label: "Vehicle categories", hint: "Names, seats, photos and CNG", icon: "car", on: !inlineKind && tab === "Cab types" && cabSection === "Vehicle categories", go: () => { setCabSection("Vehicle categories"); changeTab("Cab types"); } },
    ] },
    { title: "History", items: [
      { key: "history", label: "Change history", hint: "Who changed which rule, and when", icon: "history", on: inlineKind === "history", go: () => {
        if (workspaceBusy.current || (onLocalPage && workspaceDirty.current && !window.confirm("Discard your unsaved fare changes before opening the history?")) || !leaveRules()) return;
        setSheet({ kind: "history" });
      } },
    ] },
  ];
  // The Vehicle list shows the active vehicle categories. Each is priced as one rate class (Sedan, SUV 6+1, SUV 7+1, Innova,
  // Innova Crysta) worked out exactly as the server does; SUV 7+1 and Innova use the SUV 6+1 rates until given their own.
  // Categories are offered per brand ("Remove" on a brand's Vehicle categories only takes it off that brand), so a brand's fare table lists
  // the categories that brand offers and has switched on; the common view lists those any brand offers.
  const scopeBrands = fareScope.brand === "common" ? ALL_BRAND_KEYS : [fareScope.brand];
  const activeCats = categories.filter((c) => c.status === "Active" && scopeBrands.some((b) => categoryOffersBrand(c, b) && categoryStatusForBrand(c, b) === "Active")).sort((a, b) => (a.displayOrder || 99) - (b.displayOrder || 99));
  // Auto and Bike are local only: they get rows on Pickup & Drop / Hourly Rental and no column in any other fare table.
  const carCats = activeCats.filter((c) => !localOnlyClassOf(c.name));
  const vehicleChoices: { key: string; label: string; cls: TariffClass; shared: boolean; cng: boolean }[] = carCats.length
    ? carCats.map((c) => ({ key: c.id, label: categoryTitle(c), cls: tariffClassOfCategory(c), cng: c.cngEnabled === true, shared: carCats.filter((o) => tariffClassOfCategory(o) === tariffClassOfCategory(c)).length > 1 }))
    : TARIFF_CLASSES.map((cls) => ({ key: cls, label: CLASS_LABEL[cls], cls, shared: false, cng: false }));
  // Every active vehicle category (from Firestore, in display order) is one column in every fare table. Prices are saved per
  // rate class, so when several categories are priced as the same class (Hatchback → Sedan rates), one of them edits the rates
  // (the category named like the class, else the first) and the others show those rates read-only, marked "Sedan rates".
  const vehicleCards = vehicleChoices.reduce<{ cls: TariffClass; name: string; categoryId: string; cng: boolean }[]>((cards, v) => {
    const card = cards.find((c) => c.cls === v.cls);
    if (card) card.cng = card.cng || v.cng;
    else cards.push({ cls: v.cls, name: v.label, categoryId: v.key, cng: v.cng });
    return cards;
  }, []);
  for (const card of vehicleCards) {
    const named = vehicleChoices.find((v) => v.cls === card.cls && v.label.trim().toLowerCase() === CLASS_LABEL[card.cls].toLowerCase());
    if (named) { card.name = named.label; card.categoryId = named.key; }
  }
  const vehicles: VehicleCol[] = vehicleChoices.map((v) => {
    const owner = vehicleCards.find((c) => c.cls === v.cls)!;
    return { id: v.key, name: v.label, cls: v.cls, owner: owner.categoryId === v.key, ownerName: owner.name, cng: v.cng };
  });

  // One row per rate class on the local page: the categories priced with it are named under its name. Rows carry the
  // names saved in Vehicle categories and follow their Display order, cars and Auto / Bike alike.
  const carVehicles = vehicleCards.map((card) => {
    const category = activeCats.find((c) => c.id === card.categoryId);
    const others = vehicleChoices.filter((v) => v.cls === card.cls && v.label !== card.name).map((v) => v.label);
    const seats = Number(category?.seatingCapacity) || 0;
    return { categoryId: card.categoryId, cls: card.cls, name: card.name, subtitle: others.length ? `Also ${others.join(", ")}` : category?.description?.trim() || (seats ? `${seats} seats` : "") };
  });
  const localOnlyVehicles = (["auto", "bike"] as const).flatMap((cls) => {
    const [first, ...rest] = activeCats.filter((c) => localOnlyClassOf(c.name) === cls);
    return first ? [{ categoryId: first.id, cls, name: first.name, subtitle: rest.length ? `Also ${rest.map((c) => c.name).join(", ")}` : first.description?.trim() || "Local only" }] : [];
  });
  const orderOf = (id: string) => activeCats.findIndex((c) => c.id === id);
  const localVehicles = [...carVehicles, ...localOnlyVehicles].sort((a, b) => orderOf(a.categoryId) - orderOf(b.categoryId)).map(({ cls, name, subtitle }) => ({ cls, name, subtitle }));

  const shortName = (name: string) => name.split(" · ").pop()!;
  const classNames = Object.fromEntries([...vehicleCards, ...localOnlyVehicles].map((card) => [card.cls, card.name]));
  const matrixCards = vehicleCards.map((card) => ({ cls: card.cls, name: card.name, categoryId: activeCats.length ? card.categoryId : undefined, cng: card.cng }));

  // The platform fee and payment options are not set per brand or service, so the brand / service picker is not shown for them.
  // Extra charges has no Brand / Service bar: the two settings that depend on the brand have their own buttons inside.
  const showScope = !(extrasOpen && tab === "Brand & service fares" && !inlineKind) && inlineKind !== "history" && !(tab === "Cab types" && cabSection === "Vehicle categories" && !inlineKind) && !((tab === "Platform fee" || tab === "Payment options" || tab === "Rules & penalties" || tab === "Driver priority" || tab === "Driver verification" || tab === "Rules & Limits") && !inlineKind);
  const pickBrand = (value: string) => {
    const b = BRANDS.find((x) => x.id === value);
    if (!b) return changeScope({ brand: "common", service: WORKSPACE_SERVICES.includes(fareScope.service) ? fareScope.service : WORKSPACE_SERVICES[0] });
    const supported = BRAND_SUPPORTED_SERVICES[b.id];
    changeScope({ brand: b.id, service: supported.includes(fareScope.service) ? fareScope.service : supported[0] });
  };
  const brandChips = (
    <div className="xc-services" role="radiogroup" aria-label="Brand">
      <span className="xc-label">Brand</span>
      <div className="xc-brands">
        {[...BRANDS.map((b) => ({ id: b.id as string, name: b.name as string })), { id: "common", name: "All brands (shared)" }].map((b) => (
          <button key={b.id} type="button" role="radio" aria-checked={fareScope.brand === b.id} className={`xc-brand ${fareScope.brand === b.id ? "is-on" : ""}`} onClick={() => pickBrand(b.id)}>
            {/* Each brand carries its own logo; "All brands" carries all of them, overlapped. */}
            <span className={`xc-brand__marks ${b.id === "common" ? "is-all" : ""}`} aria-hidden="true">
              {(b.id === "common" ? BRANDS.map((x) => x.id as string) : [b.id]).map((id) => <span key={id} className="xc-brand__mark"><BrandLogo brand={id} size={19} /></span>)}
            </span>
            {displayName(b.name)}
          </button>
        ))}
      </div>
    </div>
  );
  // Where a setting applies (brand, service, fuel, vehicle) is chosen in the side menu; the page itself only repeats the rule in one line.
  const scopeFields = showScope ? (
    <>
      <div className="fs-path">
      <ScopeSelect label="Brand" icon="building-2" value={fareScope.brand}
        options={[
          ...BRANDS.map((b) => ({ value: b.id as string, label: b.name, hint: "Settings for this brand only", icon: "car" as IconName, brand: b.id as string })),
          { value: "common", label: "All brands (shared)", hint: "Shared by every brand", icon: "globe" },
        ]}
        onChange={pickBrand} />
      <span className="fs-scope__arrow" aria-hidden="true"><Icon name="chevron-right" /></span>
      <ScopeSelect label="Service" icon="route" value={pickupDrop ? PICKUP_DROP : fareScope.service}
        options={availableServices.flatMap((service) => (service === "Local Rental" ? [PICKUP_DROP, service] : [service]))
          .map((service) => ({ value: service, label: serviceLabel(service), ...SERVICE_LOOK[service] }))}
        onChange={selectService} />
      </div>
      {tab ==="Brand & service fares" && !pickupDrop && fuelApplies && (
        // Only two fuels, so both are shown and one click switches.
        <div className="fs-fuel">
          <span className="fs-fuel__label" aria-hidden="true">Fuel</span>
          <div className="fs-fuel__seg" role="radiogroup" aria-label="Fuel" data-fuel={fareFuel}>
            {([["petrol", "Diesel / Petrol"], ["cng", "CNG"]] as const).map(([value, text]) => (
              <button key={value} type="button" role="radio" aria-checked={fareFuel === value} className={`fs-fuel__opt fs-fuel__opt--${value} ${fareFuel === value ? "is-on" : ""}`} onClick={() => changeFuel(value)}>
                <FuelGlyph kind={value} /><span>{text}</span>
              </button>
            ))}
          </div>
        </div>
      )}
    </>
  ) : null;
  // Booking rules: the section links share the Brand / Service box.
  const rulesJump = !inlineKind && isRuleTab && !(tab === "Cab types" && cabSection === "Vehicle categories") ? (
    <nav className="fm-jump" aria-label="Sections on this page">
      <div className="fm-seg" role="group" aria-label="Jump to">
        <button type="button" onClick={() => jump("rules-services")}><Icon name="briefcase" size={13} /> Services on / off</button>
        <button type="button" onClick={() => jump("rules-places")}><Icon name="map-pin" size={13} /> Places &amp; cabs</button>
        <button type="button" onClick={() => jump("rules-prices")}><Icon name="indian-rupee" size={13} /> Price changes</button>
        <button type="button" onClick={() => jump("rules-dates")}><Icon name="calendar-clock" size={13} /> Date-based rules <span className="fm-count">{special.length}</span></button>
      </div>
      <InfoTip title="How these rules combine" how={
        <ol className="fm-how-list">
          <li><b>A rule saved for this brand and service</b> beats one shared by all brands.</li>
          <li><b>The most specific place wins:</b> an area beats its city, a city beats its state, a state beats everywhere.</li>
          <li>Then a rule for this <b>service</b> beats an all-services rule, a rule naming <b>packages</b> beats an all-packages rule, and the <b>higher priority</b> wins.</li>
          <li>A rule with <b>dates</b> only runs while its dates are on. Afterwards the places table applies again.</li>
        </ol>
      } />
    </nav>
  ) : null;
  const renderNavGroup = (g: { title: string; items: NavItem[] }) => (
    <div className="fs-nav__group" role="group" aria-label={g.title} key={g.title}>
      {g.items.map((it) => (
        <button key={it.key} type="button" className={`fs-nav__item ${it.extra ? "fs-nav__item--extra" : ""} ${it.on ? "is-on" : ""}`} aria-current={it.on ? "page" : undefined} onClick={it.go} disabled={!!it.disabledReason} title={it.disabledReason ?? it.hint}>
          <Icon name={it.icon} />
          <span>{it.label}</span>
          {it.opens ? <Icon name="chevron-right" /> : null}
        </button>
      ))}
    </div>
  );
  // Top menu: one row of equal tiles, grouped by thin dividers (brand & service pages, shared pages, vehicles and history).
  // The Brand / Service choice is a strip under the row, shown only for the pages that follow it.
  const [scopedGroup, commonGroup, vehicleGroup, historyGroup] = navGroups;

  return (
    <div className="ds-page-body fare-reference u27-settings-page u11-settings-page">
      <Toast toast={toast} />
      {loadError && <div className="ds-error mb-4" role="alert"><Icon name="circle-alert" />Saved settings could not be loaded: {loadError}. Check your pricing access and reload.</div>}
      <PageHeader title="Service & Fare Settings" />

      <div className="fs-shell">
        <div className="fs-top">
          <nav className="fs-tiles" aria-label="Fare settings sections">
            {renderNavGroup(scopedGroup)}
            <span className="fs-tiles__divider" aria-hidden="true" />
            {renderNavGroup(commonGroup)}
            <span className="fs-tiles__divider" aria-hidden="true" />
            {renderNavGroup(vehicleGroup)}
            {renderNavGroup(historyGroup)}
          </nav>
          {scopeFields && <div className="fs-scopebar fs-nav__scope" role="group" aria-label="Applies to">{scopeFields}{rulesJump}</div>}
        </div>
        <div className="fs-main">
      {!inlineKind && <>
      {tab === "Brand & service fares" && extrasOpen && <ExtraChargesPage status={extraStatus}>{{
        night: <NightAllowanceCard names={classNames} onStatus={noteExtra("night")} />,
        strike: <DisplayMarkupCard brandPicker={brandChips} scope={fareScope} names={classNames} onStatus={noteExtra("strike")} />,
        other: <section className="xc-card" aria-label="Trip add-ons">
          {/* Brand and Service share one line at the top of the card. */}
          <div className="xc-scoperow">
            {brandChips}
            <ServicePick services={availableServices} value={fareScope.service} onPick={extrasService} />
          </div>
          {/* Short vehicle names ("Sedan", not "Dzire Or Similar · Sedan") keep the table on one screen. */}
          <FareMatrix part="extras" scope={fareScope} vehicles={vehicles.map((v) => ({ ...v, name: shortName(v.name), ownerName: shortName(v.ownerName) }))} cards={matrixCards.map((c) => ({ ...c, name: shortName(c.name) }))}
            onDirtyChange={dirty => { workspaceDirty.current = dirty; }} onBusyChange={busy => { workspaceBusy.current = busy; }} />
        </section>,
      }}</ExtraChargesPage>}
      {tab === "Brand & service fares" && !extrasOpen && <div className="space-y-4">
        {onLocalPage ? (
          // Hourly Rental and Pickup & Drop: district fares with zone and area overrides (components/localFares).
          <LocalPricingManager brand={fareScope.brand} mode={pickupDrop ? "pickup_drop" : "hourly_rental"} vehicles={localVehicles}
            onDirtyChange={localHandlers.dirty} onBusyChange={localHandlers.busy} />
        ) : <>
          {/* One table for every service: rates down the side, vehicles across the top. */}
          <FareMatrix part="fares" scope={fareScope} fuel={fuelApplies ? fareFuel : "petrol"}
            vehicles={vehicles} cards={matrixCards}
            onDirtyChange={dirty => { workspaceDirty.current = dirty; }} onBusyChange={busy => { workspaceBusy.current = busy; }} />
          {/* Charges on top of these rates are on the Extra charges page (the tile beside Fares). */}
          {fareScope.service === "Round Trip" ? <TimeBasedRoundTripCard vehicles={vehicles} fuel={fareFuel} /> : null}
        </>}
      </div>}
      {tab === "Platform fee" && <PlatformFeeCard />}
      {tab === "Payment options" && <PaymentOptionsCard />}
      {tab === "Rules & penalties" && <><BookingRulesCard /><FuelRuleCard /><UnallocationReasonsCard /></>}
      {tab === "Driver priority" && <><PriorityDispatchSettings /><DispatchRulesCard part="release" /></>}
      {tab === "Driver verification" && <DriverSelfieSettings />}
      {tab === "Rules & Limits" && canSeeRules && <PartnerRules embedded onDirtyChange={dirty => { workspaceDirty.current = dirty; }}
        onNavigate={(page, next) => { if (page === "pricing" && next) changeTab(next as Tab); else onNavigate(page); }} />}
      {tab === "GST calculation" && <div>
        <FareGstSettings key={fareScope.brand + ":" + fareScope.service} scope={fareScope} onDirtyChange={value => { gstDirty.current = value; }} onBusyChange={value => { gstBusy.current = value; }}
          onCompanySettings={() => onNavigate("settings")} />
      </div>}
      {isRuleTab && (
        tab === "Cab types" && cabSection === "Vehicle categories" ? (
          <section className="u27-settings-surface" id="fare-settings-panel">
            <VehicleCategoriesPage embedded />
          </section>
        ) : (
          // Booking rules on one page, no side drawer: places and cabs, price changes, then date-based rules. Everything is edited in place.
          <div id="fare-settings-panel" className="fm-rules-page">
            <div className="space-y-4">
              <Services embedded />
              <BookingRulesGrid rules={scopedRules} isOwn={ownsRule} fareScope={fareScope} vehicles={vehicles}
                canEdit={canEdit} loaded={loaded} loadError={loadError} stateName={stateName}
                stateOptions={stateOptions} citiesOf={citiesOf} onToast={show} />
              {/* The all-brands percentage sits right above the place-by-place price changes. */}
              <FareAdjustmentCard names={classNames} />
              <PriceChangeRules rules={rules.filter((r) => r.kind === "pricing" && (!r.brand || r.brand === scopeBrand))} fareScope={fareScope}
                canEdit={canEdit} loaded={loaded} loadError={loadError} stateName={stateName}
                stateOptions={stateOptions} citiesOf={citiesOf} onToast={show} />
              <DateRules rules={special} allRules={scopedRules.filter((r) => r.status !== "Removed")} isOwn={ownsRule} fareScope={fareScope} vehicles={vehicles}
                canEdit={canEdit} loaded={loaded} loadError={loadError} stateName={stateName}
                stateOptions={stateOptions} citiesOf={citiesOf} onToast={show} />
            </div>
          </div>
        )
      )}
      </>}
      {sheet?.kind === "older" && (pickupDrop
        ? <LocalFares only="Pickup & Drop" initialTab="Pickup & Drop" initialCity={sel.city} onToast={show} vehicles={vehicles} />
        : <FareMatrix part="fares" scope={fareScope} fuel="petrol" vehicles={vehicles} cards={matrixCards} onDirtyChange={localHandlers.olderDirty} onBusyChange={localHandlers.olderBusy} />)}
      {sheet?.kind === "fixed" && <FixedRouteFares key={fareScope.brand + ":" + fareScope.service} scope={fareScope} onToast={show} />}
      {sheet?.kind === "history" && (
        <InlineModals value={true}>
          <HistorySheet rules={rules.filter(inFareScope)} onClose={() => setSheet(null)} />
        </InlineModals>
      )}

        </div>
      </div>

    </div>
  );
}

function HistorySheet({ rules, onClose }: { rules: ServiceRule[]; onClose: () => void }) {
  const rows = rules.flatMap((r) => (r.history ?? []).map((h) => ({ ...h, rule: r }))).sort((a, b) => (b.at?.toMillis?.() ?? 0) - (a.at?.toMillis?.() ?? 0));
  const [open, setOpen] = useState<(typeof rows)[number] | null>(null);
  return (
    <Modal title="Change history" onClose={onClose} wide footNote="Read-only change history">
      {rows.length === 0 ? <EmptyState /> : (
        <DataTable label="Change history" minWidth={820} hideTools hasActions>
          <thead><tr><th>DATE / TIME · IST</th><th>CHANGE / RECORD</th><th>REASON</th><th>STAFF / ID</th><th className="ds-actions">DETAILS</th></tr></thead>
          <tbody>{rows.map((r, i) => <tr key={i}><td>{refDateTime(r.at?.toDate?.() ?? null)}</td><td><strong>{r.action}</strong><small>{displayName(r.rule.name)} · {r.location || [r.rule.scope.area, r.rule.scope.city].filter(Boolean).join(", ") || "All locations"}</small></td><td>{r.reason}</td><td>{displayName(r.byName)}{r.byUid && <small>{r.byUid.slice(0, 8)}</small>}</td><td className="ds-actions"><div><Button size="sm" onClick={() => setOpen(r)}>View change</Button></div></td></tr>)}</tbody>
        </DataTable>
      )}
      {open && <Modal title="View change" onClose={() => setOpen(null)}><dl className="ds-facts" data-cols={1}><div><dt>Before</dt><dd>{open.before || "—"}</dd></div><div><dt>After</dt><dd>{open.after || "—"}</dd></div><div><dt>Reason</dt><dd>{open.reason}</dd></div></dl></Modal>}
    </Modal>
  );
}
