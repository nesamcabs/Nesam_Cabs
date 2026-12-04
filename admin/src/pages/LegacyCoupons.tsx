import { categoryTitle } from "../domain/categoryLabel";
import { serviceLabel, byServiceOrder } from "../domain/serviceNames";
import { useState, useEffect, useMemo } from "react";
import { isCampaignCoupon } from "../domain/couponWorkspace";
import {
  MasterCoupon,
  DiscountType,
  CouponStatus,
  TravelService,
  VehicleCategory,
  Booking,
  CouponValidationContext,
  CouponValidationResult,
} from "../types";
import {
  subscribeCoupons,
  subscribeServices,
  subscribeVehicleCategories,
  subscribeBookings,
  addFirestoreDocument,
  setFirestoreDocument,
  deleteFirestoreDocument,
  COLLECTIONS,
} from "../services/adminFirestoreService";
import {
  normalizeCouponCode,
  getEffectiveCouponStatus,
  validateAndCalculateCoupon,
} from "../services/couponEngine";
import { DateField } from "../components/DateTimePicker";
import { displayName } from "../utils/displayFormat";
import InfoTip from "../components/ui/InfoTip";
import { Button, DataTable, EmptyState } from "../components/ui";
import "../styles/couponsLook.css";

const STATUS_BADGES: Record<CouponStatus, { bg: string; text: string; border: string }> = {
  Active: { bg: "bg-emerald-50", text: "text-emerald-700", border: "border-emerald-200" },
  Scheduled: { bg: "bg-blue-50", text: "text-blue-700", border: "border-blue-200" },
  Expired: { bg: "bg-amber-50", text: "text-amber-700", border: "border-amber-200" },
  Inactive: { bg: "bg-gray-100", text: "text-gray-600", border: "border-gray-200" },
  Draft: { bg: "bg-purple-50", text: "text-purple-700", border: "border-purple-200" },
  Archived: { bg: "bg-red-50", text: "text-red-700", border: "border-red-200" },
};

export default function LegacyCoupons({ canEdit }: { canEdit: boolean }) {
  const [coupons, setCoupons] = useState<MasterCoupon[]>([]);
  const [services, setServices] = useState<TravelService[]>([]);
  const [categories, setCategories] = useState<VehicleCategory[]>([]);
  const [bookings, setBookings] = useState<Booking[]>([]);
  const [loading, setLoading] = useState(true);

  // Filters & Controls
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("All");
  const [typeFilter, setTypeFilter] = useState("All");
  const [serviceFilter, setServiceFilter] = useState("All");
  const [sortBy, setSortBy] = useState<"newest" | "code" | "discount" | "usage">("newest");

  // Modal Form State
  const [showModal, setShowModal] = useState(false);
  const [editingCoupon, setEditingCoupon] = useState<MasterCoupon | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<"basic" | "discount" | "validity" | "restrictions">("basic");

  // Form Fields
  const [formData, setFormData] = useState<{
    name: string;
    code: string;
    description: string;
    termsAndConditions: string;
    discountType: DiscountType;
    discountValue: number;
    maximumDiscount: string;
    minimumBookingAmount: string;
    validFrom: string;
    validUntil: string;
    totalUsageLimit: string;
    perCustomerLimit: string;
    firstBookingOnly: boolean;
    serviceNames: string[];
    vehicleCategoryIds: string[];
    adminBookingOnly: boolean;
    status: CouponStatus;
  }>({
    name: "",
    code: "",
    description: "",
    termsAndConditions: "",
    discountType: "PERCENTAGE",
    discountValue: 10,
    maximumDiscount: "",
    minimumBookingAmount: "1000",
    validFrom: new Date().toISOString().split("T")[0],
    validUntil: "2026-12-31",
    totalUsageLimit: "100",
    perCustomerLimit: "1",
    firstBookingOnly: false,
    serviceNames: [],
    vehicleCategoryIds: [],
    adminBookingOnly: false,
    status: "Active",
  });

  // Simulator Test Widget
  const [simCode, setSimCode] = useState("");
  const [simSubtotal, setSimSubtotal] = useState<number>(1500);
  const [simService, setSimService] = useState("Airport Taxi");
  const [simResult, setSimResult] = useState<CouponValidationResult | null>(null);

  // Delete & Safety Dialog
  const [deletingCoupon, setDeletingCoupon] = useState<MasterCoupon | null>(null);
  const [deleteRefNotice, setDeleteRefNotice] = useState<string | null>(null);

  // Toast Notification
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  useEffect(() => {
    const unsubC = subscribeCoupons((data) => {
      setCoupons(data.filter((c) => !isCampaignCoupon(c as MasterCoupon & { audience?: string })));
      setLoading(false);
    });
    const unsubS = subscribeServices(setServices);
    const unsubCat = subscribeVehicleCategories(setCategories);
    const unsubB = subscribeBookings(setBookings);

    return () => {
      unsubC();
      unsubS();
      unsubCat();
      unsubB();
    };
  }, []);

  const showToast = (msg: string) => {
    setToastMessage(msg);
    setTimeout(() => setToastMessage(null), 4000);
  };

  // Run Test Simulation Widget
  useEffect(() => {
    if (simCode.trim()) {
      const context: CouponValidationContext = {
        eligibleSubtotal: simSubtotal,
        serviceName: simService,
        currentDate: new Date(),
      };
      const res = validateAndCalculateCoupon(coupons, simCode, context);
      setSimResult(res);
    } else {
      setSimResult(null);
    }
  }, [simCode, simSubtotal, simService, coupons]);

  // Dashboard Stats
  const stats = useMemo(() => {
    const total = coupons.length;
    let active = 0;
    let scheduled = 0;
    let expired = 0;
    let totalUsed = 0;

    const now = new Date();

    coupons.forEach((c) => {
      const eff = getEffectiveCouponStatus(c, now);
      if (eff === "Active") active++;
      if (eff === "Scheduled") scheduled++;
      if (eff === "Expired") expired++;
      totalUsed += c.usedCount || 0;
    });

    return { total, active, scheduled, expired, totalUsed };
  }, [coupons]);

  // Filtered & Sorted Coupons
  const filteredCoupons = useMemo(() => {
    const now = new Date();
    return coupons
      .filter((c) => {
        const q = search.trim().toLowerCase();
        const matchSearch =
          !q ||
          c.name.toLowerCase().includes(q) ||
          c.code.toLowerCase().includes(q) ||
          (c.description && c.description.toLowerCase().includes(q));

        const effectiveStatus = getEffectiveCouponStatus(c, now);
        const matchStatus = statusFilter === "All" || effectiveStatus === statusFilter || c.status === statusFilter;
        const matchType = typeFilter === "All" || c.discountType === typeFilter;
        const matchService =
          serviceFilter === "All" ||
          !c.serviceNames ||
          c.serviceNames.length === 0 ||
          c.serviceNames.includes(serviceFilter);

        return matchSearch && matchStatus && matchType && matchService;
      })
      .sort((a, b) => {
        if (sortBy === "code") return a.code.localeCompare(b.code);
        if (sortBy === "discount") return b.discountValue - a.discountValue;
        if (sortBy === "usage") return (b.usedCount || 0) - (a.usedCount || 0);
        return (b.createdAt?.seconds || 0) - (a.createdAt?.seconds || 0);
      });
  }, [coupons, search, statusFilter, typeFilter, serviceFilter, sortBy]);

  // Open Edit Form
  const handleOpenEdit = (c: MasterCoupon) => {
    setEditingCoupon(c);
    setFormData({
      name: c.name || "",
      code: c.code || "",
      description: c.description || "",
      termsAndConditions: c.termsAndConditions || "",
      discountType: c.discountType || "PERCENTAGE",
      discountValue: c.discountValue || 0,
      maximumDiscount: c.maximumDiscount ? String(c.maximumDiscount) : "",
      minimumBookingAmount: c.minimumBookingAmount ? String(c.minimumBookingAmount) : "",
      validFrom: c.validFrom || new Date().toISOString().split("T")[0],
      validUntil: c.validUntil || "2026-12-31",
      totalUsageLimit: c.totalUsageLimit !== undefined ? String(c.totalUsageLimit) : "",
      perCustomerLimit: c.perCustomerLimit !== undefined ? String(c.perCustomerLimit) : "1",
      firstBookingOnly: c.firstBookingOnly || false,
      serviceNames: c.serviceNames || [],
      vehicleCategoryIds: c.vehicleCategoryIds || [],
      adminBookingOnly: c.adminBookingOnly || false,
      status: c.status || "Active",
    });

    setFormError(null);
    setActiveTab("basic");
    setShowModal(true);
  };

  // Save Form Handler
  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canEdit) return;
    setFormError(null);

    const nameTrim = formData.name.trim();
    const codeNorm = normalizeCouponCode(formData.code);

    if (!nameTrim) {
      setFormError("Offer Name is required.");
      setActiveTab("basic");
      return;
    }

    if (!codeNorm) {
      setFormError("Coupon Code is required.");
      setActiveTab("basic");
      return;
    }

    if (formData.discountValue <= 0) {
      setFormError("Discount value must be greater than 0.");
      setActiveTab("discount");
      return;
    }

    if (formData.discountType === "PERCENTAGE" && formData.discountValue > 100) {
      setFormError("Percentage discount cannot exceed 100%.");
      setActiveTab("discount");
      return;
    }

    // Uniqueness Check
    const existingDup = coupons.find(
      (c) => normalizeCouponCode(c.code) === codeNorm && (!editingCoupon || c.id !== editingCoupon.id)
    );

    if (existingDup) {
      setFormError(`A coupon with code "${codeNorm}" already exists. Codes must be unique.`);
      setActiveTab("basic");
      return;
    }

    setIsSubmitting(true);

    const payload: Partial<MasterCoupon> = {
      name: nameTrim,
      code: codeNorm,
      description: formData.description.trim(),
      termsAndConditions: formData.termsAndConditions.trim(),
      discountType: formData.discountType,
      discountValue: Number(formData.discountValue) || 0,
      maximumDiscount: formData.maximumDiscount ? Number(formData.maximumDiscount) : undefined,
      minimumBookingAmount: formData.minimumBookingAmount ? Number(formData.minimumBookingAmount) : undefined,
      validFrom: formData.validFrom,
      validUntil: formData.validUntil,
      totalUsageLimit: formData.totalUsageLimit ? Number(formData.totalUsageLimit) : undefined,
      usedCount: editingCoupon ? editingCoupon.usedCount || 0 : 0,
      perCustomerLimit: formData.perCustomerLimit ? Number(formData.perCustomerLimit) : 1,
      firstBookingOnly: formData.firstBookingOnly,
      serviceNames: formData.serviceNames,
      vehicleCategoryIds: formData.vehicleCategoryIds,
      adminBookingOnly: formData.adminBookingOnly,
      status: formData.status,
    };

    let ok = false;
    let newDocId: string | null = null;
    if (editingCoupon) {
      ok = await setFirestoreDocument(COLLECTIONS.COUPONS, editingCoupon.id, payload);
    } else {
      newDocId = await addFirestoreDocument(COLLECTIONS.COUPONS, payload);
      ok = !!newDocId;
    }

    setIsSubmitting(false);

    if (ok) {
      if (editingCoupon) {
        setCoupons((prev) => prev.map((c) => (c.id === editingCoupon.id ? ({ ...c, ...payload } as MasterCoupon) : c)));
      } else {
        setCoupons((prev) => [{ id: newDocId || `CPN-${Date.now()}`, ...payload } as MasterCoupon, ...prev]);
      }
      setShowModal(false);
      showToast(
        editingCoupon
          ? `Coupon "${codeNorm}" updated successfully.`
          : `Coupon "${codeNorm}" created successfully.`
      );
    } else {
      setFormError("Failed to save offer. Please check your internet connection.");
    }
  };

  // Toggle Active Status
  const handleToggleStatus = async (c: MasterCoupon) => {
    if (!canEdit) return;
    const nextStatus = c.status === "Active" ? "Inactive" : "Active";
    const ok = await setFirestoreDocument(COLLECTIONS.COUPONS, c.id, {
      status: nextStatus,
    });
    if (ok) {
      showToast(`Coupon "${c.code}" is now ${nextStatus}.`);
    }
  };

  // Prompt Delete
  const handlePromptDelete = (c: MasterCoupon) => {
    if (!canEdit) return;
    setDeletingCoupon(c);
    setDeleteRefNotice(null);

    // Check if any booking redeemed this coupon
    const refBookings = bookings.filter(
      (b) => (b as any).appliedCoupon?.toLowerCase() === c.code.toLowerCase()
    );

    if (refBookings.length > 0 || (c.usedCount || 0) > 0) {
      setDeleteRefNotice(
        `This coupon has ${refBookings.length || c.usedCount} recorded redemption(s). Hard deletion will remove financial audit trail. Deactivating is recommended.`
      );
    }
  };

  // Confirm Delete
  const handleConfirmDelete = async () => {
    if (!canEdit) return;
    if (!deletingCoupon) return;
    const ok = await deleteFirestoreDocument(COLLECTIONS.COUPONS, deletingCoupon.id);
    if (ok) {
      showToast(`Coupon "${deletingCoupon.code}" deleted.`);
    }
    setDeletingCoupon(null);
  };

  return (
    <div className="lcp">
      {/* Toast Notification */}
      {toastMessage && (
        <div className="fixed bottom-5 right-5 z-50 bg-ink text-white px-4 py-3 rounded-xl shadow-2xl flex items-center gap-3 border border-gray-800 animate-slide-up text-xs font-semibold">
          <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse"></span>
          {toastMessage}
        </div>
      )}

      <h1 className="sr-only">Offers & Coupons</h1>
      <section className="cpn-sheet">
        <header className="cpn-head">
          <h2>Legacy coupon records<InfoTip title="About these records" how={<>Existing coupons created with the earlier form. Create new offers in Customer campaigns.</>} /></h2>
          {coupons.length > 0 && (
            <div className="cpn-figures">
              {([["Total offers", stats.total], ["Active offers", stats.active], ["Scheduled offers", stats.scheduled], ["Total redemptions", stats.totalUsed]] as const).map(([label, value]) => (
                <span key={label}><span>{label}</span><b>{value}</b></span>
              ))}
            </div>
          )}
        </header>

        {loading ? (
          <EmptyState title="Loading records…" />
        ) : coupons.length === 0 ? (
          <EmptyState title="No offers found." hint="Create new offers in Customer campaigns." />
        ) : (
          <>
            {/* Controls Bar */}
            <div className="cpn-bar">
              <div>
                <select className="cpn-select" aria-label="Status" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
                  <option value="All">All statuses</option>
                  <option value="Active">Active</option>
                  <option value="Scheduled">Scheduled</option>
                  <option value="Expired">Expired</option>
                  <option value="Inactive">Inactive</option>
                </select>
                <select className="cpn-select" aria-label="Discount type" value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)}>
                  <option value="All">All types</option>
                  <option value="PERCENTAGE">Percentage (%)</option>
                  <option value="FIXED_AMOUNT">Fixed amount (₹)</option>
                </select>
                <select className="cpn-select" aria-label="Service" value={serviceFilter} onChange={(e) => setServiceFilter(e.target.value)}>
                  <option value="All">All services</option>
                  {[...services].sort((a, b) => byServiceOrder(a.name, b.name)).map((s) => (
                    <option key={s.id} value={s.name}>{serviceLabel(s.name)}</option>
                  ))}
                </select>
                <select className="cpn-select" aria-label="Sort" value={sortBy} onChange={(e) => setSortBy(e.target.value as any)}>
                  <option value="newest">Sort: Newest</option>
                  <option value="code">Sort: Code</option>
                  <option value="discount">Sort: Discount</option>
                  <option value="usage">Sort: Usage</option>
                </select>
              </div>
              <input type="search" className="cpn-search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search code or offer name" aria-label="Search coupons" />
            </div>

            {/* Offers Table */}
            {filteredCoupons.length === 0 ? (
              <EmptyState title="No matching records" />
            ) : (
              <DataTable label="Legacy coupons" minWidth={900} hasActions>
                <thead>
                  <tr><th>Offer / code</th><th>Discount value</th><th>Validity window</th><th>Usage stats</th><th>Service scope</th><th>Status</th><th className="ds-actions">Actions</th></tr>
                </thead>
                <tbody>
                  {filteredCoupons.map((c) => {
                    const effectiveStatus = getEffectiveCouponStatus(c);
                    const badge = STATUS_BADGES[effectiveStatus] || STATUS_BADGES.Inactive;
                    return (
                      <tr key={c.id}>
                        <td><span className="cpn-code">{c.code}</span><small>{displayName(c.name)}</small>{c.description && <small className="line-clamp-1">{c.description}</small>}</td>
                        <td>
                          <strong>{c.discountType === "PERCENTAGE" ? `${c.discountValue}% OFF` : `₹${c.discountValue} OFF`}</strong>
                          {c.discountType === "PERCENTAGE" && !!c.maximumDiscount && <small>Max ₹{c.maximumDiscount}</small>}
                          {!!c.minimumBookingAmount && <small>Min ₹{c.minimumBookingAmount}</small>}
                        </td>
                        <td>{c.validFrom} to {c.validUntil}</td>
                        <td>{c.usedCount || 0} / {c.totalUsageLimit ? c.totalUsageLimit : "∞"} used</td>
                        <td>{c.serviceNames && c.serviceNames.length > 0 ? [...c.serviceNames].sort(byServiceOrder).map((s) => serviceLabel(s)).join(" · ") : "All services"}</td>
                        <td><span className={`px-2 py-0.5 text-[10px] font-semibold rounded-full border ${badge.bg} ${badge.text} ${badge.border}`}>{effectiveStatus}</span></td>
                        <td>{canEdit && (
                          <div className="cpn-acts">
                            <Button size="sm" variant="ghost" onClick={() => handleToggleStatus(c)}>{c.status === "Active" ? "Deactivate" : "Activate"}</Button>
                            <Button size="sm" variant="ghost" icon="pencil" onClick={() => handleOpenEdit(c)}>Edit</Button>
                            <Button size="sm" variant="ghost" onClick={() => handlePromptDelete(c)}>Delete</Button>
                          </div>
                        )}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </DataTable>
            )}

            {/* Coupon test: only useful when there is a record to test against. */}
            <div className="cpn-test">
              <h3>Test a code<InfoTip title="Coupon test" how={<>Simulate promo codes and subtotal thresholds to test real-time validation and discount calculations.</>} /></h3>
              <div className="cpn-test__fields">
                <label><span>Coupon code to test</span><input type="text" className="cpn-search" value={simCode} onChange={(e) => setSimCode(e.target.value.toUpperCase())} /></label>
                <label><span>Eligible subtotal (₹)</span><input type="number" className="cpn-search" value={simSubtotal} onChange={(e) => setSimSubtotal(parseFloat(e.target.value) || 0)} /></label>
                <label><span>Service context</span>
                  <select className="cpn-select" value={simService} onChange={(e) => setSimService(e.target.value)}>
                    {(services.length > 0 ? [...services].sort((a, b) => byServiceOrder(a.name, b.name)).map((s) => s.name) : ["Local Rental", "One Way Taxi", "Outstation Cab", "Airport Taxi", "Tour Package"]).map((name) => (
                      <option key={name} value={name}>{serviceLabel(name)}</option>
                    ))}
                  </select>
                </label>
              </div>
              {simResult && (
                <p className="cpn-test__result" data-ok={simResult.valid} aria-live="polite">
                  <b>{simResult.message}</b>
                  {simResult.valid && <span>Final payable amount: ₹{simResult.finalPayableAmount.toLocaleString()} (-₹{simResult.discountAmount})</span>}
                </p>
              )}
            </div>
          </>
        )}
      </section>

      {/* Add / Edit Offer Modal */}
      {showModal && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 overflow-y-auto">
          <div className="bg-white rounded-2xl max-w-2xl w-full shadow-2xl overflow-hidden border border-line max-h-[92vh] flex flex-col">
            {/* Modal Header */}
            <div className="p-4 sm:p-5 border-b border-line flex items-center justify-between bg-gray-50/50">
              <div>
                <h3 className="text-base font-bold text-ink">
                  {editingCoupon ? "Edit offer / coupon" : "Create offer / coupon"}
                </h3>
                <p className="text-[11px] text-muted">
                  Configure discount parameters, validity dates, usage caps, and service restrictions.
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
                onClick={() => setActiveTab("basic")}
                className={`pb-2.5 border-b-2 transition-all ${
                  activeTab === "basic" ? "border-brand text-brand" : "border-transparent text-muted hover:text-ink"
                }`}
              >
                1. Basic info & code
              </button>
              <button
                onClick={() => setActiveTab("discount")}
                className={`pb-2.5 border-b-2 transition-all ${
                  activeTab === "discount" ? "border-brand text-brand" : "border-transparent text-muted hover:text-ink"
                }`}
              >
                2. Discount configuration
              </button>
              <button
                onClick={() => setActiveTab("validity")}
                className={`pb-2.5 border-b-2 transition-all ${
                  activeTab === "validity" ? "border-brand text-brand" : "border-transparent text-muted hover:text-ink"
                }`}
              >
                3. Validity & limits
              </button>
              <button
                onClick={() => setActiveTab("restrictions")}
                className={`pb-2.5 border-b-2 transition-all ${
                  activeTab === "restrictions" ? "border-brand text-brand" : "border-transparent text-muted hover:text-ink"
                }`}
              >
                4. Restrictions
              </button>
            </div>

            {/* Modal Body */}
            <form onSubmit={handleSave} className="p-5 space-y-4 overflow-y-auto flex-1 text-xs">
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
                    <div>
                      <label className="block text-[11px] font-semibold text-ink mb-1">
                        Offer title / name *
                      </label>
                      <input
                        type="text"
                        value={formData.name}
                        onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                        placeholder="e.g. Flat ₹200 Welcome Offer"
                        className="w-full p-2.5 border border-line rounded-xl text-xs focus:border-brand focus:outline-none"
                        required
                      />
                    </div>

                    <div>
                      <label className="block text-[11px] font-semibold text-ink mb-1">
                        Coupon code * (uppercase, normalized)
                      </label>
                      <input
                        type="text"
                        value={formData.code}
                        onChange={(e) => setFormData({ ...formData, code: e.target.value.toUpperCase() })}
                        placeholder="e.g. NESAM200, AIRPORT10"
                        className="w-full p-2.5 border border-line rounded-xl text-xs font-mono font-bold uppercase focus:border-brand focus:outline-none text-brand"
                        required
                      />
                    </div>

                    <div className="sm:col-span-2">
                      <label className="block text-[11px] font-semibold text-ink mb-1">
                        Short description
                      </label>
                      <input
                        type="text"
                        value={formData.description}
                        onChange={(e) => setFormData({ ...formData, description: e.target.value })}
                        placeholder="Customer-facing offer details (e.g. 10% OFF on all airport rides above ₹1000)"
                        className="w-full p-2.5 border border-line rounded-xl text-xs focus:border-brand focus:outline-none"
                      />
                    </div>

                    <div className="sm:col-span-2">
                      <label className="block text-[11px] font-semibold text-ink mb-1">
                        Terms & conditions
                      </label>
                      <textarea
                        rows={2}
                        value={formData.termsAndConditions}
                        onChange={(e) => setFormData({ ...formData, termsAndConditions: e.target.value })}
                        placeholder="Detailed terms, non-refundable conditions, single-use policy..."
                        className="w-full p-2.5 border border-line rounded-xl text-xs focus:border-brand focus:outline-none"
                      />
                    </div>
                  </div>
                </div>
              )}

              {/* TAB 2: DISCOUNT CONFIGURATION */}
              {activeTab === "discount" && (
                <div className="space-y-4">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[11px] font-semibold text-ink mb-1">
                        Discount type *
                      </label>
                      <select
                        value={formData.discountType}
                        onChange={(e) => setFormData({ ...formData, discountType: e.target.value as DiscountType })}
                        className="w-full p-2.5 border border-line rounded-xl text-xs bg-white focus:border-brand focus:outline-none font-semibold"
                      >
                        <option value="PERCENTAGE">Percentage (%) discount</option>
                        <option value="FIXED_AMOUNT">Fixed amount (₹) discount</option>
                      </select>
                    </div>

                    <div>
                      <label className="block text-[11px] font-semibold text-ink mb-1">
                        {formData.discountType === "PERCENTAGE" ? "Discount percentage (%) *" : "Discount amount (₹) *"}
                      </label>
                      <input
                        type="number"
                        value={formData.discountValue}
                        onChange={(e) => setFormData({ ...formData, discountValue: parseFloat(e.target.value) || 0 })}
                        placeholder={formData.discountType === "PERCENTAGE" ? "e.g. 15" : "e.g. 200"}
                        className="w-full p-2.5 border border-line rounded-xl text-xs font-bold focus:border-brand focus:outline-none"
                        required
                      />
                    </div>

                    {formData.discountType === "PERCENTAGE" && (
                      <div>
                        <label className="block text-[11px] font-semibold text-ink mb-1">
                          Maximum discount cap (₹)
                        </label>
                        <input
                          type="number"
                          value={formData.maximumDiscount}
                          onChange={(e) => setFormData({ ...formData, maximumDiscount: e.target.value })}
                          placeholder="e.g. 500 (Leave empty for uncapped)"
                          className="w-full p-2.5 border border-line rounded-xl text-xs focus:border-brand focus:outline-none"
                        />
                      </div>
                    )}

                    <div>
                      <label className="block text-[11px] font-semibold text-ink mb-1">
                        Minimum booking subtotal (₹)
                      </label>
                      <input
                        type="number"
                        value={formData.minimumBookingAmount}
                        onChange={(e) => setFormData({ ...formData, minimumBookingAmount: e.target.value })}
                        placeholder="e.g. 1000"
                        className="w-full p-2.5 border border-line rounded-xl text-xs focus:border-brand focus:outline-none"
                      />
                    </div>
                  </div>
                </div>
              )}

              {/* TAB 3: VALIDITY & LIMITS */}
              {activeTab === "validity" && (
                <div className="space-y-4">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[11px] font-semibold text-ink mb-1">
                        Valid from date *
                      </label>
                      <DateField
                        label="Valid from date"
                        clearable={false}
                        value={formData.validFrom}
                        onChange={(validFrom) => setFormData({ ...formData, validFrom })}
                        className="w-full p-2.5 border border-line rounded-xl text-xs focus:border-brand focus:outline-none"
                      />
                    </div>

                    <div>
                      <label className="block text-[11px] font-semibold text-ink mb-1">
                        Valid until date *
                      </label>
                      <DateField
                        label="Valid until date"
                        clearable={false}
                        value={formData.validUntil}
                        onChange={(validUntil) => setFormData({ ...formData, validUntil })}
                        className="w-full p-2.5 border border-line rounded-xl text-xs focus:border-brand focus:outline-none"
                      />
                    </div>

                    <div>
                      <label className="block text-[11px] font-semibold text-ink mb-1">
                        Total global usage limit
                      </label>
                      <input
                        type="number"
                        value={formData.totalUsageLimit}
                        onChange={(e) => setFormData({ ...formData, totalUsageLimit: e.target.value })}
                        placeholder="e.g. 100 (Leave empty for unlimited)"
                        className="w-full p-2.5 border border-line rounded-xl text-xs focus:border-brand focus:outline-none"
                      />
                    </div>

                    <div>
                      <label className="block text-[11px] font-semibold text-ink mb-1">
                        Usage limit per customer
                      </label>
                      <input
                        type="number"
                        value={formData.perCustomerLimit}
                        onChange={(e) => setFormData({ ...formData, perCustomerLimit: e.target.value })}
                        placeholder="e.g. 1"
                        className="w-full p-2.5 border border-line rounded-xl text-xs focus:border-brand focus:outline-none"
                      />
                    </div>

                    <div className="sm:col-span-2 pt-2">
                      <label className="flex items-center gap-2 cursor-pointer text-xs font-semibold text-ink">
                        <input
                          type="checkbox"
                          checked={formData.firstBookingOnly}
                          onChange={(e) => setFormData({ ...formData, firstBookingOnly: e.target.checked })}
                          className="accent-brand"
                        />
                        First-time customer booking only
                      </label>
                    </div>
                  </div>
                </div>
              )}

              {/* TAB 4: RESTRICTIONS & SCOPE */}
              {activeTab === "restrictions" && (
                <div className="space-y-4">
                  {/* Service Restrictions */}
                  <div>
                    <label className="block text-[11px] font-semibold text-ink mb-1">
                      Applicable Travel Services (Leave blank for All Services)
                    </label>
                    <div className="border border-line rounded-xl p-3 bg-white space-y-1.5 max-h-36 overflow-y-auto">
                      {services.length === 0 ? (
                        <div className="text-[11px] text-muted">No travel services configured yet.</div>
                      ) : (
                        [...services].sort((a, b) => byServiceOrder(a.name, b.name)).map((srv) => (
                          <label key={srv.id} className="flex items-center gap-2 cursor-pointer text-xs">
                            <input
                              type="checkbox"
                              checked={formData.serviceNames.includes(srv.name)}
                              onChange={(e) => {
                                const next = e.target.checked
                                  ? [...formData.serviceNames, srv.name]
                                  : formData.serviceNames.filter((name) => name !== srv.name);
                                setFormData({ ...formData, serviceNames: next });
                              }}
                              className="accent-brand"
                            />
                            <span className="text-ink font-medium">{serviceLabel(srv.name)}</span>
                          </label>
                        ))
                      )}
                    </div>
                  </div>

                  {/* Vehicle Restrictions */}
                  <div>
                    <label className="block text-[11px] font-semibold text-ink mb-1">
                      Applicable Vehicle Categories (Leave blank for All Classes)
                    </label>
                    <div className="border border-line rounded-xl p-3 bg-white space-y-1.5 max-h-36 overflow-y-auto">
                      {categories.map((cat) => (
                        <label key={cat.id} className="flex items-center gap-2 cursor-pointer text-xs">
                          <input
                            type="checkbox"
                            checked={formData.vehicleCategoryIds.includes(cat.id)}
                            onChange={(e) => {
                              const next = e.target.checked
                                ? [...formData.vehicleCategoryIds, cat.id]
                                : formData.vehicleCategoryIds.filter((id) => id !== cat.id);
                              setFormData({ ...formData, vehicleCategoryIds: next });
                            }}
                            className="accent-brand"
                          />
                          <span className="text-ink font-medium">{categoryTitle(cat)}</span>
                        </label>
                      ))}
                    </div>
                  </div>

                  {/* Status & Admin Only */}
                  <div className="grid grid-cols-2 gap-3 pt-2">
                    <div>
                      <label className="block text-[11px] font-semibold text-ink mb-1">
                        Master status
                      </label>
                      <select
                        value={formData.status}
                        onChange={(e) => setFormData({ ...formData, status: e.target.value as CouponStatus })}
                        className="w-full p-2.5 border border-line rounded-xl text-xs bg-white focus:border-brand focus:outline-none font-semibold"
                      >
                        <option value="Active">Active</option>
                        <option value="Inactive">Inactive</option>
                        <option value="Draft">Draft</option>
                      </select>
                    </div>

                    <div className="flex items-center pt-5">
                      <label className="flex items-center gap-2 cursor-pointer text-xs font-semibold text-ink">
                        <input
                          type="checkbox"
                          checked={formData.adminBookingOnly}
                          onChange={(e) => setFormData({ ...formData, adminBookingOnly: e.target.checked })}
                          className="accent-brand"
                        />
                        Admin booking only
                      </label>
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
                      onClick={() =>
                        setActiveTab(
                          activeTab === "restrictions" ? "validity" : activeTab === "validity" ? "discount" : "basic"
                        )
                      }
                      className="px-3 py-2 border border-line text-ink rounded-xl font-semibold text-xs"
                    >
                      ← Back
                    </button>
                  )}
                  {activeTab !== "restrictions" && (
                    <button
                      type="button"
                      onClick={() =>
                        setActiveTab(
                          activeTab === "basic" ? "discount" : activeTab === "discount" ? "validity" : "restrictions"
                        )
                      }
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
                    {editingCoupon ? "Save changes" : "Create offer"}
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Delete Confirmation Dialog */}
      {deletingCoupon && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl p-6 max-w-md w-full shadow-2xl space-y-4 border border-line">
            <div className="flex items-center gap-3 text-red-600">
              <div className="w-10 h-10 rounded-full bg-red-100 flex items-center justify-center shrink-0">
                <svg className="w-6 h-6" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
                </svg>
              </div>
              <div>
                <h3 className="text-base font-bold text-ink">Delete offer</h3>
                <p className="text-xs text-muted">{deletingCoupon.code} ({displayName(deletingCoupon.name)})</p>
              </div>
            </div>

            {deleteRefNotice ? (
              <div className="p-3 bg-amber-50 border border-amber-200 text-amber-900 rounded-xl text-xs space-y-2">
                <div className="font-bold">⚠️ Financial audit notice</div>
                <p>{deleteRefNotice}</p>
              </div>
            ) : (
              <p className="text-xs text-muted">
                Are you sure you want to delete coupon <strong>"{deletingCoupon.code}"</strong>?
              </p>
            )}

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                onClick={() => setDeletingCoupon(null)}
                className="px-4 py-2 border border-line text-ink text-xs font-semibold rounded-xl"
              >
                Cancel
              </button>

              {deleteRefNotice ? (
                <button
                  onClick={() => {
                    handleToggleStatus(deletingCoupon);
                    setDeletingCoupon(null);
                  }}
                  className="px-4 py-2 bg-amber-600 text-white text-xs font-semibold rounded-xl hover:bg-amber-700"
                >
                  Deactivate instead
                </button>
              ) : (
                <button
                  onClick={handleConfirmDelete}
                  className="px-4 py-2 bg-red-600 text-white text-xs font-semibold rounded-xl hover:bg-red-700"
                >
                  Confirm delete
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
