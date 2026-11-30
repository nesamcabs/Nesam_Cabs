import { useEffect, useState, type ReactNode } from "react";
import { useCan, useCanDo } from "./AccessContext";
import { Notice, inputCls, primaryBtn } from "./FormKit";
import { Icon } from "./ui";
import { saveBookingRules } from "../services/bookingOpsService";
import { ActionError } from "../services/callables";
import { useOperationsSettings, type OperationsSettings } from "../hooks/useOperationsSettings";
import { MAX_GRACE_MINUTES, MAX_RULE_PENALTY, MAX_WAIT_MINUTES, gracePreview, reportingPreview } from "../domain/bookingRules";
import {
  AUDIENCE_LABEL, AUTO_PUBLISH_TRIP_LABEL, AUTO_PUBLISH_TRIP_TYPES, BID_CEILING_FACTOR, BID_CLOSE_BEFORE_PICKUP_MINUTES, MODE_LABEL,
  automationSummary, toggleTripType, type AutoPublishRule,
} from "../domain/publishing";

/**
 * Service & Fare Settings → Rules & penalties. What the server does with a booking from New Bookings to Completed:
 * approval, the claim cutoff and auto-cancel, republishing after a partner failure, the vendor assignment deadline, the
 * no-show waits and the partner penalties. Saved through saveBookingRules (settings permission, audited, versioned).
 */
interface Form {
  autoApprove: boolean;
  autoPublish: AutoPublishRule;
  autoCancelUnclaimed: boolean;
  grace: string;
  republishOnFailure: boolean;
  windowHours: string;
  beforeHours: string;
  driverWait: string;
  customerWait: string;
  vamOn: boolean; vamAmount: string;
  dnsOn: boolean; dnsAmount: string;
  vcOn: boolean; dcOn: boolean;
  reporting: string;
  lateOn: boolean; lateAmount: string; lateTypes: AutoPublishRule["tripTypes"];
  lastMinuteHours: string; lastMinuteCharge: string; graceHours: string; afterGraceCharge: string;
  reason: string;
}

const str = (n: number | null | undefined) => (n === null || n === undefined ? "" : String(n));
function formOf(s: OperationsSettings): Form {
  const r = s.rules, p = s.partnerCancellation;
  return {
    autoApprove: r.autoApprove, autoPublish: { ...r.autoPublish, tripTypes: [...r.autoPublish.tripTypes] }, autoCancelUnclaimed: r.autoCancelUnclaimed, grace: String(r.graceMinutes), republishOnFailure: r.republishOnFailure,
    windowHours: r.vendorAssignment.configured ? String(r.vendorAssignment.windowHours) : "", beforeHours: r.vendorAssignment.configured ? String(r.vendorAssignment.beforePickupHours) : "",
    driverWait: str(r.driverNoShowWaitMinutes), customerWait: str(r.customerNoShowWaitMinutes),
    vamOn: r.penalties.vendorAssignmentMissed.enabled, vamAmount: str(r.penalties.vendorAssignmentMissed.amount),
    dnsOn: r.penalties.driverNoShow.enabled, dnsAmount: str(r.penalties.driverNoShow.amount),
    vcOn: r.penalties.vendorCancellation.enabled, dcOn: r.penalties.driverCancellation.enabled,
    reporting: String(r.reportingMinutesBefore),
    lateOn: r.lateArrival.enabled, lateAmount: str(r.lateArrival.amount), lateTypes: [...r.lateArrival.tripTypes],
    lastMinuteHours: String(p.lastMinuteHours), lastMinuteCharge: String(p.lastMinuteCharge), graceHours: String(p.graceHours), afterGraceCharge: String(p.afterGraceCharge),
    reason: "",
  };
}

const whole = (v: string) => /^\d+$/.test(v.trim());
const num = (v: string) => Number(v.trim());
const hoursOk = (v: string) => v.trim() !== "" && Number.isFinite(num(v)) && num(v) >= 0 && num(v) <= 72;

function problemOf(f: Form): string | null {
  if (f.autoPublish.enabled && !f.autoPublish.tripTypes.length) return "Auto Publish: choose at least one trip type.";
  if (!whole(f.grace) || num(f.grace) > MAX_GRACE_MINUTES) return `Grace period: whole minutes from 0 to ${MAX_GRACE_MINUTES}.`;
  const anyHours = f.windowHours.trim() !== "" || f.beforeHours.trim() !== "";
  if (anyHours && (!hoursOk(f.windowHours) || !hoursOk(f.beforeHours) || num(f.windowHours) <= 0)) return "Vendor assignment deadline: enter both hour values (0–72; the window after accepting must be above 0).";
  for (const [v, what] of [[f.driverWait, "Driver no-show waiting time"], [f.customerWait, "Customer no-show waiting time"]] as const) {
    if (v.trim() !== "" && (!whole(v) || num(v) < 1 || num(v) > MAX_WAIT_MINUTES)) return `${what}: whole minutes from 1 to ${MAX_WAIT_MINUTES}, or leave it empty (not configured).`;
  }
  for (const [on, v, what] of [[f.vamOn, f.vamAmount, "Vendor Assignment Missed"], [f.dnsOn, f.dnsAmount, "Driver No-Show"]] as const) {
    if (v.trim() !== "" && (!whole(v) || num(v) < 1 || num(v) > MAX_RULE_PENALTY)) return `${what}: whole rupees from 1 to ${MAX_RULE_PENALTY.toLocaleString("en-IN")}.`;
    if (on && v.trim() === "") return `${what}: enter the amount before switching it on.`;
  }
  if (!whole(f.reporting) || num(f.reporting) > MAX_WAIT_MINUTES) return `Reporting time: whole minutes before pickup, 0 to ${MAX_WAIT_MINUTES}.`;
  const late = f.lateAmount.trim();
  if (late !== "" && (!whole(late) || num(late) < 1 || num(late) > MAX_RULE_PENALTY)) return `Late Arrival: whole rupees from 1 to ${MAX_RULE_PENALTY.toLocaleString("en-IN")}.`;
  if (f.lateOn && late === "") return "Late Arrival: enter the amount before switching it on.";
  if (f.lateOn && !f.lateTypes.length) return "Late Arrival: choose at least one service.";
  if (f.vamOn && !anyHours) return "Vendor Assignment Missed needs the vendor assignment deadline. Set it above first.";
  if (f.dnsOn && f.driverWait.trim() === "") return "Driver No-Show needs the driver no-show waiting time. Set it above first.";
  if (!hoursOk(f.lastMinuteHours) || !hoursOk(f.graceHours)) return "Cancellation charges: hours from 0 to 72.";
  if (!whole(f.lastMinuteCharge) || !whole(f.afterGraceCharge) || num(f.lastMinuteCharge) > MAX_RULE_PENALTY || num(f.afterGraceCharge) > MAX_RULE_PENALTY) return "Cancellation charges: whole rupees.";
  return null;
}

/** A sliding switch with its state written beside it. */
function Switch({ checked, onChange, disabled, label }: { checked: boolean; onChange: (v: boolean) => void; disabled?: boolean; label: string }) {
  return (
    <span className="inline-flex shrink-0 items-center gap-2.5">
      <span aria-hidden="true" className={`w-[56px] text-right text-[12px] font-semibold ${checked ? "text-[#15803d]" : "text-muted"}`}>{checked ? "Enabled" : "Disabled"}</span>
      <button type="button" role="switch" aria-checked={checked} aria-label={label} disabled={disabled} onClick={() => onChange(!checked)}
        className={`relative inline-block h-6 w-11 shrink-0 rounded-full transition-colors duration-200 cursor-pointer focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-brand/30 disabled:cursor-not-allowed disabled:opacity-60 ${checked ? "bg-[#15803d]" : "bg-[#c3cbd6]"}`}>
        <span aria-hidden="true" className={`absolute left-[3px] top-[3px] h-[18px] w-[18px] rounded-full bg-white shadow transition-transform duration-200 ${checked ? "translate-x-5" : "translate-x-0"}`} />
      </button>
    </span>
  );
}

/** A row of choices; the chosen one is filled dark (Nesam red stays for the page's primary action). */
function Chips<T extends string>({ label, options, selected, onPick, disabled, single }: {
  label: string; options: readonly (readonly [T, string])[]; selected: readonly string[]; onPick: (v: T) => void; disabled?: boolean; single?: boolean;
}) {
  return (
    <div role={single ? "radiogroup" : "group"} aria-label={label} className="flex flex-wrap gap-2">
      {options.map(([value, text]) => {
        const on = selected.includes(value);
        return (
          <button key={value} type="button" role={single ? "radio" : undefined} aria-checked={single ? on : undefined} aria-pressed={single ? undefined : on} disabled={disabled} onClick={() => onPick(value)}
            className={`inline-flex min-h-9 items-center gap-1.5 rounded-lg border px-3 py-1.5 text-[12.5px] font-semibold cursor-pointer focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-brand/20 disabled:cursor-not-allowed disabled:opacity-60 ${on ? "border-ink bg-ink text-white" : "border-line-strong bg-white text-body hover:bg-[#f8fafc]"}`}>
            {on && <Icon name="check" size={13} strokeWidth={3} />}{text}
          </button>
        );
      })}
    </div>
  );
}

/** The three Auto Publish choices, shown under the switch only while it is on. */
function AutoPublishFields({ rule, onChange, disabled }: { rule: AutoPublishRule; onChange: (r: AutoPublishRule) => void; disabled?: boolean }) {
  const field = (n: number, title: string, help: string, control: ReactNode) => (
    <div className="grid gap-2 md:grid-cols-[150px_minmax(0,1fr)] md:gap-4">
      <div className="text-[13px] font-semibold text-ink">{n}. {title}</div>
      <div className="min-w-0">{control}<p className="mt-1.5 text-[12px] leading-relaxed text-muted">{help}</p></div>
    </div>
  );
  return (
    <div className="mx-5 mb-4 grid gap-4 rounded-lg border border-line bg-[#f7f9fb] p-4" aria-label="Auto Publish settings">
      {field(1, "Trip types", "Only the selected trip types are published automatically. All others wait in To Publish.",
        <Chips label="Apply to" disabled={disabled} selected={rule.tripTypes}
          options={(["all", ...AUTO_PUBLISH_TRIP_TYPES] as const).map((t) => [t, AUTO_PUBLISH_TRIP_LABEL[t]] as const)}
          onPick={(t) => onChange({ ...rule, tripTypes: toggleTripType(rule.tripTypes, t) })} />)}
      {field(2, "Publishing method",
        rule.mode === "fixed"
          ? "The booking’s saved payout and standard duty terms apply: driver bata is included; toll, parking, state tax and night allowance are paid at actuals; receipts are required."
          : `Bidding starts from the saved payout. Bids can be up to ${Math.round((BID_CEILING_FACTOR - 1) * 100)}% higher, but never above the customer fare. Bidding closes ${BID_CLOSE_BEFORE_PICKUP_MINUTES / 60} hours before pickup. Select the winning bid from View dispatch or Vendor bids.`,
        <Chips single label="Publish mode" disabled={disabled} selected={[rule.mode]} options={[["fixed", MODE_LABEL.fixed], ["bid", MODE_LABEL.bid]] as const} onPick={(mode) => onChange({ ...rule, mode })} />)}
      {field(3, "Send to",
        rule.audience === "drivers"
          ? "Visible to owner and vendor drivers in the Driver app, not in the Vendor app. Fixed payout bookings follow Driver priority when it is enabled for the service."
          : "Visible only to vendors in the Vendor app. Owner-drivers cannot accept these bookings.",
        <Chips single label="Publish to" disabled={disabled} selected={[rule.audience]} options={[["drivers", AUDIENCE_LABEL.drivers], ["vendors", AUDIENCE_LABEL.vendors]] as const} onPick={(audience) => onChange({ ...rule, audience })} />)}
      <p className="flex items-start gap-2 border-t border-line pt-3 text-[12px] leading-relaxed text-muted">
        <Icon name="info" size={14} className="mt-0.5 shrink-0" />
        <span>Applies only to bookings approved after you save. Bookings already in To Publish remain with the office team. A booking without a payout or valid bidding setup stays in To Publish, with the reason shown.</span>
      </p>
    </div>
  );
}

const LATE_SERVICE_LABEL: Record<"all" | (typeof AUTO_PUBLISH_TRIP_TYPES)[number], string> = { ...AUTO_PUBLISH_TRIP_LABEL, all: "All services" };

/** When an arrival counts as late and for which services, shown under the Late Arrival line only while it is on. */
function LateArrivalFields({ reporting, types, onTypes, disabled }: {
  reporting: string; types: AutoPublishRule["tripTypes"]; onTypes: (t: AutoPublishRule["tripTypes"]) => void; disabled?: boolean;
}) {
  const field = (n: number, title: string, help: string, control: ReactNode) => (
    <div className="grid gap-2 md:grid-cols-[150px_minmax(0,1fr)] md:gap-4">
      <div className="text-[13px] font-semibold text-ink">{n}. {title}</div>
      <div className="min-w-0">{control}<p className="mt-1.5 text-[12px] leading-relaxed text-muted">{help}</p></div>
    </div>
  );
  return (
    <div className="mx-5 my-3 grid gap-4 rounded-lg border border-line bg-[#f7f9fb] p-4" aria-label="Late arrival settings">
      {field(1, "Late when",
        "Times are read to the minute: with a 9:45 AM reporting time, 9:45 is on time and 9:46 is late. The minutes are set under Reporting Time above.",
        <p className="text-[13px] font-semibold text-ink">“Reached pickup” is marked after the reporting time{/^\d+$/.test(reporting) ? ` (${reportingPreview(Number(reporting))})` : ""}.</p>)}
      {field(2, "Services", types.length ? types.includes("all") ? "The penalty applies to all services." : `The penalty applies to ${types.map((t) => LATE_SERVICE_LABEL[t]).join(", ")}. Other services are not charged.` : "Choose at least one service.",
        <div className="flex justify-center"><Chips label="Late arrival services" disabled={disabled} selected={types}
          options={(["all", ...AUTO_PUBLISH_TRIP_TYPES] as const).map((t) => [t, LATE_SERVICE_LABEL[t]] as const)}
          onPick={(t) => onTypes(toggleTripType(types, t))} /></div>)}
    </div>
  );
}

/** A small number box with what it counts written beside it. */
function NumberBox({ value, onChange, disabled, label, prefix, unit, placeholder, width = "w-14", unitWidth = "", decimal }: {
  value: string; onChange: (v: string) => void; disabled?: boolean; label: string; prefix?: string; unit?: string; placeholder?: string; width?: string; unitWidth?: string; decimal?: boolean;
}) {
  return (
    <span className={`inline-flex h-9 shrink-0 items-stretch overflow-hidden rounded-lg border border-[#d9dfe7] bg-white focus-within:border-brand focus-within:ring-[3px] focus-within:ring-brand/15 ${disabled ? "opacity-60" : ""}`}>
      {prefix && <span className="flex items-center border-r border-[#e6eaf0] bg-[#f5f7fa] px-3 text-[13px] font-bold text-muted">{prefix}</span>}
      <input value={value} onChange={(e) => onChange(digits(e.target.value))} inputMode={decimal ? "decimal" : "numeric"} disabled={disabled} aria-label={label} placeholder={placeholder}
        className={`${width} min-w-0 border-0 bg-transparent px-2 text-center text-[14px] font-bold text-ink outline-none placeholder:text-[12px] placeholder:font-medium placeholder:text-faint`} />
      {unit && <span className={`flex items-center whitespace-nowrap border-l border-[#e6eaf0] bg-[#f5f7fa] px-3 text-[12px] font-semibold text-muted ${unitWidth}`}>{unit}</span>}
    </span>
  );
}

const NotSet = ({ children = "Not set" }: { children?: ReactNode }) => (
  <span className="inline-flex items-center gap-1 whitespace-nowrap rounded-full border border-amber-300 bg-amber-50 px-2 py-0.5 text-[11px] font-bold text-amber-800"><Icon name="triangle-alert" size={11} />{children}</span>
);

/** One policy section: a card of related settings. Its name is read by screen readers only. */
function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="overflow-hidden rounded-xl border border-line bg-white shadow-sm" aria-label={title}>
      <div className="min-w-0 divide-y divide-line">{children}</div>
    </section>
  );
}

/** What the system does right now, for the switch position shown. */
const Effect = ({ on, children }: { on: boolean; children: ReactNode }) => (
  <span className="mt-1.5 flex items-start gap-2 text-[12px] font-medium text-ink">
    <span aria-hidden="true" className={`mt-[6px] h-1.5 w-1.5 shrink-0 rounded-full ${on ? "bg-[#15803d]" : "bg-[#9aa5b5]"}`} />
    <span>{children}</span>
  </span>
);

const PENALTY_COLS = "@[860px]:grid-cols-[minmax(0,1fr)_112px_180px_118px]";

/** One setting: its name and a short line on the left, its control on the right. */
function Row({ title, help, badge, children }: { title: string; help: ReactNode; badge?: ReactNode; children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-8 gap-y-2.5 px-5 py-3.5">
      <div className="min-w-0 flex-1 basis-[300px]">
        <div className="flex flex-wrap items-center gap-2"><span className="text-[13.5px] font-semibold text-ink">{title}</span>{badge}</div>
        <p className="mt-0.5 text-[12px] leading-relaxed text-muted">{help}</p>
      </div>
      <div className="flex flex-wrap items-center justify-end gap-2">{children}</div>
    </div>
  );
}

/** One line of the penalty table: the violation, who pays, the amount (or where it comes from) and its switch. */
function Penalty({ title, who, help, checked, onChange, disabled, children }: {
  title: string; who: "Vendor" | "Driver" | "Driver / Vendor"; help: string; checked: boolean; onChange: (v: boolean) => void; disabled?: boolean; children: ReactNode;
}) {
  return (
    <div className={`flex flex-wrap items-center gap-x-4 gap-y-2.5 px-5 py-3 @[860px]:grid ${PENALTY_COLS}`}>
      <div className="min-w-0 flex-1 basis-[240px]">
        <div className="text-[13.5px] font-semibold text-ink">{title}</div>
        <p className="mt-0.5 text-[12px] leading-relaxed text-muted">{help}</p>
      </div>
      <span><span className={`whitespace-nowrap rounded px-2 py-0.5 text-[11px] font-bold ${who === "Vendor" ? "bg-indigo-50 text-indigo-700" : "bg-sky-50 text-sky-700"}`}>{who}</span></span>
      <div>{children}</div>
      <div className="flex justify-end"><Switch label={title} checked={checked} disabled={disabled} onChange={onChange} /></div>
    </div>
  );
}

const box = (w: string) => `${inputCls} ${w}`;
const digits = (v: string) => v.replace(/[^\d.]/g, "");

export default function BookingRulesCard() {
  const ops = useOperationsSettings();
  const pricingAccess = useCan("pricing");
  const settingsEdit = useCanDo("Settings", "edit");
  const canEdit = pricingAccess && settingsEdit;
  const [form, setForm] = useState<Form>(() => formOf(ops));
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: "ok" | "error"; text: string } | null>(null);

  // Saved values arrive (or change elsewhere): shown unless the form has unsaved edits.
  useEffect(() => { if (!dirty) setForm(formOf(ops)); }, [ops, dirty]);

  const set = (patch: Partial<Form>) => { setForm((f) => ({ ...f, ...patch })); setDirty(true); setMsg(null); };
  const problem = problemOf(form);
  const configured = form.windowHours.trim() !== "" && form.beforeHours.trim() !== "";
  const grace = whole(form.grace) ? num(form.grace) : ops.rules.graceMinutes;
  const off = !canEdit;

  const save = async () => {
    if (problem || busy) return;
    setBusy(true);
    setMsg(null);
    const amount = (v: string) => (v.trim() === "" ? null : num(v));
    try {
      await saveBookingRules({
        autoApprove: form.autoApprove, autoPublish: form.autoPublish, autoCancelUnclaimed: form.autoCancelUnclaimed, graceMinutes: num(form.grace), republishOnFailure: form.republishOnFailure,
        vendorAssignment: configured ? { windowHours: num(form.windowHours), beforePickupHours: num(form.beforeHours) } : null,
        driverNoShowWaitMinutes: amount(form.driverWait), customerNoShowWaitMinutes: amount(form.customerWait),
        penalties: {
          vendorAssignmentMissed: { enabled: form.vamOn, amount: amount(form.vamAmount) },
          driverNoShow: { enabled: form.dnsOn, amount: amount(form.dnsAmount) },
          vendorCancellation: { enabled: form.vcOn, amount: null },
          driverCancellation: { enabled: form.dcOn, amount: null },
        },
        reportingMinutesBefore: num(form.reporting),
        lateArrival: { enabled: form.lateOn, amount: amount(form.lateAmount), tripTypes: form.lateTypes },
        partnerCancellation: { lastMinuteHours: num(form.lastMinuteHours), lastMinuteCharge: num(form.lastMinuteCharge), graceHours: num(form.graceHours), afterGraceCharge: num(form.afterGraceCharge) },
        reason: form.reason.trim(), expectedVersion: ops.rules.version,
      });
      setDirty(false);
      setMsg({ tone: "ok", text: "Saved. New deadlines and new partner commitments use these rules now. Cutoffs already shown to partners, accepted duties and penalties already recorded keep their saved values." });
    } catch (e) {
      setMsg({ tone: "error", text: e instanceof ActionError ? e.message : "The booking rules were not saved." });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="@container w-full space-y-3.5" aria-label="Rules and penalties">
      {!ops.loaded && <Notice tone="info">Loading the saved rules…</Notice>}

      <Group title="Approval & Publishing">
        <Row title="Auto Approve New Bookings" help={<>Approve new bookings without manual review.
          <Effect on={form.autoApprove}>{form.autoApprove ? "New bookings with a verified fare move to To Publish automatically." : "The office team approves each new booking."}</Effect></>}>
          <Switch label="Auto Approve New Bookings" checked={form.autoApprove} disabled={off} onChange={(v) => set({ autoApprove: v })} />
        </Row>
        <Row title="Auto Publish" help={<>Send approved bookings to partners without manual publishing.
          <Effect on={form.autoPublish.enabled}>{form.autoPublish.enabled ? "Approved bookings that match the settings below are published automatically." : "The office team publishes bookings from To Publish."}</Effect></>}>
          <Switch label="Auto Publish" checked={form.autoPublish.enabled} disabled={off} onChange={(v) => set({ autoPublish: { ...form.autoPublish, enabled: v } })} />
        </Row>
        {form.autoPublish.enabled && <AutoPublishFields rule={form.autoPublish} disabled={off} onChange={(autoPublish) => set({ autoPublish })} />}
      </Group>

      <Group title="Unclaimed Bookings">
        <Row title="Auto Cancel Unclaimed Bookings" help={<>No driver or vendor can accept a booking after its cutoff time.
          <Effect on={form.autoCancelUnclaimed}>{form.autoCancelUnclaimed ? "Bookings not accepted by the cutoff are cancelled automatically." : "Bookings not accepted by the cutoff move to Needs Attention."}</Effect></>}>
          <Switch label="Auto Cancel Unclaimed Bookings" checked={form.autoCancelUnclaimed} disabled={off} onChange={(v) => set({ autoCancelUnclaimed: v })} />
        </Row>
        <Row title="Pickup Grace Period" help={<>Extra time after pickup during which a booking stays open. Published duties keep their original cutoff.
          <span className="mt-1.5 flex items-center gap-1.5 text-[12px] font-medium text-ink"><Icon name="clock" size={12} />Example: {gracePreview(grace)}</span></>}>
          <NumberBox label="Grace period in minutes" value={form.grace} disabled={off} unit="min after pickup" unitWidth="w-[132px]" onChange={(v) => set({ grace: v })} />
        </Row>
        <Row title="Republish After Partner Failure" help={<>Applies when the assigned driver or vendor fails before the cutoff.
          <Effect on={form.republishOnFailure}>{form.republishOnFailure ? "The same booking returns to Open Duties automatically." : "The office team reassigns the booking."}</Effect></>}>
          <Switch label="Republish After Partner Failure" checked={form.republishOnFailure} disabled={off} onChange={(v) => set({ republishOnFailure: v })} />
        </Row>
      </Group>

      <Group title="Deadlines & Waiting Times">
        <Row title="Reporting Time" help={<>When the driver has to be at the pickup. Shown on every duty. A duty already accepted keeps the time it was accepted with.
          <span className="mt-1.5 flex items-center justify-center gap-1.5 text-[12px] font-medium text-ink"><Icon name="clock" size={12} />{whole(form.reporting) ? `Example: ${reportingPreview(num(form.reporting))}` : "Enter the minutes before pickup."}</span>
          <span className="mt-1 block">If a duty is accepted too close to the pickup (or is a “Ride now”), the driver gets the same minutes from the time it was accepted.</span></>}>
          <NumberBox label="Reporting minutes before pickup" value={form.reporting} disabled={off} unit="min before pickup" unitWidth="w-[140px]" onChange={(v) => set({ reporting: v })} />
        </Row>
        <Row title="Vendor Assignment Deadline" badge={configured ? undefined : <NotSet />}
          help={<>Time allowed for a vendor to assign a driver and vehicle. Vendors see this before accepting.{!ops.rules.vendorAssignment.configured && " Until saved, the Partner app shows 2 h / 1 h and no penalty applies."}</>}>
          <NumberBox decimal label="Hours after accepting" value={form.windowHours} disabled={off} placeholder="—" unit="h after accepting" onChange={(v) => set({ windowHours: v })} />
          <NumberBox decimal label="Hours before pickup" value={form.beforeHours} disabled={off} placeholder="—" unit="h before pickup" onChange={(v) => set({ beforeHours: v })} />
        </Row>
        <Row title="Driver No-Show Wait" badge={form.driverWait.trim() === "" ? <NotSet /> : undefined}
          help="A driver who has not marked “Reached pickup” within this time is recorded as a no-show. For vendor drivers, the office decides who is liable.">
          <NumberBox label="Driver no-show wait minutes" value={form.driverWait} disabled={off} placeholder="—" unit="min after pickup" unitWidth="w-[132px]" onChange={(v) => set({ driverWait: v })} />
        </Row>
        <Row title="Customer No-Show Wait" badge={form.customerWait.trim() === "" ? <NotSet /> : undefined}
          help="The trip can be closed only after the driver marks “Reached pickup” and waits for this duration. No partner penalty applies.">
          <NumberBox label="Customer no-show wait minutes" value={form.customerWait} disabled={off} placeholder="—" unit="min after arrival" unitWidth="w-[132px]" onChange={(v) => set({ customerWait: v })} />
        </Row>
      </Group>

      <Group title="Partner Penalties">
        <div aria-hidden="true" className={`hidden gap-x-4 bg-[#f7f9fb] px-5 py-2 text-[10.5px] font-bold uppercase tracking-wider text-muted @[860px]:grid ${PENALTY_COLS}`}>
          <span>Violation</span><span>Applies to</span><span>Penalty amount</span><span className="text-right">Status</span>
        </div>
        <Penalty title="Assignment Missed" who="Vendor" help="Duty accepted, but no driver and vehicle assigned by the deadline." checked={form.vamOn} disabled={off} onChange={(v) => set({ vamOn: v })}>
          <NumberBox prefix="₹" width="w-24" label="Vendor assignment missed amount" value={form.vamAmount} disabled={off} placeholder="Amount" onChange={(v) => set({ vamAmount: v })} />
        </Penalty>
        <Penalty title="No-Show" who="Driver" help="Owner-driver did not reach the pickup point on time." checked={form.dnsOn} disabled={off} onChange={(v) => set({ dnsOn: v })}>
          <NumberBox prefix="₹" width="w-24" label="Driver no-show amount" value={form.dnsAmount} disabled={off} placeholder="Amount" onChange={(v) => set({ dnsAmount: v })} />
        </Penalty>
        <Penalty title="Late Arrival" who="Driver / Vendor" help="Reached the pickup after the reporting time. The trip continues. The partner who accepted the duty is charged." checked={form.lateOn} disabled={off} onChange={(v) => set({ lateOn: v })}>
          <NumberBox prefix="₹" width="w-24" label="Late arrival penalty amount" value={form.lateAmount} disabled={off} placeholder="Amount" onChange={(v) => set({ lateAmount: v })} />
        </Penalty>
        {form.lateOn && <LateArrivalFields reporting={form.reporting} types={form.lateTypes} disabled={off} onTypes={(lateTypes) => set({ lateTypes })} />}
        <Penalty title="Cancellation" who="Vendor" help="Office approves the vendor’s request to cancel an accepted duty." checked={form.vcOn} disabled={off} onChange={(v) => set({ vcOn: v })}>
          <span className="text-[12px] text-muted">As per fee schedule below</span>
        </Penalty>
        <Penalty title="Cancellation" who="Driver" help="Office approves the owner-driver’s request to cancel an accepted duty." checked={form.dcOn} disabled={off} onChange={(v) => set({ dcOn: v })}>
          <span className="text-[12px] text-muted">As per fee schedule below</span>
        </Penalty>
        <div className="border-l-[3px] border-l-brand bg-[#f7f9fb] px-5 py-2.5">
          <div className="text-[13.5px] font-bold text-ink">Cancellation Fee Schedule</div>
          <p className="mt-0.5 text-[12px] text-muted">The same fees apply to vendors and drivers. Partners see the fee before requesting a cancellation.</p>
        </div>
        <Row title="Last-Minute Cancellation" help="Applies when the cancellation is close to pickup time.">
          <NumberBox decimal label="Last-minute hours" value={form.lastMinuteHours} disabled={off} unit="h or less to pickup" unitWidth="w-[160px]" onChange={(v) => set({ lastMinuteHours: v })} />
          <span className="w-12 text-center text-[12px] font-semibold text-muted">fee</span>
          <NumberBox prefix="₹" width="w-20" label="Last-minute charge" value={form.lastMinuteCharge} disabled={off} onChange={(v) => set({ lastMinuteCharge: v })} />
        </Row>
        <Row title="After Free Cancellation Period" help="Applies once the free hours after accepting have passed.">
          <NumberBox decimal label="Free hours after accepting" value={form.graceHours} disabled={off} unit="h free after accepting" unitWidth="w-[160px]" onChange={(v) => set({ graceHours: v })} />
          <span className="w-12 text-center text-[12px] font-semibold text-muted">fee</span>
          <NumberBox prefix="₹" width="w-20" label="After-grace charge" value={form.afterGraceCharge} disabled={off} onChange={(v) => set({ afterGraceCharge: v })} />
        </Row>
        <div className="bg-[#f7f9fb] px-5 py-3 text-[12px] leading-relaxed text-muted">
          <div className="flex items-center gap-1.5 font-bold text-ink"><Icon name="info" size={13} />Good to know</div>
          <ul className="mt-1.5 list-disc space-y-0.5 pl-5">
            <li>The penalty amount is locked when the partner accepts the duty.</li>
            <li>Duties assigned by the office carry no automatic penalty.</li>
            <li>Assignment Missed, No-Show and Late Arrival appear as Pending on the Penalties page. Partners can dispute them, and Finance makes the deduction.</li>
            <li>Late Arrival is checked when the driver marks “Reached pickup”. It is not charged when the office marks it for the driver.</li>
            <li>Approved cancellation fees are deducted immediately.</li>
          </ul>
        </div>
      </Group>

      {msg && <Notice tone={msg.tone === "ok" ? "ok" : "error"}>{msg.text}</Notice>}
      <div className="sticky bottom-0 z-10 rounded-xl border border-line-strong bg-white px-4 py-2.5 shadow-[0_-4px_16px_rgba(15,23,42,0.08)]">
        <p className="mb-2 flex items-start gap-2 text-[12px] text-body" aria-live="polite"><span className="shrink-0 rounded bg-ink px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-white">Workflow</span><span className="pt-px">{automationSummary(form.autoApprove, form.autoPublish)}</span></p>
        {problem && dirty && <p className="mb-2 flex items-center gap-1.5 text-[13px] font-semibold text-red-700" role="alert"><Icon name="triangle-alert" size={14} />{problem}</p>}
        <div className="flex flex-wrap items-center gap-3">
          {canEdit ? (
            <>
              <input value={form.reason} onChange={(e) => set({ reason: e.target.value.slice(0, 300) })} className={box("flex-1 basis-[240px]")} aria-label="Reason for this change" placeholder="Reason for change (recorded in the audit log)" />
              <span className={`text-[12px] font-bold ${dirty ? "text-amber-700" : "text-muted"}`}>{dirty ? "Unsaved changes" : "No changes"}</span>
              {dirty && !busy && <button type="button" className="ds-btn ds-btn-secondary" onClick={() => { setDirty(false); setForm(formOf(ops)); setMsg(null); }}>Discard</button>}
              <button type="button" onClick={save} disabled={!dirty || !!problem || busy} className={primaryBtn}><Icon name="save" size={14} />{busy ? "Saving…" : "Save booking rules"}</button>
            </>
          ) : <span className="text-sm text-muted">Changing these needs pricing access with Settings edit.</span>}
        </div>
      </div>
    </div>
  );
}
