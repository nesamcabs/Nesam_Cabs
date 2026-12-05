// Master Tamil dictionary for the entire NESAM Admin Panel.
// Exact English string keys + dynamic `{var}` patterns for counts, dates, times, and statuses.
import { HELP_TA } from "../domain/helpContent";
import { TA_HELP } from "./ta.help";
import { TA_SHELL } from "./ta.shell";
import { TA_DASHBOARD } from "./ta.dashboard";
import { TA_OPERATIONS } from "./ta.operations";
import { TA_FLEET } from "./ta.fleet";
import { TA_FINANCE } from "./ta.finance";
import { TA_OFFICE } from "./ta.office";
import { addRecased } from "./ta.case";
import { TA_AUDIT } from "./ta.audit";
import { TA_LEADS } from "./ta.leads";

export const TA: Record<string, string> = {
  // Lines that had no Tamil before; anything below with the same English wins.
  ...TA_LEADS,
  ...TA_AUDIT,
  // Text of the ⓘ popovers. First, so a line the screens already translate keeps its own wording.
  ...HELP_TA,
  ...TA_HELP,
  ...TA_SHELL,
  ...TA_DASHBOARD,
  ...TA_OPERATIONS,
  ...TA_FLEET,
  ...TA_FINANCE,
  ...TA_OFFICE,

  // ── Dynamic Pattern Templates (matched when exact string has live numbers/names) ──
  "View All ({n})": "அனைத்தும் பார் ({n})",
  "View all {n}": "அனைத்தும் பார் ({n})",
  "Open Queue ({n})": "வரிசையைத் திற ({n})",
  "{n} matching records": "{n} பொருந்தும் பதிவுகள்",
  "{n} trips": "{n} பயணங்கள்",
  "{n} trip": "{n} பயணம்",
  "{n} bookings": "{n} முன்பதிவுகள்",
  "{n} booking": "{n} முன்பதிவு",
  "{n} overdue": "{n} காலதாமதம்",
  "{n} urgent": "{n} அவசரம்",
  "{n} pending": "{n} நிலுவை",
  "{n} assigned": "{n} நியமிக்கப்பட்டது",
  "{n} unread": "{n} படிக்காதது",
  "{n} need follow-up": "{n} பின்தொடர்வு தேவை",
  "{n} driver acknowledgement pending": "{n} ஓட்டுநர் ஒப்புதல் நிலுவையில்",
  "{n} driver acknowledgements pending": "{n} ஓட்டுநர் ஒப்புதல்கள் நிலுவையில்",
  "Showing {a}–{b} of {c} · {d} total {noun}": "{c}-இல் {a}–{b} காட்டப்படுகிறது · மொத்தம் {d} {noun}",
  "Showing {a}–{b} of {c}": "{c}-இல் {a}–{b} காட்டப்படுகிறது",
  "Pipeline Gross: {v}": "மொத்த மதிப்பு: {v}",
  "Total in Period: {v}": "கால அளவு மொத்தம்: {v}",
  "Total Bookings in Window:": "கால அளவில் மொத்த முன்பதிவுகள்:",
  "Report by {time}": "{time}க்குள் அறிக்கை",
  "Booked from {brand}": "{brand}-இலிருந்து முன்பதிவு",
  "Account, {name}, {role}": "கணக்கு, {name}, {role}",
  "Signed in as {email}": "{email} ஆக உள்நுழைந்துள்ளீர்கள்",
  "{name} dashboard": "{name} முகப்பு",
  "Manage booking {id}": "முன்பதிவு {id}-ஐ நிர்வகி",
  "Copy WhatsApp Duty Slip": "WhatsApp பணிச் சீட்டை நகலெடு",
  "Duty Slip copied for {id}!": "{id}-க்கான பணிச் சீட்டு நகலெடுக்கப்பட்டது!",
  "Failed to approve {id}": "{id}-ஐ அங்கீகரிக்க முடியவில்லை",
  "Warning within {w} h of pickup, urgent within {c} h. Change these in Settings.": "பிக்கப்புக்கு {w} மணி நேரத்திற்குள் எச்சரிக்கை, {c} மணி நேரத்திற்குள் அவசரம். அமைப்புகளில் மாற்றலாம்.",
  "Tax invoices: {n}": "வரி பட்டியல்கள்: {n}",
  "Bills of supply: {n}": "சப்ளை பில்கள்: {n}",
  "Credit notes: {n}": "கிரெடிட் நோட்கள்: {n}",
  "Debit notes: {n}": "டெபிட் நோட்கள்: {n}",
  "Notifications · {n} unread": "அறிவிப்புகள் · {n} படிக்காதவை",
  "Search bookings, drivers, Nesam partners and customers ({key})": "முன்பதிவுகள், ஓட்டுநர்கள், விற்பனையாளர்கள் & வாடிக்கையாளர்களைத் தேடு ({key})",
  "All Sources ({n})": "அனைத்து தளங்கள் ({n})",
  "Nesam Cabs ({n})": "Nesam Cabs ({n})",
  "PeopleTaxi.in ({n})": "PeopleTaxi.in ({n})",
  "One Way Car Rentals ({n})": "One Way Car Rentals ({n})",
  "Dashboard booking source: {name}": "முகப்பு முன்பதிவு தளம்: {name}",
  "Dashboard booking source (counts unavailable: {err})": "முகப்பு முன்பதிவு தளம் (எண்ணிக்கை கிடைக்கவில்லை: {err})",
  "Fare: {v}": "கட்டணம்: {v}",
  "Pickup: {v}": "பிக்கப்: {v}",
  "Nesam Partner: {name}": "விற்பனையாளர்: {name}",
  "Driver: {name}": "ஓட்டுநர்: {name}",
  "Vehicle: {name}": "வாகனம்: {name}",
  "in this tab": "இந்தத் தாவலில்",
  "matching records": "பொருந்தும் பதிவுகள்",
  "trips": "பயணங்கள்",
  "accounts": "கணக்குகள்",
};

// Last: labels whose capital letters changed keep their Tamil.
addRecased(TA);
