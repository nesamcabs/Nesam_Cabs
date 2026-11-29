import { useEffect, useState, type ReactNode } from "react";
import { useCan, useCanDo } from "./AccessContext";
import { Notice, inputCls, primaryBtn } from "./FormKit";
import { Icon } from "./ui";
import type { IconName } from "./ui/Icon";
import { saveBookingRules } from "../services/bookingOpsService";
import { ActionError } from "../services/callables";
import { useOperationsSettings, type OperationsSettings } from "../hooks/useOperationsSettings";
import { MAX_GRACE_MINUTES, MAX_RULE_PENALTY, MAX_WAIT_MINUTES, gracePreview } from "../domain/bookingRules";
import {
  AUDIENCE_LABEL, AUTO_PUBLISH_TRIP_LABEL, AUTO_PUBLISH_TRIP_TYPES, BID_CEILING_FACTOR, BID_CLOSE_BEFORE_PICKUP_MINUTES, MODE_LABEL,
  automationSummary, toggleTripType, type AutoPublishRule,
} from "../domain/publishing";

/**
 * Service & Fare Settings → Booking rules & penalties. What the server does with a booking from New Bookings to Completed:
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
  if (f.vamOn && !anyHours) return "Vendor Assignment Missed needs the vendor assignment deadline. Set it above first.";
  if (f.dnsOn && f.driverWait.trim() === "") return "Driver No-Show needs the driver no-show waiting time. Set it above first.";
  if (!hoursOk(f.lastMinuteHours) || !hoursOk(f.graceHours)) return "Cancellation charges: hours from 0 to 72.";
  if (!whole(f.lastMinuteCharge) || !whole(f.afterGraceCharge) || num(f.lastMinuteCharge) > MAX_RULE_PENALTY || num(f.afterGraceCharge) > MAX_RULE_PENALTY) return "Cancellation charges: whole rupees.";
  return null;
}

/** A sliding On / Off switch with its state written inside the track. */
function Switch({ checked, onChange, disabled, label }: { checked: boolean; onChange: (v: boolean) => void; disabled?: boolean; label: string }) {
  return (
    <button type="button" role="switch" aria-checked={checked} aria-label={label} disabled={disabled} onClick={() => onChange(!checked)}
      className={`relative inline-block h-[30px] w-[68px] shrink-0 rounded-full transition-colors duration-200 cursor-pointer focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-brand/30 disabled:cursor-not-allowed disabled:opacity-60 ${checked ? "bg-[#15803d]" : "bg-[#c3cbd6]"}`}>
      <span aria-hidden="true" className={`absolute top-0 flex h-full items-center text-[10.5px] font-bold tracking-[0.08em] ${checked ? "left-[12px] text-white" : "right-[10px] text-[#3f4b5c]"}`}>{checked ? "ON" : "OFF"}</span>
      <span aria-hidden="true" className={`absolute left-[3px] top-[3px] flex h-6 w-6 items-center justify-center rounded-full bg-white shadow-md transition-transform duration-200 ${checked ? "translate-x-[38px] text-[#15803d]" : "translate-x-0 text-[#8a95a5]"}`}>
        <Icon name={checked ? "check" : "x"} size={13} strokeWidth={3} />
      </span>
    </button>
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
    <div className="grid gap-4 border-t border-line bg-[#fbfcfd] px-5 py-4" aria-label="Auto Publish settings">
      {field(1, "Apply to", "The trip types published automatically. Others wait in To publish.",
        <Chips label="Apply to" disabled={disabled} selected={rule.tripTypes}
          options={(["all", ...AUTO_PUBLISH_TRIP_TYPES] as const).map((t) => [t, AUTO_PUBLISH_TRIP_LABEL[t]] as const)}
          onPick={(t) => onChange({ ...rule, tripTypes: toggleTripType(rule.tripTypes, t) })} />)}
      {field(2, "Publish mode",
        rule.mode === "fixed"
          ? "Uses the payout saved on the booking and the standard duty terms (Driver bata included; Toll, Parking, State tax and Night allowance at actuals; receipt required)."
          : `Opens bidding from the saved payout: maximum ${Math.round((BID_CEILING_FACTOR - 1) * 100)}% higher (never above the customer fare), closing ${BID_CLOSE_BEFORE_PICKUP_MINUTES / 60} hours before pickup. The winning bid is chosen from View dispatch or Vendor bids.`,
        <Chips single label="Publish mode" disabled={disabled} selected={[rule.mode]} options={[["fixed", MODE_LABEL.fixed], ["bid", MODE_LABEL.bid]] as const} onPick={(mode) => onChange({ ...rule, mode })} />)}
      {field(3, "Publish to",
        rule.audience === "drivers"
          ? "Owner and vendor drivers see it in the Driver app; the Vendor app does not. Fixed payout follows Driver priority when that is on for the service."
          : "Only vendors see it, in the Vendor app. Owner drivers cannot take it.",
        <Chips single label="Publish to" disabled={disabled} selected={[rule.audience]} options={[["drivers", AUDIENCE_LABEL.drivers], ["vendors", AUDIENCE_LABEL.vendors]] as const} onPick={(audience) => onChange({ ...rule, audience })} />)}
      <p className="flex items-start gap-2 rounded-lg border border-line bg-white px-3 py-2 text-[12px] leading-relaxed text-muted">
        <Icon name="info" size={14} className="mt-0.5 shrink-0" />
        <span>Applies only to bookings approved after you save. Bookings already in To publish stay for the office. A booking without a payout or a usable bidding setup stays in To publish with the reason.</span>
      </p>
    </div>
  );
}

/** A small number box with what it counts written beside it. */
function NumberBox({ value, onChange, disabled, label, prefix, unit, placeholder, width = "w-14", decimal }: {
  value: string; onChange: (v: string) => void; disabled?: boolean; label: string; prefix?: string; unit?: string; placeholder?: string; width?: string; decimal?: boolean;
}) {
  return (
    <span className={`inline-flex h-10 shrink-0 items-stretch overflow-hidden rounded-lg border border-[#d9dfe7] bg-white focus-within:border-brand focus-within:ring-[3px] focus-within:ring-brand/15 ${disabled ? "opacity-60" : ""}`}>
      {prefix && <span className="flex items-center border-r border-[#e6eaf0] bg-[#f5f7fa] px-3 text-[13px] font-bold text-muted">{prefix}</span>}
      <input value={value} onChange={(e) => onChange(digits(e.target.value))} inputMode={decimal ? "decimal" : "numeric"} disabled={disabled} aria-label={label} placeholder={placeholder}
        className={`${width} min-w-0 border-0 bg-transparent px-2 text-center text-[14px] font-bold text-ink outline-none placeholder:text-[12px] placeholder:font-medium placeholder:text-faint`} />
      {unit && <span className="flex items-center whitespace-nowrap border-l border-[#e6eaf0] bg-[#f5f7fa] px-3 text-[12px] font-semibold text-muted">{unit}</span>}
    </span>
  );
}

const NotSet = ({ children = "Not set" }: { children?: ReactNode }) => (
  <span className="inline-flex items-center gap-1 whitespace-nowrap rounded-full border border-amber-300 bg-amber-50 px-2 py-0.5 text-[11px] font-bold text-amber-800"><Icon name="triangle-alert" size={11} />{children}</span>
);

/** One settings group: an icon, its name and one line about it, then its rows. */
function Group({ icon, title, sub, children }: { icon: IconName; title: string; sub: string; children: ReactNode }) {
  return (
    <section className="overflow-hidden rounded-2xl border border-line bg-white shadow-sm" aria-label={title}>
      <header className="flex items-center gap-3 border-b border-line bg-[#f8fafc] px-5 py-3.5">
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-brand/10 text-brand"><Icon name={icon} size={18} /></span>
        <div className="min-w-0">
          <h3 className="text-[15px] font-bold leading-tight text-ink" style={{ fontFamily: "var(--font-display)" }}>{title}</h3>
          <p className="mt-0.5 text-[12px] leading-snug text-muted">{sub}</p>
        </div>
      </header>
      <div className="divide-y divide-line">{children}</div>
    </section>
  );
}

/** One setting: its name and a short line on the left, its control on the right. */
function Row({ title, help, badge, children }: { title: string; help: ReactNode; badge?: ReactNode; children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-8 gap-y-3 px-5 py-4">
      <div className="min-w-0 flex-1 basis-[300px]">
        <div className="flex flex-wrap items-center gap-2"><span className="text-[14px] font-semibold text-ink">{title}</span>{badge}</div>
        <p className="mt-1 text-[12.5px] leading-relaxed text-muted">{help}</p>
      </div>
      <div className="flex flex-wrap items-center justify-end gap-2">{children}</div>
    </div>
  );
}

/** One penalty: who it is charged to, its switch and (for a fixed penalty) the amount. */
function Penalty({ title, who, help, checked, onChange, disabled, children }: {
  title: string; who: "Vendor" | "Driver"; help: string; checked: boolean; onChange: (v: boolean) => void; disabled?: boolean; children: ReactNode;
}) {
  return (
    <div className={`flex flex-col gap-3 rounded-xl border p-4 transition-colors ${checked ? "border-[#bfe3ca] bg-[#f6fdf8]" : "border-line bg-white"}`}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <span className={`inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wider ${who === "Vendor" ? "bg-indigo-50 text-indigo-700" : "bg-sky-50 text-sky-700"}`}>
            <Icon name={who === "Vendor" ? "building-2" : "user-round"} size={11} />{who}
          </span>
          <div className="mt-1.5 text-[14px] font-semibold text-ink">{title}</div>
        </div>
        <Switch label={title} checked={checked} disabled={disabled} onChange={onChange} />
      </div>
      <p className="text-[12.5px] leading-relaxed text-muted">{help}</p>
      <div className="mt-auto flex flex-wrap items-center gap-2">{children}</div>
    </div>
  );
}

const FLOW = ["New", "To Publish", "Published", "Accepted", "Assigned", "On Trip", "Completed"];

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
    <div className="mx-auto w-full max-w-[1080px] space-y-4" aria-label="Booking rules and penalties">
      <section className="rounded-2xl border border-line bg-white p-5 shadow-sm">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-[19px] font-bold text-ink" style={{ fontFamily: "var(--font-display)" }}>Booking rules &amp; penalties</h2>
            <p className="mt-1 text-[12.5px] text-muted">One set of rules for every brand and service. They work even when the admin panel is closed. Times are India time.</p>
          </div>
          {ops.rules.version > 0 && <span className="rounded-full border border-line bg-[#f8fafc] px-3 py-1 text-[11px] font-bold text-muted">Version {ops.rules.version}</span>}
        </div>
        <ol className="mt-4 flex flex-wrap items-center gap-y-2" aria-label="Booking stages">
          {FLOW.map((step, i) => (
            <li key={step} className="flex items-center">
              <span className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border border-line bg-[#f8fafc] py-1 pl-1 pr-3 text-[12px] font-semibold text-body">
                <b className="flex h-5 w-5 items-center justify-center rounded-full bg-brand text-[10px] text-white">{i + 1}</b>{step}
              </span>
              {i < FLOW.length - 1 && <Icon name="chevron-right" size={14} className="mx-1 text-faint" />}
            </li>
          ))}
        </ol>
      </section>
      {!ops.loaded && <Notice tone="info">Loading the saved rules…</Notice>}

      <Group icon="send" title="Booking automation" sub="How a new booking is approved and reaches drivers or vendors. The two switches work separately.">
        <Row title="Auto Approve New Bookings" help="On: a new booking with a checked fare moves to To Publish by itself. Off: the office approves it.">
          <Switch label="Auto Approve New Bookings" checked={form.autoApprove} disabled={off} onChange={(v) => set({ autoApprove: v })} />
        </Row>
        <Row title="Auto Publish" help="On: an approved booking that matches is published by itself. Off: the office publishes it from To publish.">
          <Switch label="Auto Publish" checked={form.autoPublish.enabled} disabled={off} onChange={(v) => set({ autoPublish: { ...form.autoPublish, enabled: v } })} />
        </Row>
        {form.autoPublish.enabled && <AutoPublishFields rule={form.autoPublish} disabled={off} onChange={(autoPublish) => set({ autoPublish })} />}
      </Group>

      <Group icon="alarm-clock" title="Unclaimed bookings" sub="When no driver or vendor takes a booking, or a partner drops it.">
        <Row title="Auto Cancel Unclaimed Bookings" help="Cancels a booking nobody took by its cutoff. Off: it moves to Needs Attention. Nobody can accept after the cutoff either way.">
          <Switch label="Auto Cancel Unclaimed Bookings" checked={form.autoCancelUnclaimed} disabled={off} onChange={(v) => set({ autoCancelUnclaimed: v })} />
        </Row>
        <Row title="Pickup Grace Period" help={<>How long after pickup a booking stays open. A published duty keeps the cutoff already shown. <span className="mt-2 flex w-fit items-center gap-1.5 rounded-lg border border-brand/20 bg-brand/5 px-2.5 py-1 text-[12px] font-bold text-brand"><Icon name="clock" size={13} />{gracePreview(grace)}</span></>}>
          <NumberBox label="Grace period in minutes" value={form.grace} disabled={off} unit="min after pickup" onChange={(v) => set({ grace: v })} />
        </Row>
        <Row title="Republish After Partner Failure" help="Sends the same booking back to Open Duties if its partner fails before the cutoff. Off: the office reassigns it.">
          <Switch label="Republish After Partner Failure" checked={form.republishOnFailure} disabled={off} onChange={(v) => set({ republishOnFailure: v })} />
        </Row>
      </Group>

      <Group icon="hourglass" title="Deadlines & waiting times" sub="A rule left empty only moves the booking to Needs Attention.">
        <Row title="Vendor Assignment Deadline" badge={configured ? undefined : <NotSet />}
          help={<>Time for a vendor to add the driver and vehicle. The vendor sees it before accepting.{!ops.rules.vendorAssignment.configured && " Until saved, the Partner app shows 2 h / 1 h and no penalty applies."}</>}>
          <NumberBox decimal label="Hours after accepting" value={form.windowHours} disabled={off} placeholder="—" unit="h after accepting" onChange={(v) => set({ windowHours: v })} />
          <NumberBox decimal label="Hours before pickup" value={form.beforeHours} disabled={off} placeholder="—" unit="h before pickup" onChange={(v) => set({ beforeHours: v })} />
        </Row>
        <Row title="Driver No-Show Wait" badge={form.driverWait.trim() === "" ? <NotSet /> : undefined}
          help="A driver who has not marked Reached pickup by then is a no-show. For a vendor’s driver, the office decides who is liable.">
          <NumberBox label="Driver no-show wait minutes" value={form.driverWait} disabled={off} placeholder="—" unit="min after pickup" onChange={(v) => set({ driverWait: v })} />
        </Row>
        <Row title="Customer No-Show Wait" badge={form.customerWait.trim() === "" ? <NotSet /> : undefined}
          help="Closes the trip only after the driver marks Reached pickup and waits this long. No partner penalty.">
          <NumberBox label="Customer no-show wait minutes" value={form.customerWait} disabled={off} placeholder="—" unit="min after arrival" onChange={(v) => set({ customerWait: v })} />
        </Row>
      </Group>

      <Group icon="indian-rupee" title="Partner penalties" sub="Charged once per incident, to one party. Never for a bid, an unaccepted booking or a customer cancellation.">
        <div className="grid gap-3 p-5 md:grid-cols-2">
          <Penalty title="Assignment Missed" who="Vendor" help="Accepted, but no driver and vehicle by the deadline." checked={form.vamOn} disabled={off} onChange={(v) => set({ vamOn: v })}>
            <NumberBox prefix="₹" width="w-28" label="Vendor assignment missed amount" value={form.vamAmount} disabled={off} placeholder="Amount" onChange={(v) => set({ vamAmount: v })} />
          </Penalty>
          <Penalty title="No-Show" who="Driver" help="An owner-driver did not reach the pickup in time." checked={form.dnsOn} disabled={off} onChange={(v) => set({ dnsOn: v })}>
            <NumberBox prefix="₹" width="w-28" label="Driver no-show amount" value={form.dnsAmount} disabled={off} placeholder="Amount" onChange={(v) => set({ dnsAmount: v })} />
          </Penalty>
          <Penalty title="Cancellation" who="Vendor" help="The office approves a vendor’s request to cancel an accepted duty." checked={form.vcOn} disabled={off} onChange={(v) => set({ vcOn: v })}>
            <span className="text-[12px] font-semibold text-muted">Uses the cancellation charges below</span>
          </Penalty>
          <Penalty title="Cancellation" who="Driver" help="The office approves an owner-driver’s request to cancel an accepted duty." checked={form.dcOn} disabled={off} onChange={(v) => set({ dcOn: v })}>
            <span className="text-[12px] font-semibold text-muted">Uses the cancellation charges below</span>
          </Penalty>
        </div>
        <div className="px-5 py-4">
          <div className="text-[14px] font-semibold text-ink">Cancellation charges</div>
          <p className="mt-1 text-[12.5px] text-muted">Same for vendors and drivers. The partner sees the charge before sending a cancel request.</p>
          <div className="mt-3 grid gap-3 md:grid-cols-2">
            <div className="rounded-xl border border-line bg-[#f8fafc] p-3.5">
              <div className="mb-2.5 text-[11px] font-bold uppercase tracking-wider text-muted">Last-minute cancel</div>
              <div className="flex flex-wrap items-center gap-2">
                <NumberBox decimal label="Last-minute hours" value={form.lastMinuteHours} disabled={off} unit="h or less to pickup" onChange={(v) => set({ lastMinuteHours: v })} />
                <span className="text-[12px] font-semibold text-muted">charge</span>
                <NumberBox prefix="₹" width="w-20" label="Last-minute charge" value={form.lastMinuteCharge} disabled={off} onChange={(v) => set({ lastMinuteCharge: v })} />
              </div>
            </div>
            <div className="rounded-xl border border-line bg-[#f8fafc] p-3.5">
              <div className="mb-2.5 text-[11px] font-bold uppercase tracking-wider text-muted">After the free time</div>
              <div className="flex flex-wrap items-center gap-2">
                <NumberBox decimal label="Free hours after accepting" value={form.graceHours} disabled={off} unit="h free after accepting" onChange={(v) => set({ graceHours: v })} />
                <span className="text-[12px] font-semibold text-muted">then</span>
                <NumberBox prefix="₹" width="w-20" label="After-grace charge" value={form.afterGraceCharge} disabled={off} onChange={(v) => set({ afterGraceCharge: v })} />
              </div>
            </div>
          </div>
        </div>
        <p className="flex items-start gap-2 bg-[#f8fafc] px-5 py-3 text-[12px] leading-relaxed text-muted">
          <Icon name="info" size={14} className="mt-0.5 shrink-0" />
          <span>The amount is fixed when the partner accepts. Duties assigned by the office get no automatic penalty. Assignment Missed and No-Show show as Pending on Penalties (partner can dispute, finance deducts); an approved cancellation charge is deducted at once.</span>
        </p>
      </Group>

      {msg && <Notice tone={msg.tone === "ok" ? "ok" : "error"}>{msg.text}</Notice>}
      <div className="sticky bottom-3 z-10 rounded-2xl border border-line bg-white/95 px-5 py-3 shadow-lg backdrop-blur">
        <p className="mb-2 flex items-start gap-1.5 text-[12.5px] font-semibold text-ink" aria-live="polite"><Icon name="send" size={13} className="mt-0.5 shrink-0" />{automationSummary(form.autoApprove, form.autoPublish)}</p>
        {problem && dirty && <p className="mb-2 flex items-center gap-1.5 text-[13px] font-semibold text-red-700" role="alert"><Icon name="triangle-alert" size={14} />{problem}</p>}
        <div className="flex flex-wrap items-center gap-3">
          {canEdit ? (
            <>
              <input value={form.reason} onChange={(e) => set({ reason: e.target.value.slice(0, 300) })} className={box("flex-1 basis-[240px]")} aria-label="Reason for this change" placeholder="Reason for this change (saved in the audit log)" />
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
