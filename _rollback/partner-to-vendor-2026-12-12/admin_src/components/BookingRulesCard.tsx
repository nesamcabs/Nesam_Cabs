import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { useCan, useCanDo } from "./AccessContext";
import { Notice, inputCls, primaryBtn } from "./FormKit";
import { Icon } from "./ui";
import InfoTip from "./ui/InfoTip";
import { Chips, Switch } from "./booking/ruleControls";
import DropButton from "./booking/DropButton";
import AutoPublishPanel from "./booking/AutoPublishPanel";
import AutoApprovePanel from "./booking/AutoApprovePanel";
import type { IconName } from "./ui/Icon";
import "../styles/bookingRules.css";
import { saveBookingRules } from "../services/bookingOpsService";
import { ActionError, callFunction } from "../services/callables";
import { useOperationsSettings, type OperationsSettings } from "../hooks/useOperationsSettings";
import { subscribeToDocument, subscribeVehicleCategories } from "../services/adminFirestoreService";
import type { VehicleCategory } from "../types";
import { EDITABLE_RULES, ruleProblem } from "../domain/partnerRules";
import { DEFAULT_REPORTING_MINUTES, LOCAL_CHARGE_KEYS, LOCAL_DEFAULT_AFTER_REACHED, type LocalChargeKey, MAX_GRACE_MINUTES, MAX_RULE_PENALTY, MAX_WAIT_MINUTES, MIN_REACHED_KM, MAX_REACHED_KM, assignByMs, gracePreview, reportingPreview, type DistanceUnit, type ReachedDistanceRow } from "../domain/bookingRules";
import {
  AUTO_PUBLISH_TRIP_LABEL, AUTO_PUBLISH_TRIP_TYPES,
  toggleTripType,type AutoPublishRule, type AutoPublishTripType, MAX_BID_START_BELOW_PERCENT, MAX_BID_WAIT_MINUTES,
} from "../domain/publishing";

/** One distance box: what is typed, in km or in metres. Saved as km with the unit beside it. */
interface DistanceInput { on: boolean; value: string; unit: DistanceUnit }

const distanceInput = (r: ReachedDistanceRow): DistanceInput =>
  ({ on: r.enabled, unit: r.unit, value: r.km === null ? "" : String(r.unit === "m" ? Math.round(r.km * 1000) : r.km) });
const kmOf = (d: DistanceInput): number | null => (d.value.trim() === "" ? null : Number(d.value.trim()) / (d.unit === "m" ? 1000 : 1));
/** Switching the unit keeps the same distance: 2 km becomes 2000 m. */
const inUnit = (d: DistanceInput, unit: DistanceUnit): Partial<DistanceInput> => {
  const km = kmOf(d);
  if (unit === d.unit || km === null || !Number.isFinite(km)) return { unit };
  return { unit, value: String(unit === "m" ? Math.round(km * 1000) : Math.round(km * 1e6) / 1e6) };
};
const rangeText = (unit: DistanceUnit) => (unit === "m" ? `${MIN_REACHED_KM * 1000} to ${MAX_REACHED_KM * 1000} m` : `${MIN_REACHED_KM} to ${MAX_REACHED_KM} km`);

/**
 * Fare Settings → Rules & penalties. What the server does with a booking from New Bookings to Completed:
 * approval, the claim cutoff and auto-cancel, republishing after a partner failure, the vendor assignment deadline, the
 * no-show waits and the partner penalties. Saved through saveBookingRules (settings permission, audited, versioned).
 */
interface Form {
  autoApprove: boolean;
  autoApproveOff: AutoPublishTripType[];
  reportingOff: AutoPublishTripType[]; preOff: AutoPublishTripType[]; alertOff: AutoPublishTripType[];
  assignOff: AutoPublishTripType[]; driverSkip: AutoPublishTripType[]; customerSkip: AutoPublishTripType[];
  cancelSkip: AutoPublishTripType[]; graceSkip: AutoPublishTripType[]; republishSkip: AutoPublishTripType[];
  vamSkip: AutoPublishTripType[]; dnsSkip: AutoPublishTripType[]; vcSkip: AutoPublishTripType[]; dcSkip: AutoPublishTripType[];
  autoPublish: AutoPublishRule;
  bidBelow: string;
  bidAuto: boolean; bidWait: string; bidUrgent: boolean;
  bidClose: string; bidStep: string; bidEvery: string;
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
  reportingOn: boolean; assignOn: boolean; driverOn: boolean; customerOn: boolean;
  lateOn: boolean; lateAmount: string; lateTypes: AutoPublishRule["tripTypes"];
  reached: Record<AutoPublishTripType, DistanceInput>;
  alertOn: boolean; alertAfter: string;
  preOn: boolean; preBefore: string;
  ending: Record<AutoPublishTripType, DistanceInput>;
  pmOn: boolean; pmAmount: string; pmMode: "automatic" | "manual"; pmReason: string; pmTypes: AutoPublishRule["tripTypes"]; pmWarnings: string;
  lastMinuteHours: string; lastMinuteCharge: string; graceHours: string; afterGraceCharge: string;
  noShowOn: boolean; noShowAmounts: Record<string, string>;
  /** Local & Rental cancellation. While it was never saved and not touched here, the old charges stay (₹50 after reached). */
  local: Record<LocalChargeKey, { on: boolean; amounts: Record<string, string> }>; localSaved: boolean; localTouched: boolean;
  reason: string;
}

const str = (n: number | null | undefined) => (n === null || n === undefined ? "" : String(n));
function formOf(s: OperationsSettings): Form {
  const r = s.rules, p = s.partnerCancellation;
  return {
    autoApprove: r.autoApprove, autoApproveOff: [...r.autoApproveOff], autoPublish: { ...r.autoPublish, tripTypes: [...r.autoPublish.tripTypes] }, bidBelow: String(r.bidStartBelowPercent), bidAuto: r.bidRule.autoAssign, bidWait: String(r.bidRule.waitMinutes), bidUrgent: r.bidRule.urgentFixed, bidClose: String(s.partnerRules.bidCloseMinutes), bidStep: String(s.partnerRules.bidStepPercent), bidEvery: String(s.partnerRules.bidStepMinutes), autoCancelUnclaimed: r.autoCancelUnclaimed, grace: String(r.graceMinutes), republishOnFailure: r.republishOnFailure,
    windowHours: r.vendorAssignment.configured || r.paused.assignment ? String(r.vendorAssignment.windowHours) : "", beforeHours: r.vendorAssignment.configured || r.paused.assignment ? String(r.vendorAssignment.beforePickupHours) : "",
    driverWait: str(r.driverNoShowWaitMinutes ?? r.paused.driverNoShow), customerWait: str(r.customerNoShowWaitMinutes ?? r.paused.customerNoShow),
    reportingOn: r.paused.reporting === null, assignOn: !r.paused.assignment, driverOn: r.driverNoShowWaitMinutes !== null, customerOn: r.customerNoShowWaitMinutes !== null,
    vamOn: r.penalties.vendorAssignmentMissed.enabled, vamAmount: str(r.penalties.vendorAssignmentMissed.amount),
    dnsOn: r.penalties.driverNoShow.enabled, dnsAmount: str(r.penalties.driverNoShow.amount),
    vcOn: r.penalties.vendorCancellation.enabled, dcOn: r.penalties.driverCancellation.enabled,
    reporting: String(r.paused.reporting ?? r.reportingMinutesBefore),
    lateOn: r.lateArrival.enabled, lateAmount: str(r.lateArrival.amount), lateTypes: [...r.lateArrival.tripTypes],
    alertOn: r.startAlert.enabled, alertAfter: String(r.startAlert.afterMinutes),
    preOn: r.preAlert.enabled, preBefore: String(r.preAlert.beforeMinutes),
    reportingOff: [...r.reportingOff], preOff: [...r.preAlertOff], alertOff: [...r.startAlertOff],
    assignOff: [...r.assignmentOff], driverSkip: [...r.driverNoShowOff], customerSkip: [...r.customerNoShowOff],
    cancelSkip: [...r.autoCancelOff], graceSkip: [...r.graceOff], republishSkip: [...r.republishOff],
    vamSkip: [...r.assignmentPenaltyOff], dnsSkip: [...r.noShowPenaltyOff], vcSkip: [...r.vendorCancelOff], dcSkip: [...r.driverCancelOff],
    reached: Object.fromEntries(AUTO_PUBLISH_TRIP_TYPES.map((t) => [t, distanceInput(r.reachedDistance[t])])) as Form["reached"],
    ending: Object.fromEntries(AUTO_PUBLISH_TRIP_TYPES.map((t) => [t, distanceInput(r.tripEndDistance[t])])) as Form["ending"],
    pmOn: r.photoMismatch.enabled, pmAmount: str(r.photoMismatch.amount), pmMode: r.photoMismatch.mode, pmReason: r.photoMismatch.reason, pmTypes: [...r.photoMismatch.tripTypes], pmWarnings: String(r.photoMismatch.warnings),
    local: Object.fromEntries(LOCAL_CHARGE_KEYS.map((k) => [k, {
      on: r.localCancellation.saved ? r.localCancellation[k].enabled : k === "after",
      amounts: Object.fromEntries(Object.entries(r.localCancellation[k].amounts).map(([id, a]) => [id, String(a)])),
    }])) as Form["local"], localSaved: r.localCancellation.saved, localTouched: false,
    noShowOn: r.customerNoShowCharge.enabled, noShowAmounts: Object.fromEntries(Object.entries(r.customerNoShowCharge.amounts).map(([id, a]) => [id, String(a)])),
    lastMinuteHours: String(p.lastMinuteHours), lastMinuteCharge: String(p.lastMinuteCharge), graceHours: String(p.graceHours), afterGraceCharge: String(p.afterGraceCharge),
    reason: "",
  };
}

const whole = (v: string) => /^\d+$/.test(v.trim());
const num = (v: string) => Number(v.trim());
const hoursOk = (v: string) => v.trim() !== "" && Number.isFinite(num(v)) && num(v) >= 0 && num(v) <= 72;
const minutesOk = (v: string, min: number) => whole(v) && num(v) >= min && num(v) <= MAX_WAIT_MINUTES;

const LOCAL_CHARGE_LABEL: Record<LocalChargeKey, string> = { before: "Before driver reaches", after: "After driver reached", noShow: "Customer no-show" };

/** The three bidding terms are saved with the other driver and partner limits (savePartnerRules). */
const bidTerms = (f: Form) => [["bidCloseMinutes", f.bidClose], ["bidStepPercent", f.bidStep], ["bidStepMinutes", f.bidEvery]] as const;

function problemOf(f: Form): string | null {
  if (f.autoApprove && f.autoApproveOff.length === AUTO_PUBLISH_TRIP_TYPES.length) return "Auto Approve: choose at least one service.";
  if (f.autoPublish.enabled) {
    const on = AUTO_PUBLISH_TRIP_TYPES.filter((t) => f.autoPublish.services[t].enabled);
    if (!on.length) return "Auto Publish: choose at least one trip type.";
  }
  if (!whole(f.bidBelow) || num(f.bidBelow) < 1 || num(f.bidBelow) > MAX_BID_START_BELOW_PERCENT) return `Bidding start: a whole percent from 1 to ${MAX_BID_START_BELOW_PERCENT}.`;
  for (const [key, v] of bidTerms(f)) {
    const rule = EDITABLE_RULES.find((x) => x.key === key)!;
    const problem = ruleProblem(rule, v);
    if (problem) return `${rule.label}: ${problem}.`;
  }
  if (!whole(f.bidWait) || num(f.bidWait) > MAX_BID_WAIT_MINUTES) return `Bid waiting time: whole minutes from 0 to ${MAX_BID_WAIT_MINUTES}.`;
  if (!whole(f.grace) || num(f.grace) > MAX_GRACE_MINUTES) return `Grace period: whole minutes from 0 to ${MAX_GRACE_MINUTES}.`;
  const anyHours = f.windowHours.trim() !== "" || f.beforeHours.trim() !== "";
  if (f.assignOn && anyHours && (!hoursOk(f.windowHours) || !hoursOk(f.beforeHours) || num(f.windowHours) <= 0)) return "Nesam Partner assignment deadline: enter both hour values (0–72; the window after accepting must be above 0).";
  for (const [on, v, what] of [[f.driverOn, f.driverWait, "Driver no-show waiting time"], [f.customerOn, f.customerWait, "Customer no-show waiting time"]] as const) {
    if (on && !minutesOk(v, 1)) return `${what}: whole minutes from 1 to ${MAX_WAIT_MINUTES}, or switch it off.`;
  }
  for (const [on, v, what] of [[f.vamOn, f.vamAmount, "Nesam Partner Assignment Missed"], [f.dnsOn, f.dnsAmount, "Driver No-Show"]] as const) {
    if (v.trim() !== "" && (!whole(v) || num(v) < 1 || num(v) > MAX_RULE_PENALTY)) return `${what}: whole rupees from 1 to ${MAX_RULE_PENALTY.toLocaleString("en-IN")}.`;
    if (on && v.trim() === "") return `${what}: enter the amount before switching it on.`;
  }
  if (f.reportingOn && !minutesOk(f.reporting, 0)) return `Reporting time: whole minutes before pickup, 0 to ${MAX_WAIT_MINUTES}.`;
  const late = f.lateAmount.trim();
  if (late !== "" && (!whole(late) || num(late) < 1 || num(late) > MAX_RULE_PENALTY)) return `Late Arrival: whole rupees from 1 to ${MAX_RULE_PENALTY.toLocaleString("en-IN")}.`;
  if (f.lateOn && f.reportingOn && late === "") return "Late Arrival: enter the amount before switching it on.";
  if (f.lateOn && f.reportingOn && !f.lateTypes.length) return "Late Arrival: choose at least one service.";
  for (const t of AUTO_PUBLISH_TRIP_TYPES) {
    for (const [row, what] of [[f.reached[t], "Reached pickup distance"], [f.ending[t], "Trip end distance"]] as const) {
      const km = kmOf(row);
      if (km !== null && !(km >= MIN_REACHED_KM && km <= MAX_REACHED_KM)) return `${what} (${AUTO_PUBLISH_TRIP_LABEL[t]}): ${rangeText(row.unit)}.`;
      if (row.on && km === null) return `${what} (${AUTO_PUBLISH_TRIP_LABEL[t]}): enter the distance before switching it on.`;
    }
  }
  if (f.alertOn && !minutesOk(f.alertAfter, 0)) return `Trip not started alert: whole minutes from 0 to ${MAX_WAIT_MINUTES}.`;
  if (f.preOn && !minutesOk(f.preBefore, 1)) return `Trip reminder: whole minutes from 1 to ${MAX_WAIT_MINUTES}.`;
  for (const [on, skipped, what] of [[f.reportingOn, f.reportingOff, "Reporting time"], [f.preOn, f.preOff, "Trip reminder"], [f.alertOn, f.alertOff, "Trip not started alert"], [f.assignOn, f.assignOff, "Nesam Partner assignment deadline"], [f.driverOn, f.driverSkip, "Driver no-show wait"], [f.customerOn, f.customerSkip, "Customer no-show wait"], [f.autoCancelUnclaimed, f.cancelSkip, "Auto Cancel unclaimed bookings"], [f.republishOnFailure, f.republishSkip, "Republish after partner failure"], [f.vamOn && f.assignOn, f.vamSkip, "Assignment missed"], [f.dnsOn && f.driverOn, f.dnsSkip, "No-Show"], [f.vcOn, f.vcSkip, "Nesam Partner cancellation"], [f.dcOn, f.dcSkip, "Driver cancellation"]] as const) {
    if (on && skipped.length === AUTO_PUBLISH_TRIP_TYPES.length) return `${what}: choose at least one service.`;
  }
  const pm = f.pmAmount.trim();
  if (pm !== "" && (!whole(pm) || num(pm) < 1 || num(pm) > MAX_RULE_PENALTY)) return `Wrong Driver / Vehicle: whole rupees from 1 to ${MAX_RULE_PENALTY.toLocaleString("en-IN")}.`;
  if (!whole(f.pmWarnings.trim()) || num(f.pmWarnings.trim()) > 10) return "Wrong Driver / Vehicle: warnings from 0 to 10.";
  if (f.pmOn && pm === "") return "Wrong Driver / Vehicle: enter the amount before switching it on.";
  if (f.pmOn && !f.pmTypes.length) return "Wrong Driver / Vehicle: choose at least one service.";
  if (f.pmOn && f.pmReason.trim().length < 10) return "Wrong Driver / Vehicle: write the reason (at least 10 characters).";
  if (f.vamOn && f.assignOn && !anyHours) return "Nesam Partner Assignment Missed needs the Nesam partner assignment deadline. Set it above first.";
  if (f.localTouched) {
    for (const k of LOCAL_CHARGE_KEYS) {
      const values = Object.values(f.local[k].amounts).map((v) => v.trim()).filter(Boolean);
      if (values.some((v) => !whole(v) || num(v) > MAX_RULE_PENALTY)) return `${LOCAL_CHARGE_LABEL[k]}: whole rupees up to ${MAX_RULE_PENALTY.toLocaleString("en-IN")}.`;
      if (f.local[k].on && !values.some((v) => num(v) > 0)) return `${LOCAL_CHARGE_LABEL[k]}: enter an amount for a vehicle, or switch it off.`;
    }
  }
  const noShow = Object.values(f.noShowAmounts).map((v) => v.trim()).filter(Boolean);
  if (noShow.some((v) => !whole(v) || num(v) > MAX_RULE_PENALTY)) return `Customer No-Show charge: whole rupees up to ${MAX_RULE_PENALTY.toLocaleString("en-IN")}.`;
  if (f.noShowOn && f.customerOn && !noShow.some((v) => num(v) > 0)) return "Customer No-Show charge: enter an amount for a vehicle before switching it on.";
  if (!hoursOk(f.lastMinuteHours) || !hoursOk(f.graceHours)) return "Cancellation charges: hours from 0 to 72.";
  if (!whole(f.lastMinuteCharge) || !whole(f.afterGraceCharge) || num(f.lastMinuteCharge) > MAX_RULE_PENALTY || num(f.afterGraceCharge) > MAX_RULE_PENALTY) return "Cancellation charges: whole rupees.";
  return null;
}

/** One numbered choice inside a panel that opens under a switch. */
function PanelStep({ n, title, help, children }: { n: number; title: string; help: string; children: ReactNode }) {
  return (
    <div className="brx-panel__step">
      <span className="brx-panel__no" aria-hidden="true">{n}</span>
      <div className="brx-panel__title">{title}</div>
      <div className="min-w-0">{children}<p className="brx-panel__help">{help}</p></div>
    </div>
  );
}

/** Late Arrival and Wrong driver / vehicle save the services that are ON (["all"] for every one); the switches work with those off. */
const skippedOf = (types: AutoPublishRule["tripTypes"]): AutoPublishTripType[] => (types.includes("all") ? [] : AUTO_PUBLISH_TRIP_TYPES.filter((t) => !types.includes(t)));
const typesOf = (skipped: AutoPublishTripType[]): AutoPublishRule["tripTypes"] => (skipped.length ? AUTO_PUBLISH_TRIP_TYPES.filter((t) => !skipped.includes(t)) : ["all"]);

/** When an arrival counts as late, shown under the Late Arrival line only while it is on. */
function LateArrivalFields({ reporting }: { reporting: string }) {
  return (
    <div className="brx-panel" aria-label="Late arrival settings">
      <PanelStep n={1} title="Late when" help="Times are read to the minute: with a 9:45 AM reporting time, 9:45 is on time and 9:46 is late. The minutes are set under Reporting Time above.">
        <p className="pt-2 text-[13px] font-semibold text-ink">“Reached pickup” is marked after the reporting time{/^\d+$/.test(reporting) ? ` (${reportingPreview(Number(reporting))})` : ""}.</p>
      </PanelStep>
    </div>
  );
}

/** How the wrong driver / vehicle penalty is charged and why; shown only while it is on. */
function MismatchFields({ mode, reason, warnings, disabled, onMode, onReason, onWarnings }: {
  mode: Form["pmMode"]; reason: string; warnings: string; disabled?: boolean; onWarnings: (v: string) => void;
  onMode: (m: Form["pmMode"]) => void; onReason: (v: string) => void;
}) {
  return (
    <div className="brx-panel" aria-label="Wrong driver or vehicle settings">
      <PanelStep n={1} title="How to charge" help={mode === "automatic" ? "After the call is confirmed on Snap Check, the amount above is charged." : "After the call, the office types the amount and applies it. The amount above is only the starting figure."}>
        <Chips single label="Penalty method" disabled={disabled} selected={[mode]}
          options={[["automatic", "Automatic"], ["manual", "Manual"]] as const} onPick={onMode} />
      </PanelStep>
      <PanelStep n={2} title="Reason" help="The partner sees this on the penalty, with what was wrong in the photo.">
        <input value={reason} disabled={disabled} aria-label="Penalty reason" onChange={(e) => onReason(e.target.value.slice(0, 200))} className={box("w-full")} />
      </PanelStep>
      <PanelStep n={3} title="Warnings first" help="The same mistake (same photo, same reason) by the same driver is only a warning this many times. The next time opens the penalty. 0 = penalty from the first time.">
        <NumberBox label="Warnings before the penalty" unit="warnings" value={warnings} disabled={disabled} onChange={onWarnings} />
      </PanelStep>
    </div>
  );
}

/** A small number box with what it counts written beside it. */
function NumberBox({ value, onChange, disabled, label, prefix, unit, placeholder, width = "w-14", unitWidth = "", decimal }: {
  value: string; onChange: (v: string) => void; disabled?: boolean; label: string; prefix?: string; unit?: ReactNode; placeholder?: string; width?: string; unitWidth?: string; decimal?: boolean;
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

/** One stop on a booking's road: its name, centred, and a card of related settings. */
function Group({ title, about, children }: { title: string; about: string; children: ReactNode }) {
  return (
    <section className="brx-stop" aria-label={title}>
      <div className="brx-stop__head"><h3>{title}</h3><p>{about}</p></div>
      <div className="brx-card">{children}</div>
    </section>
  );
}

/** What the system does right now, for the switch position shown. */
const Effect = ({ on, children }: { on: boolean; children: ReactNode }) => (
  <span className={`brx-note ${on ? "is-on" : ""}`}><span aria-hidden="true" className="brx-note__dot" /><span>{children}</span></span>
);

const PENALTY_COLS = "@[860px]:grid-cols-[minmax(0,1fr)_minmax(168px,max-content)_180px_164px]";

/** Minutes from midnight as "9:45 AM", for the worked examples. */
const clock = (mins: number) => {
  const m = ((Math.round(mins) % 1440) + 1440) % 1440, h = Math.floor(m / 60);
  return `${h % 12 === 0 ? 12 : h % 12}:${String(m % 60).padStart(2, "0")} ${h >= 12 ? "PM" : "AM"}`;
};

/** One worked example: a time that something happens, and the time limit that follows from it. */
function Example({ from, fromIs, to, toIs }: { from: number; fromIs: string; to: number; toIs: string }) {
  return (
    <span className="brx-eg">
      <span className="brx-eg__point"><b>{clock(from)}</b><span>{fromIs}</span></span>
      <span className="brx-eg__arrow" aria-hidden="true">→</span>
      <span className="brx-eg__point is-limit"><b>{clock(to)}</b><span>{toIs}</span></span>
    </span>
  );
}

/**
 * Two examples for the assignment deadline, one where each limit is the earlier one (6:00 PM pickup). Uses the same
 * rule as the server (assignByMs). Left out when the hours are too large to show within one day.
 */
function AssignExamples({ windowHours, beforeHours, rules }: { windowHours: number; beforeHours: number; rules: OperationsSettings["rules"] }) {
  if (windowHours + beforeHours > 16) return null;
  const pickup = 18 * 60;
  const draft = { ...rules, paused: { ...rules.paused, assignment: false }, vendorAssignment: { configured: true, windowHours, beforePickupHours: beforeHours } };
  const accepts = [pickup - (windowHours + beforeHours + 2) * 60, pickup - (beforeHours + windowHours / 2) * 60];
  return (
    <>
      <span className="brx-eg__head">Examples for a 6:00 PM pickup</span>
      {accepts.map((at, i) => (
        <Example key={i} from={at} fromIs="accepted" to={assignByMs(at * 60000, pickup * 60000, draft) / 60000} toIs="assign by" />
      ))}
    </>
  );
}

/** Lets a row's own switch open its drop-down when it is switched on, as Auto Approve does. */
const OpenRow = createContext<(open: boolean) => void>(() => {});
function RowSwitch({ label, checked, disabled, onChange }: { label: string; checked: boolean; disabled?: boolean; onChange: (v: boolean) => void }) {
  const open = useContext(OpenRow);
  return <Switch label={label} checked={checked} disabled={disabled} onChange={(v) => { open(v); onChange(v); }} />;
}

/** A timing rule's number boxes with its own on / off switch beside them. */
function Timing({ label, on, onSwitch, disabled, children }: { label: string; on: boolean; onSwitch: (v: boolean) => void; disabled?: boolean; children: ReactNode }) {
  return (
    <div className="brx-timing">
      <div className="brx-timing__boxes">{children}</div>
      <RowSwitch label={label} checked={on} disabled={disabled} onChange={onSwitch} />
    </div>
  );
}

/** One line of services under a rule, each with its own switch. `skipped` holds the ones switched off. */
function ServiceSwitches({ label, skipped, disabled, onSkipped }: { label: string; skipped: AutoPublishTripType[]; disabled?: boolean; onSkipped: (types: AutoPublishTripType[]) => void }) {
  return (
    <div role="group" aria-label={`${label} services`} className="brx-svc">
      {AUTO_PUBLISH_TRIP_TYPES.map((type) => {
        const on = !skipped.includes(type);
        return (
          <span key={type} className={`brx-svc__item ${on ? "is-on" : ""}`}>
            <span>{AUTO_PUBLISH_TRIP_LABEL[type]}</span>
            <Switch bare label={`${label} · ${AUTO_PUBLISH_TRIP_LABEL[type]}`} checked={on} disabled={disabled}
              onChange={(v) => onSkipped(AUTO_PUBLISH_TRIP_TYPES.filter((t) => (t === type ? !v : skipped.includes(t))))} />
          </span>
        );
      })}
    </div>
  );
}

/**
 * One setting: its icon and name on the left, its control on the right. Its explanation, `below` (a full line under both)
 * and `table` (the box that follows the row) are a drop-down, closed until the arrow is pressed.
 */
function Row({ icon, title, about, help, plain, badge, below, table, children }: { icon: IconName; title: string; about: string; help?: ReactNode; plain?: ReactNode; badge?: ReactNode; below?: ReactNode; table?: ReactNode; children?: ReactNode }) {
  const [open, setOpen] = useState(false);
  const drops = !!(help || plain || below || table);
  return (
    <OpenRow.Provider value={setOpen}>
      <div className={`brx-row ${drops ? "brx-row--drop" : ""} ${open && plain ? "brx-row--timing" : ""}`}>
        <div className="brx-row__lead">
          <span className="brx-row__ico" aria-hidden="true"><Icon name={icon} size={17} /></span>
          <div className="brx-row__words">
            <div className="brx-row__title"><span>{title}</span><InfoTip title={title} what={about} />{badge}</div>
            {open && plain && <div className="brx-row__plain">{plain}</div>}
            {open && help && <p className="brx-row__help">{help}</p>}
          </div>
        </div>
        {(children || drops) && <div className="brx-row__control">{children}{drops && <DropButton open={open} onToggle={() => setOpen(!open)} name={title} />}</div>}
        {open && below}
      </div>
      {open && table}
    </OpenRow.Provider>
  );
}

type DistanceRows = Form["reached"];
type DistancePatch = Partial<DistanceRows[AutoPublishTripType]>;

/** The two distance limits: one line a limit, one column a service, each with its distance (km or m) and its own switch. */
function DistanceTable({ reached, ending, disabled, onReached, onEnding }: {
  reached: DistanceRows; ending: DistanceRows; disabled?: boolean;
  onReached: (t: AutoPublishTripType, patch: DistancePatch) => void; onEnding: (t: AutoPublishTripType, patch: DistancePatch) => void;
}) {
  const limits = [["Reached pickup", "Reached pickup distance", reached, onReached], ["Trip end & bill", "Trip end distance", ending, onEnding]] as const;
  return (
    <div className="brx-local brx-dist">
      <table aria-label="Distance limits by service">
        <thead><tr><th scope="col">Limit</th>{AUTO_PUBLISH_TRIP_TYPES.map((t) => <th key={t} scope="col">{AUTO_PUBLISH_TRIP_LABEL[t]}</th>)}</tr></thead>
        <tbody>
          {limits.map(([title, name, rows, onRow]) => (
            <tr key={name}>
              <th scope="row">{title}</th>
              {AUTO_PUBLISH_TRIP_TYPES.map((t) => (
                <td key={t}>
                  <div className="brx-dist__cell">
                    <NumberBox decimal width="w-12" label={`${AUTO_PUBLISH_TRIP_LABEL[t]} ${name.toLowerCase()}`} value={rows[t].value} disabled={disabled} placeholder="—" onChange={(value) => onRow(t, { value })}
                      unit={
                        <select className="brx-dist__unit" aria-label={`${AUTO_PUBLISH_TRIP_LABEL[t]} ${name.toLowerCase()} unit`} value={rows[t].unit} disabled={disabled} onChange={(e) => onRow(t, inUnit(rows[t], e.target.value as DistanceUnit))}>
                          <option value="km">km</option>
                          <option value="m">m</option>
                        </select>
                      } />
                    <Switch label={`${AUTO_PUBLISH_TRIP_LABEL[t]} ${name.toLowerCase()} limit`} checked={rows[t].on} disabled={disabled} onChange={(on) => onRow(t, { on })} />
                  </div>
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Customer charges: one line a charge (name and switch), one column a vehicle. Both charge boxes use it, so their columns line up. */
function ChargeTable({ label, vehicles, lines }: {
  label: string; vehicles: VehicleCategory[];
  lines: { key: string; name: string; switchLabel: string; on: boolean; locked: boolean; boxesOff: boolean; amounts: Record<string, string>; amountLabel: (vehicle: string) => string; onSwitch: (v: boolean) => void; onAmount: (id: string, v: string) => void }[];
}) {
  if (!vehicles.length) return <div className="brx-local"><p className="brx-row__help">No active vehicle categories yet.</p></div>;
  return (
    <div className="brx-local">
      <table aria-label={label}>
        <thead>
          <tr>
            <th scope="col">Charge</th>
            {vehicles.map((c) => <th key={c.id} scope="col">{c.name}</th>)}
          </tr>
        </thead>
        <tbody>
          {lines.map((l) => (
            <tr key={l.key}>
              <th scope="row">
                <div className="brx-local__charge">
                  <span>{l.name}</span>
                  <Switch label={l.switchLabel} checked={l.on} disabled={l.locked} onChange={l.onSwitch} />
                </div>
              </th>
              {vehicles.map((c) => (
                <td key={c.id}>
                  <NumberBox prefix="₹" width="w-12" label={l.amountLabel(c.name)} value={l.amounts[c.id] ?? ""} disabled={l.boxesOff} placeholder="0" onChange={(v) => l.onAmount(c.id, v)} />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** One line of the penalty table: the violation, who pays, the amount (or where it comes from) and its switch. */
function Penalty({ title, who, help, checked, onChange, disabled, needs, below, panel, children }: {
  title: string; who: "Nesam Partner" | "Driver" | "Driver / Nesam Partner"; help: string; checked: boolean; onChange: (v: boolean) => void; disabled?: boolean; needs?: string; below?: ReactNode; panel?: ReactNode; children: ReactNode;
}) {
  // The services and any further settings are a drop-down: closed until asked for, or until the penalty is switched on.
  const [open, setOpen] = useState(false);
  return (
    <>
    <div className={`brx-pen flex flex-wrap items-center gap-x-4 gap-y-2.5 px-5 py-3 @[860px]:grid ${PENALTY_COLS}`}>
      <div className="min-w-0 flex-1 basis-[240px]">
        <div className="text-[13.5px] font-semibold text-ink">{title}<InfoTip title={title} what={help} affects={who} /></div>
        {needs && <p className="brx-row__help">{needs}</p>}
      </div>
      <span><span className={`whitespace-nowrap rounded-md px-2.5 py-0.5 text-[11px] font-semibold ${who === "Nesam Partner" ? "border border-[#e2e8f0] bg-[#f8fafc] text-brand" : "border border-line-strong bg-white text-body"}`}>{who}</span></span>
      <div>{children}</div>
      <div className="flex items-center justify-end gap-2.5">
        <Switch label={title} checked={checked} disabled={disabled} onChange={(v) => { setOpen(v); onChange(v); }} />
        <DropButton open={open} onToggle={() => setOpen(!open)} name={`${title} (${who})`} />
      </div>
      {open && below}
    </div>
    {open && panel}
    </>
  );
}

const box = (w: string) => `${inputCls} ${w}`;
const digits = (v: string) => v.replace(/[^\d.]/g, "");

export default function BookingRulesCard() {
  const ops = useOperationsSettings();
  const pricingAccess = useCan("pricing");
  const settingsEdit = useCanDo("Settings", "edit");
  const canEdit = pricingAccess && settingsEdit;
  // The server asks for system access to save those limits.
  const editsLimits = useCan("system") && settingsEdit;
  const [limitsVersion, setLimitsVersion] = useState(0);
  useEffect(() => subscribeToDocument<{ partnerRulesVersion?: number }>("settings/operations", (d) => setLimitsVersion(d?.partnerRulesVersion ?? 0), () => undefined), []);
  const [form, setForm] = useState<Form>(() => formOf(ops));
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: "ok" | "error"; text: string } | null>(null);

  const [categories, setCategories] = useState<VehicleCategory[]>([]);
  useEffect(() => subscribeVehicleCategories(setCategories), []);
  const vehicles = categories.filter((c) => c.status === "Active").sort((a, b) => (a.displayOrder || 99) - (b.displayOrder || 99));

  // Saved values arrive (or change elsewhere): shown unless the form has unsaved edits.
  useEffect(() => { if (!dirty) setForm(formOf(ops)); }, [ops, dirty]);

  const set = (patch: Partial<Form>) => { setForm((f) => ({ ...f, ...patch })); setDirty(true); setMsg(null); };
  const problem = problemOf(form);
  const configured = form.windowHours.trim() !== "" && form.beforeHours.trim() !== "";
  const grace = whole(form.grace) ? num(form.grace) : ops.rules.graceMinutes;
  const off = !canEdit;

  /** The Local & Rental amounts as shown: until first saved, every vehicle starts at today's ₹50 after the driver reached. */
  const localAmounts = (k: LocalChargeKey): Record<string, string> =>
    !form.localSaved && !form.localTouched && k === "after" ? Object.fromEntries(vehicles.map((c) => [c.id, String(LOCAL_DEFAULT_AFTER_REACHED)])) : form.local[k].amounts;
  const setLocal = (key: LocalChargeKey, patch: Partial<Form["local"][LocalChargeKey]>) => {
    const local = Object.fromEntries(LOCAL_CHARGE_KEYS.map((k) => [k, { ...form.local[k], amounts: localAmounts(k) }])) as Form["local"];
    set({ local: { ...local, [key]: { ...local[key], ...patch } }, localTouched: true });
  };

  const save = async () => {
    if (problem || busy) return;
    setBusy(true);
    setMsg(null);
    const amount = (v: string) => (v.trim() === "" ? null : num(v));
    try {
      await saveBookingRules({
        autoApprove: form.autoApprove, autoApproveOff: form.autoApproveOff, autoPublish: form.autoPublish, bidStartBelowPercent: num(form.bidBelow), bidRule: { autoAssign: form.bidAuto, waitMinutes: num(form.bidWait), urgentFixed: form.bidUrgent }, autoCancelUnclaimed: form.autoCancelUnclaimed, graceMinutes: num(form.grace), republishOnFailure: form.republishOnFailure,
        // Hours that are not valid are left as saved (possible only while the deadline is off).
        vendorAssignment: hoursOk(form.windowHours) && hoursOk(form.beforeHours) && num(form.windowHours) > 0 ? { windowHours: num(form.windowHours), beforePickupHours: num(form.beforeHours) } : null,
        driverNoShowWaitMinutes: form.driverOn ? num(form.driverWait) : null, customerNoShowWaitMinutes: form.customerOn ? num(form.customerWait) : null,
        // A rule that is off keeps its number, so switching it on brings it back.
        paused: {
          reporting: form.reportingOn ? null : minutesOk(form.reporting, 0) ? num(form.reporting) : DEFAULT_REPORTING_MINUTES,
          assignment: !form.assignOn,
          driverNoShow: !form.driverOn && minutesOk(form.driverWait, 1) ? num(form.driverWait) : null,
          customerNoShow: !form.customerOn && minutesOk(form.customerWait, 1) ? num(form.customerWait) : null,
        },
        penalties: {
          vendorAssignmentMissed: { enabled: form.vamOn && form.assignOn, amount: amount(form.vamAmount) },
          driverNoShow: { enabled: form.dnsOn && form.driverOn, amount: amount(form.dnsAmount) },
          vendorCancellation: { enabled: form.vcOn, amount: null },
          driverCancellation: { enabled: form.dcOn, amount: null },
        },
        reportingMinutesBefore: form.reportingOn ? num(form.reporting) : 0,
        lateArrival: { enabled: form.lateOn && form.reportingOn, amount: amount(form.lateAmount), tripTypes: form.lateTypes },
        startAlert: { enabled: form.alertOn, afterMinutes: minutesOk(form.alertAfter, 0) ? num(form.alertAfter) : ops.rules.startAlert.afterMinutes },
        preAlert: { enabled: form.preOn, beforeMinutes: minutesOk(form.preBefore, 1) ? num(form.preBefore) : ops.rules.preAlert.beforeMinutes },
        reportingOff: form.reportingOff, preAlertOff: form.preOff, startAlertOff: form.alertOff,
        assignmentOff: form.assignOff, driverNoShowOff: form.driverSkip, customerNoShowOff: form.customerSkip,
        autoCancelOff: form.cancelSkip, graceOff: form.graceSkip, republishOff: form.republishSkip,
        assignmentPenaltyOff: form.vamSkip, noShowPenaltyOff: form.dnsSkip, vendorCancelOff: form.vcSkip, driverCancelOff: form.dcSkip,
        reachedDistance: Object.fromEntries(AUTO_PUBLISH_TRIP_TYPES.map((t) => [t, { enabled: form.reached[t].on, km: kmOf(form.reached[t]), unit: form.reached[t].unit }])),
        tripEndDistance: Object.fromEntries(AUTO_PUBLISH_TRIP_TYPES.map((t) => [t, { enabled: form.ending[t].on, km: kmOf(form.ending[t]), unit: form.ending[t].unit }])),
        photoMismatch: { enabled: form.pmOn, amount: amount(form.pmAmount), mode: form.pmMode, reason: form.pmReason.trim(), tripTypes: form.pmTypes, warnings: Number(form.pmWarnings) },
        customerNoShowCharge: {
          enabled: form.noShowOn && form.customerOn,
          amounts: Object.fromEntries(Object.entries(form.noShowAmounts).filter(([, v]) => v.trim() !== "" && num(v) > 0).map(([id, v]) => [id, num(v)])),
        },
        ...(form.localTouched ? {
          localCancellation: Object.fromEntries(LOCAL_CHARGE_KEYS.map((k) => [k, {
            enabled: form.local[k].on,
            amounts: Object.fromEntries(Object.entries(form.local[k].amounts).filter(([, v]) => v.trim() !== "" && num(v) > 0).map(([id, v]) => [id, num(v)])),
          }])) as Record<LocalChargeKey, { enabled: boolean; amounts: Record<string, number> }>,
        } : {}),
        partnerCancellation: { lastMinuteHours: num(form.lastMinuteHours), lastMinuteCharge: num(form.lastMinuteCharge), graceHours: num(form.graceHours), afterGraceCharge: num(form.afterGraceCharge) },
        reason: form.reason.trim(), expectedVersion: ops.rules.version,
      });
      const terms = bidTerms(form);
      if (editsLimits && terms.some(([key, v]) => num(v) !== ops.partnerRules[key])) {
        await callFunction("savePartnerRules", { rules: { ...ops.partnerRules, ...Object.fromEntries(terms.map(([key, v]) => [key, num(v)])) }, expectedVersion: limitsVersion });
      }
      setDirty(false);
      setMsg({ tone: "ok", text: "Saved. New deadlines and new partner commitments use these rules now. Cutoffs already shown to partners, accepted duties and penalties already recorded keep their saved values." });
    } catch (e) {
      setMsg({ tone: "error", text: e instanceof ActionError ? e.message : "The booking rules were not saved." });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="brx @container" aria-label="Rules and penalties">
      {!ops.loaded && <Notice tone="info">Loading the saved rules…</Notice>}

      <div className="brx-stops">
      <Group title="Approval & publishing" about="What happens when a new booking arrives.">
        <AutoApprovePanel enabled={form.autoApprove} skipped={form.autoApproveOff} disabled={off} onEnabled={(autoApprove) => set({ autoApprove })} onSkipped={(autoApproveOff) => set({ autoApproveOff })} />
        <AutoPublishPanel rule={form.autoPublish} terms={ops.partnerRules} bidStartBelow={ops.rules.bidStartBelowPercent} disabled={off} onChange={(autoPublish) => set({ autoPublish })} />
      </Group>

      <Group title="Bidding" about="Every bidding rule, in one place.">
        <Row icon="badge-indian-rupee" title="Bidding start amount" about="For a duty published as Bidding: the maximum payout is the driver payout, and the offer starts this percent below it. Used on the Publish duty panel, where the office can still change both amounts, and by Auto Publish.">
          <NumberBox label="Bidding start percent below the driver payout" value={form.bidBelow} disabled={off} unit="% below driver payout" unitWidth="w-[170px]" onChange={(v) => set({ bidBelow: v })} />
        </Row>
        <Row icon="user-round-check" title="Assign the winning bid automatically" about="A bid is the bidder's payout. When the offer has reached a bid, the duty goes to the lowest one after the waiting time below; a bid above the offer is assigned when the offer rises to it. 0 minutes assigns at once. It is checked when a bid is placed, while the admin panel is open and by the server’s scheduled job. Off: the office chooses the bid."
          below={<NumberBox label="Minutes to wait for lower bids" value={form.bidWait} disabled={off || !form.bidAuto} unit="minutes wait for lower bids" unitWidth="w-[190px]" onChange={(v) => set({ bidWait: v })} />}>
          <RowSwitch label="Assign the winning bid automatically" checked={form.bidAuto} disabled={off} onChange={(v) => set({ bidAuto: v })} />
        </Row>
        <Row icon="alarm-clock" title="Close to pickup: no bidding" about="For Auto Publish set to Bidding. When bidding would already be closed (Bidding closes, minutes before pickup), the duty is published as Fixed payout at the full driver payout, so it can be accepted at once. Off: it waits in To publish for the office.">
          <RowSwitch label="Close to pickup: publish as Fixed payout" checked={form.bidUrgent} disabled={off} onChange={(v) => set({ bidUrgent: v })} />
        </Row>
        <Row icon="clock" title="Bidding closes" about="Used when a duty is published automatically. When you publish by hand you set this on the publish form.">
          <NumberBox label="Bidding closes, minutes before pickup" value={form.bidClose} disabled={off || !editsLimits} unit="minutes before pickup" unitWidth="w-[170px]" onChange={(v) => set({ bidClose: v })} />
        </Row>
        <Row icon="badge-indian-rupee" title="Payout rises by" about="Each step while bidding is open.">
          <NumberBox label="Percent the payout rises each step" value={form.bidStep} disabled={off || !editsLimits} unit="percent" unitWidth="w-[170px]" onChange={(v) => set({ bidStep: v })} />
        </Row>
        <Row icon="hourglass" title="A step every" about="The time between two rises.">
          <NumberBox label="Minutes between two rises" value={form.bidEvery} disabled={off || !editsLimits} unit="minutes" unitWidth="w-[170px]" onChange={(v) => set({ bidEvery: v })} />
        </Row>
      </Group>

      <Group title="Unclaimed bookings" about="When no one accepts in time, or a partner fails.">
        <Row icon="calendar-x" title="Auto Cancel unclaimed bookings" about="No driver or Nesam partner can accept a booking after its cutoff time. A service switched off here is not cancelled automatically: it moves to Needs Attention."
          below={<ServiceSwitches label="Auto Cancel" skipped={form.cancelSkip} disabled={off || !form.autoCancelUnclaimed} onSkipped={(cancelSkip) => set({ cancelSkip })} />} help={<>
          <Effect on={form.autoCancelUnclaimed}>{form.autoCancelUnclaimed ? "Bookings not accepted by the cutoff are cancelled automatically." : "Bookings not accepted by the cutoff move to Needs Attention."}</Effect></>}>
          <RowSwitch label="Auto Cancel unclaimed bookings" checked={form.autoCancelUnclaimed} disabled={off} onChange={(v) => set({ autoCancelUnclaimed: v })} />
        </Row>
        <Row icon="hourglass" title="Pickup grace period" about="Extra time after pickup during which a booking stays open. A service switched off here has no extra time: it closes at the pickup time. Published duties keep their original cutoff."
          below={<ServiceSwitches label="Pickup grace period" skipped={form.graceSkip} disabled={off} onSkipped={(graceSkip) => set({ graceSkip })} />} help={<>
          <span className="brx-note"><Icon name="clock" size={12} />Example: {gracePreview(grace)}</span></>}>
          <NumberBox label="Grace period in minutes" value={form.grace} disabled={off} unit="min after pickup" unitWidth="w-[132px]" onChange={(v) => set({ grace: v })} />
        </Row>
        <Row icon="refresh-cw" title="Republish after partner failure" about="Applies when the assigned driver or Nesam partner fails before the cutoff. For a service switched off here, the office reassigns the booking."
          below={<ServiceSwitches label="Republish" skipped={form.republishSkip} disabled={off || !form.republishOnFailure} onSkipped={(republishSkip) => set({ republishSkip })} />} help={<>
          <Effect on={form.republishOnFailure}>{form.republishOnFailure ? "The same booking returns to Open Duties automatically." : "The office team reassigns the booking."}</Effect></>}>
          <RowSwitch label="Republish after partner failure" checked={form.republishOnFailure} disabled={off} onChange={(v) => set({ republishOnFailure: v })} />
        </Row>
      </Group>

      <Group title="Deadlines & waiting times" about="When partners must arrive, and how long they are waited for.">
        <Row icon="alarm-clock" title="Reporting time" about="When the driver has to be at the pickup. Shown on every duty. A duty already accepted keeps the time it was accepted with. A service switched off here reports at the pickup time, with no Late Arrival penalty."
          below={<ServiceSwitches label="Reporting time" skipped={form.reportingOff} disabled={off || !form.reportingOn} onSkipped={(reportingOff) => set({ reportingOff })} />}
          plain={!form.reportingOn ? <p className="brx-rule">Off: there is no early reporting time. The driver reports at the pickup time, and the Late Arrival penalty is off.</p> : whole(form.reporting) ? <>
            <p className="brx-rule">{num(form.reporting) > 0 ? `Driver must reach the pickup ${num(form.reporting)} min before the pickup time.` : "Driver must reach the pickup by the pickup time."}</p>
            <Example from={600} fromIs="pickup" to={600 - num(form.reporting)} toIs="driver must be there" />
            {num(form.reporting) > 0 && <span className="brx-eg__also">{`Accepted late, or “Ride now”: ${num(form.reporting)} min from the time of accepting.`}</span>}
          </> : <p className="brx-rule">Enter the minutes before pickup.</p>}>
          <Timing label="Reporting time" on={form.reportingOn} disabled={off} onSwitch={(reportingOn) => set({ reportingOn })}>
            <NumberBox label="Reporting minutes before pickup" value={form.reporting} disabled={off || !form.reportingOn} unit="min before pickup" unitWidth="w-[140px]" onChange={(v) => set({ reporting: v })} />
          </Timing>
        </Row>
        <Row icon="clock" title="Trip reminder before reporting" about="The driver and their Nesam partner are reminded once, this long before the reporting time. Not sent for Ride now, or when the duty was taken after the reminder time. It is checked while the admin panel is open and by the server’s scheduled job. Sent only for the services switched on."
          below={<ServiceSwitches label="Trip reminder" skipped={form.preOff} disabled={off || !form.preOn} onSkipped={(preOff) => set({ preOff })} />}>
          <Timing label="Trip reminder before reporting" on={form.preOn} disabled={off} onSwitch={(preOn) => set({ preOn })}>
            <NumberBox label="Minutes before the reporting time" value={form.preBefore} disabled={off || !form.preOn} unit="min before reporting time" unitWidth="w-[180px]" onChange={(v) => set({ preBefore: v })} />
          </Timing>
        </Row>
        <Row icon="bell" title="Trip not started alert" about="The driver, their Nesam partner and the office are notified once when the driver has not reached the pickup this long after the reporting time, or has the customer’s OTP and still has not started. It appears in the header’s notifications; its sound is set in Notification sounds (Trip not started). It is checked while the admin panel is open and by the server’s scheduled job. Sent only for the services switched on."
          below={<ServiceSwitches label="Trip not started alert" skipped={form.alertOff} disabled={off || !form.alertOn} onSkipped={(alertOff) => set({ alertOff })} />}>
          <Timing label="Trip not started alert" on={form.alertOn} disabled={off} onSwitch={(alertOn) => set({ alertOn })}>
            <NumberBox label="Minutes after the reporting time" value={form.alertAfter} disabled={off || !form.alertOn} unit="min after reporting time" unitWidth="w-[180px]" onChange={(v) => set({ alertAfter: v })} />
          </Timing>
        </Row>
        <Row icon="map-pin" title="Distance limits" about="Reached pickup: the driver can mark it only within this distance of the pickup. Trip end & bill: the driver can close the trip only within this distance of the drop (Round Trip: of the pickup, where it returns). Choose km or m (metres) beside each box. Straight-line distance. A booking without that map point is not checked, and the office can always do both from Booking details. A switch that is off means no limit."
          table={<DistanceTable reached={form.reached} ending={form.ending} disabled={off}
            onReached={(t, patch) => set({ reached: { ...form.reached, [t]: { ...form.reached[t], ...patch } } })}
            onEnding={(t, patch) => set({ ending: { ...form.ending, [t]: { ...form.ending[t], ...patch } } })} />} />
        <Row icon="user-round-check" title="Nesam Partner assignment deadline" badge={!form.assignOn || configured ? undefined : <NotSet />}
          below={<ServiceSwitches label="Assignment deadline" skipped={form.assignOff} disabled={off || !form.assignOn} onSkipped={(assignOff) => set({ assignOff })} />}
          about="Time allowed for a Nesam partner to assign a driver and vehicle. Nesam Partners see this before accepting." help={form.assignOn && !ops.rules.vendorAssignment.configured && !ops.rules.paused.assignment ? "Until saved, the Partner app shows 2 h / 1 h and no penalty applies." : undefined}
          plain={!form.assignOn ? <p className="brx-rule">Off: there is no assignment deadline. The Nesam Partner can assign up to the pickup time, and the Assignment Missed penalty is off.</p> : configured && hoursOk(form.windowHours) && hoursOk(form.beforeHours) && num(form.windowHours) > 0 ? <>
            <p className="brx-rule">{num(form.beforeHours) > 0
              ? `Nesam Partner must assign a driver and vehicle within ${num(form.windowHours)} h of accepting, and ${num(form.beforeHours)} h before pickup. The earlier time counts.`
              : `Nesam Partner must assign a driver and vehicle within ${num(form.windowHours)} h of accepting, and before the pickup.`}</p>
            <AssignExamples windowHours={num(form.windowHours)} beforeHours={num(form.beforeHours)} rules={ops.rules} />
          </> : <p className="brx-rule">Enter both hours to set the time limit for assigning a driver and vehicle.</p>}>
          <Timing label="Nesam Partner assignment deadline" on={form.assignOn} disabled={off} onSwitch={(assignOn) => set({ assignOn })}>
            <NumberBox decimal label="Hours after accepting" value={form.windowHours} disabled={off || !form.assignOn} placeholder="—" unit="h after accepting" unitWidth="w-[140px]" onChange={(v) => set({ windowHours: v })} />
            <NumberBox decimal label="Hours before pickup" value={form.beforeHours} disabled={off || !form.assignOn} placeholder="—" unit="h before pickup" unitWidth="w-[140px]" onChange={(v) => set({ beforeHours: v })} />
          </Timing>
        </Row>
        <Row icon="clock-alert" title="Driver no-show wait" badge={form.driverOn && form.driverWait.trim() === "" ? <NotSet /> : undefined}
          below={<ServiceSwitches label="Driver no-show wait" skipped={form.driverSkip} disabled={off || !form.driverOn} onSkipped={(driverSkip) => set({ driverSkip })} />}
          about="A driver who has not marked “Reached pickup” within this time is recorded as a no-show. For a Nesam partner’s driver the Nesam partner is liable."
          plain={!form.driverOn ? <p className="brx-rule">Off: no driver is marked No-Show automatically, and the No-Show penalty is off.</p> : whole(form.driverWait) ? <>
            <p className="brx-rule">{`Driver not at the pickup ${num(form.driverWait)} min after the pickup time is a No-Show.`}</p>
            <Example from={600} fromIs="pickup" to={600 + num(form.driverWait)} toIs="No-Show" />
          </> : <p className="brx-rule">Enter the minutes after the pickup time.</p>}>
          <Timing label="Driver no-show wait" on={form.driverOn} disabled={off} onSwitch={(driverOn) => set({ driverOn })}>
            <NumberBox label="Driver no-show wait minutes" value={form.driverWait} disabled={off || !form.driverOn} placeholder="—" unit="min after pickup" unitWidth="w-[140px]" onChange={(v) => set({ driverWait: v })} />
          </Timing>
        </Row>
        <Row icon="user-round-x" title="Customer no-show wait" badge={form.customerOn && form.customerWait.trim() === "" ? <NotSet /> : undefined}
          below={<ServiceSwitches label="Customer no-show wait" skipped={form.customerSkip} disabled={off || !form.customerOn} onSkipped={(customerSkip) => set({ customerSkip })} />}
          about="Counted after the driver marks “Reached pickup”. One Way, Round Trip, Multicity and Airport: the driver then presses “Customer not here” to close the trip. Local and Rental close by themselves. No partner penalty applies."
          plain={!form.customerOn ? <p className="brx-rule">Off: neither the driver nor the system closes a trip when the customer does not come. The office handles it.</p> : whole(form.customerWait) ? <>
            <p className="brx-rule">{`Driver waits ${num(form.customerWait)} min for the customer. After that the driver can close the trip. Local and Rental close by themselves.`}</p>
            <Example from={600} fromIs="driver reached" to={600 + num(form.customerWait)} toIs="can close trip" />
            <span className="brx-eg__also">Driver reached early? Waiting starts from the pickup time.</span>
          </> : <p className="brx-rule">Enter the minutes the driver waits.</p>}>
          <Timing label="Customer no-show wait" on={form.customerOn} disabled={off} onSwitch={(customerOn) => set({ customerOn })}>
            <NumberBox label="Customer no-show wait minutes" value={form.customerWait} disabled={off || !form.customerOn} placeholder="—" unit="min after arrival" unitWidth="w-[140px]" onChange={(v) => set({ customerWait: v })} />
          </Timing>
        </Row>
      </Group>

      <Group title="Partner penalties" about="What a driver or Nesam partner is charged.">
        <div aria-hidden="true" className={`hidden gap-x-4 bg-[#f7f9fb] px-5 py-2 text-[10.5px] font-bold uppercase tracking-wider text-muted @[860px]:grid ${PENALTY_COLS}`}>
          <span>Violation</span><span>Applies to</span><span>Penalty amount</span><span className="pr-11 text-right">Status</span>
        </div>
        <Penalty title="Assignment missed" who="Nesam Partner" help="Duty accepted, but no driver and vehicle assigned by the deadline." checked={form.vamOn && form.assignOn} disabled={off || !form.assignOn} needs={form.assignOn ? undefined : "Switch on Nesam Partner Assignment Deadline above to use this."} onChange={(v) => set({ vamOn: v })}
          below={<ServiceSwitches label="Assignment missed penalty" skipped={form.vamSkip} disabled={off || !form.vamOn || !form.assignOn} onSkipped={(vamSkip) => set({ vamSkip })} />}>
          <NumberBox prefix="₹" width="w-24" label="Nesam Partner assignment missed amount" value={form.vamAmount} disabled={off} placeholder="Amount" onChange={(v) => set({ vamAmount: v })} />
        </Penalty>
        <Penalty title="No-Show" who="Driver / Nesam Partner" help="The driver did not reach the pickup point on time. A Nesam driver is charged; for a Nesam partner’s driver the Nesam partner is charged." checked={form.dnsOn && form.driverOn} disabled={off || !form.driverOn} needs={form.driverOn ? undefined : "Switch on Driver No-Show Wait above to use this."} onChange={(v) => set({ dnsOn: v })}
          below={<ServiceSwitches label="No-Show penalty" skipped={form.dnsSkip} disabled={off || !form.dnsOn || !form.driverOn} onSkipped={(dnsSkip) => set({ dnsSkip })} />}>
          <NumberBox prefix="₹" width="w-24" label="Driver no-show amount" value={form.dnsAmount} disabled={off} placeholder="Amount" onChange={(v) => set({ dnsAmount: v })} />
        </Penalty>
        <Penalty title="Late Arrival" who="Driver / Nesam Partner" help="Reached the pickup after the reporting time. The trip continues. The partner who accepted the duty is charged." checked={form.lateOn && form.reportingOn} disabled={off || !form.reportingOn} needs={form.reportingOn ? undefined : "Switch on Reporting Time above to use this."} onChange={(v) => set({ lateOn: v })}
          below={<ServiceSwitches label="Late arrival penalty" skipped={skippedOf(form.lateTypes)} disabled={off || !form.lateOn || !form.reportingOn} onSkipped={(skipped) => set({ lateTypes: typesOf(skipped) })} />}
          panel={form.lateOn && form.reportingOn ? <LateArrivalFields reporting={form.reporting} /> : undefined}>
          <NumberBox prefix="₹" width="w-24" label="Late arrival penalty amount" value={form.lateAmount} disabled={off} placeholder="Amount" onChange={(v) => set({ lateAmount: v })} />
        </Penalty>
        <Penalty title="Wrong driver / vehicle" who="Driver / Nesam Partner" help="The trip selfie or car photo does not match. Mark it wrong on Snap Check (top bar), call the driver and the Nesam partner, then confirm. A Nesam driver is charged; for a Nesam partner’s driver the Nesam partner is charged." checked={form.pmOn} disabled={off} onChange={(v) => set({ pmOn: v })}
          below={<ServiceSwitches label="Wrong driver or vehicle penalty" skipped={skippedOf(form.pmTypes)} disabled={off || !form.pmOn} onSkipped={(skipped) => set({ pmTypes: typesOf(skipped) })} />}
          panel={form.pmOn ? <MismatchFields mode={form.pmMode} reason={form.pmReason} warnings={form.pmWarnings} disabled={off} onWarnings={(pmWarnings) => set({ pmWarnings })}
            onMode={(pmMode) => set({ pmMode })} onReason={(pmReason) => set({ pmReason })} /> : undefined}>
          <NumberBox prefix="₹" width="w-24" label="Wrong driver or vehicle penalty amount" value={form.pmAmount} disabled={off} placeholder="Amount" onChange={(v) => set({ pmAmount: v })} />
        </Penalty>
        <Penalty title="Cancellation" who="Nesam Partner" help="Office approves the Nesam partner’s request to cancel an accepted duty." checked={form.vcOn} disabled={off} onChange={(v) => set({ vcOn: v })}
          below={<ServiceSwitches label="Nesam Partner cancellation" skipped={form.vcSkip} disabled={off || !form.vcOn} onSkipped={(vcSkip) => set({ vcSkip })} />}>
          <span className="text-[12px] text-muted">As per fee schedule below</span>
        </Penalty>
        <Penalty title="Cancellation" who="Driver" help="Office approves the Nesam driver’s request to cancel an accepted duty." checked={form.dcOn} disabled={off} onChange={(v) => set({ dcOn: v })}
          below={<ServiceSwitches label="Driver cancellation" skipped={form.dcSkip} disabled={off || !form.dcOn} onSkipped={(dcSkip) => set({ dcSkip })} />}>
          <span className="text-[12px] text-muted">As per fee schedule below</span>
        </Penalty>
        <div className="border-l-[3px] border-l-brand bg-[#f7f9fb] px-5 py-2.5">
          <div className="text-[13.5px] font-bold text-ink">Cancellation fee schedule<InfoTip title="Cancellation fee schedule" how={<>The same fees apply to Nesam partners and drivers. Partners see the fee before requesting a cancellation.</>} /></div>
        </div>
        <Row icon="clock" title="Last-minute cancellation" about="Applies when the cancellation is close to pickup time.">
          <NumberBox decimal label="Last-minute hours" value={form.lastMinuteHours} disabled={off} unit="h or less to pickup" unitWidth="w-[160px]" onChange={(v) => set({ lastMinuteHours: v })} />
          <span className="w-12 text-center text-[12px] font-semibold text-muted">fee</span>
          <NumberBox prefix="₹" width="w-20" label="Last-minute charge" value={form.lastMinuteCharge} disabled={off} onChange={(v) => set({ lastMinuteCharge: v })} />
        </Row>
        <Row icon="history" title="After free cancellation period" about="Applies once the free hours after accepting have passed.">
          <NumberBox decimal label="Free hours after accepting" value={form.graceHours} disabled={off} unit="h free after accepting" unitWidth="w-[160px]" onChange={(v) => set({ graceHours: v })} />
          <span className="w-12 text-center text-[12px] font-semibold text-muted">fee</span>
          <NumberBox prefix="₹" width="w-20" label="After-grace charge" value={form.afterGraceCharge} disabled={off} onChange={(v) => set({ afterGraceCharge: v })} />
        </Row>
        <div className="inf-line inf-line--note bg-[#fafbfc] px-5 py-2"><span>Good to know</span><InfoTip title="Good to know" how={<ul className="list-disc space-y-1 pl-4">
            <li>The penalty amount is locked when the partner accepts the duty. Wrong Driver / Vehicle uses the amount saved when the photo is marked wrong, for office-assigned duties too.</li>
            <li>Wrong Driver / Vehicle is never charged without a person marking the photo and phoning first.</li>
            <li>Duties assigned by the office carry no automatic penalty.</li>
            <li>Assignment Missed, No-Show and Late Arrival appear as Pending on the Penalties page. Partners can dispute them, and Finance makes the deduction.</li>
            <li>Late Arrival is checked when the driver marks “Reached pickup”. It is not charged when the office marks it for the driver.</li>
            <li>Approved cancellation fees are deducted immediately.</li>
          </ul>} /></div>
      </Group>

      <Group title="Customer charges" about="What a customer is charged.">
        <Row icon="user-round-x" title="Customer No-Show Charge" about="Added when the driver waits at the pickup and presses “Customer not here”. Taken from what the customer paid; the rest goes to refund review. One Way, Round Trip, Multicity and Airport only: Local and Rental are not charged here."
          help={form.customerOn ? undefined : "Switch on Customer No-Show Wait above to use this."}
          table={<ChargeTable label="No-show charge by vehicle" vehicles={vehicles} lines={[{
          key: "noShow", name: "Customer no-show", switchLabel: "Customer No-Show Charge", on: form.noShowOn && form.customerOn, locked: off || !form.customerOn, boxesOff: off || !form.customerOn,
          amounts: form.noShowAmounts, amountLabel: (v) => `${v} no-show charge`, onSwitch: (noShowOn) => set({ noShowOn }), onAmount: (id, v) => set({ noShowAmounts: { ...form.noShowAmounts, [id]: v } }),
        }]} />} />
        <Row icon="calendar-x" title="Local & Rental cancellation" about="What a Local or Rental customer pays, by vehicle. Cancelling is always free while no driver is assigned. The no-show charge applies when the trip closes after the Customer No-Show Wait."
          table={<ChargeTable label="Local and rental cancellation by vehicle" vehicles={vehicles} lines={LOCAL_CHARGE_KEYS.map((k) => ({
          key: k, name: LOCAL_CHARGE_LABEL[k], switchLabel: `Local and Rental: ${LOCAL_CHARGE_LABEL[k]}`, on: form.local[k].on, locked: off, boxesOff: off || !form.local[k].on,
          amounts: localAmounts(k), amountLabel: (v: string) => `${v}: ${LOCAL_CHARGE_LABEL[k]}`, onSwitch: (on: boolean) => setLocal(k, { on }), onAmount: (id: string, v: string) => setLocal(k, { amounts: { ...localAmounts(k), [id]: v } }),
        }))} />} />
      </Group>
      </div>

      {msg && <Notice tone={msg.tone === "ok" ? "ok" : "error"}>{msg.text}</Notice>}
      <div className="brx-save">
        {problem && dirty && <p className="mb-2 flex items-center gap-1.5 text-[13px] font-semibold text-red-700" role="alert"><Icon name="triangle-alert" size={14} />{problem}</p>}
        <div className="flex flex-wrap items-center gap-3">
          {canEdit ? (
            <>
              <input value={form.reason} onChange={(e) => set({ reason: e.target.value.slice(0, 300) })} className={`${box("flex-1 basis-[240px]")} brx-reason`} aria-label="Reason for this change" placeholder="Reason for change (recorded in the audit log)" />
              <span className={`brx-save__state ${dirty ? "is-dirty" : ""}`}>{dirty ? "Unsaved changes" : "No changes"}</span>
              {dirty && !busy && <button type="button" className="ds-btn ds-btn-secondary" onClick={() => { setDirty(false); setForm(formOf(ops)); setMsg(null); }}>Discard</button>}
              <button type="button" onClick={save} disabled={!dirty || !!problem || busy} className={primaryBtn}><Icon name="save" size={14} />{busy ? "Saving…" : "Save booking rules"}</button>
            </>
          ) : <span className="text-sm text-muted">Changing these needs pricing access with Settings edit.</span>}
        </div>
      </div>
    </div>
  );
}
