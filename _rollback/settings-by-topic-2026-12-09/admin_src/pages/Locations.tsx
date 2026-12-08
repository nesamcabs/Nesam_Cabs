import SearchSelect from "../components/ui/SearchSelect";
import { serviceLabel, byServiceOrder } from "../domain/serviceNames";
import { useState, useEffect, useMemo } from "react";
import { MasterLocation, LocationType, TravelService, TourPackage } from "../types";
import { subscribeLocations, subscribeServices, subscribeTourPackages } from "../services/adminFirestoreService";
import {
  LOCATION_TYPES,
  LocationActionError,
  deleteLocation,
  findLocationReferences,
  saveLocation,
  seedBuiltInCities,
  setLocationStatus,
  validateLocation,
  type LocationField,
  type LocationForm,
  type LocationReferences,
} from "../services/locationService";
import { auth } from "../services/firebase";
import { ErrorBanner, Modal, Toast, useToast } from "../components/Feedback";
import { displayName } from "../utils/displayFormat";
import InfoTip from "../components/ui/InfoTip";
import "../styles/locationsPage.css";

const STATES_LIST = [
  "Tamil Nadu",
  "Puducherry",
  "Karnataka",
  "Kerala",
  "Andhra Pradesh",
  "Telangana",
  "Maharashtra",
  "Goa",
  "Other",
];

type FormTab = "basic" | "geo" | "services";
const TAB_FIELDS: Record<FormTab, LocationField[]> = {
  basic: ["name", "code", "type", "parentLocationId"],
  geo: ["state", "city", "pincode", "lat", "lng"],
  services: ["usage", "displayOrder"],
};
const actionError = (e: unknown) => (e instanceof LocationActionError ? e.message : "Something went wrong. Please try again.");

const emptyForm = (serviceIds: string[], displayOrder: number): LocationForm => ({
  name: "",
  code: "",
  type: "City",
  state: "Tamil Nadu",
  district: "",
  city: "",
  area: "",
  pincode: "",
  address: "",
  parentLocationId: "",
  lat: "",
  lng: "",
  placeId: "",
  pickupEnabled: true,
  dropEnabled: true,
  onlineBookingEnabled: true,
  adminBookingEnabled: true,
  serviceIds,
  status: "Active",
  displayOrder,
});

export default function Locations() {
  const [locations, setLocations] = useState<MasterLocation[]>([]);
  const [services, setServices] = useState<TravelService[]>([]);
  const [packages, setPackages] = useState<TourPackage[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [retryKey, setRetryKey] = useState(0);

  // Filters & Controls
  const [search, setSearch] = useState("");
  const [typeFilter, setTypeFilter] = useState<string>("All");
  const [stateFilter, setStateFilter] = useState<string>("All");
  const [statusFilter, setStatusFilter] = useState<string>("All");
  const [sortBy, setSortBy] = useState<"name" | "city" | "type" | "displayOrder">("displayOrder");

  // Modal Form State
  const [showModal, setShowModal] = useState(false);
  const [editingLocation, setEditingLocation] = useState<MasterLocation | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<LocationField, string>>>({});
  const [activeTab, setActiveTab] = useState<FormTab>("basic");
  const [formData, setFormData] = useState<LocationForm>(emptyForm([], 1));

  // Delete dialog
  const [deletingLocation, setDeletingLocation] = useState<MasterLocation | null>(null);
  const [deleteRefs, setDeleteRefs] = useState<LocationReferences | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [statusBusyId, setStatusBusyId] = useState<string | null>(null);
  const { toast, show: showToast } = useToast();
  const [seeding, setSeeding] = useState(false);
  const handleSeedCities = async () => {
    if (seeding) return;
    setSeeding(true);
    try {
      const n = await seedBuiltInCities(locations, auth.currentUser?.uid || "");
      showToast(n ? `${n} cities added and saved to Firebase.` : "All built-in cities are already in Locations.");
    } catch (err) {
      showToast(actionError(err), "error");
    } finally {
      setSeeding(false);
    }
  };

  useEffect(() => {
    setLoading(true);
    setLoadError(null);
    const fail = (m: string) => {
      setLoadError(m);
      setLoading(false);
    };
    const unsubs = [
      subscribeLocations((data) => {
        setLocations(data);
        setLoading(false);
      }, fail),
      subscribeServices(setServices, fail),
      subscribeTourPackages(setPackages, fail),
    ];
    return () => unsubs.forEach((u) => u());
  }, [retryKey]);

  const stats = useMemo(() => {
    const total = locations.length;
    const active = locations.filter((l) => l.status === "Active").length;
    const cities = new Set(locations.map((l) => (l.city || "").trim().toLowerCase()).filter(Boolean)).size;
    const transportHubs = locations.filter((l) => ["Airport", "Railway Station", "Bus Stand"].includes(l.type)).length;
    return { total, active, cities, transportHubs };
  }, [locations]);

  const filteredLocations = useMemo(() => {
    const q = search.trim().toLowerCase();
    return locations
      .filter((loc) => {
        const matchSearch =
          !q ||
          [loc.name, loc.code, loc.city, loc.district, loc.state, loc.area, loc.pincode].some((v) => (v || "").toLowerCase().includes(q));
        const matchType = typeFilter === "All" || loc.type === typeFilter;
        const matchState = stateFilter === "All" || loc.state === stateFilter;
        const matchStatus = statusFilter === "All" || loc.status === statusFilter;
        return matchSearch && matchType && matchState && matchStatus;
      })
      .sort((a, b) => {
        if (sortBy === "name") return (a.name || "").localeCompare(b.name || "");
        if (sortBy === "city") return (a.city || "").localeCompare(b.city || "");
        if (sortBy === "type") return (a.type || "").localeCompare(b.type || "");
        return (a.displayOrder || 99) - (b.displayOrder || 99);
      });
  }, [locations, search, typeFilter, stateFilter, statusFilter, sortBy]);

  const tabHasError = (tab: FormTab) => TAB_FIELDS[tab].some((f) => fieldErrors[f]);
  const errNode = (f: LocationField) => (fieldErrors[f] ? <p className="text-[10px] text-red-600 mt-1">{fieldErrors[f]}</p> : null);

  const openForm = (loc: MasterLocation | null) => {
    setEditingLocation(loc);
    setFormData(
      loc
        ? {
            name: loc.name || "",
            code: loc.code || "",
            type: loc.type || "City",
            state: loc.state || "",
            district: loc.district || "",
            city: loc.city || "",
            area: loc.area || "",
            pincode: loc.pincode || "",
            address: loc.address || "",
            parentLocationId: loc.parentLocationId || "",
            lat: typeof loc.lat === "number" ? String(loc.lat) : "",
            lng: typeof loc.lng === "number" ? String(loc.lng) : "",
            placeId: loc.placeId || "",
            pickupEnabled: loc.pickupEnabled !== false,
            dropEnabled: loc.dropEnabled !== false,
            onlineBookingEnabled: loc.onlineBookingEnabled !== false,
            adminBookingEnabled: loc.adminBookingEnabled !== false,
            serviceIds: loc.serviceIds || [],
            status: loc.status || "Active",
            displayOrder: loc.displayOrder || 1,
          }
        : emptyForm(
            services.filter((s) => s.status === "Active").map((s) => s.id),
            locations.reduce((m, l) => Math.max(m, l.displayOrder || 0), 0) + 1,
          ),
    );
    setFormError(null);
    setFieldErrors({});
    setActiveTab("basic");
    setShowModal(true);
  };
  const handleOpenCreate = () => openForm(null);
  const handleOpenEdit = (loc: MasterLocation) => openForm(loc);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;
    setFormError(null);
    const errors = validateLocation(formData, locations, editingLocation?.id ?? null);
    setFieldErrors(errors);
    const keys = Object.keys(errors) as LocationField[];
    if (keys.length) {
      setFormError(`Please fix: ${keys.map((k) => errors[k]).join(" ")}`);
      const tab = (Object.keys(TAB_FIELDS) as FormTab[]).find((t) => TAB_FIELDS[t].includes(keys[0]));
      if (tab) setActiveTab(tab);
      return;
    }
    setIsSubmitting(true);
    try {
      const { renamed } = await saveLocation(formData, editingLocation, locations, auth.currentUser?.uid || "");
      setShowModal(false);
      showToast(
        editingLocation
          ? `Location "${formData.name.trim()}" updated${renamed ? ` (${renamed} linked record${renamed === 1 ? "" : "s"} renamed)` : ""}.`
          : `Location "${formData.name.trim()}" created.`,
      );
    } catch (err) {
      setFormError(actionError(err));
    } finally {
      setIsSubmitting(false);
    }
  };

  const changeStatus = async (loc: MasterLocation, status: "Active" | "Inactive") => {
    if (statusBusyId) return;
    setStatusBusyId(loc.id);
    try {
      await setLocationStatus(loc, status);
      showToast(`Location "${loc.name}" is now ${status}.`);
    } catch (err) {
      showToast(actionError(err), "error");
    } finally {
      setStatusBusyId(null);
    }
  };
  const handleToggleStatus = (loc: MasterLocation) => changeStatus(loc, loc.status === "Active" ? "Inactive" : "Active");

  const handlePromptDelete = async (loc: MasterLocation) => {
    setDeletingLocation(loc);
    setDeleteRefs(null);
    setDeleteError(null);
    try {
      setDeleteRefs(await findLocationReferences(loc, packages));
    } catch (err) {
      setDeleteError(actionError(err));
    }
  };

  const handleConfirmDelete = async () => {
    if (!deletingLocation || deleteBusy) return;
    setDeleteBusy(true);
    setDeleteError(null);
    try {
      await deleteLocation(deletingLocation, packages);
      showToast(`Location "${deletingLocation.name}" removed.`);
      setDeletingLocation(null);
    } catch (err) {
      setDeleteError(actionError(err));
    } finally {
      setDeleteBusy(false);
    }
  };

  const blockingRefs = deleteRefs ? deleteRefs.fareRules + deleteRefs.coupons + deleteRefs.children : 0;

  const clearFilters = () => {
    setSearch("");
    setTypeFilter("All");
    setStateFilter("All");
    setStatusFilter("All");
  };

  return (
    <div className="loc p-4 lg:p-6 max-w-[1600px] mx-auto">
      <Toast toast={toast} />
      {loadError && <ErrorBanner message={loadError} onRetry={() => setRetryKey((k) => k + 1)} />}

      <section className="loc-sheet">
        <header className="loc-head">
          <h1>Locations<InfoTip title="Locations" how={<>Manage master cities, airports, railway stations, bus stands, and pickup points across Tamil Nadu & beyond.</>} /></h1>
          <div className="loc-head__acts">
            <button type="button" onClick={handleSeedCities} disabled={seeding} className="loc-btn">
              {seeding ? "Adding cities…" : "Add built-in cities"}
            </button>
            <button type="button" onClick={handleOpenCreate} className="loc-btn loc-btn--red">
              <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" aria-hidden="true">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
              </svg>
              Add location
            </button>
          </div>
        </header>

        {loading ? (
          <div className="loc-state">
            <div className="w-7 h-7 border-2 border-brand border-t-transparent rounded-full animate-spin mx-auto mb-3"></div>
            <p>Loading Master locations from Firestore…</p>
          </div>
        ) : locations.length === 0 ? (
          <div className="loc-state">
            <h2>No locations found.</h2>
            <p>Add the cities, airports, stations and pickup points your services operate from.</p>
          </div>
        ) : (
          <>
            <div className="loc-status">
              <div className="loc-status__pills">
                {([["All", "All", stats.total], ["Active", "Active", stats.active], ["Inactive", "Inactive", stats.total - stats.active]] as const).map(([value, label, count]) => (
                  <button key={value} type="button" className="loc-pill" aria-pressed={statusFilter === value} onClick={() => setStatusFilter(value)}>
                    <span>{label}</span>
                    <em>{count}</em>
                  </button>
                ))}
              </div>
              <dl className="loc-figures">
                <div><dt>Cities & towns</dt><dd>{stats.cities}</dd></div>
                <div><dt>Transport hubs</dt><dd>{stats.transportHubs}</dd></div>
              </dl>
            </div>

            <div className="loc-filters">
              <div className="loc-search">
                <svg fill="none" viewBox="0 0 24 24" stroke="currentColor" aria-hidden="true">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
                </svg>
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search locations by name, code, city, district, pincode…"
                />
              </div>
              <select value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)}>
                <option value="All">All types</option>
                {LOCATION_TYPES.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
              <SearchSelect value={stateFilter} onChange={(e) => setStateFilter(e.target.value)}>
                <option value="All">All states</option>
                {STATES_LIST.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </SearchSelect>
              <select value={sortBy} onChange={(e) => setSortBy(e.target.value as any)}>
                <option value="displayOrder">Sort: Order</option>
                <option value="name">Sort: Name</option>
                <option value="city">Sort: City</option>
                <option value="type">Sort: Type</option>
              </select>
            </div>

            {filteredLocations.length === 0 ? (
              <div className="loc-state">
                <p>No locations match your current search or filters.</p>
                <button type="button" onClick={clearFilters} className="loc-link">
                  Clear all filters
                </button>
              </div>
            ) : (
              <div className="loc-scroll">
                <table className="loc-table">
                  <thead>
                    <tr>
                      <th>Location</th>
                      <th>Type</th>
                      <th>City / state</th>
                      <th>Booking</th>
                      <th>Status</th>
                      <th>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredLocations.map((loc) => {
                      const active = loc.status === "Active";
                      const sameAsName = (loc.area || "").trim().toLowerCase() === (loc.name || "").trim().toLowerCase();
                      const extra = [
                        loc.area && !sameAsName ? displayName(loc.area) : "",
                        loc.address || "",
                        loc.pincode || "",
                        typeof loc.lat === "number" && typeof loc.lng === "number" ? `${loc.lat}, ${loc.lng}` : "",
                      ].filter(Boolean).join(" · ");
                      return (
                        <tr key={loc.id}>
                          <td className="loc-name">
                            <strong>{displayName(loc.name)}</strong>
                            {loc.code && <small>{loc.code}</small>}
                          </td>
                          <td>{loc.type}</td>
                          <td>
                            <span>
                              {displayName(loc.city)}
                              {loc.district && `, ${loc.district}`} ({loc.state})
                            </span>
                            {extra && <small>{extra}</small>}
                          </td>
                          <td>
                            <div className="loc-uses">
                              {loc.pickupEnabled && <span>Pickup</span>}
                              {loc.dropEnabled && <span>Drop</span>}
                              {loc.onlineBookingEnabled && <span>Online booking</span>}
                              {!loc.pickupEnabled && !loc.dropEnabled && !loc.onlineBookingEnabled && "—"}
                            </div>
                          </td>
                          <td>
                            <span className={active ? "loc-flag loc-flag--on" : "loc-flag"}>{loc.status}</span>
                          </td>
                          <td>
                            <div className="loc-acts">
                              <button type="button" onClick={() => handleOpenEdit(loc)}>Edit</button>
                              <button type="button" onClick={() => handleToggleStatus(loc)} disabled={statusBusyId === loc.id} className={active ? "is-pause" : "is-resume"}>
                                {active ? "Deactivate" : "Activate"}
                              </button>
                              <button type="button" onClick={() => handlePromptDelete(loc)} className="is-delete">Delete</button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}

            <div className="loc-foot">
              <span>
                Showing <strong>{filteredLocations.length}</strong> of {locations.length} location records
              </span>
            </div>
          </>
        )}
      </section>

      {/* Add / Edit Location Modal Form */}
      {showModal && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 overflow-y-auto">
          <div className="bg-white rounded-2xl max-w-2xl w-full shadow-2xl overflow-hidden border border-line max-h-[92vh] flex flex-col">
            {/* Modal Header */}
            <div className="p-4 sm:p-5 border-b border-line flex items-center justify-between bg-gray-50/50">
              <div>
                <h3 className="text-base font-bold text-ink">
                  {editingLocation ? "Edit Master location" : "Add Master location"}
                </h3>
                <p className="text-[11px] text-muted">
                  Configure reusable location data for bookings, services, and tour packages.
                </p>
              </div>
              <button
                onClick={() => setShowModal(false)}
                className="w-8 h-8 rounded-full hover:bg-gray-200 flex items-center justify-center text-gray-500 transition-colors"
              >
                ✕
              </button>
            </div>

            {/* Modal Form Tabs */}
            <div className="flex border-b border-line bg-white px-5 pt-2 gap-4 text-xs font-semibold">
              <button
                type="button"
                onClick={() => setActiveTab("basic")}
                className={`pb-2.5 border-b-2 transition-all ${
                  activeTab === "basic"
                    ? "border-brand text-brand"
                    : "border-transparent text-muted hover:text-ink"
                }`}
              >
                1. Basic info & type
                {tabHasError("basic") && <span className="ml-1 inline-block w-1.5 h-1.5 rounded-full bg-red-600 align-middle" aria-label="has errors" />}
              </button>
              <button
                type="button"
                onClick={() => setActiveTab("geo")}
                className={`pb-2.5 border-b-2 transition-all ${
                  activeTab === "geo"
                    ? "border-brand text-brand"
                    : "border-transparent text-muted hover:text-ink"
                }`}
              >
                2. Geography & coordinates
                {tabHasError("geo") && <span className="ml-1 inline-block w-1.5 h-1.5 rounded-full bg-red-600 align-middle" aria-label="has errors" />}
              </button>
              <button
                type="button"
                onClick={() => setActiveTab("services")}
                className={`pb-2.5 border-b-2 transition-all ${
                  activeTab === "services"
                    ? "border-brand text-brand"
                    : "border-transparent text-muted hover:text-ink"
                }`}
              >
                3. Availability & services
                {tabHasError("services") && <span className="ml-1 inline-block w-1.5 h-1.5 rounded-full bg-red-600 align-middle" aria-label="has errors" />}
              </button>
            </div>

            {/* Modal Body */}
            <form onSubmit={handleSave} noValidate className="p-5 space-y-4 overflow-y-auto flex-1 text-xs">
              {formError && (
                <div className="p-3 bg-red-50 border border-red-200 text-red-700 rounded-xl text-xs flex items-center gap-2">
                  <svg className="w-4 h-4 text-red-500 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4m0 4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                  </svg>
                  {formError}
                </div>
              )}

              {/* TAB 1: BASIC INFO */}
              {activeTab === "basic" && (
                <div className="space-y-4">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="sm:col-span-2">
                      <label className="block text-[11px] font-semibold text-ink mb-1">
                        Location name *
                      </label>
                      <input
                        type="text"
                        value={formData.name}
                        onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                       
                        className="w-full p-2.5 border border-line rounded-xl text-xs focus:border-brand focus:outline-none"
                        required
                      />
                      {errNode("name")}
                    </div>

                    <div>
                      <label className="block text-[11px] font-semibold text-ink mb-1">
                        Location type *
                      </label>
                      <select
                        value={formData.type}
                        onChange={(e) => setFormData({ ...formData, type: e.target.value as LocationType })}
                        className="w-full p-2.5 border border-line rounded-xl text-xs bg-white focus:border-brand focus:outline-none"
                      >
                        {LOCATION_TYPES.map((t) => (
                          <option key={t} value={t}>
                            {t}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label className="block text-[11px] font-semibold text-ink mb-1">
                        Location code / IATA
                      </label>
                      <input
                        type="text"
                        value={formData.code}
                        onChange={(e) => setFormData({ ...formData, code: e.target.value })}
                       
                        className="w-full p-2.5 border border-line rounded-xl text-xs uppercase font-mono focus:border-brand focus:outline-none"
                      />
                      {errNode("code")}
                    </div>

                    <div className="sm:col-span-2">
                      <label className="block text-[11px] font-semibold text-ink mb-1">
                        Parent location (optional hierarchy)
                      </label>
                      <select
                        value={formData.parentLocationId}
                        onChange={(e) => setFormData({ ...formData, parentLocationId: e.target.value })}
                        className="w-full p-2.5 border border-line rounded-xl text-xs bg-white focus:border-brand focus:outline-none"
                      >
                        <option value="">No parent (top-level)</option>
                        {locations
                          .filter((l) => !editingLocation || l.id !== editingLocation.id)
                          .map((l) => (
                            <option key={l.id} value={l.id}>
                              {displayName(l.name)} ({displayName(l.city)}, {l.state})
                            </option>
                          ))}
                      </select>
                      {errNode("parentLocationId")}
                      <span className="text-[10px] text-muted mt-0.5 block">
                        Allows linking an airport or bus stand to a master parent city.
                      </span>
                    </div>
                  </div>
                </div>
              )}

              {/* TAB 2: GEOGRAPHY & COORDINATES */}
              {activeTab === "geo" && (
                <div className="space-y-4">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[11px] font-semibold text-ink mb-1">
                        State *
                      </label>
                      <select
                        value={formData.state}
                        onChange={(e) => setFormData({ ...formData, state: e.target.value })}
                        className="w-full p-2.5 border border-line rounded-xl text-xs bg-white focus:border-brand focus:outline-none"
                      >
                        {STATES_LIST.map((s) => (
                          <option key={s} value={s}>
                            {s}
                          </option>
                        ))}
                      </select>
                      {errNode("state")}
                    </div>

                    <div>
                      <label className="block text-[11px] font-semibold text-ink mb-1">
                        District / region
                      </label>
                      <input
                        type="text"
                        value={formData.district}
                        onChange={(e) => setFormData({ ...formData, district: e.target.value })}
                       
                        className="w-full p-2.5 border border-line rounded-xl text-xs focus:border-brand focus:outline-none"
                      />
                    </div>

                    <div>
                      <label className="block text-[11px] font-semibold text-ink mb-1">
                        City / town *
                      </label>
                      <input
                        type="text"
                        value={formData.city}
                        onChange={(e) => setFormData({ ...formData, city: e.target.value })}
                       
                        className="w-full p-2.5 border border-line rounded-xl text-xs focus:border-brand focus:outline-none"
                        required
                      />
                      {errNode("city")}
                    </div>

                    <div>
                      <label className="block text-[11px] font-semibold text-ink mb-1">
                        Area / locality
                      </label>
                      <input
                        type="text"
                        value={formData.area}
                        onChange={(e) => setFormData({ ...formData, area: e.target.value })}
                       
                        className="w-full p-2.5 border border-line rounded-xl text-xs focus:border-brand focus:outline-none"
                      />
                    </div>

                    <div>
                      <label className="block text-[11px] font-semibold text-ink mb-1">
                        Pincode
                      </label>
                      <input
                        type="text"
                        value={formData.pincode}
                        onChange={(e) => setFormData({ ...formData, pincode: e.target.value })}
                       
                        className="w-full p-2.5 border border-line rounded-xl text-xs font-mono focus:border-brand focus:outline-none"
                      />
                      {errNode("pincode")}
                    </div>

                    <div className="sm:col-span-2">
                      <label className="block text-[11px] font-semibold text-ink mb-1">
                        Full address description
                      </label>
                      <textarea
                        rows={2}
                        value={formData.address}
                        onChange={(e) => setFormData({ ...formData, address: e.target.value })}
                        placeholder="Full street address, landmark description..."
                        className="w-full p-2.5 border border-line rounded-xl text-xs focus:border-brand focus:outline-none"
                      />
                    </div>

                    {/* Coordinates */}
                    <div>
                      <label className="block text-[11px] font-semibold text-ink mb-1">
                        Latitude (-90 to +90)
                      </label>
                      <input
                        type="text"
                        value={formData.lat}
                        onChange={(e) => setFormData({ ...formData, lat: e.target.value })}
                       
                        className="w-full p-2.5 border border-line rounded-xl text-xs font-mono focus:border-brand focus:outline-none"
                      />
                      {errNode("lat")}
                    </div>

                    <div>
                      <label className="block text-[11px] font-semibold text-ink mb-1">
                        Longitude (-180 to +180)
                      </label>
                      <input
                        type="text"
                        value={formData.lng}
                        onChange={(e) => setFormData({ ...formData, lng: e.target.value })}
                       
                        className="w-full p-2.5 border border-line rounded-xl text-xs font-mono focus:border-brand focus:outline-none"
                      />
                      {errNode("lng")}
                    </div>
                  </div>
                </div>
              )}

              {/* TAB 3: AVAILABILITY & SERVICES */}
              {activeTab === "services" && (
                <div className="space-y-4">
                  <div className="p-3 bg-gray-50 border border-line rounded-xl space-y-2">
                    <div className="text-[11px] font-bold text-ink">Booking availability config</div>
                    {errNode("usage")}
                  <div className="grid grid-cols-2 gap-2 text-xs">
                      <label className="flex items-center gap-2 cursor-pointer p-2 bg-white rounded-lg border border-line">
                        <input
                          type="checkbox"
                          checked={formData.pickupEnabled}
                          onChange={(e) => setFormData({ ...formData, pickupEnabled: e.target.checked })}
                          className="accent-brand"
                        />
                        <span className="text-ink font-medium">Pickup allowed</span>
                      </label>

                      <label className="flex items-center gap-2 cursor-pointer p-2 bg-white rounded-lg border border-line">
                        <input
                          type="checkbox"
                          checked={formData.dropEnabled}
                          onChange={(e) => setFormData({ ...formData, dropEnabled: e.target.checked })}
                          className="accent-brand"
                        />
                        <span className="text-ink font-medium">Drop allowed</span>
                      </label>

                      <label className="flex items-center gap-2 cursor-pointer p-2 bg-white rounded-lg border border-line">
                        <input
                          type="checkbox"
                          checked={formData.onlineBookingEnabled}
                          onChange={(e) => setFormData({ ...formData, onlineBookingEnabled: e.target.checked })}
                          className="accent-brand"
                        />
                        <span className="text-ink font-medium">Online customer booking</span>
                      </label>

                      <label className="flex items-center gap-2 cursor-pointer p-2 bg-white rounded-lg border border-line">
                        <input
                          type="checkbox"
                          checked={formData.adminBookingEnabled}
                          onChange={(e) => setFormData({ ...formData, adminBookingEnabled: e.target.checked })}
                          className="accent-brand"
                        />
                        <span className="text-ink font-medium">Admin booking only</span>
                      </label>
                    </div>
                  </div>

                  {/* Status & Display Order */}
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[11px] font-semibold text-ink mb-1">
                        Master status
                      </label>
                      <select
                        value={formData.status}
                        onChange={(e) => setFormData({ ...formData, status: e.target.value as any })}
                        className="w-full p-2.5 border border-line rounded-xl text-xs bg-white focus:border-brand focus:outline-none"
                      >
                        <option value="Active">Active</option>
                        <option value="Inactive">Inactive</option>
                      </select>
                    </div>

                    <div>
                      <label className="block text-[11px] font-semibold text-ink mb-1">
                        Display order sequence
                      </label>
                      <input
                        type="number"
                        value={formData.displayOrder}
                        onChange={(e) => setFormData({ ...formData, displayOrder: parseInt(e.target.value) || 1 })}
                        className="w-full p-2.5 border border-line rounded-xl text-xs focus:border-brand focus:outline-none"
                      />
                      {errNode("displayOrder")}
                    </div>
                  </div>

                  {/* Associated Services */}
                  <div>
                    <label className="block text-[11px] font-semibold text-ink mb-1">
                      Associated travel services
                    </label>
                    <div className="border border-line rounded-xl p-3 bg-white space-y-1.5 max-h-36 overflow-y-auto">
                      {services.length === 0 ? (
                        <div className="text-[11px] text-muted">No travel services configured yet.</div>
                      ) : (
                        [...services].sort((a, b) => byServiceOrder(a.name, b.name)).map((srv) => (
                          <label key={srv.id} className="flex items-center gap-2 cursor-pointer text-xs">
                            <input
                              type="checkbox"
                              checked={formData.serviceIds.includes(srv.id)}
                              onChange={(e) => {
                                const next = e.target.checked
                                  ? [...formData.serviceIds, srv.id]
                                  : formData.serviceIds.filter((id) => id !== srv.id);
                                setFormData({ ...formData, serviceIds: next });
                              }}
                              className="accent-brand"
                            />
                            <span className="text-ink font-medium">{serviceLabel(srv.name)}</span>
                            {serviceLabel(srv.serviceType) !== serviceLabel(srv.name) && <span className="text-[10px] text-muted">({serviceLabel(srv.serviceType)})</span>}
                          </label>
                        ))
                      )}
                    </div>
                  </div>
                </div>
              )}

              {/* Modal Footer */}
              <div className="pt-4 border-t border-line flex items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  {activeTab !== "basic" && (
                    <button
                      type="button"
                      onClick={() => setActiveTab(activeTab === "services" ? "geo" : "basic")}
                      className="px-3 py-2 border border-line text-ink rounded-xl font-semibold text-xs"
                    >
                      ← Back
                    </button>
                  )}
                  {activeTab !== "services" && (
                    <button
                      type="button"
                      onClick={() => setActiveTab(activeTab === "basic" ? "geo" : "services")}
                      className="px-3 py-2 bg-gray-100 text-ink rounded-xl font-semibold text-xs hover:bg-gray-200"
                    >
                      Next step →
                    </button>
                  )}
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setShowModal(false)}
                    className="px-4 py-2 border border-line text-muted rounded-xl font-semibold text-xs hover:bg-gray-50"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={isSubmitting}
                    className="px-5 py-2 text-white font-semibold rounded-xl text-xs hover:opacity-90 transition-all shadow-md flex items-center gap-1.5"
                    style={{ background: "#d6162a" }}
                  >
                    {isSubmitting && (
                      <div className="w-3 h-3 border-2 border-white border-t-transparent rounded-full animate-spin"></div>
                    )}
                    {editingLocation ? "Save changes" : "Create location"}
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}

      {deletingLocation && (
        <Modal
          title={`Delete "${deletingLocation.name}"?`}
          onClose={() => setDeletingLocation(null)}
          busy={deleteBusy}
          footer={
            <>
              <button onClick={() => setDeletingLocation(null)} disabled={deleteBusy} className="px-4 py-2 border border-line text-ink text-xs font-semibold rounded-xl disabled:opacity-50">
                Cancel
              </button>
              {deletingLocation.status === "Active" && (
                <button
                  onClick={() => {
                    void changeStatus(deletingLocation, "Inactive");
                    setDeletingLocation(null);
                  }}
                  disabled={deleteBusy}
                  className="px-4 py-2 bg-amber-600 text-white text-xs font-semibold rounded-xl hover:bg-amber-700 disabled:opacity-50"
                >
                  Deactivate instead
                </button>
              )}
              <button
                onClick={() => void handleConfirmDelete()}
                disabled={deleteBusy || !deleteRefs || blockingRefs > 0}
                className="px-4 py-2 bg-red-600 text-white text-xs font-semibold rounded-xl hover:bg-red-700 disabled:opacity-50"
              >
                {deleteBusy ? "Deleting…" : "Confirm delete"}
              </button>
            </>
          }
        >
          <div className="space-y-3 text-xs text-body">
            {!deleteRefs && !deleteError && <p>Checking where this location is used…</p>}
            {deleteRefs && blockingRefs > 0 && (
              <div className="p-3 bg-amber-50 border border-amber-200 text-amber-900 rounded-xl">
                Used by {deleteRefs.fareRules} fare rule(s), {deleteRefs.coupons} coupon(s) and {deleteRefs.children} sub-location(s). Update those records or deactivate this location instead.
              </div>
            )}
            {deleteRefs && blockingRefs === 0 && (
              <p>
                No fare rules, coupons or sub-locations use this location.
                {deleteRefs.packages > 0 ? ` ${deleteRefs.packages} tour package(s) mention it by name and keep their text.` : ""} Past bookings keep their recorded addresses.
              </p>
            )}
            {deleteError && <div role="alert" className="p-3 bg-red-50 border border-red-200 text-red-700 rounded-xl font-semibold">{deleteError}</div>}
          </div>
        </Modal>
      )}    </div>
  );
}
