/**
 * What each Customer Leads setting does, for its ⓘ. Only what the server and the websites really do is written here
 * (functions/src/leads*.ts, the sites' lib/leadTracker.ts). Defaults and limits come from the server, not from here.
 * Tamil: i18n/ta.leads.ts.
 */
export interface SettingText { label: string; what: string; example?: string; affects?: string; onOff?: string }

const SITES = "NESAM Cabs, People Taxi and One Way websites";

export const SETTING_TEXT: Record<string, SettingText> = {
  "master.enabled": { label: "Customer Leads system", what: "The main switch for leads, tracking, assistance and alerts.", affects: SITES, onOff: "Off: nothing is tracked, shown or alerted. Booking works as before." },
  "master.guestTracking": { label: "Guest activity tracking", what: "Notes the booking steps of visitors who have not signed in. No mobile number or device fingerprint is collected.", affects: SITES, onOff: "Off: guest visits are not recorded." },
  "master.signedInTracking": { label: "Signed-in activity tracking", what: "Notes the booking steps of signed-in customers and creates their lead.", affects: SITES, onOff: "Off: no new activity or leads from signed-in customers." },
  "master.recovery": { label: "Booking recovery", what: "Marks bookings left unfinished as follow-up work and allows automatic assignment.", example: "A customer reaches review and leaves: after the abandoned timeout the lead becomes Follow-up Pending.", affects: "Admin only", onOff: "Off: unfinished bookings are listed but not turned into work." },
  "master.callbacks": { label: "Callback requests", what: "Lets customers ask to be called.", affects: SITES, onOff: "Off: the callback button is hidden and requests are refused." },
  "master.notifications": { label: "Admin lead notifications", what: "Sends lead alerts to the admin notification list. Nothing is sent to customers.", affects: "Admin only", onOff: "Off: no lead alerts." },
  "master.reminders": { label: "Follow-up reminders", what: "Reminds the office when a scheduled follow-up time has passed.", affects: "Admin only", onOff: "Off: no overdue reminders." },

  "tracking.locationSearch": { label: "Location search", what: "Records that pickup and drop were searched or chosen." },
  "tracking.fareSearch": { label: "Fare search", what: "Records that a fare search was started." },
  "tracking.fareEnquiry": { label: "Fare enquiry", what: "Records the fare the booking server quoted, or that the quote failed." },
  "tracking.vehicleSelection": { label: "Vehicle selection", what: "Records the vehicle type the customer chose." },
  "tracking.loginCompletion": { label: "Login completion", what: "Records that the customer signed in. OTP values are never recorded." },
  "tracking.incomplete": { label: "Incomplete booking", what: "Records the review page and form errors, and shows the Booking Incomplete stage." },
  "tracking.abandoned": { label: "Abandoned booking", what: "Shows the Abandoned Booking stage after the abandoned timeout." },
  "tracking.callbackRequest": { label: "Callback request", what: "Accepts callback requests." },
  "tracking.paymentAssistance": { label: "Payment assistance", what: "Lists bookings waiting for online payment and alerts the office. Payment records themselves are never switched off." },

  "timing.activeMinutes": { label: "Active visitor window", what: "A visitor counts as active if something happened inside this time." },
  "timing.searchingMinutes": { label: "Searching too long", what: "An active visitor still without a fare after this time is marked as searching long." },
  "timing.fareIdleMinutes": { label: "Fare enquiry inactivity", what: "Quiet time after a fare before the fare enquiry alert." },
  "timing.incompleteMinutes": { label: "Incomplete booking timeout", what: "Quiet time after choosing a vehicle or opening review before the booking is Incomplete." },
  "timing.loggedInMinutes": { label: "Logged in, not booked", what: "Quiet time after sign-in, with no fare, before the Logged In — Not Booked stage." },
  "timing.abandonedMinutes": { label: "Abandoned booking timeout", what: "Quiet time before a started booking is Abandoned.", example: "20 minutes: review opened at 10:00 and nothing after becomes Abandoned at 10:20." },
  "timing.sessionMinutes": { label: "Session expiry", what: "A visit quiet for longer than this starts as a new visit.", affects: SITES },
  "timing.cooldownMinutes": { label: "Duplicate lead cooldown", what: "After a lead is closed or booked, no new lead for the same customer for this long. The same callback request inside it is one request." },

  "assistance.show": { label: "Show booking assistance", what: "Shows the small “Need help booking?” card.", affects: SITES, onOff: "Off: customers never see it." },
  "assistance.callbackButton": { label: "Callback button", what: "Puts “Request Callback” on the card.", affects: SITES },
  "assistance.afterInactivity": { label: "Show after inactivity", what: "Shows the card when a started booking is quiet for the popup delay.", affects: SITES },
  "assistance.errorThreshold": { label: "Show after booking errors", what: "Shows the card after this many booking form or fare errors.", affects: SITES },
  "assistance.delaySeconds": { label: "Popup delay", what: "Quiet time before the card appears.", affects: SITES },
  "assistance.maxPrompts": { label: "Prompts per visit", what: "Most times the card may appear in one visit. 0 never shows it.", affects: SITES },
  "assistance.promptCooldownMinutes": { label: "Prompt cooldown", what: "Time before the card may appear again.", affects: SITES },
  "assistance.messageEn": { label: "English message", what: "The heading of the card.", affects: SITES },
  "assistance.messageTa": { label: "Tamil message", what: "The heading of the card in Tamil.", affects: SITES },

  "notify.events.callback": { label: "New callback request", what: "Alert when a customer asks to be called." },
  "notify.events.payment": { label: "Payment assistance needed", what: "Alert once for a booking still waiting for its online payment." },
  "notify.events.overdue": { label: "Follow-up overdue", what: "Alert when a follow-up time has passed (needs Follow-up reminders)." },
  "notify.events.loggedIn": { label: "Signed in, not booked", what: "Alert for a signed-in customer who did not book." },
  "notify.events.fareEnquiry": { label: "Fare enquiry", what: "Alert for a quiet fare enquiry." },
  "notify.events.incomplete": { label: "Incomplete booking", what: "Alert for an incomplete booking." },
  "notify.events.abandoned": { label: "Abandoned booking", what: "Alert for an abandoned booking." },
  "notify.badge": { label: "Sidebar badge", what: "Shows the number of unread lead alerts beside Customer Leads." },
  "notify.sound": { label: "Popup and sound", what: "New lead alerts pop up with the office alert sound.", onOff: "Off: they only wait in the notification list." },
  "notify.cooldownMinutes": { label: "Notification cooldown", what: "Shortest time between two alerts of the same kind. Held alerts are sent later." },
  "notify.officeStart": { label: "Office opens", what: "Start of office hours (India time) for lead alerts." },
  "notify.officeEnd": { label: "Office closes", what: "End of office hours (India time) for lead alerts." },
  "notify.afterHours": { label: "After office hours", what: "Hold alerts until opening, or list them silently." },

  "followup.assignment": { label: "Staff assignment", what: "Manual, or automatic in turn among the chosen staff (needs Booking recovery)." },
  "followup.assignees": { label: "Automatic assignment staff", what: "Who takes turns when assignment is automatic." },
  "followup.priority": { label: "Which lead first", what: "Order of the Follow-ups list and of automatic assignment." },
  "followup.reminderMinutes": { label: "Reminder interval", what: "How often an overdue follow-up is reminded." },
  "followup.maxAttempts": { label: "Maximum contact attempts", what: "After this many calls or WhatsApp openings the server refuses more, until the customer asks again." },
  "followup.attemptCooldownMinutes": { label: "Gap between attempts", what: "Shortest time between two contact attempts." },
  "followup.hoursStart": { label: "Contact from", what: "Staff cannot contact a customer before this time (India time)." },
  "followup.hoursEnd": { label: "Contact until", what: "Staff cannot contact a customer after this time." },
  "followup.closeAfterDays": { label: "Close quiet lead after", what: "A lead with no activity and no coming follow-up is closed. Nothing is deleted." },
  "followup.escalateMinutes": { label: "Escalate when overdue by", what: "A second, urgent alert when a follow-up is this late." },
  "followup.recoveryDays": { label: "Recovery credit window", what: "A booking inside this time after staff contact on an abandoned or callback lead counts as recovered." },

  "contact.callWithoutRequest": { label: "Call without a callback request", what: "Staff may call a signed-in customer who did not ask for a callback, about the unfinished booking. Do Not Contact, hours and attempt limits still apply. The privacy policy should say so.", onOff: "Off: only customers who asked, or who have a booking, can be called." },
  "contact.whatsappWithoutRequest": { label: "WhatsApp without a callback request", what: "Staff may open a WhatsApp chat with a signed-in customer who did not ask. Nothing is sent automatically.", onOff: "Off: only customers who asked, or who have a booking." },
};

export const PLATFORM_LABEL: Record<string, string> = {
  nesam_web: "NESAM Cabs website", people_taxi_web: "People Taxi website", onewaycarrentals_web: "One Way website",
};
export const PLATFORM_SWITCH: Record<string, SettingText> = {
  leads: { label: "Leads", what: "Takes part in Customer Leads. Off: this site records, shows and sends nothing." },
  tracking: { label: "Tracking", what: "Records booking steps from this site." },
  assistance: { label: "Assistance", what: "May show the “Need help booking?” card on this site." },
  callback: { label: "Callback", what: "Accepts callback requests from this site." },
};

export const BRAND_NAME: Record<string, string> = { nesam: "NESAM Cabs", people_taxi: "People Taxi", onewaycarrentals: "One Way" };
export const RIGHT_TEXT: Record<string, string> = {
  viewActivity: "View customer activity", revealContact: "Reveal contact number", assign: "Assign leads",
  createBooking: "Create booking from a lead", manageSettings: "Manage lead settings", viewAudit: "View lead change history",
};
