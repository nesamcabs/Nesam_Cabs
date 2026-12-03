import "../styles/vehicleCategories.css";
import CategoryMediaField from '../components/CategoryMediaField';
import BulkCarImages from '../components/BulkCarImages';
import { categoryMediaProblem, compressCategoryImage, uploadCategoryMedia } from '../services/categoryMedia';
import { useEffect, useMemo, useRef, useState } from "react";
import { VehicleCategory, Vehicle } from "../types";
import { subscribeVehicleCategories, subscribeVehicles } from "../services/adminFirestoreService";
import {
  CategoryActionError,
  deleteCategory,
  saveCategory,
  BRAND_IMAGE_BRANDS,
  brandsOfCategory,
  carImageForBrand,
  categoryOffersBrand,
  categoryStatusForBrand,
  setCategoryBrand,
  setCategoryBrandStatus,
  setCategoryImage,
  type BrandImageKey,
  validateCategory,
  vehiclesInCategory,
  type CategoryField,
  type CategoryForm,
} from "../services/categoryService";
import { mapVehicle } from "../services/vehicleService";
import { ConfirmDialog, ErrorBanner, Modal, Toast, useToast } from "../components/Feedback";
import { Button, Icon } from "../components/ui";

const BRAND_TAB_KEY = "nesam.admin.vehicleCategories.brand";
const BRAND_ACCENT: Record<BrandImageKey, string> = { nesam: "#d6162a", onewaycarrentals: "#0d8a45", people_taxi: "#1d4ed8" };
const brandLabel = (id: BrandImageKey) => BRAND_IMAGE_BRANDS.find((b) => b.id === id)?.name ?? id;
const initialBrand = (): BrandImageKey => {
  try {
    const saved = window.localStorage.getItem(BRAND_TAB_KEY);
    if (BRAND_IMAGE_BRANDS.some((b) => b.id === saved)) return saved as BrandImageKey;
  } catch { /* storage unavailable: start on the first brand */ }
  return "nesam";
};

type FormTab = "basic" | "specs";

const TAB_FIELDS: Record<FormTab, CategoryField[]> = {
  basic: ["name", "code", "imageUrl", "iconUrl"],
  specs: ["seatingCapacity", "recommendedPassengers", "displayOrder"],
};

const FIELD_LABELS: Partial<Record<CategoryField, string>> = {
  name: "Category name",
  code: "Category code",
  imageUrl: "Car image",
  iconUrl: "Category icon",
  seatingCapacity: "Seating capacity",
  recommendedPassengers: "Recommended passengers",
  displayOrder: "Display order",
};

// A category has no prices: every rate is set in Service & Fare Settings.
const defaultFormState = {
  id: "",
  name: "",
  code: "",
  description: "",
  imageUrl: "",
  brandImages: {} as Partial<Record<BrandImageKey, string>>,
  brands: [] as BrandImageKey[],
  brandStatus: {} as Partial<Record<BrandImageKey, "Active" | "Inactive">>,
  iconUrl: "",
  icon: "🚘",
  seatingCapacity: 0,
  luggageCapacity: "" as string | number,
  acSupported: "Both" as "AC" | "Non-AC" | "Both",
  recommendedPassengers: 0,
  displayOrder: 1,
  status: "Active" as "Active" | "Inactive",
  cngEnabled: false,
};

const toForm = (f: typeof defaultFormState): CategoryForm => ({
  name: f.name,
  code: f.code,
  description: f.description,
  imageUrl: f.imageUrl,
  brandImages: { ...f.brandImages },
  brands: [...f.brands],
  brandStatus: { ...f.brandStatus },
  iconUrl: f.iconUrl,
  icon: f.icon,
  seatingCapacity: f.seatingCapacity,
  luggageCapacity: f.luggageCapacity,
  acSupported: f.acSupported,
  recommendedPassengers: f.recommendedPassengers,
  displayOrder: f.displayOrder,
  status: f.status,
  cngEnabled: f.cngEnabled,
});

const actionError = (e: unknown) =>
  e instanceof CategoryActionError ? e.message : "Something went wrong. Please try again.";

/** "2" → "2 bags". Luggage is free text on older records, so words are shown as typed. */
const luggageText = (v: unknown): string => {
  const text = String(v ?? "").trim();
  if (!text) return "Standard luggage";
  if (!/^\d+$/.test(text)) return text;
  return Number(text) === 0 ? "No luggage" : `${Number(text)} ${Number(text) === 1 ? "bag" : "bags"}`;
};

export default function VehicleCategories({ embedded = false }: { embedded?: boolean } = {}) {
  const [categories, setCategories] = useState<VehicleCategory[]>([]);
  const [vehicles, setVehicles] = useState<Vehicle[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [retryKey, setRetryKey] = useState(0);

  // Each brand manages its own list: a category is offered on the brands it is added to.
  const [brand, setBrandState] = useState<BrandImageKey>(initialBrand);
  const [showAddExisting, setShowAddExisting] = useState(false);
  const [brandBusyId, setBrandBusyId] = useState<string | null>(null);
  const [imageBusyId, setImageBusyId] = useState<string | null>(null);
  const imageInput = useRef<HTMLInputElement>(null);
  const imageTarget = useRef<VehicleCategory | null>(null);
  const brandName = brandLabel(brand);
  const changeBrand = (next: BrandImageKey) => {
    setBrandState(next);
    setSearch("");
    setStatusFilter("All");
    try { window.localStorage.setItem(BRAND_TAB_KEY, next); } catch { /* remembering the tab is optional */ }
  };

  // Filters & Sorting
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<"All" | "Active" | "Inactive">("All");
  const [sortBy, setSortBy] = useState<"name" | "order" | "seats">("order");

  // Modal State
  const [showModal, setShowModal] = useState(false);
  const [showBulk, setShowBulk] = useState(false);
  const [isEditing, setIsEditing] = useState(false);
  const [editingOriginal, setEditingOriginal] = useState<VehicleCategory | null>(null);
  const [formData, setFormData] = useState(defaultFormState);
  const [activeTab, setActiveTab] = useState<FormTab>("basic");
  const [saving, setSaving] = useState(false);
  const [iconFile, setIconFile] = useState<File | null>(null);
  const [carFile, setCarFile] = useState<File | null>(null);
  const [brandFiles, setBrandFiles] = useState<Partial<Record<BrandImageKey, File | null>>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<CategoryField, string>>>({});

  // Delete / status state
  const [deleteTarget, setDeleteTarget] = useState<VehicleCategory | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [statusBusyId, setStatusBusyId] = useState<string | null>(null);

  const { toast, show: showToast } = useToast();

  useEffect(() => {
    setLoading(true);
    setLoadError(null);
    const fail = (message: string) => {
      setLoadError(message);
      setLoading(false);
    };
    const unsubCats = subscribeVehicleCategories((data) => {
      setCategories(data);
      setLoading(false);
    }, fail);
    const unsubVehicles = subscribeVehicles(setVehicles, fail);
    return () => {
      unsubCats();
      unsubVehicles();
    };
  }, [retryKey]);

  const fleet = useMemo(() => vehicles.map(mapVehicle), [vehicles]);
  const getVehicleCountForCategory = (cat: VehicleCategory) => vehiclesInCategory(cat, fleet).length;

  const brandCategories = useMemo(() => categories.filter((c) => categoryOffersBrand(c, brand)), [categories, brand]);
  const notOffered = useMemo(
    () => categories.filter((c) => !categoryOffersBrand(c, brand)).sort((a, b) => (a.displayOrder || 99) - (b.displayOrder || 99)),
    [categories, brand],
  );

  // Filtered & Sorted Categories
  const filteredCategories = brandCategories
    .filter((cat) => {
      const q = search.trim().toLowerCase();
      const matchSearch =
        q === "" ||
        cat.name.toLowerCase().includes(q) ||
        (cat.code && cat.code.toLowerCase().includes(q)) ||
        (cat.description && cat.description.toLowerCase().includes(q));
      const matchStatus = statusFilter === "All" || categoryStatusForBrand(cat, brand) === statusFilter;
      return matchSearch && matchStatus;
    })
    .sort((a, b) => {
      if (sortBy === "name") return a.name.localeCompare(b.name);
      if (sortBy === "seats") return (b.seatingCapacity || 0) - (a.seatingCapacity || 0);
      return (a.displayOrder || 99) - (b.displayOrder || 99);
    });

  const tabHasError = (tab: FormTab) => TAB_FIELDS[tab].some((f) => fieldErrors[f]);
  const errNode = (f: CategoryField) =>
    fieldErrors[f] ? <p className="text-[10px] text-red-600 mt-1">{fieldErrors[f]}</p> : null;

  // Modal actions
  const openForm = (data: typeof defaultFormState, original: VehicleCategory | null) => {
    setIsEditing(!!original);
    setEditingOriginal(original);
    setFormData(data);
    setIconFile(null);
    setCarFile(null);
    setBrandFiles({});
    setActiveTab("basic");
    setFormError(null);
    setFieldErrors({});
    setShowModal(true);
  };

  const handleOpenAdd = () =>
    openForm(
      // A category added from a brand's tab is offered on that brand only; tick more brands in the form to share it.
      { ...defaultFormState, brands: [brand], displayOrder: brandCategories.reduce((m, c) => Math.max(m, c.displayOrder || 0), 0) + 1 },
      null,
    );

  const handleOpenEdit = (cat: VehicleCategory) =>
    openForm(
      {
        id: cat.id,
        name: cat.name,
        code: cat.code || "",
        description: cat.description && cat.description.trim().length <= 48 ? cat.description.trim() : "",
        imageUrl: cat.imageUrl || "",
        brandImages: { ...(cat.brandImages ?? {}) },
        brands: brandsOfCategory(cat),
        brandStatus: { ...(cat.brandStatus ?? {}) },
        iconUrl: cat.iconUrl || "",
        icon: cat.icon || "🚘",
        seatingCapacity: cat.seatingCapacity || 0,
        luggageCapacity: cat.luggageCapacity ?? "",
        acSupported: cat.acSupported === "AC" || cat.acSupported === "Non-AC" ? cat.acSupported : "Both",
        recommendedPassengers: cat.recommendedPassengers || 0,
        displayOrder: cat.displayOrder || 1,
        status: cat.status || "Active",
        cngEnabled: cat.cngEnabled === true,
      },
      cat,
    );

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;
    setFormError(null);
    const form = toForm(formData);
    if (iconFile) form.iconUrl = '';
    if (carFile) form.imageUrl = '';
    const errors = validateCategory(form, categories, editingOriginal?.id ?? null);
    if (errors.name?.includes("already exists") || errors.code?.includes("already used")) {
      const existing = categories.find((c) => c.id !== editingOriginal?.id && (c.name || "").trim().toLowerCase() === form.name.trim().toLowerCase());
      if (existing && !categoryOffersBrand(existing, brand)) {
        errors.name = `${errors.name ?? "This category already exists."} It is not offered on ${brandName} yet: close this form and use “Add existing category”.`;
      }
    }
    if (!form.brands?.length) errors.name = errors.name ?? "Choose at least one brand that offers this category.";
    setFieldErrors(errors);
    const keys = Object.keys(errors) as CategoryField[];
    if (keys.length) {
      setFormError(
        `Please fix: ${keys.map((k) => `${FIELD_LABELS[k] || k} — ${errors[k]}`).join(" ")}`,
      );
      const firstTab = (Object.keys(TAB_FIELDS) as FormTab[]).find((t) => TAB_FIELDS[t].includes(keys[0]));
      if (firstTab) setActiveTab(firstTab);
      return;
    }
    setSaving(true);
    try {
      const mediaFolder = editingOriginal?.id || crypto.randomUUID();
      if (iconFile) {
        form.iconUrl = await uploadCategoryMedia(iconFile, 'icon', mediaFolder);
        setFormData(current => ({ ...current, iconUrl: form.iconUrl || '' }));
        setIconFile(null);
      }
      if (carFile) {
        form.imageUrl = await uploadCategoryMedia(carFile, 'car', mediaFolder);
        setFormData(current => ({ ...current, imageUrl: form.imageUrl || '' }));
        setCarFile(null);
      }
      for (const brand of BRAND_IMAGE_BRANDS) {
        const file = brandFiles[brand.id];
        if (!file) continue;
        const url = await uploadCategoryMedia(file, 'car', mediaFolder);
        form.brandImages = { ...(form.brandImages ?? {}), [brand.id]: url };
        setFormData(current => ({ ...current, brandImages: { ...current.brandImages, [brand.id]: url } }));
        setBrandFiles(current => ({ ...current, [brand.id]: null }));
      }
      const { renamed } = await saveCategory(form, editingOriginal);
      setShowModal(false);
      showToast(
        editingOriginal
          ? `Vehicle category "${form.name.trim()}" updated${renamed ? ` (${renamed} linked record${renamed === 1 ? "" : "s"} renamed)` : ""}.`
          : `Vehicle category "${form.name.trim()}" created.`,
      );
    } catch (err) {
      setFormError(err instanceof Error ? err.message : actionError(err));
    } finally {
      setSaving(false);
    }
  };

  // Hide or show a category on this brand's site only.
  const handleToggleStatus = async (cat: VehicleCategory) => {
    if (statusBusyId) return;
    const newStatus = categoryStatusForBrand(cat, brand) === "Active" ? "Inactive" : "Active";
    setStatusBusyId(cat.id);
    try {
      await setCategoryBrandStatus(cat, brand, newStatus);
      showToast(
        newStatus === "Inactive"
          ? `"${cat.name}" is hidden from new ${brandName} bookings.`
          : `"${cat.name}" is available on ${brandName} again.`,
      );
    } catch (err) {
      showToast(actionError(err), "error");
    } finally {
      setStatusBusyId(null);
    }
  };

  // A category offered by other brands is only taken off this brand; one used by this brand alone is deleted.
  const deleteRemovesOnlyFromBrand = (cat: VehicleCategory) => brandsOfCategory(cat).some((b) => b !== brand);

  // Delete handling
  const handleDeleteConfirm = async () => {
    if (!deleteTarget || deleting) return;
    setDeleting(true);
    setDeleteError(null);
    try {
      if (deleteRemovesOnlyFromBrand(deleteTarget)) {
        await setCategoryBrand(deleteTarget, brand, false);
        showToast(`"${deleteTarget.name}" removed from ${brandName}. Other brands still offer it.`);
      } else {
        await deleteCategory(deleteTarget, fleet);
        showToast(`Vehicle category "${deleteTarget.name}" removed.`);
      }
      setDeleteTarget(null);
    } catch (err) {
      setDeleteError(actionError(err));
    } finally {
      setDeleting(false);
    }
  };

  // Upload one car picture for this brand straight from its row.
  const pickRowImage = (cat: VehicleCategory) => {
    imageTarget.current = cat;
    imageInput.current?.click();
  };
  const handleRowImage = async (file: File | undefined) => {
    const cat = imageTarget.current;
    imageTarget.current = null;
    if (!file || !cat) return;
    const bad = categoryMediaProblem(file);
    if (bad) return showToast(`${file.name}: ${bad}`, "error");
    setImageBusyId(cat.id);
    try {
      const result = await compressCategoryImage(file, "car", cat.name);
      const url = await uploadCategoryMedia(result.file, "car", cat.id);
      await setCategoryImage(cat, url, brand);
      showToast(`${brandName} car image updated for "${cat.name}".`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : actionError(err), "error");
    } finally {
      setImageBusyId(null);
    }
  };

  const handleAddExisting = async (cat: VehicleCategory) => {
    if (brandBusyId) return;
    setBrandBusyId(cat.id);
    try {
      await setCategoryBrand(cat, brand, true);
      showToast(`"${cat.name}" is now offered on ${brandName}.`);
    } catch (err) {
      showToast(actionError(err), "error");
    } finally {
      setBrandBusyId(null);
    }
  };

  return (
    <div className={embedded ? "vc" : "vc p-6"}>
      <Toast toast={toast} />
      {showBulk ? <BulkCarImages categories={brandCategories} brand={brand} onClose={() => setShowBulk(false)} onDone={(message) => showToast(message)} /> : null}
      {loadError && <ErrorBanner message={loadError} onRetry={() => setRetryKey((k) => k + 1)} />}
      <input ref={imageInput} type="file" accept="image/png,image/jpeg,image/webp" className="hidden"
        onChange={(e) => { void handleRowImage(e.target.files?.[0]); e.target.value = ""; }} />

      {/* Brand tabs: each brand manages its own categories and car images */}
      <div className="vc-bar">
        <div role="tablist" aria-label="Brand" className="vc-brands">
          {BRAND_IMAGE_BRANDS.map((b) => {
            const on = b.id === brand;
            const count = categories.filter((c) => categoryOffersBrand(c, b.id)).length;
            return (
              <button key={b.id} role="tab" type="button" aria-selected={on} onClick={() => changeBrand(b.id)} className="vc-brand">
                <i aria-hidden="true" style={{ background: BRAND_ACCENT[b.id] }} />
                {b.name}
                <span>{count}</span>
              </button>
            );
          })}
        </div>
        <div className="vc-bar-actions">
          <button type="button" className="vc-btn" onClick={() => setShowAddExisting(true)} disabled={!notOffered.length}>
            Add existing category{notOffered.length ? ` (${notOffered.length})` : ""}
          </button>
          <button type="button" className="vc-btn vc-btn--primary" onClick={handleOpenAdd}>
            <Icon name="plus" size={15} />
            Add Vehicle Category
          </button>
        </div>
      </div>

      {/* Heading */}
      <div className="vc-head">
        {embedded ? <h2>{brandName} — Vehicle Categories</h2> : <h1>{brandName} — Vehicle Categories</h1>}
        <p>Categories and car images customers see on the {brandName} site. Changes here do not affect the other brands.</p>
      </div>

      {/* Main Content Area */}
      {loading ? (
        <div className="vc-empty">Loading vehicle categories...</div>
      ) : brandCategories.length === 0 ? (
        <div className="vc-empty">
          <Icon name="car" size={34} />
          <h3>No vehicle categories on {brandName} yet.</h3>
          <div className="vc-bar-actions">
            {notOffered.length ? <button type="button" className="vc-btn" onClick={() => setShowAddExisting(true)}>Add existing category</button> : null}
            <button type="button" className="vc-btn vc-btn--primary" onClick={handleOpenAdd}>
              <Icon name="plus" size={15} />
              Add Vehicle Category
            </button>
          </div>
        </div>
      ) : (
        <>
          {/* Controls: search, status (with its counts), sort */}
          <div className="vc-tools">
            <label className="vc-search">
              <Icon name="search" size={15} />
              <input type="text" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search category name, code..." aria-label="Search categories" />
            </label>
            <div className="vc-filter" role="group" aria-label="Status">
              {(["All", "Active", "Inactive"] as const).map((value) => (
                <button key={value} type="button" aria-pressed={statusFilter === value} onClick={() => setStatusFilter(value)}>
                  {value}
                  <span>{value === "All" ? brandCategories.length : brandCategories.filter((c) => categoryStatusForBrand(c, brand) === value).length}</span>
                </button>
              ))}
            </div>
            <div className="vc-tools-end">
              <p className="vc-fleet"><b>{vehicles.length}</b> <span>Total Vehicles</span></p>
              <select value={sortBy} onChange={(e) => setSortBy(e.target.value as typeof sortBy)} aria-label="Sort">
                <option value="order">Display Order</option>
                <option value="name">Category Name</option>
                <option value="seats">Seating Capacity</option>
              </select>
            </div>
          </div>

          {/* One card per category: every car stands on the same road line */}
          {filteredCategories.length === 0 ? (
            <div className="vc-empty">No vehicle categories match your search filters.</div>
          ) : (
            <ul className="vc-grid">
              {filteredCategories.map((cat) => {
                const vehicleCount = getVehicleCountForCategory(cat);
                const status = categoryStatusForBrand(cat, brand);
                const picture = carImageForBrand(cat, brand) || cat.iconUrl;
                const otherBrands = brandsOfCategory(cat).filter((b) => b !== brand);
                const title = cat.description?.trim() || cat.name;
                return (
                  <li key={cat.id} className="vc-card" data-off={status !== "Active" || undefined}>
                    <div className="vc-top">
                      <span className="vc-order" title="Display Order">{cat.displayOrder || "—"}</span>
                      <span className="vc-status">{status}</span>
                    </div>
                    <div className="vc-stage">
                      {picture ? (
                        <img key={picture} src={picture} alt={cat.name} loading="lazy" onError={(e) => { e.currentTarget.style.visibility = "hidden"; }} />
                      ) : (
                        <span className="vc-nophoto"><Icon name="car" size={40} />No photo</span>
                      )}
                    </div>
                    <div className="vc-road" aria-hidden="true" />
                    <div className="vc-name">
                      <h3 title={title}>{title}</h3>
                      <p>
                        {title !== cat.name ? <span>{cat.name}</span> : cat.code ? <span>{cat.code}</span> : null}
                        {cat.cngEnabled === true ? <em>CNG</em> : null}
                      </p>
                    </div>
                    <dl className="vc-facts">
                      <div><dt>Seats</dt><dd>{cat.seatingCapacity || "—"}</dd></div>
                      <div><dt>Luggage</dt><dd title={luggageText(cat.luggageCapacity)}>{luggageText(cat.luggageCapacity)}</dd></div>
                      <div><dt>Vehicles</dt><dd>{vehicleCount}</dd></div>
                    </dl>
                    <div className="vc-actions">
                      <button type="button" onClick={() => handleOpenEdit(cat)}>Edit</button>
                      <button type="button" onClick={() => pickRowImage(cat)} disabled={imageBusyId === cat.id} title={`Upload the car image shown on ${brandName}`}>
                        {imageBusyId === cat.id ? "Uploading…" : "Image"}
                      </button>
                      <button type="button" className={status === "Active" ? "vc-pause" : "vc-resume"} onClick={() => handleToggleStatus(cat)} disabled={statusBusyId === cat.id}>
                        {status === "Active" ? "Deactivate" : "Activate"}
                      </button>
                      <button type="button" className="vc-drop" onClick={() => { setDeleteError(null); setDeleteTarget(cat); }}>
                        {otherBrands.length ? "Remove" : "Delete"}
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </>
      )}

      {/* Add / Edit Category Modal */}
      {showModal && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white rounded-2xl max-w-5xl w-full shadow-2xl overflow-hidden my-8">
            {/* Modal Header */}
            <div className="px-6 py-4 border-b border-line flex items-center justify-between bg-surface-2">
              <div>
                <h3 className="text-[16px] font-bold text-ink">
                  {isEditing ? `Edit Vehicle Category — ${brandName}` : `+ Add Vehicle Category — ${brandName}`}
                </h3>
              </div>

              <button
                type="button"
                onClick={() => setShowModal(false)}
                disabled={saving}
                aria-label="Close"
                className="w-8 h-8 rounded-full bg-gray-100 hover:bg-gray-200 flex items-center justify-center text-gray-500 font-bold text-sm disabled:opacity-40"
              >
                ✕
              </button>
            </div>

            {/* Form: one screen, grouped into cards — details and specs on the left, the car image on the right, availability below. */}
            <form onSubmit={handleSave} noValidate>
              <fieldset disabled={saving} className="p-5 max-h-[70vh] overflow-y-auto min-w-0 space-y-4 bg-gray-50">
                {formError && (
                  <div className="p-3 bg-red-50 border border-red-200 text-red-700 rounded-xl text-xs font-semibold">
                    ⚠️ {formError}
                  </div>
                )}

                <div className="grid grid-cols-1 lg:grid-cols-5 gap-4 items-start">
                  <div className="lg:col-span-3 space-y-4">
                    <section className="rounded-xl border border-line bg-white p-4 space-y-3" aria-label="Category details">
                      <h4 className="text-[11px] font-bold uppercase tracking-wide text-faint">Category details</h4>
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      <div>
                        <label className="block text-[11px] font-bold text-ink mb-1">
                          Category Name *
                        </label>
                        <input
                          type="text"
                          required
                          placeholder="Sedan"
                          value={formData.name}
                          onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                          className="w-full p-2.5 border border-line rounded-lg text-[12px] focus:outline-none focus:border-brand"
                        />
                        {errNode("name")}
                      </div>

                      <div>
                        <label className="block text-[11px] font-bold text-ink mb-1">
                          Category Code
                        </label>
                        <input
                          type="text"
                          placeholder="SEDAN"
                          value={formData.code}
                          onChange={(e) => setFormData({ ...formData, code: e.target.value.toUpperCase() })}
                          className="w-full p-2.5 border border-line rounded-lg text-[12px] font-mono focus:outline-none focus:border-brand"
                        />
                        {errNode("code")}
                      </div>
                      </div>
                    <div>
                      <label className="block text-[11px] font-bold text-ink mb-1">
                        Display Text
                      </label>
                      <input
                        type="text"
                        maxLength={48}
                        placeholder="Dzire / Etios or similar"
                        value={formData.description}
                        onChange={(e) => setFormData({ ...formData, description: e.target.value })}
                        className="w-full p-2.5 border border-line rounded-lg text-[12px] focus:outline-none focus:border-brand"
                      />
                    </div>

                    </section>

                    <section className="rounded-xl border border-line bg-white p-4 space-y-3" aria-label="Vehicle specs">
                      <h4 className="text-[11px] font-bold uppercase tracking-wide text-faint">Vehicle specs</h4>
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                      <div>
                        <label className="block text-[11px] font-bold text-ink mb-1">
                          Seats *
                        </label>
                        <input
                          type="number"
                          min={1}
                          max={50}
                          required
                          value={formData.seatingCapacity}
                          onChange={(e) =>
                            setFormData({ ...formData, seatingCapacity: parseInt(e.target.value) || 0 })
                          }
                          className="w-full p-2.5 border border-line rounded-lg text-[12px] focus:outline-none focus:border-brand"
                        />
                        {errNode("seatingCapacity")}
                      </div>

                      <div>
                        <label className="block text-[11px] font-bold text-ink mb-1">
                          Luggage
                        </label>
                        <input
                          type="text"
                          placeholder="2 Large Bags"
                          value={formData.luggageCapacity}
                          onChange={(e) => setFormData({ ...formData, luggageCapacity: e.target.value })}
                          className="w-full p-2.5 border border-line rounded-lg text-[12px] focus:outline-none focus:border-brand"
                        />
                      </div>

                      <div>
                        <label className="block text-[11px] font-bold text-ink mb-1">
                          Display Order
                        </label>
                        <input
                          type="number"
                          min={1}
                          value={formData.displayOrder}
                          onChange={(e) =>
                            setFormData({ ...formData, displayOrder: parseInt(e.target.value) || 1 })
                          }
                          className="w-full p-2.5 border border-line rounded-lg text-[12px] focus:outline-none focus:border-brand"
                        />
                        {errNode("displayOrder")}
                      </div>
                    </div>
                    </section>

                    <section className="rounded-xl border border-line bg-white p-4 space-y-3" aria-label="Availability">
                      <h4 className="text-[11px] font-bold uppercase tracking-wide text-faint">Availability</h4>
                    <fieldset>
                      <legend className="mb-1.5 text-[11px] font-bold text-ink">Offered on</legend>
                      <div className="flex flex-wrap gap-4">
                        {BRAND_IMAGE_BRANDS.map((b) => {
                          const checked = formData.brands.includes(b.id);
                          const lastOne = checked && formData.brands.length === 1;
                          return (
                            <label key={b.id} className="flex items-center gap-2 text-[12px] font-semibold text-ink cursor-pointer">
                              <input
                                type="checkbox"
                                checked={checked}
                                disabled={lastOne}
                                title={lastOne ? "A category must be offered on at least one brand." : undefined}
                                onChange={(e) => setFormData(current => ({
                                  ...current,
                                  brands: e.target.checked ? [...new Set([...current.brands, b.id])] : current.brands.filter((x) => x !== b.id),
                                }))}
                                className="w-4 h-4 accent-brand"
                              />
                              {b.name}
                            </label>
                          );
                        })}
                      </div>
                    </fieldset>

                      <div className="grid grid-cols-1 md:grid-cols-2 gap-4 items-end">
                    <div>
                      <label className="block text-[11px] font-bold text-ink mb-1">Status on {brandName}</label>
                      <select
                        value={formData.status === "Inactive" || formData.brandStatus[brand] === "Inactive" ? "Inactive" : "Active"}
                        onChange={(e) => setFormData(current => {
                          const brandStatus = { ...current.brandStatus };
                          if (e.target.value === "Inactive") brandStatus[brand] = "Inactive"; else delete brandStatus[brand];
                          // Switching a globally inactive category on from here turns it on for this brand only.
                          if (e.target.value === "Active" && current.status === "Inactive") {
                            for (const b of BRAND_IMAGE_BRANDS) if (b.id !== brand) brandStatus[b.id] = "Inactive";
                            return { ...current, status: "Active", brandStatus };
                          }
                          return { ...current, brandStatus };
                        })}
                        className="w-full p-2.5 border border-line rounded-lg text-[12px] focus:outline-none focus:border-brand"
                      >
                        <option value="Active">Active (Selectable)</option>
                        <option value="Inactive">Inactive (Hidden)</option>
                      </select>
                    </div>
                    <label className="flex items-center gap-3 p-3 rounded-xl border border-line bg-gray-50 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={formData.cngEnabled === true}
                        onChange={(e) => setFormData({ ...formData, cngEnabled: e.target.checked })}
                        className="w-4 h-4 accent-brand"
                      />
                      <span className="text-[12px] font-semibold text-ink">CNG available</span>
                    </label>

                      </div>
                    </section>
                  </div>

                  <section className="lg:col-span-2 rounded-xl border border-line bg-white p-4 space-y-3" aria-label="Car images">
                    <h4 className="text-[11px] font-bold uppercase tracking-wide text-faint">{brandName} car image</h4>
                    <section aria-label="Category images" className="space-y-2">
                                            <p className="text-xs text-muted">Shown on the {brandName} site only. Without one, {brandName} uses the shared car image below.</p>
                      <div className="grid grid-cols-1 gap-3">
                        <CategoryMediaField
                          label={`${brandName} car image`}
                          kind="car"
                          plateText={formData.name}
                          value={formData.brandImages[brand] || ''}
                          file={brandFiles[brand] ?? null}
                          disabled={saving}
                          onChange={(file, clear) => {
                            setBrandFiles(current => ({ ...current, [brand]: file }));
                            if (clear) setFormData(current => { const next = { ...current.brandImages }; delete next[brand]; return { ...current, brandImages: next }; });
                          }}
                        />
                      </div>
                      <details className="pt-2 rounded-lg border border-line p-3">
                        <summary className="cursor-pointer text-[12px] font-bold text-ink">Shared artwork and other brands' car images</summary>
                        <p className="text-xs text-muted my-2">The icon and shared car image are used by every brand that has no car image of its own.</p>
                        <div className="grid grid-cols-1 gap-3">
                          <CategoryMediaField label="Category icon" kind="icon" value={formData.iconUrl} file={iconFile} disabled={saving} onChange={(file, clear) => { setIconFile(file); if (clear) setFormData(current => ({ ...current, iconUrl: '' })); }} />
                          <CategoryMediaField label="Shared car image" kind="car" plateText={formData.name} value={formData.imageUrl} file={carFile} disabled={saving} onChange={(file, clear) => { setCarFile(file); if (clear) setFormData(current => ({ ...current, imageUrl: '' })); }} />
                          {BRAND_IMAGE_BRANDS.filter((b) => b.id !== brand).map((b) => (
                            <CategoryMediaField
                              key={b.id}
                              label={`${b.name} car image`}
                              kind="car"
                              plateText={formData.name}
                              value={formData.brandImages[b.id] || ''}
                              file={brandFiles[b.id] ?? null}
                              disabled={saving}
                              onChange={(file, clear) => {
                                setBrandFiles(current => ({ ...current, [b.id]: file }));
                                if (clear) setFormData(current => { const next = { ...current.brandImages }; delete next[b.id]; return { ...current, brandImages: next }; });
                              }}
                            />
                          ))}
                        </div>
                      </details>
                      {errNode('iconUrl')}{errNode('imageUrl')}
                    </section>

                  </section>
                </div>
              </fieldset>

              {/* Modal Footer */}
              <div className="px-6 py-4 border-t border-line flex items-center justify-between bg-surface-2">
                <button
                  type="button"
                  onClick={() => setShowModal(false)}
                  disabled={saving}
                  className="px-4 py-2 border border-line rounded-lg text-[12px] font-semibold text-gray-700 hover:bg-gray-100 transition-colors disabled:opacity-50"
                >
                  Cancel
                </button>

                <button
                  type="submit"
                  disabled={saving}
                  className="px-6 py-2 text-[13px] font-semibold text-white rounded-lg shadow-sm hover:opacity-90 transition-all flex items-center gap-2 cursor-pointer disabled:opacity-50"
                  style={{ background: "#d6162a" }}
                >
                  {saving && (
                    <svg className="animate-spin h-4 w-4 text-white" fill="none" viewBox="0 0 24 24">
                      <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                      <path
                        className="opacity-75"
                        fill="currentColor"
                        d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z"
                      />
                    </svg>
                  )}
                  {saving
                    ? "Saving..."
                    : isEditing
                    ? "Update Vehicle Category"
                    : "Save Vehicle Category"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {showAddExisting && (
        <Modal
          title={`Add existing category to ${brandName}`}
          subtitle={`Categories other brands already offer. Adding one shows it on the ${brandName} site; its details stay shared.`}
          onClose={() => setShowAddExisting(false)}
          size="md"
          footer={<Button variant="primary" onClick={() => setShowAddExisting(false)}>Done</Button>}
        >
          {notOffered.length === 0 ? (
            <p className="text-[12px] text-muted">Every category is already offered on {brandName}.</p>
          ) : (
            <ul className="divide-y divide-line rounded-xl border border-line">
              {notOffered.map((c) => (
                <li key={c.id} className="flex items-center justify-between gap-3 p-3">
                  <div className="min-w-0">
                    <p className="truncate text-[13px] font-bold text-ink">{c.description?.trim() || c.name}</p>
                    <p className="text-[11px] text-muted">{c.name} · {c.seatingCapacity} seats · on {brandsOfCategory(c).map(brandLabel).join(", ") || "no brand"}</p>
                  </div>
                  <Button onClick={() => handleAddExisting(c)} disabled={brandBusyId === c.id}>{brandBusyId === c.id ? "Adding…" : `Add to ${brandName}`}</Button>
                </li>
              ))}
            </ul>
          )}
        </Modal>
      )}

      {deleteTarget && (
        <ConfirmDialog
          title={deleteRemovesOnlyFromBrand(deleteTarget) ? `Remove "${deleteTarget.name}" from ${brandName}?` : `Delete "${deleteTarget.name}"?`}
          message={deleteRemovesOnlyFromBrand(deleteTarget)
            ? `The category stops being offered on ${brandName}. ${brandsOfCategory(deleteTarget).filter((b) => b !== brand).map(brandLabel).join(" and ")} keep it, and you can add it back later with “Add existing category”.`
            : "Only this brand offers it, so the category is removed permanently. It can only be deleted when no vehicle, fare rule, service, tour package or coupon uses it — otherwise deactivate it to hide it from new bookings."}
          confirmLabel={deleteRemovesOnlyFromBrand(deleteTarget) ? `Remove from ${brandName}` : "Delete Category"}
          danger
          busy={deleting}
          error={deleteError}
          onConfirm={handleDeleteConfirm}
          onCancel={() => setDeleteTarget(null)}
        />
      )}
    </div>
  );
}
