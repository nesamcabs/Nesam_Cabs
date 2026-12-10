/**
 * Text behind the ⓘ icons (components/ui/InfoTip). Each line is written with its Tamil beside it; t() files the Tamil in
 * HELP_TA, which joins the admin dictionary (i18n/ta.ts), so the existing language switch translates it like any screen text.
 *
 * Only facts checked against the code are written here. Where each was checked: functions/src (trips, security, scheduler,
 * domain/advanceBooking, domain/eligibility, release, jobs, settlement, domain/priorityScore, domain/platformFee,
 * domain/tariff), domain/partnerRules.ts and the page that saves the value. A number that can change is not written into the
 * text; the page passes the live value as "current". Keep usual values and ranges in step with the server when it changes.
 */
export const HELP_TA: Record<string, string> = {};
const t = (en: string, ta: string): string => {
  HELP_TA[en] = ta;
  return en;
};

export interface HelpText {
  title: string;
  what?: string;
  why?: string;
  how?: string;
  usual?: string;
  allowed?: string;
  example?: string;
  affects?: string;
  caution?: string;
}

// Section names inside the popover.
t("What it does", "இது என்ன செய்கிறது");
t("Why it is needed", "ஏன் தேவை");
t("How it works", "எப்படி இயங்குகிறது");
t("Current value", "தற்போதைய மதிப்பு");
t("Usual value", "வழக்கமான மதிப்பு");
t("Allowed range", "அனுமதிக்கப்படும் அளவு");
t("Example", "எடுத்துக்காட்டு");
t("Who it affects", "யாரைப் பாதிக்கும்");
t("Please note", "கவனிக்க");
t("About this page", "இந்தப் பக்கம் பற்றி");
t("On", "ஆன்");
t("Off", "ஆஃப்");
t("Not set", "அமைக்கப்படவில்லை");
t("How these figures are worked out", "இந்தக் கணக்குகள் எப்படி வருகின்றன");

const NEW_APP = t("Reaches partners once they use the app version that reads it.", "இதைப் படிக்கும் செயலிப் பதிப்பைப் பயன்படுத்திய பிறகே கூட்டாளர்களுக்குப் பொருந்தும்.");
export const RULE_APP_NOTE = NEW_APP;

/** Rules & Limits: examples and notes per rule key (name, meaning, usual value and range come from domain/partnerRules). */
export const RULE_HELP: Record<string, { example?: string; affects?: string; caution?: string }> = {
  showNearbyDrivers: { example: t("Off: a customer choosing a pickup sees no card and no cars on the map.", "ஆஃப்: pickup தேர்வு செய்யும் வாடிக்கையாளருக்கு card-உம் map-இல் வண்டிகளும் தெரியாது."), affects: t("Customer websites.", "வாடிக்கையாளர் இணையதளங்கள்.") },
  dutyRadiusKm: { example: t("At 15 km, a driver who goes On Duty takes Local and Rental orders from about 15 km around.", "15 கி.மீ என்றால், On Duty செல்லும் டிரைவர் சுமார் 15 கி.மீ சுற்றளவில் உள்ள Local, Rental ஆர்டர்களைப் பெறுவார்."), affects: t("Drivers doing Local and Rental duty.", "Local, Rental டூட்டி செய்யும் டிரைவர்கள்.") },
  ringNearKm: { example: t("At 5 km, a pickup 3 km away rings at once.", "5 கி.மீ என்றால், 3 கி.மீ தொலைவில் உள்ள pickup உடனே ஒலிக்கும்."), affects: t("Driver app.", "டிரைவர் செயலி.") },
  ringOthersAfterSeconds: { example: t("At 120 seconds, a farther driver hears the same request two minutes later.", "120 வினாடி என்றால், தொலைவில் உள்ள டிரைவருக்கு அதே கோரிக்கை 2 நிமிடம் கழித்து ஒலிக்கும்."), affects: t("Driver app.", "டிரைவர் செயலி.") },
  requestScreenSeconds: { example: t("At 30 seconds, the driver has half a minute to accept.", "30 வினாடி என்றால், ஏற்க அரை நிமிடம் உள்ளது."), affects: t("Driver app.", "டிரைவர் செயலி.") },
  autoReleaseMinutes: { example: t("At 30, a 10:00 AM booking still without a partner is released at 9:30 AM.", "30 என்றால், பார்ட்னர் இல்லாத காலை 10:00 புக்கிங் 9:30-க்கு விடுவிக்கப்படும்."), affects: t("Local and Rental bookings.", "Local, Rental புக்கிங்குகள்.") },
  maxHeldOrders: { example: t("At 2, a driver on a trip may also hold one next order.", "2 என்றால், பயணத்தில் உள்ள டிரைவர் அடுத்த ஒரு ஆர்டரையும் வைத்திருக்கலாம்."), affects: t("Drivers.", "டிரைவர்கள்.") },
  maxHandBacks: { example: t("At 3, a driver may give back three orders in one duty before reaching the pickup.", "3 என்றால், ஒரு டூட்டியில் pickup-ஐ அடையும் முன் 3 ஆர்டர்களைத் திருப்பித் தரலாம்."), affects: t("Drivers.", "டிரைவர்கள்.") },
  shiftMaxHours: { example: t("At 12, a duty started at 8:00 AM cannot run past 8:00 PM.", "12 என்றால், காலை 8:00-க்குத் தொடங்கிய டூட்டி இரவு 8:00-ஐத் தாண்ட முடியாது."), affects: t("Drivers on local duty.", "Local டூட்டியில் உள்ள டிரைவர்கள்.") },
  expiryWarningDays: { example: t("At 30, an insurance ending on 31 January is marked from 1 January.", "30 என்றால், ஜனவரி 31 முடியும் இன்சூரன்ஸ் ஜனவரி 1 முதல் குறிக்கப்படும்."), affects: t("Driver app and Nesam Partner app.", "Driver செயலி, Nesam Partner செயலி.") },
  minPayout: { example: t("At ₹500, a wallet of ₹400 cannot be withdrawn yet.", "₹500 என்றால், ₹400 உள்ள வாலட்டில் இருந்து இன்னும் எடுக்க முடியாது."), affects: t("Drivers and Nesam partners.", "டிரைவர்கள், Nesam partners.") },
  withdrawOn: { caution: t("Off stops new payout requests; requests already made are not affected.", "ஆஃப் செய்தால் புதிய payout கோரிக்கை நிற்கும்; ஏற்கனவே செய்தவை பாதிக்கப்படாது.") },
  withdrawHoldHours: { example: t("At 5, money from a trip that ended at 1:00 PM can be withdrawn from 6:00 PM.", "5 என்றால், மதியம் 1:00 முடிந்த பயணத்தின் பணத்தை மாலை 6:00 முதல் எடுக்கலாம்."), affects: t("Drivers and Nesam partners.", "டிரைவர்கள், Nesam partners.") },
  minDutyWallet: { example: t("At ₹500, a partner with ₹300 in the wallet cannot accept a new duty. 0 means no limit.", "₹500 என்றால், வாலட்டில் ₹300 உள்ளவர் புதிய டூட்டி ஏற்க முடியாது. 0 என்றால் வரம்பு இல்லை."), affects: t("Drivers and Nesam partners.", "டிரைவர்கள், Nesam partners.") },
  topupMin: { affects: t("Online recharge and deposit payments.", "ஆன்லைன் ரீசார்ஜ், டெபாசிட் பணம்."), caution: t("It cannot be more than the largest payment.", "அதிகபட்சப் பணத்தை விட அதிகமாக இருக்க முடியாது.") },
  topupMax: { affects: t("Online recharge and deposit payments.", "ஆன்லைன் ரீசார்ஜ், டெபாசிட் பணம்."), caution: t("It cannot be less than the smallest payment.", "குறைந்தபட்சப் பணத்தை விடக் குறைவாக இருக்க முடியாது.") },
  bidCloseMinutes: { example: t("At 120, bidding on a 6:00 PM pickup closes at 4:00 PM.", "120 என்றால், மாலை 6:00 pickup-க்கான ஏலம் 4:00-க்கு முடியும்."), affects: t("Duties published automatically as bidding.", "ஏலமாகத் தானாக வெளியிடப்படும் டூட்டிகள்.") },
  bidStepPercent: { affects: t("Duties open for bidding.", "ஏலத்தில் உள்ள டூட்டிகள்.") },
  bidStepMinutes: { affects: t("Duties open for bidding.", "ஏலத்தில் உள்ள டூட்டிகள்.") },
  phoneRevealHours: { example: t("At 8, for a 5:00 PM pickup the driver sees the number from 9:00 AM.", "8 என்றால், மாலை 5:00 pickup-க்கு காலை 9:00 முதல் டிரைவர் எண்ணைப் பார்க்கலாம்."), affects: t("Assigned drivers and customers.", "ஒதுக்கப்பட்ட டிரைவர்கள், வாடிக்கையாளர்கள்.") },
  boardingAttempts: { affects: t("Trip start with the boarding OTP.", "Boarding OTP மூலம் பயணத் தொடக்கம்.") },
  boardingLockMinutes: { affects: t("Trip start with the boarding OTP.", "Boarding OTP மூலம் பயணத் தொடக்கம்.") },
  reliabilityDays: { affects: t("Nesam partners' reliability rate and priority ranking.", "Nesam partners-ன் நம்பகத்தன்மை விகிதம், முன்னுரிமை வரிசை.") },
  reliabilityMinRecords: { affects: t("Nesam partners' reliability rate.", "Nesam partners-ன் நம்பகத்தன்மை விகிதம்.") },
  reliabilityStartScore: { affects: t("Priority ranking of Nesam partners with few records.", "குறைவான பதிவுகள் உள்ள Nesam partners-ன் முன்னுரிமை வரிசை.") },
  inviteHoldDays: { affects: t("Driver invitations saved after the change.", "மாற்றத்திற்குப் பிறகு சேமிக்கப்படும் டிரைவர் அழைப்புகள்.") },
};

const SERVER_READS = t("The server reads the saved value on every action.", "ஒவ்வொரு செயலிலும் சர்வர் சேமித்த மதிப்பைப் படிக்கிறது.");

/** Fare Settings → Rules & Limits → Dispatch & security. */
export const OPS_HELP = {
  defaults: {
    title: t("Dispatch rules", "டிஸ்பாட்ச் விதிகள்"),
    what: t("These are working defaults pending business confirmation (pickup radius, buffers, the small-amount payout rule).", "இவை வணிக உறுதிப்படுத்தலுக்கு காத்திருக்கும் தற்காலிக மதிப்புகள் (pickup சுற்றளவு, இடைவெளி நேரம், சிறிய தொகை payout விதி)."),
    how: t("Change them here; the server reads them on every action.", "இங்கே மாற்றலாம்; ஒவ்வொரு செயலிலும் சர்வர் இவற்றைப் படிக்கும்."),
  },
  warn: {
    title: t("Warning before pickup (hours)", "Pickup-க்கு முன் எச்சரிக்கை (மணி)"),
    what: t("An approved or confirmed booking with no driver is flagged as a warning when its pickup is this close.", "டிரைவர் இல்லாத அங்கீகரித்த புக்கிங், pickup இவ்வளவு நெருங்கும்போது எச்சரிக்கையாகக் குறிக்கப்படும்."),
    how: t("The booking is flagged on the dashboard and staff are notified once.", "டாஷ்போர்டில் குறிக்கப்பட்டு ஊழியர்களுக்கு ஒருமுறை அறிவிப்பு செல்லும்."),
    usual: "3", allowed: "1 – 72",
    example: t("At 3, a 6:00 PM pickup without a driver raises a warning from 3:00 PM.", "3 என்றால், டிரைவர் இல்லாத மாலை 6:00 pickup-க்கு 3:00 முதல் எச்சரிக்கை."),
    affects: t("Office staff.", "அலுவலக ஊழியர்கள்."),
  },
  crit: {
    title: t("Urgent before pickup (hours)", "Pickup-க்கு முன் அவசரம் (மணி)"),
    what: t("The same booking is raised to urgent when the pickup is this close.", "Pickup இவ்வளவு நெருங்கும்போது அதே புக்கிங் அவசரமாக உயர்த்தப்படும்."),
    usual: "1",
    allowed: t("More than 0, not longer than the warning", "0-க்கு மேல், எச்சரிக்கை நேரத்தை விட அதிகமில்லை"),
    example: t("At 1, the 6:00 PM pickup turns urgent from 5:00 PM.", "1 என்றால், மாலை 6:00 pickup 5:00 முதல் அவசரம்."),
    affects: t("Office staff.", "அலுவலக ஊழியர்கள்."),
  },
  needGps: {
    title: t("Location (GPS) must be on", "Location (GPS) ஆனில் இருக்க வேண்டும்"),
    what: t("The Driver app asks the driver to switch location on and to allow it, and does not go further until they do.", "Location-ஐ ஆன் செய்து அனுமதி தரும்படி Driver செயலி கேட்கும்; செய்யும் வரை மேலே செல்லாது."),
    how: t("A ride already in progress is not blocked.", "நடந்து கொண்டிருக்கும் பயணம் தடுக்கப்படாது."),
    usual: t("Off", "ஆஃப்"),
    affects: t("Drivers on the phone app.", "போன் செயலி பயன்படுத்தும் டிரைவர்கள்."),
  },
  gpsWhen: {
    title: t("When location is needed", "Location எப்போது அவசியம்"),
    what: t("Whole app: nothing opens without location. Only on duty: an offline driver can still use the app.", "Whole app: location இல்லாமல் எதுவும் திறக்காது. Only on duty: offline-ல் இருக்கும் டிரைவர் செயலியைப் பயன்படுத்தலாம்."),
    usual: "Whole app",
    affects: t("Drivers on the phone app.", "போன் செயலி பயன்படுத்தும் டிரைவர்கள்."),
    caution: t("It matters only when location must be on.", "Location அவசியம் என்றால் மட்டுமே இது பொருந்தும்."),
  },
  noDev: {
    title: t("Do not allow Developer options", "Developer options அனுமதி இல்லை"),
    what: t("The Driver app cannot be used on an Android phone while Developer options are switched on.", "Developer options ஆனில் உள்ள Android போனில் Driver செயலியைப் பயன்படுத்த முடியாது."),
    why: t("Developer options let a phone run fake location apps.", "Developer options மூலம் போலி location செயலிகளை இயக்க முடியும்."),
    how: t("A ride already in progress is finished first. The check is made by the app itself.", "நடந்து கொண்டிருக்கும் பயணம் முதலில் முடியும். சோதனையைச் செயலியே செய்கிறது."),
    usual: t("Off", "ஆஃப்"),
    affects: t("Drivers on Android.", "Android டிரைவர்கள்."),
    caution: t("Many phones have Developer options on without any bad intent. Tell drivers before switching this on.", "தவறான நோக்கம் இல்லாமலே பல போன்களில் Developer options ஆனில் இருக்கும். ஆன் செய்வதற்கு முன் டிரைவர்களுக்குச் சொல்லுங்கள்."),
  },
  devAction: {
    title: t("If Developer options are on", "Developer options ஆனில் இருந்தால்"),
    what: t("Block screen: the driver stays signed in and the app opens again once they are off. Log out: the driver is signed out and must sign in again.", "Block screen: login அப்படியே இருக்கும்; ஆஃப் செய்ததும் செயலி திறக்கும். Log out: டிரைவர் வெளியேற்றப்பட்டு மீண்டும் login செய்ய வேண்டும்."),
    usual: "Block screen",
    affects: t("Drivers on Android.", "Android டிரைவர்கள்."),
    caution: t("It matters only when Developer options are not allowed.", "Developer options அனுமதி இல்லை என்றால் மட்டுமே இது பொருந்தும்."),
  },
  enforce: {
    title: t("Require a verified device for trip actions", "பயணச் செயல்களுக்குச் சரிபார்த்த சாதனம் அவசியம்"),
    what: t("A driver's Android phone must pass Google Play Integrity before it can start, reach or end a trip.", "பயணத்தைத் தொடங்க, அடைய, முடிக்க டிரைவரின் Android போன் Google Play Integrity-ல் தேர்ச்சி பெற வேண்டும்."),
    why: t("To keep modified devices and unpublished apps out of trips.", "மாற்றியமைத்த சாதனங்கள், வெளியிடாத செயலிகளைத் தடுக்க."),
    how: t("A failed check is refused and logged under Security events.", "தோல்வியுற்றால் மறுக்கப்பட்டு Security events-ல் பதிவாகும்."),
    usual: t("Off", "ஆஃப்"),
    affects: t("Drivers.", "டிரைவர்கள்."),
    caution: t("Turn it on only after Play Integrity is set up on the server, otherwise Android drivers are refused.", "சர்வரில் Play Integrity அமைத்த பிறகே ஆன் செய்யவும்; இல்லையெனில் Android டிரைவர்கள் மறுக்கப்படுவர்."),
  },
  allowWeb: {
    title: t("Allow drivers to run trips from the web portal", "வெப் போர்ட்டலில் இருந்து பயணம் நடத்த அனுமதி"),
    what: t("A browser cannot be verified. This says whether trips may still be run from it while device checking is on.", "பிரவுசரைச் சரிபார்க்க முடியாது. சாதனச் சோதனை ஆனில் இருக்கும்போது அதில் பயணம் நடத்தலாமா என்பது இது."),
    usual: t("On", "ஆன்"),
    affects: t("Drivers using the web portal.", "வெப் போர்ட்டல் பயன்படுத்தும் டிரைவர்கள்."),
    caution: t("It matters only when a verified device is required.", "சரிபார்த்த சாதனம் அவசியம் என்றால் மட்டுமே இது பொருந்தும்."),
  },
  ttl: {
    title: t("Re-check device every (hours)", "சாதனத்தை மீண்டும் சோதிக்கும் இடைவெளி (மணி)"),
    what: t("How long a passed device check stays valid.", "தேர்ச்சி பெற்ற சாதனச் சோதனை எவ்வளவு நேரம் செல்லும்."),
    usual: "24", allowed: "1 – 72",
    affects: t("Drivers.", "டிரைவர்கள்."),
  },
  minLead: {
    title: t("Minimum notice before pickup (minutes)", "Pickup-க்கு முன் குறைந்தபட்ச அறிவிப்பு (நிமிடம்)"),
    what: t("A customer cannot book a pickup sooner than this.", "இதை விட விரைவான pickup-ஐ வாடிக்கையாளர் புக் செய்ய முடியாது."),
    usual: "30", allowed: "0 – 10080",
    example: t("At 30, at 10:00 AM the earliest pickup a customer can choose is 10:30 AM.", "30 என்றால், காலை 10:00-க்கு மிக விரைவான pickup 10:30."),
    affects: t("Customer websites and apps.", "வாடிக்கையாளர் வெப்சைட்டுகள், செயலிகள்."),
    caution: t("A customer's Ride now for Local Pickup & Drop or Hourly Rental does not wait for this notice.", "Local Pickup & Drop, Hourly Rental-ல் Ride now-க்கு இந்த அறிவிப்பு நேரம் பொருந்தாது."),
  },
  maxDays: {
    title: t("Furthest pickup (days ahead)", "அதிகபட்ச முன்பதிவு (நாட்கள்)"),
    what: t("How far ahead a customer may book.", "வாடிக்கையாளர் எவ்வளவு நாள் முன்னதாகப் புக் செய்யலாம்."),
    usual: "30", allowed: "1 – 365",
    example: t("At 30, a booking made on 1 March can be for 31 March at the latest.", "30 என்றால், மார்ச் 1 அன்று செய்யும் புக்கிங் அதிகபட்சம் மார்ச் 31-க்கு."),
    affects: t("Customer websites and apps.", "வாடிக்கையாளர் வெப்சைட்டுகள், செயலிகள்."),
  },
  radius: {
    title: t("Pickup radius (km)", "Pickup சுற்றளவு (கி.மீ)"),
    what: t("The driver can mark Reached only within this distance of the pickup.", "Pickup-லிருந்து இந்தத் தூரத்திற்குள் மட்டுமே டிரைவர் Reached குறிக்க முடியும்."),
    how: t("Checked by the server, not only by the app.", "செயலி மட்டுமல்ல, சர்வரும் சரிபார்க்கிறது."),
    usual: "3", allowed: "0.1 – 25",
    example: t("At 3, a driver 5 km from the pickup is refused.", "3 என்றால், 5 கி.மீ தொலைவில் உள்ள டிரைவர் மறுக்கப்படுவார்."),
    affects: t("Drivers.", "டிரைவர்கள்."),
  },
  startWindow: {
    title: t("Start window (minutes before pickup)", "பயணம் தொடங்கும் நேர வரம்பு (நிமிடம்)"),
    what: t("The earliest a driver may start for the pickup.", "Pickup-க்காக டிரைவர் மிக விரைவாக எப்போது புறப்படலாம்."),
    usual: "300", allowed: "15 – 4320",
    example: t("At 300, a 6:00 PM pickup can be started from 1:00 PM.", "300 என்றால், மாலை 6:00 pickup-ஐ மதியம் 1:00 முதல் தொடங்கலாம்."),
    affects: t("Drivers.", "டிரைவர்கள்."),
  },
  fixAge: {
    title: t("Location must be fresher than (seconds)", "இருப்பிடம் எவ்வளவு புதியதாக இருக்க வேண்டும் (வினாடி)"),
    what: t("An older phone location is not accepted for trip actions.", "இதை விடப் பழைய இருப்பிடம் பயணச் செயல்களுக்கு ஏற்கப்படாது."),
    why: t("So a trip is marked from where the driver is now.", "டிரைவர் இப்போது இருக்கும் இடத்திலிருந்தே குறிக்கப்பட."),
    how: SERVER_READS, usual: "120", allowed: "10 – 900",
    affects: t("Drivers.", "டிரைவர்கள்."),
  },
  fixAcc: {
    title: t("Location accuracy no worse than (metres)", "இருப்பிடத் துல்லியம் (மீட்டர்)"),
    what: t("A location less accurate than this is not accepted for trip actions.", "இதை விடத் துல்லியம் குறைந்த இருப்பிடம் ஏற்கப்படாது."),
    how: SERVER_READS, usual: "200", allowed: "10 – 2000",
    affects: t("Drivers.", "டிரைவர்கள்."),
  },
  buffer: {
    title: t("Operating buffer (minutes)", "இடைவெளி நேரம் (நிமிடம்)"),
    what: t("Spare time a driver and vehicle need between two duties.", "இரண்டு டூட்டிகளுக்கு இடையே டிரைவர், வாகனத்திற்குத் தேவையான உபரி நேரம்."),
    how: t("A new duty is allowed only when the earlier trip ends, the vehicle reaches the next pickup, and this time is still left.", "முந்தைய பயணம் முடிந்து, அடுத்த pickup-ஐ அடைந்த பிறகும் இந்த நேரம் மீதமிருந்தால் மட்டுமே புதிய டூட்டி."),
    usual: "45", allowed: "0 – 600",
    example: t("A trip ends at 10:00, the next pickup is 39 minutes away and the buffer is 45: the earliest next pickup is 11:24.", "பயணம் 10:00-க்கு முடிந்து, அடுத்த pickup 39 நிமிடம் தொலைவு, இடைவெளி 45 என்றால் அடுத்த pickup 11:24 முதல்."),
    affects: t("Assigning and accepting duties.", "டூட்டி ஒதுக்குதல், ஏற்றல்."),
  },
  speed: {
    title: t("Repositioning speed (km/h)", "அடுத்த pickup-க்குச் செல்லும் வேகம் (கி.மீ/மணி)"),
    what: t("Speed used to estimate the drive from one trip's drop to the next pickup.", "ஒரு பயண drop-லிருந்து அடுத்த pickup-க்கான நேரத்தைக் கணிக்கும் வேகம்."),
    how: t("Road distance is taken as 1.3 times the straight line.", "சாலைத் தூரம் நேர்கோட்டின் 1.3 மடங்காகக் கொள்ளப்படும்."),
    usual: "40", allowed: "10 – 120",
    example: t("20 km straight is about 26 km by road, or 39 minutes at 40 km/h.", "நேராக 20 கி.மீ என்பது சாலையில் சுமார் 26 கி.மீ; 40 வேகத்தில் 39 நிமிடம்."),
    affects: t("Assigning and accepting duties.", "டூட்டி ஒதுக்குதல், ஏற்றல்."),
  },
  tripMin: {
    title: t("Trip length when unknown (minutes)", "நீளம் தெரியாத பயணத்தின் நேரம் (நிமிடம்)"),
    what: t("Used for the schedule check when a booking has no route duration.", "புக்கிங்கில் பயண நேரம் இல்லாதபோது அட்டவணைச் சோதனைக்குப் பயன்படும்."),
    usual: "180", allowed: "30 – 2880",
    affects: t("Assigning and accepting duties.", "டூட்டி ஒதுக்குதல், ஏற்றல்."),
  },
  waves: {
    title: t("Release a published duty in waves", "வெளியிட்ட டூட்டியை அலைகளாக விடுதல்"),
    what: t("Top-rated Nesam drivers get a published duty first, then other Nesam drivers, then Nesam partners.", "முதலில் உயர் மதிப்பீடு Nesam drivers, பிறகு மற்ற Nesam drivers, பிறகு Nesam partners."),
    how: t("The server refuses anyone whose turn has not come.", "முறை வராதவரைச் சர்வர் மறுக்கும்."),
    usual: t("Off", "ஆஃப்"),
    affects: t("Nesam drivers and Nesam partners.", "Nesam drivers, Nesam partners."),
  },
  ownersAll: {
    title: t("Other Nesam drivers after (seconds)", "மற்ற Nesam drivers-க்கு (வினாடி கழித்து)"),
    what: t("When the duty opens to the rest of the Nesam drivers.", "மீதமுள்ள Nesam drivers-க்கு டூட்டி எப்போது திறக்கும்."),
    usual: "120",
    example: t("At 120, a duty published at 9:00 opens to all Nesam drivers at 9:02.", "120 என்றால், 9:00-க்கு வெளியிட்டது 9:02-க்கு அனைத்து Nesam drivers-க்கும்."),
    caution: t("Used only when release in waves is on.", "அலை வெளியீடு ஆனில் இருந்தால் மட்டுமே."),
  },
  vendors: {
    title: t("Nesam Partners after (seconds)", "Nesam Partners-க்கு (வினாடி கழித்து)"),
    what: t("When the duty opens to Nesam partners.", "Nesam partners-க்கு டூட்டி எப்போது திறக்கும்."),
    usual: "180",
    allowed: t("Not before the other Nesam drivers", "மற்ற Nesam drivers-க்கு முன் அல்ல"),
    caution: t("Used only when release in waves is on.", "அலை வெளியீடு ஆனில் இருந்தால் மட்டுமே."),
  },
  topRated: {
    title: t("Top-rated at or above", "உயர் மதிப்பீடு (இதற்கு மேல்)"),
    what: t("The star rating that puts a Nesam driver in the first wave.", "Nesam driver-ஐ முதல் அலையில் சேர்க்கும் நட்சத்திர மதிப்பீடு."),
    usual: "4.5", allowed: "0 – 5",
    caution: t("Used only when release in waves is on.", "அலை வெளியீடு ஆனில் இருந்தால் மட்டுமே."),
  },
  settleHours: {
    title: t("Payout due after completion (hours)", "பயணம் முடிந்து payout கெடு (மணி)"),
    what: t("When the amount owed to a partner for a completed trip falls due.", "முடிந்த பயணத்திற்குப் பார்ட்னருக்குத் தர வேண்டிய தொகையின் கெடு."),
    usual: "5", allowed: "0 – 168",
    example: t("At 5, a trip completed at 1:00 PM is due by 6:00 PM.", "5 என்றால், மதியம் 1:00 முடிந்த பயணத்தின் கெடு மாலை 6:00."),
    affects: t("Settlements to drivers and Nesam partners.", "டிரைவர்கள், Nesam partners-க்கான செட்டில்மென்ட்."),
  },
  settleSmall: {
    title: t("Small amount below (₹)", "சிறிய தொகை (₹-க்குக் கீழ்)"),
    what: t("Settlements under this amount are treated as small amounts.", "இதற்குக் கீழான செட்டில்மென்ட் சிறிய தொகையாகக் கருதப்படும்."),
    how: t("It changes something only when Small amounts is set to keep them in the wallet. 0 turns it off.", "‘Small amounts’ வாலட்டில் வைக்க என இருந்தால் மட்டுமே பயன். 0 என்றால் ஆஃப்."),
    usual: "300",
    affects: t("Settlements to drivers and Nesam partners.", "டிரைவர்கள், Nesam partners-க்கான செட்டில்மென்ட்."),
  },
  settleMode: {
    title: t("Small amounts", "சிறிய தொகைகள்"),
    what: t("Whether a small settlement is paid on the same schedule or kept in the wallet for withdrawal.", "சிறிய செட்டில்மென்ட் அதே அட்டவணையில் தரப்படுமா அல்லது எடுப்பதற்கு வாலட்டில் வைக்கப்படுமா."),
    usual: t("Pay on the same schedule", "அதே அட்டவணையில் கொடு"),
    affects: t("Settlements to drivers and Nesam partners.", "டிரைவர்கள், Nesam partners-க்கான செட்டில்மென்ட்."),
  },
} satisfies Record<string, HelpText>;

/** Fare Settings → Driver priority (defaults and limits: functions/src/domain/priorityScore.ts). */
const priority = (en: string, ta: string, what: string, usual: string, allowed: string, extra: Partial<HelpText> = {}): HelpText => ({ title: t(en, ta), what, usual, allowed, ...extra });
// Short words of the page itself, so the Tamil switch covers them.
t("Duty published", "டூட்டி வெளியிடப்பட்டது");
t("First group", "முதல் குழு");
t("seconds to accept", "வினாடிகள் ஏற்க");
t("Everyone else", "மற்ற அனைவரும்");
t("If nobody accepts", "யாரும் ஏற்காவிட்டால்");
t("Everyone at once", "அனைவருக்கும் ஒரே நேரத்தில்");
t("No first group", "முதல் குழு இல்லை");
t("All services are off: duties open to everyone at once", "அனைத்துச் சேவையும் ஆஃப்: டூட்டி அனைவருக்கும் ஒரே நேரத்தில் செல்லும்");
t("Score out of 100", "100-க்கு மதிப்பெண்");
t("Uses unsaved values", "சேமிக்காத மதிப்புகள் பயன்படுகின்றன");

export const PRIORITY_HELP = {
  page: {
    title: t("Driver priority", "டிரைவர் முன்னுரிமை"),
    what: t("For a Drivers only or All eligible partners duty published at a fixed payout, the top-ranked first group gets it together and any of them may accept (the first valid accept wins).", "Fixed payout-ல் Drivers only அல்லது All eligible partners ஆக வெளியிடும் டூட்டி, முதலில் உயர் தரவரிசைக் குழுவுக்கு ஒன்றாகச் செல்லும்; அவர்களில் யாரும் ஏற்கலாம் (முதலில் செல்லுபடியாக ஏற்பவருக்கே)."),
    how: t("Drivers are ranked by the priority score. On an All-partners duty Nesam partners are ranked by Nesam Partner Reliability, and the group takes the best Nesam partner, the best fleet driver and the best Nesam driver first (a place nobody on that side can fill goes to the next best eligible partner). If nobody takes it, or all of them decline, every other eligible partner gets it at the same moment.", "டிரைவர்கள் முன்னுரிமை மதிப்பெண்ணால் வரிசைப்படுத்தப்படுவர். All-partners டூட்டியில் Nesam partners, Partner Reliability படி; குழுவில் முதலில் சிறந்த Nesam partner, சிறந்த fleet driver, சிறந்த Nesam driver (அந்தப் பக்கத்தில் யாரும் இல்லாவிட்டால் அடுத்த சிறந்தவர்). யாரும் ஏற்காவிட்டால் அல்லது அனைவரும் மறுத்தால், மற்ற தகுதியான அனைவருக்கும் ஒரே நேரத்தில் செல்லும்."),
    affects: t("Nesam Drivers and fleet drivers are ranked together. A fleet driver needs their own Nesam partner's approved vehicle, and an approved Nesam partner with verified documents. A Drivers-only duty is never shown in the Nesam partner panel. For an immediate Local or Rental duty a driver must also be online on a running Local Duty with a suitable vehicle, covering the pickup.", "Nesam Drivers, fleet drivers ஒன்றாக வரிசைப்படுத்தப்படுவர். Fleet driver-க்கு அவரது Nesam partner-இன் அங்கீகரித்த வாகனமும், ஆவணம் சரிபார்த்த அங்கீகரித்த partner-உம் தேவை. Drivers-only டூட்டி partner பேனலில் காட்டப்படாது. உடனடி Local / Rental டூட்டிக்கு டிரைவர் இயங்கும் Local Duty-ல், பொருத்தமான வாகனத்துடன், pickup-ஐ உள்ளடக்கி ஆன்லைனில் இருக்க வேண்டும்."),
  },
  services: {
    title: t("Services", "சேவைகள்"),
    what: t("Which services use driver priority.", "எந்தச் சேவைகளில் டிரைவர் முன்னுரிமை இயங்கும்."),
    caution: t("With a service switched off, the duty opens to everyone eligible at once.", "சேவை ஆஃப் எனில் டூட்டி தகுதியான அனைவருக்கும் ஒரே நேரத்தில் செல்லும்."),
  },
  preview: {
    title: t("Preview ranking", "தரவரிசை முன்னோட்டம்"),
    what: t("Who would get a booking first, with each partner's score and why others are not eligible.", "ஒரு புக்கிங் முதலில் யாருக்குச் செல்லும், ஒவ்வொருவரின் மதிப்பெண், மற்றவர்கள் ஏன் தகுதியற்றவர்."),
    how: t("It uses the values typed on this page when they are not saved yet and the weights add up to 100; otherwise the saved settings.", "சேமிக்காத மதிப்புகள் இருந்து எடைகள் 100 ஆனால் அவை பயன்படும்; இல்லையெனில் சேமித்த அமைப்புகள்."),
    caution: t("Nothing is published or sent.", "எதுவும் வெளியிடப்படாது, அனுப்பப்படாது."),
  },
  radius:priority("Service area", "சேவைப் பகுதி", t("Only partners within this distance of the pickup take part for this service. 0 means no area limit.", "Pickup-லிருந்து இந்தத் தூரத்திற்குள் உள்ளவர்கள் மட்டுமே. 0 என்றால் வரம்பு இல்லை."), t("Local 25, Airport 40, Outstation 0 (km)", "Local 25, Airport 40, Outstation 0 (கி.மீ)"), "0 – 300 km"),
  groupSize: priority("First group size", "முதல் குழு அளவு", t("How many top-ranked partners get the duty first. 0 opens it to every eligible partner at once.", "முதலில் எத்தனை உயர் தரவரிசைப் பார்ட்னர்களுக்குச் செல்லும். 0 என்றால் அனைவருக்கும் ஒரே நேரத்தில்."), "3", "0 – 20"),
  firstStageSeconds: priority("First stage time", "முதல் கட்ட நேரம்", t("How long only the first group may accept.", "முதல் குழு மட்டும் ஏற்கக்கூடிய நேரம்."), "30", "10 – 600"),
  onlineWithinMinutes: priority("Online-now window", "இப்போது ஆன்லைன் வரம்பு", t("For pickups this soon, drivers must be online now.", "இவ்வளவு விரைவான pickup-க்கு டிரைவர் இப்போது ஆன்லைனில் இருக்க வேண்டும்."), "120", "0 – 1440"),
  staleSeconds: priority("Stale session after", "பழைய அமர்வு வரம்பு", t("A gap between two app heartbeats longer than this is not counted as active time.", "செயலியின் இரு சிக்னல்களுக்கு இடையே இதை விட நீண்ட இடைவெளி பணி நேரமாக எண்ணப்படாது."), "180", "60 – 900"),
  weights: priority("Score weights", "மதிப்பெண் எடைகள்", t("How much trips, active duty hours and star rating count in the score out of 100.", "100-க்கான மதிப்பெண்ணில் பயணங்கள், பணி நேரம், நட்சத்திர மதிப்பீடு எவ்வளவு."), "", t("The three must add up to 100", "மூன்றும் சேர்ந்து 100 ஆக வேண்டும்"), { how: t("Trips and hours count up to their targets; the rating is steadied so one first review cannot move a driver to the top. On equal scores, the driver whose last priority offer was longest ago goes first.", "பயணமும் நேரமும் இலக்கு வரை எண்ணப்படும்; ஒரே ஒரு முதல் விமர்சனத்தால் டிரைவர் முதலிடம் செல்லாதபடி மதிப்பீடு சமப்படுத்தப்படும். சம மதிப்பெண் எனில் நீண்ட நாள் முன் வாய்ப்பு பெற்றவர் முதலில்."), example: t("Score = trips × min(trips ÷ target, 1) + hours × min(eligible hours ÷ target, 1) + rating × adjusted ÷ 5, with adjusted = (rating sum + 5 × 4.5) ÷ (reviews + 5). Equal scores: longest since the last priority offer first, then the driver ID.", "மதிப்பெண் = trips × min(பயணங்கள் ÷ இலக்கு, 1) + hours × min(தகுதி மணி ÷ இலக்கு, 1) + rating × adjusted ÷ 5; adjusted = (rating கூட்டு + 5 × 4.5) ÷ (விமர்சனங்கள் + 5). சம மதிப்பெண்: கடைசி வாய்ப்பு பெற்று அதிக நாள் ஆனவர் முதலில், பிறகு driver ID.") }),
  lbTrips: priority("Trips lookback", "பயணக் கணக்குக் காலம்", t("Completed trips in these many days are counted.", "இத்தனை நாட்களில் முடித்த பயணங்கள் எண்ணப்படும்."), "30", "1 – 90"),
  tripTarget: priority("Trip target", "பயண இலக்கு", t("Full trip points are given at this many trips.", "இத்தனை பயணங்களில் முழுப் பயண மதிப்பெண்."), "20", "1 – 500"),
  lbHours: priority("Duty hours lookback", "பணி நேரக் கணக்குக் காலம்", t("Active duty hours in these many days are counted.", "இத்தனை நாட்களின் பணி நேரம் எண்ணப்படும்."), "7", "1 – 30"),
  hoursTarget: priority("Hours target", "நேர இலக்கு", t("Full hour points are given at this many eligible hours.", "இத்தனை தகுதி மணி நேரத்தில் முழு மதிப்பெண்."), "24", "1 – 200"),
  dailyCapHours: priority("Daily scoring cap", "தினசரி மதிப்பெண் உச்சவரம்பு", t("The most hours of one day that count towards the score. Hours shown are never capped.", "ஒரு நாளில் மதிப்பெண்ணுக்கு எண்ணப்படும் அதிகபட்ச மணி. காட்டப்படும் நேரம் குறைக்கப்படாது."), "8", "1 – 24"),
  lbRating: priority("Ratings lookback", "மதிப்பீட்டுக் காலம்", t("Verified completed-trip reviews in these many days are counted.", "இத்தனை நாட்களின் சரிபார்த்த பயண விமர்சனங்கள் எண்ணப்படும்."), "90", "7 – 365"),
} satisfies Record<string, HelpText>;

/** Other settings and controls. */
export const MORE_HELP = {
  platformFee: {
    title: t("Platform fee", "பிளாட்ஃபார்ம் கட்டணம்"),
    what: t("One common fee for every brand, added to new bookings and shown to the customer as its own line.", "அனைத்து பிராண்டுகளுக்கும் பொதுவான கட்டணம்; புதிய புக்கிங்கில் சேர்ந்து தனி வரியாகக் காட்டப்படும்."),
    how: t("A percentage of the fare before GST (including night allowance and add-ons), raised to the minimum and kept within the maximum. 0 as maximum means no cap. A service with 0% and 0 minimum charges nothing.", "GST-க்கு முந்தைய கட்டணத்தின் சதவீதம் (night allowance, add-ons உட்பட); குறைந்தபட்சத்திற்குக் குறையாது, அதிகபட்சத்தைத் தாண்டாது. அதிகபட்சம் 0 எனில் வரம்பு இல்லை. 0% மற்றும் குறைந்தபட்சம் 0 எனில் கட்டணம் இல்லை."),
    allowed: t("0 to 100 percent; ₹0 to ₹1,00,000", "0 – 100 சதவீதம்; ₹0 – ₹1,00,000"),
    example: t("5% with ₹50 minimum and ₹250 cap: a ₹2,000 fare pays ₹100; a ₹10,000 fare pays ₹250.", "5%, குறைந்தபட்சம் ₹50, அதிகபட்சம் ₹250: ₹2,000-க்கு ₹100; ₹10,000-க்கு ₹250."),
    affects: t("Customers booking from now on.", "இனி புக் செய்யும் வாடிக்கையாளர்கள்."),
    caution: t("Existing bookings keep the fee they were booked with.", "ஏற்கனவே உள்ள புக்கிங்குகளின் கட்டணம் மாறாது."),
  },
  baseFare: {
    title: t("Base fare", "அடிப்படை கட்டணம்"),
    what: t("A fixed starting amount for a vehicle that covers its first km. Switch it on for One Way, Round Trip, Multicity or Airport Taxi separately. Switched off, or left blank for a vehicle, the fare is worked out exactly as before.", "வாகனத்தின் முதல் சில km-ஐ உள்ளடக்கும் நிலையான தொடக்கத் தொகை. One Way, Round Trip, Multicity, Airport Taxi ஒவ்வொன்றுக்கும் தனியாக On செய்யலாம். Off ஆக இருந்தால், அல்லது வாகனத்தை காலியாக விட்டால், கட்டணம் முன்பு போலவே கணக்கிடப்படும்."),
    how: t("Enter what the customer pays, what the partner gets, and the km it covers. Each km beyond that is charged at the vehicle's usual per-km rate. Driver allowance, night allowance, GST and the other charges work as before.", "வாடிக்கையாளர் செலுத்துவது, பார்ட்னர் பெறுவது, அது உள்ளடக்கும் km ஆகியவற்றை உள்ளிடவும். அதற்கு மேல் ஓடும் ஒவ்வொரு km-க்கும் வாகனத்தின் வழக்கமான per-km கட்டணம். டிரைவர் அலவன்ஸ், இரவு அலவன்ஸ், GST மற்றும் பிற கட்டணங்கள் முன்பு போலவே."),
    allowed: t("Amounts ₹1 – ₹10,00,000; km up to 5,000", "தொகை ₹1 – ₹10,00,000; km 5,000 வரை"),
    example: t("₹2,000 for the first 100 km at ₹15 per km: a 300 km trip is ₹2,000 + 200 × ₹15 = ₹5,000, plus driver allowance.", "முதல் 100 km-க்கு ₹2,000, per-km ₹15: 300 km பயணம் = ₹2,000 + 200 × ₹15 = ₹5,000, மற்றும் டிரைவர் அலவன்ஸ்."),
    affects: t("New quotes and bookings of the service. Round Trip: only the per-km package; the same-day, overnight and time-based packages keep their own fare.", "அந்தச் சேவையின் புதிய கட்டண மதிப்பீடுகள், புக்கிங்குகள். Round Trip: per-km package மட்டும்; same-day, overnight, time-based packages தங்கள் சொந்தக் கட்டணத்தையே வைத்திருக்கும்."),
    caution: t("Existing bookings keep the fare they were booked at.", "ஏற்கனவே உள்ள புக்கிங்குகளின் கட்டணம் மாறாது."),
  },
  nightAllowance: {
    title: t("Night allowance", "இரவு அலவன்ஸ்"),
    what: t("A fixed amount for each vehicle, added automatically when the pickup is between 11:00 PM and 6:00 AM (India time), on every brand. Set in Fares → Extra charges, where each vehicle, and each service of a vehicle, can be switched off.", "Pickup இரவு 11:00 முதல் காலை 6:00 வரை (இந்திய நேரம்) இருந்தால், ஒவ்வொரு வாகனத்திற்கும் நிலையான தொகை தானாகச் சேரும் — அனைத்துச் சேவை, பிராண்டுகளிலும்."),
    how: t("One amount is what the customer pays, the other what the partner gets. 0 means none.", "ஒன்று வாடிக்கையாளர் செலுத்துவது, மற்றொன்று பார்ட்னர் பெறுவது. 0 என்றால் இல்லை."),
    allowed: "₹0 – ₹1,00,000",
    affects: t("New quotes and bookings.", "புதிய கட்டண மதிப்பீடுகள், புக்கிங்குகள்."),
    caution: t("Existing bookings keep the fare they were booked at.", "ஏற்கனவே உள்ள புக்கிங்குகளின் கட்டணம் மாறாது."),
  },
  selfie: {
    title: t("Driver verification", "டிரைவர் சரிபார்ப்பு"),
    what: t("The live selfie a driver takes to go On Duty for Local and Rental orders. Camera only; gallery photos are refused.", "Local, Rental ஆர்டர்களுக்கு On Duty செல்ல டிரைவர் எடுக்கும் நேரடி செல்ஃபி. கேமரா மட்டும்; கேலரி படம் ஏற்கப்படாது."),
    how: t("Every duty: one selfie covers one ride. A new one is asked only between trips; an order the driver already has is never stopped. A driver on both services is asked by the stricter one.", "ஒவ்வொரு டூட்டிக்கும்: ஒரு செல்ஃபி ஒரு ride-க்கு. புதிய செல்ஃபி பயணங்களுக்கு இடையே மட்டுமே கேட்கப்படும்; கையில் உள்ள ஆர்டர் நிறுத்தப்படாது. இரு சேவையிலும் உள்ளவருக்குக் கடுமையான விதி."),
    usual: t("On, once a day for both services", "ஆன், இரு சேவைக்கும் நாளுக்கு ஒருமுறை"),
    affects: t("Each service has its own switch: every duty or once a day. The top switch turns the selfie off for Local Pickup & Drop and Hourly Rental together.", "ஒவ்வொரு சேவைக்கும் தனி ஸ்விட்ச்: ஒவ்வொரு டூட்டி அல்லது நாளுக்கு ஒருமுறை. மேலே உள்ள ஸ்விட்ச் Local Pickup & Drop, Hourly Rental இரண்டிற்கும் செல்ஃபியை நிறுத்தும்."),
    caution: t("Off: drivers go On Duty without any selfie.", "ஆஃப் செய்தால் செல்ஃபி இல்லாமலே On Duty."),
  },
  ratingPopup: {
    title: t("Rating popup after a trip", "பயணத்திற்குப் பின் மதிப்பீடு popup"),
    what: t("People Taxi asks the customer for a star rating in a popup after the trip is completed.", "பயணம் முடிந்ததும் People Taxi வாடிக்கையாளரிடம் popup-ல் நட்சத்திர மதிப்பீடு கேட்கும்."),
    how: t("“Later” closes it; it can come again after 30 minutes or more when the customer comes back. The count is kept on the customer's own phone or browser.", "‘Later’ அழுத்தினால் மூடும்; 30 நிமிடத்திற்குப் பிறகு வாடிக்கையாளர் திரும்பினால் மீண்டும் வரலாம். எண்ணிக்கை அவரது போன்/பிரவுசரில் இருக்கும்."),
    usual: t("On, 3 times within 24 hours", "ஆன், 24 மணிக்குள் 3 முறை"),
    affects: t("People Taxi customers.", "People Taxi வாடிக்கையாளர்கள்."),
    caution: t("Off: no popup; the customer can still rate from the trip page.", "ஆஃப் எனில் popup இல்லை; பயணப் பக்கத்திலிருந்து மதிப்பிடலாம்."),
  },
  ratingPenalty: {
    title: t("Rating penalty", "ரேட்டிங் அபராதம்"),
    what: t("A fixed amount cut when a customer gives a completed trip 1, 2 or 3 stars. Each service has its own switch.", "முடிந்த பயணத்துக்கு வாடிக்கையாளர் 1, 2 அல்லது 3 நட்சத்திரம் கொடுத்தால் கழியும் நிலையான தொகை. ஒவ்வொரு சேவைக்கும் தனி ஸ்விட்ச்."),
    how: t("Office confirms: nothing is cut until you press Confirm. Auto cut: cut from the wallet as soon as the customer rates. ₹0 means no penalty.", "Office confirms: நீங்கள் Confirm அழுத்தும் வரை எதுவும் கழியாது. Auto cut: மதிப்பீடு வந்தவுடன் வாலட்டில் கழியும். ₹0 என்றால் அபராதம் இல்லை."),
    usual: t("Every service off", "எல்லா சேவையும் ஆஃப்"),
    affects: t("Nesam drivers. For a Fleet Driver the amount comes from the Nesam partner wallet.", "Nesam drivers. Fleet Driver என்றால் Nesam partner வாலட்டில் கழியும்."),
    caution: t("A cut amount cannot be undone from here. Ratings given before a service was switched on are not charged.", "கழித்த தொகையை இங்கிருந்து திரும்பப் பெற முடியாது. ஸ்விட்ச் ஆன் செய்வதற்கு முன் வந்த மதிப்பீடுகளுக்கு அபராதம் இல்லை."),
  },
  deposit: {
    title: t("Deposit policy", "டெபாசிட் விதி"),
    what: t("The refundable deposit Nesam partners and Nesam drivers hold with NESAM, kept apart from the working wallet and refunded at full and final settlement.", "Nesam partners, Nesam drivers NESAM-இடம் வைக்கும் திரும்பப் பெறக்கூடிய டெபாசிட்; வேலை வாலட்டிலிருந்து தனியானது; Full & Final-ல் திருப்பித் தரப்படும்."),
    how: t("Partners and drivers have their own amount. Turn an option on to set it. While Nesam Driver recharge is off, drivers cannot recharge.", "Partner, driver-க்குத் தனித்தனித் தொகை. அமைக்க விருப்பத்தை ஆன் செய்யவும். Driver recharge ஆஃப் எனில் ரீசார்ஜ் முடியாது."),
    affects: t("The Nesam Partner and Nesam Driver apps show it with the amount still to pay.", "Nesam Partner, Nesam Driver செயலிகள் மீதத் தொகையுடன் காட்டும்."),
    caution: t("Changing an amount updates what is still to pay; deposits already received are not touched.", "தொகையை மாற்றினால் மீத நிலுவை மாறும்; ஏற்கனவே பெற்ற டெபாசிட் மாறாது."),
  },
  services: {
    title: t("Service switches", "சேவை ஸ்விட்சுகள்"),
    what: t("One switch per service, for customers on all three sites and for the office.", "ஒவ்வொரு சேவைக்கும் ஒரு ஸ்விட்ச் — மூன்று தளங்களுக்கும் அலுவலகத்திற்கும்."),
    how: t("When a service is off it shows as “Currently unavailable” in every app and cannot be booked.", "ஆஃப் செய்த சேவை எல்லாச் செயலியிலும் “Currently unavailable” எனக் காட்டும்; புக் செய்ய முடியாது."),
    caution: t("Bookings already made are not affected.", "ஏற்கனவே செய்த புக்கிங்குகள் பாதிக்கப்படாது."),
  },
  paymentOptions: {
    title: t("Payment options", "கட்டணத் தேர்வுகள்"),
    what: t("The choices customers see when they book, on all three websites and in the app.", "புக் செய்யும்போது மூன்று தளங்களிலும் செயலியிலும் வாடிக்கையாளர் காணும் தேர்வுகள்."),
    how: t("Show or hide each one, run it between dates, and limit it to some pickup districts. The booking server checks the same rules again, so a hidden option cannot be booked.", "ஒவ்வொன்றையும் காட்ட/மறைக்க, தேதி வரம்பு, pickup மாவட்ட வரம்பு. சர்வரும் சரிபார்ப்பதால் மறைத்த தேர்வைப் புக் செய்ய முடியாது."),
    allowed: t("Part payment 1 to 99 percent", "பகுதிக் கட்டணம் 1 – 99 சதவீதம்"),
    example: t("A district is decided by the trip's pickup place, so the towns inside it count too (Erode covers Gobichettipalayam).", "மாவட்டம் pickup இடத்தால் தீர்மானிக்கப்படும்; அதனுள் உள்ள ஊர்களும் சேரும் (ஈரோடு என்றால் கோபிசெட்டிபாளையமும்)."),
    affects: t("Customers.", "வாடிக்கையாளர்கள்."),
    caution: t("Online options stay hidden from customers until Razorpay is ready.", "Razorpay தயாராகும் வரை ஆன்லைன் தேர்வுகள் மறைந்திருக்கும்."),
  },
  company: {
    title: t("Company Information", "நிறுவனத் தகவல்"),
    what: t("The company name, GST number, contacts and address.", "நிறுவனப் பெயர், GST எண், தொடர்பு, முகவரி."),
    why: t("Invoices cannot be issued without a company name, a valid GSTIN and the registered address.", "நிறுவனப் பெயர், செல்லுபடி GSTIN, பதிவு முகவரி இல்லாமல் இன்வாய்ஸ் வழங்க முடியாது."),
    affects: t("Invoices.", "இன்வாய்ஸ்கள்."),
  },
  payment: {
    title: t("Payment settings", "கட்டண அமைப்புகள்"),
    what: t("The UPI ID used for manual payments.", "கைமுறைக் கட்டணங்களுக்கான UPI ID."),
    caution: t("Payment gateway API secrets must never be stored in Firestore. Configure keys via environment variables on your server or Cloud Functions only.", "Payment gateway API ரகசியங்களை Firestore-ல் சேமிக்கவே கூடாது. சர்வர் அல்லது Cloud Functions-ன் environment variables-ல் மட்டும் அமைக்கவும்."),
  },
  channels: {
    title: t("Notification Channels", "அறிவிப்பு வழிகள்"),
    what: t("These switches control NESAM server delivery.", "NESAM சர்வர் அனுப்புதலை இந்த ஸ்விட்சுகள் கட்டுப்படுத்தும்."),
    caution: t("A channel must also have a configured provider. Firebase sign-in OTP is managed separately.", "ஒவ்வொரு வழிக்கும் provider அமைத்திருக்க வேண்டும். Firebase sign-in OTP தனியாக நிர்வகிக்கப்படுகிறது."),
  },
  general: {
    title: t("General Settings", "பொது அமைப்புகள்"),
    what: t("Fixed for the NESAM platform; shown for reference.", "NESAM தளத்திற்கு நிலையானவை; தகவலுக்காக."),
    how: t("GST on fares is set in Fare Settings; invoice tax rules are under Invoices → Tax automation.", "கட்டண GST Fare Settings-ல்; இன்வாய்ஸ் வரி விதிகள் Invoices → Tax automation-ல்."),
  },
  earnings: {
    title: t("Driver earnings figures", "டிரைவர் வருமானக் கணக்குகள்"),
    how: t("Figures come from the partner ledger kept by the server. “Available” is what can be withdrawn: earnings and approved tolls on trips whose payment is verified, minus cash fares the driver collected and payout requests.", "சர்வர் வைத்திருக்கும் ledger-லிருந்து. “Available” என்பது எடுக்கக்கூடியது: பணம் சரிபார்த்த பயணங்களின் வருமானமும் அங்கீகரித்த toll-ம், கழித்தல் டிரைவர் பெற்ற ரொக்கமும் payout கோரிக்கைகளும்."),
    caution: t("It can be negative when cash collected exceeds earnings.", "பெற்ற ரொக்கம் வருமானத்தை விட அதிகமானால் எதிர்மறையாகலாம்."),
  },
  partnerFinance: {
    title: t("Nesam Partner figures", "Nesam Partner கணக்குகள்"),
    how: t("Nesam partners earn the payout agreed for each trip, fixed when the trip is finalised, plus approved tolls. Commission is the platform's share of the pre-GST fare on credited trips in the period.", "ஒவ்வொரு பயணத்திற்கும் ஒப்புக்கொண்ட payout (பயணம் இறுதியாகும்போது உறுதி) + அங்கீகரித்த toll. Commission என்பது அக்காலத்தில் வரவு வைத்த பயணங்களின் GST-க்கு முந்தைய கட்டணத்தில் தளத்தின் பங்கு."),
    caution: t("Cash fares collected by the partner's drivers are debited from the balance, which can therefore go negative.", "பார்ட்னரின் டிரைவர்கள் பெற்ற ரொக்கம் இருப்பிலிருந்து கழிக்கப்படும்; அதனால் எதிர்மறையாகலாம்."),
  },
} satisfies Record<string, HelpText>;

/** The fare table (billing rules: functions/src/domain/tariff.ts). */
const FARE_BLANK = t("A blank box uses the shared price, when there is one.", "காலியான பெட்டி பொதுவான விலையைப் பயன்படுத்தும் (இருந்தால்).");
const FARE_PARTNER = t("Partner payouts.", "பார்ட்னர் payout-கள்.");
const FARE_CUSTOMER = t("Customers.", "வாடிக்கையாளர்கள்.");
const PER_DAY = t("On Round Trip and Multicity it is counted for each day.", "Round Trip, Multicity-ல் ஒவ்வொரு நாளுக்கும் கணக்கிடப்படும்.");
const WAIT_NOTE = t("Free waiting time and rounding are set in the rules for extra charges.", "இலவசக் காத்திருப்பு நேரமும் rounding-ம் extra charges விதிகளில்.");

const FARE_ROWS: Record<string, { what: string; how?: string; example?: string; affects: string }> = {
  "price per km": { what: t("What the customer pays for each billed km.", "கணக்கிடும் ஒவ்வொரு கி.மீ-க்கும் வாடிக்கையாளர் செலுத்துவது."), affects: FARE_CUSTOMER },
  "driver allowance": { what: t("Driver allowance added to the customer's fare.", "வாடிக்கையாளர் கட்டணத்தில் சேரும் டிரைவர் அலவன்ஸ்."), how: PER_DAY, affects: FARE_CUSTOMER },
  "minimum km charged": { what: t("A One Way trip shorter than this is still billed for this many km.", "இதை விடக் குறைவான One Way பயணத்திற்கும் இத்தனை கி.மீ கணக்கிடப்படும்."), example: t("With 130, a 90 km trip is billed as 130 km.", "130 என்றால், 90 கி.மீ பயணத்திற்கும் 130 கி.மீ."), affects: FARE_CUSTOMER },
  "cng minimum km charged": { what: t("A CNG One Way trip shorter than this is still billed for this many km. Left blank, it is the same as Diesel / Petrol.", "இதை விடக் குறைவான CNG One Way பயணத்திற்கும் இத்தனை கி.மீ கணக்கிடப்படும். காலியாக விட்டால் Diesel / Petrol அளவுதான்."), example: t("With 130, a 90 km trip is billed as 130 km.", "130 என்றால், 90 கி.மீ பயணத்திற்கும் 130 கி.மீ."), affects: FARE_CUSTOMER },
  "minimum km per day": { what: t("The least km billed for each day of the trip.", "பயணத்தின் ஒவ்வொரு நாளுக்கும் குறைந்தபட்சக் கி.மீ."), how: t("Billed km is the larger of the km run and this number × days.", "ஓடிய கி.மீ அல்லது இந்த எண் × நாட்கள் — எது அதிகமோ அது."), example: t("With 250 a day, a 2-day trip of 400 km is billed as 500 km.", "நாளுக்கு 250 என்றால், 2 நாள் 400 கி.மீ பயணத்திற்கு 500 கி.மீ."), affects: FARE_CUSTOMER },
  "extra km price": { what: t("The rate for each km beyond the billed km.", "கணக்கிட்ட கி.மீ-ஐத் தாண்டும் ஒவ்வொரு கி.மீ-க்கும் விலை."), affects: FARE_CUSTOMER },
  "base fare": { what: t("The fixed starting fare of an airport transfer.", "விமான நிலையப் பயணத்தின் நிலையான தொடக்கக் கட்டணம்."), affects: FARE_CUSTOMER },
  "km included in base fare": { what: t("How many km the base fare covers.", "base fare-ல் அடங்கும் கி.மீ."), affects: FARE_CUSTOMER },
  "roof carrier charge": { what: t("Roof carrier amount for each trip. The customer pays it only when they tick roof carrier.", "ஒரு பயணத்திற்கான roof carrier தொகை. வாடிக்கையாளர் தேர்ந்தெடுத்தால் மட்டுமே."), affects: t("Trips with a roof carrier.", "Roof carrier உள்ள பயணங்கள்.") },
  "pet travel charge": { what: t("Pet travel amount for each trip. The customer pays it only when they tick pet travel.", "ஒரு பயணத்திற்கான செல்லப்பிராணித் தொகை. தேர்ந்தெடுத்தால் மட்டுமே."), affects: t("Trips with a pet.", "செல்லப்பிராணி உள்ள பயணங்கள்.") },
  "partner pay per km": { what: t("What the partner earns for each billed km.", "கணக்கிடும் ஒவ்வொரு கி.மீ-க்கும் பார்ட்னர் பெறுவது."), affects: FARE_PARTNER },
  "partner driver allowance": { what: t("The driver allowance that goes into the partner payout.", "பார்ட்னர் payout-ல் சேரும் டிரைவர் அலவன்ஸ்."), how: PER_DAY, affects: FARE_PARTNER },
  "partner base payout": { what: t("The fixed starting payout of an airport transfer.", "விமான நிலையப் பயணத்தின் நிலையான தொடக்க payout."), affects: FARE_PARTNER },
  "partner pay per extra km": { what: t("What the partner earns for each km beyond the included km.", "அடங்கிய கி.மீ-ஐத் தாண்டும் கி.மீ-க்குப் பார்ட்னர் பெறுவது."), affects: FARE_PARTNER },
  "waiting · customer pays": { what: t("What the customer pays for each hour of chargeable waiting.", "கட்டணக் காத்திருப்பின் ஒவ்வொரு மணிக்கும் வாடிக்கையாளர் செலுத்துவது."), how: WAIT_NOTE, affects: FARE_CUSTOMER },
  "waiting · partner gets": { what: t("What the partner gets for each hour of chargeable waiting.", "கட்டணக் காத்திருப்பின் ஒவ்வொரு மணிக்கும் பார்ட்னர் பெறுவது."), how: WAIT_NOTE, affects: FARE_PARTNER },
  "hill station · customer pays": { what: t("Hill station amount the customer pays for each trip.", "ஒரு பயணத்திற்கு வாடிக்கையாளர் செலுத்தும் மலைப்பகுதித் தொகை."), affects: FARE_CUSTOMER },
  "hill station · partner gets": { what: t("Hill station amount the partner gets for each trip.", "ஒரு பயணத்திற்குப் பார்ட்னர் பெறும் மலைப்பகுதித் தொகை."), affects: FARE_PARTNER },
};
const FARE_CNG = t("This is the CNG price, used instead of the standard one for a CNG booking.", "இது CNG விலை; CNG புக்கிங்கில் வழக்கமான விலைக்குப் பதிலாகப் பயன்படும்.");

/** The ⓘ of one row of the fare table, or undefined for a row with nothing verified to say. */
export function fareHelp(label: string, service: string): HelpText | undefined {
  const cng = /^CNG /.test(label);
  // The roof carrier and pet rows carry the same name under Customer pays and Partner gets.
  const row = FARE_ROWS[label.replace(/^CNG /, "").toLowerCase()];
  if (!row) return undefined;
  const perDay = service === "Round Trip" || service === "Multicity";
  return { title: label, what: row.what, how: cng ? FARE_CNG : perDay || row.how !== PER_DAY ? row.how : undefined, example: row.example, affects: row.affects, caution: FARE_BLANK };
}

/** Local Duties figures (what pages/LocalDuties.tsx adds up). */
export const LOCAL_DUTY_HELP = {
  onDuty: { title: t("On duty now", "இப்போது டூட்டியில்"), what: t("Local duties that are running and not on a break.", "ஓடிக்கொண்டிருக்கும், இடைவேளையில் இல்லாத Local டூட்டிகள்."), how: t("A duty on a break is counted in the second figure, not here.", "இடைவேளையில் உள்ள டூட்டி இங்கே அல்ல, இரண்டாவது எண்ணில் சேரும்.") },
  planned: { title: t("Planned", "திட்டமிட்டவை"), what: t("Duties that are scheduled and waiting to start.", "திட்டமிடப்பட்டு தொடங்கக் காத்திருக்கும் டூட்டிகள்.") },
  orders: { title: t("Orders completed", "முடிந்த ஆர்டர்கள்"), what: t("Orders completed on running duties and on closed duties.", "ஓடும் டூட்டிகள், முடிந்த டூட்டிகளில் முடித்த ஆர்டர்கள்.") },
  cash: { title: t("Cash with drivers", "டிரைவர்களிடம் உள்ள ரொக்கம்"), what: t("Cash the drivers of running duties are holding, to be settled.", "ஓடும் டூட்டிகளின் டிரைவர்கள் கையில் வைத்திருக்கும், செட்டில் செய்ய வேண்டிய ரொக்கம்.") },
} satisfies Record<string, HelpText>;

/**
 * People & Fleet controls (checked against domain/partners.ts approvalOf / accountOf / isHold, components/partners/QuickSwap.tsx and
 * PartnerRegistry.tsx, pages/Verification.tsx, pages/PartnerLinks.tsx, domain/customerDirectory.ts inSegment and pages/BusinessAccounts.tsx).
 */
export const PEOPLE_FLEET_HELP = {
  stages: {
    title: t("Approval stages", "ஒப்புதல் நிலைகள்"),
    what: t("Where each record stands in registration: waiting for NESAM's decision (Unapproved), changes asked from the partner, Approved, Rejected, or not finished yet (Incomplete). Suspended shows records whose account is on hold.", "பதிவில் ஒவ்வொரு பதிவும் எந்த நிலையில் உள்ளது: NESAM முடிவுக்குக் காத்திருப்பு (Unapproved), பார்ட்னரிடம் மாற்றம் கேட்கப்பட்டது, Approved, Rejected, அல்லது இன்னும் முடியவில்லை (Incomplete). Suspended என்பது கணக்கு நிறுத்தத்தில் உள்ள பதிவுகளைக் காட்டும்."),
    caution: t("Approving a record does not clear a suspension, dispute hold or Full & Final closure.", "ஒப்புதல் அளிப்பது இடைநீக்கம், dispute hold அல்லது Full & Final முடிவை நீக்காது."),
  },
  account: {
    title: t("Account status", "கணக்கு நிலை"),
    what: t("The working state of the ID, separate from its approval: Active, Suspended, Reactivation pending, Inactive, Dispute hold, Permanent block or Closed.", "ஒப்புதலிலிருந்து தனியான, ID-யின் செயல்பாட்டு நிலை: Active, Suspended, Reactivation pending, Inactive, Dispute hold, Permanent block அல்லது Closed."),
    how: t("Anything other than Active is an account hold on new duties.", "Active தவிர மற்றவை புதிய டூட்டிகளுக்கான கணக்கு நிறுத்தம்."),
    caution: t("Final duty eligibility checks still apply.", "இறுதி டூட்டி தகுதிச் சோதனைகள் தொடர்ந்து பொருந்தும்."),
  },
  swap: {
    title: t("Swap", "மாற்றம்"),
    what: t("Moves the record straight to another approved, active Nesam partner. No OTP is sent.", "பதிவை அங்கீகரிக்கப்பட்ட, செயலில் உள்ள வேறொரு Nesam partner-க்கு நேரடியாக மாற்றும். OTP அனுப்பப்படாது."),
    how: t("The permanent ID, earlier trips and payouts stay as they were, and the swap is recorded in the status history with your name.", "நிரந்தர ID, முந்தைய பயணங்கள், payout அப்படியே இருக்கும்; மாற்றம் உங்கள் பெயருடன் நிலை வரலாற்றில் பதிவாகும்."),
    caution: t("Booked or running duties block the swap: finish or reassign them first.", "புக் செய்த அல்லது ஓடும் டூட்டிகள் இருந்தால் மாற்ற முடியாது: முதலில் முடிக்கவும் அல்லது மறுஒதுக்கவும்."),
  },
  approvals: {
    title: t("Account approvals", "கணக்கு ஒப்புதல்கள்"),
    what: t("New applications and document renewals waiting for the office.", "அலுவலகத்திற்காகக் காத்திருக்கும் புதிய விண்ணப்பங்களும் ஆவணப் புதுப்பிப்புகளும்."),
    how: t("Open Review, check each uploaded document, then approve, request changes or reject. Approve is available only when every required document is on file and each uploaded one has been approved by you.", "Review திறந்து, பதிவேற்றிய ஒவ்வொரு ஆவணத்தையும் பார்த்து, ஒப்புதல், மாற்றம் கோரல் அல்லது நிராகரிப்பைச் செய்யவும். தேவையான எல்லா ஆவணங்களும் இருந்து, பதிவேற்றியவை ஒவ்வொன்றையும் நீங்கள் ஒப்புக்கொண்டால் மட்டுமே Approve கிடைக்கும்."),
    caution: t("“Papers running out” lists documents that end within 30 days or have already expired.", "“Papers running out” என்பது 30 நாட்களுக்குள் முடியும் அல்லது ஏற்கனவே காலாவதியான ஆவணங்களைக் காட்டும்."),
  },
  requestStatus: {
    title: t("Request status", "கோரிக்கை நிலை"),
    what: t("Awaiting OTP: the code has been asked for and is not confirmed yet. Office review: waiting for the office to approve, decline or cancel.", "Awaiting OTP: குறியீடு கேட்கப்பட்டு இன்னும் உறுதிசெய்யப்படவில்லை. Office review: அலுவலகம் ஒப்புதல், நிராகரிப்பு அல்லது ரத்து செய்யக் காத்திருக்கிறது."),
  },
  override: {
    title: t("Approve as an override", "Override ஆக ஒப்புதல்"),
    what: t("Approves the request although the usual check is not met: the code is not confirmed, or the record is on hold.", "வழக்கமான சோதனை பூர்த்தியாகாவிட்டாலும் கோரிக்கையை ஒப்புக்கொள்ளும்: குறியீடு உறுதியாகவில்லை அல்லது பதிவு நிறுத்தத்தில் உள்ளது."),
    how: t("Needs a reason of at least 5 characters and your confirmation.", "குறைந்தது 5 எழுத்துகளில் காரணமும் உங்கள் உறுதிப்படுத்தலும் தேவை."),
    caution: t("An override never moves a car or driver that has an open duty.", "திறந்த டூட்டி உள்ள கார் அல்லது டிரைவரை override ஒருபோதும் மாற்றாது."),
  },
  groups: {
    title: t("Customer groups", "வாடிக்கையாளர் குழுக்கள்"),
    what: t("New: no completed trips. Returning: one or two. Regular: three or more; Regular / VIP also includes customers marked VIP.", "New: முடிந்த பயணம் இல்லை. Returning: ஒன்று அல்லது இரண்டு. Regular: மூன்று அல்லது அதிகம்; Regular / VIP-ல் VIP எனக் குறித்தவர்களும் அடங்குவர்."),
    how: t("Corporate shows customers marked corporate, Credit Due those with an amount outstanding, Blocked those whose status is blocked. One customer can be in several groups.", "Corporate: நிறுவனம் எனக் குறித்தவர்கள்; Credit Due: நிலுவைத் தொகை உள்ளவர்கள்; Blocked: தடை செய்யப்பட்டவர்கள். ஒரு வாடிக்கையாளர் பல குழுக்களில் இருக்கலாம்."),
  },
  terms: {
    title: t("Payment terms", "கட்டண விதிமுறைகள்"),
    what: t("Prepaid: money must be verified before a company-paid booking. Credit: bookings can run against the account's credit limit.", "Prepaid: நிறுவனம் செலுத்தும் புக்கிங்குக்கு முன் பணம் சரிபார்க்கப்பட வேண்டும். Credit: கணக்கின் கடன் வரம்புக்குள் புக்கிங் செய்யலாம்."),
    how: t("Company-paid bookings reserve available credit on the server.", "நிறுவனம் செலுத்தும் புக்கிங்குகள் சர்வரில் கிடைக்கும் கடனை ஒதுக்கி வைக்கும்."),
  },
} satisfies Record<string, HelpText>;

/** Page-level ⓘ in the top bar: what the open page is for. Keys are the page ids of App.tsx. */
const page = (title: string, titleTa: string, what: string, extra: Partial<HelpText> = {}): HelpText => ({ title: t(title, titleTa), what, ...extra });
export const PAGE_HELP: Record<string, HelpText> = {
  dashboard: page("Dashboard", "டாஷ்போர்டு", t("The office desk: booking stages, today's and tomorrow's pickups, assignment priority and revenue.", "அலுவலக மேசை: புக்கிங் நிலைகள், இன்று-நாளை pickup, ஒதுக்கீடு முன்னுரிமை, வருவாய்."), { how: t("Command Desk and Dispatch Desk are switched in the top bar. Cards and links open Bookings, Trips and Reports.", "Command Desk, Dispatch Desk மேலே மாற்றலாம். அட்டைகள் Bookings, Trips, Reports-ஐத் திறக்கும்.") }),
  bookings: page("Bookings", "புக்கிங்குகள்", t("Every booking by its stage, from New to Completed or Cancelled.", "புதியது முதல் முடிந்தது/ரத்து வரை நிலைவாரியாக அனைத்துப் புக்கிங்குகளும்."), { how: t("Filter by trip type, pickup date and customer group; open a booking for its details.", "பயண வகை, pickup தேதி, வாடிக்கையாளர் குழுவால் வடிகட்டலாம்; விவரத்திற்குப் புக்கிங்கைத் திறக்கவும்.") }),
  "booking-detail": page("Booking details", "புக்கிங் விவரம்", t("One booking in full: route, customer, fare, partner, driver and history.", "ஒரு புக்கிங்கின் முழு விவரம்: வழி, வாடிக்கையாளர், கட்டணம், பார்ட்னர், டிரைவர், வரலாறு."), { caution: t("The actions shown depend on the booking's stage and your access.", "காட்டப்படும் செயல்கள் புக்கிங் நிலை, உங்கள் அனுமதியைப் பொறுத்தவை.") }),
  "quick-fare": page("Quick Fare", "விரைவுக் கட்டணம்", t("Check a fare for a caller, save an enquiry or make the booking.", "அழைப்பவருக்குக் கட்டணம் பார்க்க, விசாரணை சேமிக்க அல்லது புக் செய்ய.")),
  trips: page("Trips", "பயணங்கள்", t("Duties by assignment: Assigned, Unassigned, On trip, Completed, Cancelled and Deadline missed.", "ஒதுக்கீட்டு நிலைவாரியாக டூட்டிகள்: ஒதுக்கப்பட்டது, ஒதுக்காதது, பயணத்தில், முடிந்தது, ரத்து, கெடு தவறியது.")),
  "local-duties": page("Local Duties", "Local டூட்டிகள்", t("Fleet partners plan duties from the Nesam partner app; the driver does the photo check and starts the duty from Drive.", "Fleet partners Nesam partner செயலியில் டூட்டி திட்டமிடுவர்; டிரைவர் படச் சோதனை செய்து Drive-ல் தொடங்குவார்."), { how: t("Orders taken on a duty open in Bookings.", "டூட்டியில் எடுத்த ஆர்டர்கள் Bookings-ல் திறக்கும்.") }),
  marketplace: page("Open Marketplace", "திறந்த சந்தை", t("Duties posted for partners to claim or bid on. Verified bookings can be posted here.", "பார்ட்னர்கள் எடுக்க/ஏலம் கேட்க வெளியிட்ட டூட்டிகள். சரிபார்த்த புக்கிங்கை இங்கே வெளியிடலாம்.")),
  "vendor-bids": page("Nesam Partner Bids", "Nesam Partner ஏலங்கள்", t("Bids from Nesam partners: waiting for review, awarded, rejected or withdrawn.", "Nesam partners-ன் ஏலங்கள்: ஆய்வில், வழங்கியது, நிராகரித்தது, திரும்பப் பெற்றது.")),
  "partner-requests": page("Partner Requests", "பார்ட்னர் கோரிக்கைகள்", t("Duty cancellations, bank changes and document renewals sent from the Driver and Partner apps.", "Driver, Partner செயலிகளிலிருந்து டூட்டி ரத்து, வங்கி மாற்றம், ஆவணப் புதுப்பிப்புக் கோரிக்கைகள்."), { caution: t("A duty stays with the partner until you approve its cancellation. The charge shown is the one quoted when the request was submitted; you can apply or waive it.", "ரத்தை நீங்கள் அங்கீகரிக்கும் வரை டூட்டி பார்ட்னரிடமே. காட்டும் கட்டணம் கோரும்போது சொன்னது; விதிக்கலாம் அல்லது தள்ளுபடி செய்யலாம்.") }),
  support: page("Support", "உதவி", t("AI chat leads from People Taxi, One Way Car Rentals and NESAM Cabs, plus customer and partner help requests.", "People Taxi, One Way Car Rentals, NESAM Cabs AI chat விசாரணைகளும் உதவிக் கோரிக்கைகளும்.")),
  customers: page("Customers", "வாடிக்கையாளர்கள்", t("Customer accounts and their groups: new, returning, VIP, corporate, credit due and blocked.", "வாடிக்கையாளர் கணக்குகளும் குழுக்களும்: புதியவர், திரும்புபவர், VIP, நிறுவனம், நிலுவை, தடை."), { caution: t("Viewing a customer's number needs a reason and is recorded.", "வாடிக்கையாளர் எண்ணைப் பார்க்கக் காரணம் அவசியம்; பதிவாகும்.") }),
  business: page("Business accounts", "நிறுவனக் கணக்குகள்", t("Company accounts, kept separate from the passenger's contact.", "பயணியின் தொடர்பிலிருந்து தனியாக வைக்கப்படும் நிறுவனக் கணக்குகள்.")),
  drivers: page("Nesam Drivers", "Nesam Drivers", t("Drivers with their own vehicle, by approval status. Add a driver, open the KYC review desk, activity and ratings.", "சொந்த வாகன டிரைவர்கள், ஒப்புதல் நிலைவாரியாக. சேர்க்க, KYC ஆய்வு, செயல்பாடு, மதிப்பீடுகள்.")),
  vendors: page("Nesam Partners", "Nesam Partners", t("Fleet partners by approval status, with applications and invites.", "Fleet partners ஒப்புதல் நிலைவாரியாக; விண்ணப்பங்கள், அழைப்புகள்.")),
  "vendor-drivers": page("Fleet Drivers", "Fleet Drivers", t("Drivers working for Nesam partners. Set duty types, swap or add a driver here.", "Nesam partners-க்காக வேலை செய்யும் டிரைவர்கள். டூட்டி வகை, மாற்றம், சேர்த்தல் இங்கே.")),
  vehicles: page("Fleet", "வாகனங்கள் & ஓட்டுநர்கள்", t("Vehicles, Nesam Drivers and Fleet Drivers in one place. Add, swap, review and edit them here.", "வாகனங்கள், Nesam Drivers, Fleet Drivers ஒரே இடத்தில். சேர்க்க, மாற்ற, சரிபார்க்க, திருத்த.")),
  verification: page("Verification", "சரிபார்ப்பு", t("Applications and documents waiting for the office to check.", "அலுவலகச் சரிபார்ப்புக்குக் காத்திருக்கும் விண்ணப்பங்கள், ஆவணங்கள்.")),
  "partner-links": page("Partner Links", "பார்ட்னர் இணைப்புகள்", t("Drivers joining a fleet, and vehicles changing hands.", "Fleet-ல் சேரும் டிரைவர்கள், கை மாறும் வாகனங்கள்."), { how: t("A driver confirms with a code sent to their own phone; a vehicle is confirmed by the driver of its last trip. Anything that cannot finish automatically waits here.", "டிரைவர் தன் போனுக்கு வரும் குறியீட்டால் உறுதி செய்வார்; வாகனத்தைக் கடைசிப் பயண டிரைவர் உறுதி செய்வார். தானாக முடியாதவை இங்கே காத்திருக்கும்.") }),
  payments: page("Payments", "கட்டணங்கள்", t("Verified customer payments for completed trips.", "முடிந்த பயணங்களுக்கான சரிபார்த்த வாடிக்கையாளர் பணம்."), { how: t("Customers pay online (Razorpay), by UPI to the company, or cash to the driver. Record a payment from Awaiting Verification.", "ஆன்லைன் (Razorpay), நிறுவன UPI அல்லது டிரைவரிடம் ரொக்கம். ‘Awaiting Verification’-ல் பதிவு செய்யவும்.") }),
  invoices: page("Invoices", "இன்வாய்ஸ்கள்", t("GST bills are issued automatically when a trip completes, and receipts when a payment is recorded, once the company details and Tax automation are approved.", "நிறுவன விவரமும் Tax automation-ம் அங்கீகரித்த பிறகு, பயணம் முடிந்ததும் GST பில், பணம் பதிந்ததும் ரசீது தானாக வழங்கப்படும்."), { how: t("Anything that cannot be confirmed is listed under Needs attention.", "உறுதிப்படுத்த முடியாதவை Needs attention-ல்.") }),
  accounts: page("Accounts", "கணக்குகள்", t("Registers for collections, partner payouts, wallet and deposit, expenses, bank and cash, tax payments, statements and daily closing.", "வசூல், payout, வாலட்-டெபாசிட், செலவு, வங்கி-ரொக்கம், வரி, அறிக்கை, தினசரி முடிவு பதிவேடுகள்."), { caution: t("Customer receipts, partner payout working and tax deposits are separate registers, not a final profit calculation.", "ரசீது, payout கணக்கு, வரி டெபாசிட் தனிப் பதிவேடுகள்; இறுதி லாபக் கணக்கு அல்ல.") }),
  earnings: page("Driver Earnings", "டிரைவர் வருமானம்", t("What drivers earned, their payout requests and the monthly summary.", "டிரைவர் வருமானம், payout கோரிக்கைகள், மாதச் சுருக்கம்.")),
  "vendor-finance": page("Nesam Partner Finance", "Nesam Partner நிதி", t("Nesam partner earnings, payout requests and the monthly summary.", "Nesam partner வருமானம், payout கோரிக்கைகள், மாதச் சுருக்கம்.")),
  penalties: page("Penalties", "அபராதங்கள்", t("Penalty notices: pending, applied and reversed.", "அபராத அறிவிப்புகள்: நிலுவை, விதித்தது, திரும்பப் பெற்றது.")),
  "full-final": page("Full & Final", "Full & Final", t("Final settlement records and the bills waiting for review.", "இறுதிச் செட்டில்மென்ட் பதிவுகளும் ஆய்வுக்குக் காத்திருக்கும் பில்களும்.")),
  "security-deposit": page("Security Deposit", "பாதுகாப்பு டெபாசிட்", t("The deposit policy, and each partner's required, paid and due amounts.", "டெபாசிட் விதியும் ஒவ்வொரு பார்ட்னரின் தேவை, செலுத்தியது, நிலுவை."), { caution: t("The deposit is kept apart from the working wallet and refunded at full and final settlement.", "டெபாசிட் வேலை வாலட்டிலிருந்து தனி; Full & Final-ல் திரும்பும்.") }),
  reports: page("Reports & GST", "அறிக்கைகள் & GST", t("GST reports, GST payment history, income tax reports and business analytics.", "GST அறிக்கை, GST செலுத்திய வரலாறு, வருமான வரி அறிக்கை, வணிகப் பகுப்பாய்வு."), { caution: t("Filing and tax payment are done outside; uploaded receipts and acknowledgements record the outcome.", "தாக்கலும் வரி செலுத்துதலும் வெளியே; பதிவேற்றும் ரசீதுகள் முடிவைப் பதியும்.") }),
  pricing: page("Fare Settings", "கட்டண அமைப்புகள்", t("What customers pay and partners get, by brand, service and vehicle, with GST, platform fee, payment options, booking rules and penalties.", "பிராண்ட், சேவை, வாகன வாரியாக வாடிக்கையாளர் செலுத்துவதும் பார்ட்னர் பெறுவதும்; GST, platform fee, payment, விதிகள், அபராதம்."), { caution: t("A fare with a required box empty is not quoted to customers.", "அவசியப் பெட்டி காலியான கட்டணம் வாடிக்கையாளருக்குக் காட்டப்படாது.") }),
  offers: page("Offers & Coupons", "சலுகைகள் & கூப்பன்கள்", t("Discount coupons and their usage.", "தள்ளுபடிக் கூப்பன்களும் பயன்பாடும்."), { caution: t("Discounts are funded by NESAM; the partner payout stays unchanged. One coupon per booking.", "தள்ளுபடி NESAM ஏற்கும்; payout மாறாது. ஒரு புக்கிங்கிற்கு ஒரு கூப்பன்.") }),
  services: page("Services", "சேவைகள்", t("Switch each service on or off for customers and the office.", "ஒவ்வொரு சேவையையும் வாடிக்கையாளருக்கும் அலுவலகத்திற்கும் ஆன்/ஆஃப் செய்யவும்."), { caution: t("Bookings already made are not affected.", "ஏற்கனவே செய்த புக்கிங்குகள் பாதிக்கப்படாது.") }),
  packages: page("Tour Packages", "சுற்றுலாத் தொகுப்புகள்", t("Tour packages with itineraries, pricing, departures and vehicle options.", "பயணத் திட்டம், விலை, புறப்பாடு, வாகனத் தேர்வுடன் தொகுப்புகள்.")),
  locations: page("Locations", "இடங்கள்", t("Cities, airports, railway stations, bus stands and pickup points your services use.", "சேவைகள் பயன்படுத்தும் நகரம், விமான நிலையம், ரயில்/பேருந்து நிலையம், pickup இடங்கள்.")),
  notifications: page("Communication", "தகவல் தொடர்பு", t("Send messages and notices to customers and partners, and read the office inbox.", "வாடிக்கையாளர், பார்ட்னர்களுக்குச் செய்தி அனுப்பவும் அலுவலக inbox படிக்கவும்.")),
  reviews: page("Reviews", "விமர்சனங்கள்", t("Check customer reviews, flag abuse and publish official replies.", "வாடிக்கையாளர் விமர்சனங்களைப் பார்க்க, தவறானவற்றைக் குறிக்க, அதிகாரப்பூர்வப் பதில் வெளியிட.")),
  "driver-ratings": page("Driver Ratings", "டிரைவர் மதிப்பீடுகள்", t("Customers are asked to rate their driver when a trip ends.", "பயணம் முடிந்ததும் டிரைவரை மதிப்பிட வாடிக்கையாளர் கேட்கப்படுவார்."), { how: t("A rating of 2 stars or fewer must include a reason and is listed under Needs follow-up. Every driver's average counts all of their ratings.", "2 நட்சத்திரம் அல்லது குறைவுக்குக் காரணம் அவசியம்; Needs follow-up-ல் வரும். சராசரியில் எல்லா மதிப்பீடும் சேரும்.") }),
  legal: page("Terms & Privacy", "விதிமுறைகள் & தனியுரிமை", t("Role-specific documents. Users must accept the published version before they continue.", "பங்கு வாரியான ஆவணங்கள். தொடரும் முன் வெளியிட்ட பதிப்பை ஏற்க வேண்டும்."), { how: t("A new version asks them again. Each acceptance records the user, version, time and device.", "புதிய பதிப்பு மீண்டும் கேட்கும். பயனர், பதிப்பு, நேரம், சாதனம் பதிவாகும்.") }),
  b2b: page("B2B Integrations", "B2B இணைப்புகள்", t("Corporate clients and travel partners that book through NESAM.", "NESAM வழியாகப் புக் செய்யும் நிறுவனங்கள், பயணக் கூட்டாளர்கள்.")),
  "quotation-design": page("Quotation", "மேற்கோள் (Quotation)", t("Choose the look of the quotation made from Quick Fare, and how many days it stays valid.", "Quick Fare-ல் இருந்து உருவாகும் quotation எந்த வடிவில் இருக்க வேண்டும், எத்தனை நாள் செல்லும் என்பதைத் தேர்வு செய்ய."), { how: t("The next quotation uses the design you save. Preview shows a sample with made-up details.", "நீங்கள் சேமித்த வடிவில் அடுத்த quotation வரும். Preview, கற்பனை விவரங்களுடன் மாதிரியைக் காட்டும்.") }),
  "staff-letters": page("Staff Letters", "ஊழியர் கடிதங்கள்", t("Make offer letters, pay slips and other office papers. Each stays a draft until you approve it.", "Offer letter, pay slip போன்ற அலுவலக கடிதங்களை உருவாக்க. நீங்கள் approve செய்யும் வரை draft ஆகவே இருக்கும்."), { caution: t("Owner only.", "உரிமையாளர் மட்டும்.") }),
  staff: page("Staff & Access", "ஊழியர் & அனுமதி", t("Create Staff IDs, give roles and module access, and review sign-ins and number reveals.", "Staff ID உருவாக்க, பங்கு-அனுமதி தர, sign-in, எண் பார்வைகளைச் சரிபார்க்க."), { caution: t("Owner only.", "உரிமையாளர் மட்டும்.") }),
  security: page("Security & Audit", "பாதுகாப்பு & தணிக்கை", t("Security events reported by devices, and the audit log of important actions.", "சாதனங்கள் அறிவித்த பாதுகாப்பு நிகழ்வுகளும் முக்கியச் செயல்களின் தணிக்கைப் பதிவும்."), { caution: t("Reports from devices are signals for review, not proof. The server's own checks are recorded here.", "சாதன அறிக்கைகள் ஆய்வுக்கான சிக்னல்; ஆதாரம் அல்ல. சர்வர் சோதனைகள் இங்கே பதிவாகும்.") }),
  "partner-rules": page("Rules & Limits", "விதிகள் & வரம்புகள்", t("Driver and Nesam partner rules in one place. Change a number, then save.", "டிரைவர், Nesam partner விதிகள் ஒரே இடத்தில். எண்ணை மாற்றிச் சேமிக்கவும்."), { caution: t("A rule marked with an app name reaches partners once they use the new app version.", "செயலிப் பெயர் குறித்த விதி, புதிய பதிப்பைப் பயன்படுத்திய பிறகே பொருந்தும்.") }),
  settings: page("Settings", "அமைப்புகள்", t("Company details, payment and notification channels.", "நிறுவன விவரம், கட்டணம், அறிவிப்பு வழிகள்.")),
};
