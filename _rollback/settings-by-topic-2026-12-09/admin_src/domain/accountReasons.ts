/**
 * Ready reasons for each account action, per account type. They follow the Driver Partner and Vendor terms
 * (functions/src/domain/legalDefaults.ts: documents, trip steps, conduct, penalties, account status).
 * The chosen line is kept in the status history and shown to the partner, so each one reads on its own.
 */
import type { AccountAction, PartnerKind } from "./partners";

/** "Other" is never sent as it is: the office types the reason. */
export const OTHER_REASON = "Other";

type Reasons = Record<AccountAction, readonly string[]>;

const DRIVER: Reasons = {
  "Suspend ID": [
    "Driving licence or vehicle document expired",
    "False or unverified document submitted",
    "Reused, edited or misleading vehicle photo",
    "Accepted duty not completed / did not turn up",
    "Repeated late arrival at pickup",
    "Trip started without customer's boarding OTP",
    "Extra money, changed route or off-app trip asked",
    "Rude behaviour, harassment or discrimination",
    "Unsafe driving or traffic law violation",
    "Customer details misused",
    "Safety complaint under enquiry",
    "Repeated rule breaches",
  ],
  "Reactivate ID": [
    "Documents renewed and verified",
    "Enquiry completed – complaint not proved",
    "Suspension period completed",
    "Warning given and written undertaking received",
    "Appeal accepted by NESAM office",
    "Dispute settled",
    "Back to work on own request",
    "Suspended by mistake – corrected",
  ],
  "Mark inactive": [
    "Stopped working on own request",
    "No duties taken for a long time",
    "Licence or vehicle not in use",
    "Duplicate account",
  ],
  "Permanent block": [
    "Violence or physical assault",
    "Fraud or forged documents",
    "Driving under alcohol or drugs",
    "Serious harassment or abuse",
    "Serious breach repeated after suspension",
  ],
  "Open dispute": [
    "Customer complaint under enquiry",
    "Cash collection or payment dispute",
    "Penalty disputed",
    "Wallet or payout mismatch",
    "Accident or damage claim",
  ],
  "Resolve dispute": [
    "Checked – no fault found",
    "Settled with both sides",
    "Amount adjusted or paid",
    "Penalty confirmed or waived after review",
    "Opened by mistake",
  ],
};

const PARTNER: Reasons = {
  ...DRIVER,
  "Suspend ID": [
    "Business, owner or bank document expired / not verified",
    "False details or document submitted",
    "Unapproved driver or vehicle sent on duty",
    "Wrong vehicle category sent",
    "Driver / cab not assigned to accepted duty",
    "Accepted duty cancelled or not served",
    "Repeated late arrival at pickup",
    "Extra money or off-app trip asked",
    "Customer details misused",
    "Fleet Driver conduct or safety complaint",
    "Fraud complaint under enquiry",
    "Repeated rule breaches",
  ],
  "Mark inactive": [
    "Business stopped on own request",
    "No duties taken for a long time",
    "No approved vehicle or driver in fleet",
    "Duplicate account",
  ],
  "Permanent block": [
    "Fraud or forged documents",
    "Violence or physical assault",
    "Serious harassment or abuse",
    "Repeated unapproved driver or vehicle on duty",
    "Serious breach repeated after suspension",
  ],
};

const FLEET_DRIVER: Reasons = {
  ...DRIVER,
  "Suspend ID": [...DRIVER["Suspend ID"], "Nesam Partner (fleet) complaint"],
  "Mark inactive": [
    "Left the Nesam Partner's fleet",
    "Stopped working on own request",
    "No duties taken for a long time",
    "Duplicate account",
  ],
};

const VEHICLE: Reasons = {
  "Suspend ID": [
    "RC, insurance, permit, fitness or pollution certificate expired",
    "Vehicle document false or not verified",
    "Vehicle photo does not match / misleading",
    "Vehicle number or category does not match",
    "Unsafe vehicle condition",
    "Vehicle not clean or AC not working",
    "Accident – under enquiry",
  ],
  "Reactivate ID": [
    "Documents renewed and verified",
    "Vehicle inspected and found fit",
    "Photos re-checked and matched",
    "Enquiry completed – no fault found",
    "Suspension period completed",
    "Suspended by mistake – corrected",
  ],
  "Mark inactive": [
    "Vehicle sold or not in service",
    "Removed on owner's request",
    "Long-term repair",
    "Duplicate record",
  ],
  "Permanent block": [
    "Forged or cloned vehicle document",
    "Fake registration number",
    "Vehicle used for illegal activity",
  ],
  "Open dispute": [
    "Vehicle ownership dispute",
    "Accident or damage claim",
    "Customer complaint about the vehicle",
    "Document under enquiry",
  ],
  "Resolve dispute": DRIVER["Resolve dispute"],
};

const BY_KIND: Record<PartnerKind, Reasons> = { driver: DRIVER, vendor: PARTNER, "vendor-driver": FLEET_DRIVER, vehicle: VEHICLE };

export const accountReasons = (kind: PartnerKind, action: AccountAction): readonly string[] => [...BY_KIND[kind][action], OTHER_REASON];
