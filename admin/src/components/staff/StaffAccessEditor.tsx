import { useEffect, useMemo, useRef, useState } from "react";
import {
  ACCOUNT_ACTIONS,
  ACCOUNT_TYPES,
  DUTY_ACTIONS,
  LIMITED_MODULES,
  MASTER_ONLY_MODULES,
  MODULE_ACTIONS,
  STAFF_PRESETS,
  accessProblems,
  describeRequirement,
  missingRequirements,
  normalizeMatrix,
  presetAccess,
  withRequirements,
  type AccountAction,
  type AccountType,
  type DutyAction,
  type FlagGroup,
  type ModuleAction,
  type Requirement,
  type StaffMatrix,
  type StaffModule,
  type StaffPreset,
  type StaffStatus,
} from "../../config/permissions";
import {
  StaffActionError,
  saveStaffProfile,
  validateStaffIdentity,
  type StaffAccount,
  type StaffErrorKind,
  type StaffRole,
  type StaffSaveResult,
} from "../../services/staffService";
import {
  ACCESS_LEVELS,
  USERNAME_RULE,
  joinBranch,
  levelActions,
  moduleCounts,
  moduleLevel,
  splitBranch,
  strongPassword,
  suggestUsername,
  takenUsernames,
} from "../../domain/staffAccess";
import { parseIndianMobile } from "../../utils/phone";
import { presetPolicy } from "./rolePresets";
import { STAFF_FLAGS } from "../../config/permissions";
import { RIGHT_TEXT } from "../../domain/leadSettingsHelp";
import { newId } from "../../services/callables";
import { ConfirmDialog } from "../Feedback";
import Icon from "../ui/Icon";

const ACTION_LABEL: Record<ModuleAction, string> = {
  view: "View",
  create: "Create",
  edit: "Edit",
  approve: "Approve",
  export: "Export",
  send: "Send",
};

export { ROLE_PRESETS_META, MODULE_GROUPS, type RolePresetMeta } from "./rolePresets";
import { ROLE_PRESETS_META, MODULE_GROUPS, type RolePresetMeta } from "./rolePresets";
import { partnerLabel } from "../../domain/partnerLabels";
import { displayName } from "../../utils/displayFormat";
import InfoTip from "../ui/InfoTip";
import "../../styles/staffEditor.css";

const SHIFT_OPTIONS = [
  "General Day Shift (09:00 AM – 06:00 PM)",
  "Morning Shift (06:00 AM – 02:00 PM)",
  "Evening Shift (02:00 PM – 10:00 PM)",
  "Night Shift / After-Hours (10:00 PM – 06:00 AM)",
];

const HUB_OPTIONS = [
  "Coimbatore HQ",
  "Madurai Hub",
  "Chennai Airport Desk",
  "Trichy Hub",
  "Salem Hub",
  "Main Office",
];

interface Draft {
  username: string;
  password: string;
  confirmPassword: string;
  name: string;
  phone: string;
  email: string;
  contactEmail: string;
  shift: string;
  hub: string;
  preset: StaffPreset;
  /** Custom role (staff_roles) this Staff ID uses; "" for a built-in preset. */
  customRoleId: string;
  customRoleName: string;
  accountStatus: "Invited" | "Active";
  matrix: StaffMatrix;
  duty: DutyAction[];
  adminNotes: string;
  reason: string;
}

const clone = (m: StaffMatrix) => normalizeMatrix(JSON.parse(JSON.stringify(m)));
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const isPreset = (v: string): v is StaffPreset => (STAFF_PRESETS as readonly string[]).includes(v);
const cellAllowed = (m: StaffModule, a: ModuleAction) =>
  !MASTER_ONLY_MODULES.includes(m) && (!LIMITED_MODULES[m] || LIMITED_MODULES[m]!.includes(a));
const metaOf = (preset: string): RolePresetMeta | undefined => ROLE_PRESETS_META.find((r) => r.preset === preset);
const POLICY_TEXT = { none: "Numbers masked", temporary: "Temporary reveal", "on approval": "Reveal on approval" } as const;

function initialDraft(account: StaffAccount | null, startPreset: StaffPreset, taken: ReadonlySet<string>): Draft {
  const p = account?.profile;
  if (!account || !p) {
    const preset = presetAccess(startPreset);
    const pass = strongPassword();
    return {
      username: suggestUsername("", metaOf(startPreset)?.prefix ?? "staff", taken),
      password: pass,
      confirmPassword: pass,
      name: "",
      phone: "",
      email: "",
      contactEmail: "",
      shift: SHIFT_OPTIONS[0],
      hub: HUB_OPTIONS[0],
      preset: startPreset,
      customRoleId: "",
      customRoleName: "",
      accountStatus: "Active",
      matrix: preset.matrix,
      duty: preset.duty,
      adminNotes: "",
      reason: "",
    };
  }
  // Existing values are kept exactly as saved: hub / shift from "Hub · Shift", an unknown preset stays "Custom".
  const { hub, shift } = splitBranch(p.branch || "");
  return {
    username: account.username ?? "",
    password: "",
    confirmPassword: "",
    name: account.name,
    phone: p.phone,
    email: account.email,
    contactEmail: account.contactEmail || p.contactEmail || "",
    shift,
    hub,
    preset: isPreset(p.preset) ? p.preset : "Custom",
    customRoleId: p.customRoleId,
    customRoleName: p.customRoleName,
    accountStatus: p.accountStatus === "Active" ? "Active" : "Invited",
    matrix: clone(p.matrix),
    duty: [...p.duty],
    adminNotes: p.adminNotes,
    reason: "",
  };
}

export default function StaffAccessEditor({
  account,
  accounts,
  customRoles,
  startPreset = "Booking & Enquiry Executive",
  pendingRole,
  onPendingRoleUsed,
  onClose,
  onSaved,
  onOpenCustomRole,
}: {
  account: StaffAccount | null;
  /** Every admin account (login IDs and mobiles already in use). */
  accounts: StaffAccount[];
  /** Custom roles; null while they are still loading. */
  customRoles: StaffRole[] | null;
  /** Preset a new Staff ID starts with. */
  startPreset?: StaffPreset;
  /** A custom role created from this drawer: selected as soon as it is saved (no wait for the list to refresh). */
  pendingRole?: StaffRole | null;
  onPendingRoleUsed?: () => void;
  onClose: () => void;
  onSaved: (
    result: StaffSaveResult,
    created: boolean,
    who: { name: string; email: string },
    creds?: { username: string; password?: string; shift?: string; role?: string }
  ) => void;
  onOpenCustomRole?: () => void;
}) {
  const editing = !!account;
  const taken = useMemo(() => takenUsernames(accounts.filter((a) => a.uid !== account?.uid)), [accounts, account]);
  const [initial] = useState(() => initialDraft(account, startPreset, taken));
  // A typed login ID is never overwritten by the name-based suggestion.
  const [usernameEdited, setUsernameEdited] = useState(false);
  const panelRef = useRef<HTMLDivElement>(null);
  const [baseVersion] = useState(() => account?.profile?.accessVersion ?? 0);
  const [d, setD] = useState<Draft>(initial);
  const [activeStep, setActiveStep] = useState<1 | 2 | 3>(1);
  const [added, setAdded] = useState<Requirement[]>([]);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<{ kind: StaffErrorKind; message: string } | null>(null);
  const [requestId] = useState(() => newId("staff"));
  const [touched, setTouched] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [enabledOnly, setEnabledOnly] = useState(false);

  const dirty = !same(d, initial);
  const status: StaffStatus = editing ? account!.profile?.accountStatus ?? "Inactive" : d.accountStatus;

  // Real-time identity & credentials check
  const identityErrors = validateStaffIdentity({
    ...d,
    email: editing ? d.email : `${d.username.trim().toLowerCase()}@staff.nesam.invalid`,
    contactEmail: d.contactEmail,
  });

  const loginId = d.username.trim().toLowerCase();
  const phoneKey = parseIndianMobile(d.phone);
  const phoneTaken = !!phoneKey && accounts.some((a) => a.uid !== account?.uid && a.profile?.phone === phoneKey);
  if (phoneTaken && !identityErrors.phone) identityErrors.phone = "This mobile number already has a Staff ID.";
  const credentialError = !editing
    ? !USERNAME_RULE.test(loginId)
      ? "Login ID must be 3–32 characters, start with a letter, and use letters, numbers, dots, underscores or hyphens."
      : taken.has(loginId)
      ? `The login ID "${loginId}" is already in use. Choose another one.`
      : d.password.length < 8 || d.password.length > 128
      ? "Use a password between 8 and 128 characters."
      : d.password !== d.confirmPassword
      ? "Passwords do not match."
      : ""
    : "";

  const missing = useMemo(() => missingRequirements(d.matrix, d.duty), [d.matrix, d.duty]);
  const problems = useMemo(
    () => accessProblems(d.matrix, d.duty, status).filter((p) => !p.startsWith("Missing ")),
    [d.matrix, d.duty, status]
  );
  const reasonError = editing && d.reason.trim().length < 5 ? "Record why this access is changing (at least 5 characters)." : "";
  const step1Blocked = Object.keys(identityErrors).length > 0 || !!credentialError;
  const blocked = step1Blocked || missing.length > 0 || problems.length > 0 || !!reasonError;

  // Before unload warning
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  // Escape closes the drawer (only when it is the top dialog), focus starts inside it, Tab stays inside, and focus returns.
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    const panel = panelRef.current;
    panel?.querySelector<HTMLElement>("input,select,button:not([aria-label='Close']):not(.inf-btn)")?.focus({ preventScroll: true });
    const onKey = (e: KeyboardEvent) => {
      const dialogs = document.querySelectorAll('[role="dialog"][aria-modal="true"]');
      if (dialogs[dialogs.length - 1] !== panelRef.current) return;
      if (e.key === "Escape") { e.preventDefault(); closeRef.current(); return; }
      if (e.key !== "Tab" || !panelRef.current) return;
      const items = Array.from(panelRef.current.querySelectorAll<HTMLElement>('a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled])')).filter((n) => n.offsetParent !== null);
      if (!items.length) return;
      const first = items[0], last = items[items.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    };
    document.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("keydown", onKey); if (previous?.isConnected) previous.focus({ preventScroll: true }); };
  }, []);

  const prefixOf = (x: Pick<Draft, "preset" | "customRoleId">) => {
    const base = x.customRoleId ? [...(customRoles ?? []), ...localRoles].find((r) => r.id === x.customRoleId)?.basePreset ?? "" : x.preset;
    return metaOf(base)?.prefix ?? "staff";
  };

  // The login ID follows the name until it is typed by hand.
  const handleNameChange = (name: string) => {
    setD((curr) => ({ ...curr, name, ...(editing || usernameEdited ? {} : { username: suggestUsername(name, prefixOf(curr), taken) }) }));
  };

  const regeneratePassword = () => {
    const pass = strongPassword();
    setD((curr) => ({ ...curr, password: pass, confirmPassword: pass }));
    setShowPassword(false);
  };

  const update = (next: { matrix: StaffMatrix; duty: DutyAction[] }, granting: boolean) => {
    if (granting) {
      const r = withRequirements(next.matrix, next.duty);
      setAdded(r.added);
      setD((x) => ({ ...x, matrix: r.matrix, duty: r.duty }));
    } else {
      setAdded([]);
      setD((x) => ({ ...x, matrix: next.matrix, duty: next.duty }));
    }
  };

  const toggleModule = (m: StaffModule, a: ModuleAction, on: boolean) => {
    const matrix = clone(d.matrix);
    const row = matrix.modules[m] ?? [];
    matrix.modules[m] = on ? MODULE_ACTIONS.filter((x) => x === a || row.includes(x)) : a === "view" ? [] : row.filter((x) => x !== a);
    update({ matrix, duty: d.duty }, on);
  };

  const toggleDuty = (k: DutyAction, on: boolean) =>
    update(
      {
        matrix: d.matrix,
        duty: on ? DUTY_ACTIONS.map(([x]) => x).filter((x) => x === k || d.duty.includes(x)) : d.duty.filter((x) => x !== k),
      },
      on
    );

  const toggleControl = (t: AccountType, a: AccountAction, on: boolean) => {
    const matrix = clone(d.matrix);
    const row = matrix.accountControls[t] ?? [];
    matrix.accountControls[t] = on ? ACCOUNT_ACTIONS.filter((x) => x === a || row.includes(x)) : row.filter((x) => x !== a);
    update({ matrix, duty: d.duty }, on);
  };

  const toggleFlag = (g: FlagGroup, k: string, on: boolean) => {
    const matrix = clone(d.matrix);
    matrix[g][k] = on;
    update({ matrix, duty: d.duty }, on);
  };

  const setLimit = (v: string) => {
    const n = Math.max(0, Math.round(Number(v) || 0));
    const matrix = clone(d.matrix);
    matrix.bankLimit = n;
    update({ matrix, duty: d.duty }, n > d.matrix.bankLimit);
  };

  const choosePreset = (p: StaffPreset) => {
    const next = presetAccess(p);
    setAdded([]);
    setD((x) => ({
      ...x,
      preset: p,
      customRoleId: "",
      customRoleName: "",
      ...(editing || usernameEdited ? {} : { username: suggestUsername(x.name, metaOf(p)?.prefix ?? "staff", taken) }),
      matrix: next.matrix,
      duty: next.duty,
    }));
  };

  /** A custom role starts from its base preset's modules and duties; an older role without one keeps the current access. */
  const chooseCustomRole = (role: StaffRole) => {
    const base = isPreset(role.basePreset) && role.basePreset !== "Custom" ? role.basePreset : null;
    const next = base ? presetAccess(base) : { matrix: d.matrix, duty: d.duty };
    setAdded([]);
    setD((x) => ({
      ...x,
      preset: "Custom",
      customRoleId: role.id,
      customRoleName: role.name,
      ...(editing || usernameEdited ? {} : { username: suggestUsername(x.name, metaOf(base ?? "")?.prefix ?? "staff", taken) }),
      matrix: next.matrix,
      duty: next.duty,
    }));
  };

  // A role created from this drawer is selected straight away, from the saved role itself, and listed until the
  // role list catches up.
  const [localRoles, setLocalRoles] = useState<StaffRole[]>([]);
  const shownRoles = useMemo(() => {
    const list = customRoles ?? [];
    return [...list, ...localRoles.filter((r) => !list.some((x) => x.id === r.id))];
  }, [customRoles, localRoles]);
  useEffect(() => {
    if (!pendingRole) return;
    setLocalRoles((l) => (l.some((r) => r.id === pendingRole.id) ? l : [...l, pendingRole]));
    chooseCustomRole(pendingRole);
    onPendingRoleUsed?.();
  }, [pendingRole]); // eslint-disable-line react-hooks/exhaustive-deps

  const setLevel = (m: StaffModule, level: (typeof ACCESS_LEVELS)[number]) => {
    const matrix = clone(d.matrix);
    matrix.modules[m] = levelActions(m, level);
    update({ matrix, duty: d.duty }, level !== "Off");
  };

  const missingRole = editing && !!d.customRoleId && customRoles !== null && !shownRoles.some((r) => r.id === d.customRoleId);

  const close = () => {
    if (saving) return;
    if (dirty) setConfirmDiscard(true);
    else onClose();
  };
  const closeRef = useRef(close);
  closeRef.current = close;

  const save = async () => {
    if (saving) return;
    setTouched(true);
    if (step1Blocked) { setActiveStep(1); return; }
    if (blocked) return;
    setSaving(true);
    setError(null);
    try {
      // Hub and shift are saved on every edit; an untouched legacy free-text branch is sent back unchanged.
      const before = account?.profile ? splitBranch(account.profile.branch || "") : null;
      const hubShiftChanged = !before || before.hub !== d.hub.trim() || before.shift !== d.shift.trim();
      const branchValue = hubShiftChanged ? joinBranch(d.hub, d.shift) : account!.profile!.branch;
      const result = await saveStaffProfile({
        ...(editing
          ? { uid: account!.uid, expectedVersion: baseVersion }
          : {
              accountStatus: "Active",
              requestId,
              username: loginId,
              password: d.password,
            }),
        name: d.name,
        phone: phoneKey ?? d.phone,
        email: editing ? d.email : `${loginId}@staff.nesam.invalid`,
        contactEmail: d.contactEmail,
        branch: branchValue,
        preset: d.preset,
        access: d.matrix,
        duty: d.duty,
        reason: d.reason,
        ...(!editing || d.customRoleId !== initial.customRoleId ? { customRoleId: d.customRoleId } : {}),
        ...(!editing || d.adminNotes !== initial.adminNotes ? { adminNotes: d.adminNotes.trim() } : {}),
      });

      const roleLabel = d.customRoleId ? d.customRoleName : d.preset;
      const creds = !editing ? { username: loginId, password: d.password, shift: d.shift, role: roleLabel } : undefined;
      setD((curr) => ({ ...curr, password: "", confirmPassword: "" }));
      onSaved(result, !editing, { name: d.name.trim(), email: d.email.trim().toLowerCase() }, creds);
    } catch (e) {
      setError(
        e instanceof StaffActionError
          ? { kind: e.kind, message: e.message }
          : { kind: "service", message: "The server did not confirm the save. Your entries are kept; try again." }
      );
    } finally {
      setSaving(false);
    }
  };

  const counts = useMemo(() => moduleCounts(d.matrix), [d.matrix]);
  const revealMode = d.matrix.privacy.temporaryReveal ? "Temporary reveal" : d.matrix.privacy.requestApproval ? "Reveal on approval" : "Numbers masked";

  return (
    <>
      <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4" onMouseDown={(e) => { if (e.target === e.currentTarget) close(); }}>
        <div ref={panelRef} role="dialog" aria-modal="true" aria-labelledby="staff-editor-title" className="sfe w-full sm:max-w-3xl min-w-0 bg-white h-[min(760px,calc(100dvh-2rem))] rounded-2xl overflow-hidden shadow-2xl flex flex-col fade-slide-in">
          {/* Drawer Header */}
          <div className="sfe-head">
            <span className="sfe-icon"><Icon name="user-round-plus" size={17} /></span>
            <div className="sfe-title">
              <h2 id="staff-editor-title">
                {editing ? `Edit Access · ${displayName(account!.name) || account!.email}` : "Create staff login ID"}
              </h2>
              {editing ? (
                <p>{`${account!.profile?.staffCode ?? ""} · ${status}`}</p>
              ) : (
                <InfoTip title="Create staff login ID" how="The login ID is suggested from the name; you can type your own." />
              )}
            </div>
            <button type="button" onClick={close} disabled={saving} aria-label="Close" className="sfe-close">
              <Icon name="x" size={16} />
            </button>
          </div>

          {/* 3-Step Navigation Bar */}
          <nav aria-label="Steps" className="sfe-tabs">
            <button type="button" aria-current={activeStep === 1 ? "step" : undefined} onClick={() => setActiveStep(1)}>
              <i>1</i>
              <span>Profile &amp; role</span>
            </button>
            <button type="button" aria-current={activeStep === 2 ? "step" : undefined}
              onClick={() => {
                setTouched(true);
                if (!step1Blocked) setActiveStep(2);
              }}>
              <i>2</i>
              <span>Modules ({counts.enabled}/{counts.available})</span>
            </button>
            <button type="button" aria-current={activeStep === 3 ? "step" : undefined}
              onClick={() => {
                setTouched(true);
                if (!step1Blocked) setActiveStep(3);
              }}>
              <i>3</i>
              <span>Duty &amp; privacy</span>
            </button>
          </nav>

          {/* Drawer Scrollable Body */}
          <div className="sfe-body">
            {error && (
              <div
                role="alert"
                className={`m-4 p-3 rounded-xl border text-xs ${
                  error.kind === "service"
                    ? "bg-amber-50 border-amber-200 text-amber-900"
                    : "bg-red-50 border-red-200 text-red-700"
                }`}
              >
                <strong className="block mb-0.5">
                  {error.kind === "service"
                    ? "Server not reachable"
                    : error.kind === "permission"
                    ? "Not permitted"
                    : error.kind === "conflict"
                    ? "Changed by someone else"
                    : "Check the details"}
                </strong>
                {error.message}
              </div>
            )}

            {/* ── STEP 1: IDENTITY, CREDENTIALS & ROLE PRESETS ── */}
            {activeStep === 1 && (
              <div className="fade-in">
                <section className="sfe-block sfe-grid">
                  <div className="sfe-field">
                    <label>Full name *</label>
                    <input type="text" value={d.name} onChange={(e) => handleNameChange(e.target.value)} placeholder="e.g., Rajesh Kumar" className="sfe-input" />
                    {touched && identityErrors.name && <p className="sfe-error">{identityErrors.name}</p>}
                  </div>

                  <div className="sfe-field">
                    <label>Mobile number *</label>
                    <div className="sfe-box">
                      <span>+91</span>
                      <input type="tel" inputMode="tel" maxLength={18} value={d.phone} onChange={(e) => setD({ ...d, phone: e.target.value })} placeholder="10-digit mobile (+91 optional)" />
                    </div>
                    {touched && identityErrors.phone && <p className="sfe-error">{identityErrors.phone}</p>}
                  </div>

                  <div className="sfe-field">
                    <label>Email ID (optional)</label>
                    <input type="email" value={d.contactEmail} onChange={(e) => setD({ ...d, contactEmail: e.target.value })} placeholder="staff@nesamtravels.com" className="sfe-input" />
                    {touched && identityErrors.contactEmail && <p className="sfe-error">{identityErrors.contactEmail}</p>}
                  </div>

                  <div className="sfe-field">
                    <label>Branch / hub</label>
                    <input type="text" list="hub-options" value={d.hub} onChange={(e) => setD({ ...d, hub: e.target.value })} placeholder="e.g. Coimbatore HQ" className="sfe-input" />
                    <datalist id="hub-options">
                      {HUB_OPTIONS.map((h) => (
                        <option key={h} value={h} />
                      ))}
                    </datalist>
                  </div>

                  {/* Working Shift Selector */}
                  <div className="sfe-field sfe-wide">
                    <label>Assigned working shift</label>
                    <input type="text" list="shift-options" value={d.shift} onChange={(e) => setD({ ...d, shift: e.target.value })} placeholder="e.g. General Day Shift (09:00 AM – 06:00 PM)" className="sfe-input" />
                    <datalist id="shift-options">
                      {SHIFT_OPTIONS.map((s) => (
                        <option key={s} value={s} />
                      ))}
                    </datalist>
                  </div>
                </section>

                {/* Login ID & one-time password (new Staff IDs). Existing passwords are never shown. */}
                <section className="sfe-block">
                  {!editing ? (
                    <>
                      <div className="sfe-blockhead">
                        <h3>Login ID &amp; one-time password</h3>
                        <InfoTip title="Login ID & one-time password" how="After the Staff ID is created you can copy the sign-in details once. Passwords are not stored or shown again; use Reset password in the profile later." />
                      </div>
                      <div className="sfe-grid">
                        <div className="sfe-field">
                          <label htmlFor="staff-login-id">Login ID *</label>
                          <div className="sfe-box">
                            <span>@</span>
                            <input id="staff-login-id" type="text" autoComplete="off" spellCheck={false} value={d.username}
                              onChange={(e) => { setUsernameEdited(true); setD({ ...d, username: e.target.value.toLowerCase().replace(/\s+/g, "") }); }}
                              maxLength={32} />
                          </div>
                          {usernameEdited && (
                            <button type="button" onClick={() => { setUsernameEdited(false); setD((x) => ({ ...x, username: suggestUsername(x.name, prefixOf(x), taken) })); }}
                              className="sfe-link">Use suggestion</button>
                          )}
                        </div>
                        <div className="sfe-field">
                          <label htmlFor="staff-password">One-time password *</label>
                          <div className="sfe-box">
                            <input id="staff-password" type={showPassword ? "text" : "password"} autoComplete="new-password" value={d.password}
                              onChange={(e) => setD({ ...d, password: e.target.value, confirmPassword: e.target.value })} />
                            <button type="button" onClick={() => setShowPassword(!showPassword)} aria-label={showPassword ? "Hide password" : "Show password"} className="sfe-eye">
                              <Icon name={showPassword ? "eye-off" : "eye"} size={14} />
                            </button>
                            <button type="button" onClick={regeneratePassword} title="Generate a new strong password" className="sfe-new">New</button>
                          </div>
                        </div>
                      </div>
                      {touched && credentialError && <p role="alert" className="sfe-error">{credentialError}</p>}
                    </>
                  ) : (
                    <>
                      <div className="sfe-blockhead">
                        <span className="min-w-0 break-all"><b>Login ID: </b>@{account!.username || account!.email}</span>
                        <InfoTip title="Login ID" how="The login ID is fixed. To issue a new password, use Reset password in the profile." />
                      </div>
                    </>
                  )}
                </section>

                {/* Role presets: one ticked list */}
                <section className="sfe-block">
                  <div className="sfe-blockhead sfe-blockhead--split">
                    <h3>Select Nesam Cabs role preset</h3>
                    {onOpenCustomRole && (
                      <button type="button" onClick={onOpenCustomRole} className="sfe-link">
                        <Icon name="plus" size={12} />
                        <span>Add extra role</span>
                      </button>
                    )}
                  </div>
                  {missingRole && (
                    <p role="alert" className="mb-2 p-2.5 rounded-xl bg-amber-50 border border-amber-200 text-[11px] text-amber-900">
                      The custom role “{d.customRoleName || d.customRoleId}” assigned to this Staff ID no longer exists. Its saved modules are kept; choose a role below to change it.
                    </p>
                  )}
                  <div className="sfe-roles" role="radiogroup" aria-label="Role">
                    {ROLE_PRESETS_META.map((meta) => {
                      const isSelected = !d.customRoleId && d.preset === meta.preset;
                      const pol = presetPolicy(meta.preset);
                      return (
                        <button key={meta.id} type="button" role="radio" aria-checked={isSelected} onClick={() => choosePreset(meta.preset)} className="sfe-role">
                          <i className="sfe-dot" aria-hidden="true" />
                          <span className="sfe-role-text">
                            <strong>{displayName(meta.name)}</strong>
                            <small>{meta.desc}</small>
                          </span>
                          <span className="sfe-role-note">
                            <span>{POLICY_TEXT[pol.reveal]}</span>
                            <span>{pol.exports ? "Some exports" : "No exports"}</span>
                          </span>
                        </button>
                      );
                    })}
                    {customRoles === null && <p className="text-[11px] text-slate-500 p-3">Loading custom roles…</p>}
                    {shownRoles.map((role) => (
                      <button key={role.id} type="button" role="radio" aria-checked={d.customRoleId === role.id} onClick={() => chooseCustomRole(role)} className="sfe-role">
                        <i className="sfe-dot" aria-hidden="true" />
                        <span className="sfe-role-text">
                          <strong>{displayName(role.name)}</strong>
                          <small>{role.basePreset ? `Starts from ${role.basePreset}` : "Keeps the current module access"}</small>
                        </span>
                        <span className="sfe-role-note">Custom role</span>
                      </button>
                    ))}
                  </div>
                </section>
              </div>
            )}

            {/* ── STEP 2: GROUPED WORKSPACE MODULES (17 MODULES) ── */}
            {activeStep === 2 && (
              <div className="fade-in">
                <div className="sfe-bar">
                  <span>
                    {counts.enabled} of {counts.available} modules enabled.
                    <InfoTip title="Module access" how="Choose Off, View, Edit or Full per module; tick individual actions for an exception (shown as Custom)." />
                  </span>
                  <label>
                    <input type="checkbox" checked={enabledOnly} onChange={(e) => setEnabledOnly(e.target.checked)} className="rounded border-slate-300 text-[#d6162a]" />
                    <span>Enabled only</span>
                  </label>
                </div>

                <div>
                  {MODULE_GROUPS.map((grp) => {
                    const filteredItems = enabledOnly
                      ? grp.items.filter((m) => (d.matrix.modules[m] ?? []).length > 0)
                      : grp.items;
                    if (filteredItems.length === 0) return null;

                    return (
                      <div key={grp.title}>
                        <h3 className="sfe-band">{grp.title}</h3>
                        <div className="overflow-x-auto">
                          <table className="w-full text-xs">
                            <thead>
                              <tr className="border-b border-slate-100 text-[10px] font-bold uppercase tracking-wider text-slate-400 bg-slate-50/40">
                                <th className="px-4 py-2 text-left">Module</th>
                                <th className="px-2 py-2 text-left">Access</th>
                                {MODULE_ACTIONS.map((a) => (
                                  <th key={a} className="px-2 py-2 text-center">
                                    {ACTION_LABEL[a]}
                                  </th>
                                ))}
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-100">
                              {filteredItems.map((m) => {
                                const isMasterOnly = MASTER_ONLY_MODULES.includes(m);
                                return (
                                  <tr key={m} className="hover:bg-slate-50/50">
                                    <td className="px-4 py-2.5 font-semibold text-slate-800">
                                      {partnerLabel(m)}
                                      {isMasterOnly && (
                                        <span className="block text-[10px] font-normal text-amber-700">Master only</span>
                                      )}
                                      {m === "Customers" && (
                                        <InfoTip title="Customers" how="Customer list export stays Master-only · number reveals need “Temporary reveal” (step 3)" />
                                      )}
                                    </td>
                                    <td className="px-2 py-2">
                                      {isMasterOnly ? <span className="text-[11px] text-slate-400">Off</span> : (
                                        <select aria-label={`${m} access level`} disabled={saving} value={moduleLevel(d.matrix, m)}
                                          onChange={(e) => e.target.value !== "Custom" && setLevel(m, e.target.value as (typeof ACCESS_LEVELS)[number])}
                                          className="h-8 px-2 text-[11px] font-semibold border border-slate-200 rounded-lg bg-white focus:outline-none focus:border-[#d6162a]">
                                          {ACCESS_LEVELS.map((l) => <option key={l}>{l}</option>)}
                                          {moduleLevel(d.matrix, m) === "Custom" && <option value="Custom">Custom</option>}
                                        </select>
                                      )}
                                    </td>
                                    {MODULE_ACTIONS.map((a) => (
                                      <td key={a} className="px-2 py-2.5 text-center">
                                        <input
                                          type="checkbox"
                                          disabled={!cellAllowed(m, a) || saving}
                                          checked={!!d.matrix.modules[m]?.includes(a)}
                                          onChange={(e) => toggleModule(m, a, e.target.checked)}
                                          className="rounded border-slate-300 text-[#d6162a] focus:ring-[#d6162a]"
                                        />
                                      </td>
                                    ))}
                                  </tr>
                                );
                              })}
                            </tbody>
                          </table>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* ── STEP 3: DUTY PERMISSIONS, PRIVACY & ACCOUNT CONTROLS ── */}
            {activeStep === 3 && (
              <div className="fade-in">
                {/* Duty Permissions */}
                <section className="sfe-block">
                  <div className="sfe-blockhead">
                    <h3>Duty permissions</h3>
                    <InfoTip title="Duty permissions" how="Each duty action requires Bookings view & approve access." />
                  </div>
                  <div className="sfe-checks">
                    {DUTY_ACTIONS.map(([k, label]) => (
                      <label key={k}>
                        <input type="checkbox" disabled={saving} checked={d.duty.includes(k)} onChange={(e) => toggleDuty(k, e.target.checked)} className="rounded border-slate-300 text-[#d6162a]" />
                        <span>{label}</span>
                      </label>
                    ))}
                    <label>
                      <input
                        type="checkbox"
                        disabled={saving}
                        checked={d.matrix.fleetSwap.driver && d.matrix.fleetSwap.vehicle}
                        onChange={(e) => {
                          const on = e.target.checked;
                          const m = clone(d.matrix);
                          m.fleetSwap.driver = on;
                          m.fleetSwap.vehicle = on;
                          update({ matrix: m, duty: d.duty }, on);
                        }}
                        className="rounded border-slate-300 text-[#d6162a]"
                      />
                      <span>Driver &amp; vehicle swap</span>
                    </label>
                  </div>
                </section>

                {/* Customer Privacy & Sensitive Data (the ⓘ stays outside each <label>, so a label click ticks the box) */}
                <section className="sfe-block">
                  <div className="sfe-blockhead">
                    <h3>Customer privacy &amp; sensitive data</h3>
                    <span className="sfe-tag">Audit logged</span>
                  </div>

                  <div className="sfe-rows">
                    <div>
                      <span>
                        Customer numbers stay masked
                        <InfoTip title="Customer numbers stay masked" how={<>Every Staff ID sees masked numbers. A reveal needs a mandatory reason, is logged under this Staff ID, and hides again automatically.</>} />
                      </span>
                      <Icon name="eye-off" size={15} className="text-slate-400" />
                    </div>
                    <div>
                      <span>
                        <label htmlFor="sfe-reveal-request">Request a reveal for Master approval</label>
                        <InfoTip title="Request a reveal for Master approval" how="Asks the Master to approve a reveal on other bookings" />
                      </span>
                      <input id="sfe-reveal-request" type="checkbox" checked={d.matrix.privacy.requestApproval === true} onChange={(e) => toggleFlag("privacy", "requestApproval", e.target.checked)} className="rounded border-slate-300 text-[#d6162a]" />
                    </div>
                    <div>
                      <span>
                        <label htmlFor="sfe-reveal-temporary">Temporary reveal on handled bookings</label>
                        <InfoTip title="Temporary reveal on handled bookings" how="Allows reveal only on duties this person accepted, published, or handled" />
                      </span>
                      <input id="sfe-reveal-temporary" type="checkbox" checked={d.matrix.privacy.temporaryReveal === true} onChange={(e) => toggleFlag("privacy", "temporaryReveal", e.target.checked)} className="rounded border-slate-300 text-[#d6162a]" />
                    </div>
                    <div>
                      <span>
                        <label htmlFor="sfe-reveal-copy">Copy button after authorised reveal</label>
                        <InfoTip title="Copy button after authorised reveal" how="Allows copying number after an approved reveal" />
                      </span>
                      <input id="sfe-reveal-copy" type="checkbox" checked={d.matrix.privacy.copyAfterReveal === true} onChange={(e) => toggleFlag("privacy", "copyAfterReveal", e.target.checked)} className="rounded border-slate-300 text-[#d6162a]" />
                    </div>
                    <div>
                      <span>
                        Customer &amp; driver data export
                        <InfoTip title="Customer & driver data export" how="Permanently disabled for all Staff IDs — Master Admin Only" />
                      </span>
                      <span className="sfe-tag">Master only</span>
                    </div>
                    <div>
                      <span><label htmlFor="sfe-margin">View Nesam Partner margin</label></span>
                      <input id="sfe-margin" type="checkbox" checked={d.matrix.sensitive.vendorPayout === true} onChange={(e) => toggleFlag("sensitive", "vendorPayout", e.target.checked)} className="rounded border-slate-300 text-[#d6162a]" />
                    </div>
                    <div>
                      <span><label htmlFor="sfe-bank">View bank settlement details</label></span>
                      <input id="sfe-bank" type="checkbox" checked={d.matrix.sensitive.bankDetails === true} onChange={(e) => toggleFlag("sensitive", "bankDetails", e.target.checked)} className="rounded border-slate-300 text-[#d6162a]" />
                    </div>
                    <div>
                      <span><label htmlFor="sfe-limit">Settlement approval limit (₹)</label></span>
                      <input id="sfe-limit" type="number" min={0} value={d.matrix.bankLimit} onChange={(e) => setLimit(e.target.value)} className="sfe-input sfe-limit" />
                    </div>
                  </div>
                </section>

                {/* Customer Leads: separate rights. View / Edit / Export / Send are on the module row above. */}
                <section className="sfe-block">
                  <div className="sfe-blockhead">
                    <h3>Customer Leads rights</h3>
                    <span className="sfe-tag">Audit logged</span>
                  </div>
                  <div className="sfe-rows">
                    {STAFF_FLAGS.leads.map((k) => (
                      <div key={k}>
                        <span><label htmlFor={`sfe-lead-${k}`}>{RIGHT_TEXT[k]}</label></span>
                        <input id={`sfe-lead-${k}`} type="checkbox" checked={d.matrix.leads[k] === true} onChange={(e) => toggleFlag("leads", k, e.target.checked)} className="rounded border-slate-300 text-[#d6162a]" />
                      </div>
                    ))}
                  </div>
                </section>

                {/* Account Controls Matrix */}
                <section>
                  <h3 className="sfe-band">Account Controls (Driver / Nesam Partner / Vehicle)</h3>
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs">
                      <thead>
                        <tr>
                          <th>Account type</th>
                          {ACCOUNT_ACTIONS.map((a) => (
                            <th key={a} className="capitalize">
                              {a}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {ACCOUNT_TYPES.map((t) => (
                          <tr key={t}>
                            <td className="font-medium text-slate-800">{partnerLabel(t)}</td>
                            {ACCOUNT_ACTIONS.map((a) => (
                              <td key={a}>
                                <input
                                  type="checkbox"
                                  disabled={saving}
                                  checked={!!d.matrix.accountControls[t]?.includes(a)}
                                  onChange={(e) => toggleControl(t, a, e.target.checked)}
                                  className="rounded border-slate-300 text-[#d6162a]"
                                />
                              </td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </section>

                {/* Requirements Resolution / Warnings */}
                {added.length > 0 && (
                  <div role="status" className="mx-4 mt-3 p-3 rounded-xl bg-blue-50 border border-blue-200 text-blue-800 text-xs">
                    <strong className="block mb-1">Also granted automatically:</strong>
                    <ul className="list-disc pl-5">
                      {added.map((r, i) => (
                        <li key={i}>{describeRequirement(r)}</li>
                      ))}
                    </ul>
                  </div>
                )}

                {(missing.length > 0 || problems.length > 0) && (
                  <div role="alert" className="mx-4 mt-3 p-3 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs">
                    <strong className="block mb-1">Resolve before saving:</strong>
                    <ul className="list-disc pl-5">
                      {problems.map((p) => (
                        <li key={p}>{p}</li>
                      ))}
                      {missing.map((r, i) => (
                        <li key={i}>Missing {describeRequirement(r)}</li>
                      ))}
                    </ul>
                    {missing.length > 0 && (
                      <button
                        type="button"
                        onClick={() => update({ matrix: d.matrix, duty: d.duty }, true)}
                        className="mt-2 px-3 py-1 bg-amber-700 text-white rounded-lg text-xs font-semibold hover:bg-amber-800"
                      >
                        Add required access
                      </button>
                    )}
                  </div>
                )}

                {/* Admin notes (saved with the profile) and, when editing, the audited reason for this change */}
                <section className="sfe-block sfe-grid">
                  <div className="sfe-field sfe-wide">
                    <label htmlFor="staff-admin-notes">Admin notes · Master only</label>
                    <textarea id="staff-admin-notes" rows={2} maxLength={1000} value={d.adminNotes} onChange={(e) => setD({ ...d, adminNotes: e.target.value })}
                      placeholder="e.g., Handles Coimbatore morning enquiries & quotes" className="sfe-input sfe-notes" />
                  </div>
                  <div className="sfe-field sfe-wide">
                    <label htmlFor="staff-reason">{editing ? "Reason for this change *" : "Reason (optional, kept in the history)"}</label>
                    <input id="staff-reason" type="text" value={d.reason} onChange={(e) => setD({ ...d, reason: e.target.value })} maxLength={300}
                      placeholder={editing ? "e.g., Shift updated to night desk" : "e.g., New booking desk hire"} className="sfe-input" />
                    {touched && reasonError && <p className="sfe-error">{reasonError}</p>}
                  </div>
                </section>
              </div>
            )}
          </div>

          {/* Sticky Drawer Footer with Live Summary */}
          <div className="sfe-foot">
            <p>
              Role: <strong>{d.customRoleId ? d.customRoleName : d.preset}</strong> • {counts.enabled}/{counts.available} modules • {revealMode}
            </p>

            <div>
              {activeStep > 1 && (
                <button type="button" onClick={() => setActiveStep((s) => (s > 1 ? ((s - 1) as 1 | 2) : 1))} className="sfe-btn">
                  ← Back
                </button>
              )}

              {activeStep < 3 ? (
                <button
                  type="button"
                  onClick={() => {
                    setTouched(true);
                    if (activeStep === 1 && step1Blocked) return;
                    setActiveStep((s) => ((s + 1) as 2 | 3));
                  }}
                  className="sfe-btn sfe-btn--red"
                >
                  Next step →
                </button>
              ) : (
                <button type="button" onClick={() => void save()} disabled={saving || (touched && blocked)} className="sfe-btn sfe-btn--red">
                  <Icon name="check" size={14} />
                  <span>{saving ? "Saving…" : editing ? "Save profile & permissions" : "Create staff login"}</span>
                </button>
              )}
            </div>
          </div>
        </div>
      </div>

      {confirmDiscard && (
        <ConfirmDialog
          title="Discard unsaved changes?"
          message="The changes in this form have not been saved."
          confirmLabel="Discard"
          danger
          onConfirm={() => {
            setConfirmDiscard(false);
            onClose();
          }}
          onCancel={() => setConfirmDiscard(false)}
        />
      )}
    </>
  );
}
