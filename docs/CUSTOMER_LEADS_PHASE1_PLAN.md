# Customer Leads — Phase 1: Audit + Plan (ஒப்புதலுக்காக)

தேதி: 6 டிசம்பர் 2026. **எந்த code, rules, database, setting-உம் மாற்றப்படவில்லை.** இந்த file-உம் design mockup-உம் மட்டுமே புதிதாக உருவாக்கப்பட்டவை.
Design mockup: `Complete_Project/_customer_leads_designs/index.html`

இந்த audit code-ஐப் படித்துச் செய்தது. Live server, live database, Firebase Console, Vercel settings பார்க்கவில்லை.

---

## 1. முக்கியமான கண்டுபிடிப்புகள் (முதலில் இதைப் படிக்கவும்)

1. **Guest-க்கு fare காட்டப்படுவதில்லை.** 3 websites-லும் "Search Cabs" அழுத்தினால் sign in கேட்கிறது (Local Rentals-லும் sign in ஆன பிறகே quote). Server `quoteBooking` guest-ஐ அனுமதிக்கிறது, ஆனால் sites அழைப்பதில்லை. எனவே guest funnel "இடம் தேர்வு → Search → Login"-ல் முடியும். இதை நான் மாற்றப் போவதில்லை.
2. **Scheduled jobs (cron) ஓடுவதாகத் தெரியவில்லை.** `functions/vercel.json`-ல் cron definition இல்லை; `docs/BACKEND_CONNECTION_FIX.md` "disabled" என்கிறது. வெளியே ஒரு pinger வைத்திருக்கிறீர்களா என்று code-ல் தெரியாது. "20 நிமிடம் அமைதி → Abandoned notification" போன்றவற்றுக்கு ஒரு timer தேவை.
3. **`/api/cron/tick`-ஐ lead-க்காக ஆன் செய்யக்கூடாது.** அது auto-cancel, auto-publish உட்பட 22 வேலைகளை ஓட்டும். Lead-க்கு தனி `/api/cron/leads` வேண்டும்.
4. **Analytics / tracking எதுவும் இப்போது இல்லை** (3 websites-ல் gtag, Firebase analytics, pixel இல்லை).
5. **Privacy policy-ல் activity tracking, callback consent பற்றி எதுவும் இல்லை.** Tracking ஆன் செய்யும் முன் policy திருத்தம் தேவை.
6. **Promotional consent field எதுவும் இல்லை.**
7. **Admin notification ஒரே பொது inbox.** `notify()` எல்லா admin notification-ஐயும் `recipientId: 'admin'` ஆக்குகிறது. குறிப்பிட்ட staff-க்கு மட்டும் அனுப்ப முடியாது; push-உம் admin-க்கு இல்லை. "Department" என்ற அமைப்பே இல்லை.
8. **Manual booking = Quick Fare desk மட்டுமே** (`createAdminBooking`). அது வெளியிலிருந்து விவரம் நிரப்பி (prefill) திறக்கும் வசதி இல்லை; ஒரு optional prop சேர்க்க வேண்டும்.

### ஏற்கனவே உள்ள பாதுகாப்புக் குறைகள் (தொடவில்லை; தெரியப்படுத்துகிறேன்)

| இடம் | குறை |
|---|---|
| `firestore.rules` `settings/{docId}` | Sign in ஆன **யாரும்** (customer-உம்) எல்லா settings-ஐயும் படிக்கலாம். எனவே lead settings-ஐ அங்கே வைக்கக்கூடாது. |
| `firestore.rules` `support_tickets` | எந்த role admin-உம் எல்லா ticket-ஐயும் (phone உடன்) படிக்கலாம். |
| `functions/src/support.ts` notification | Customer phone number பொது admin inbox-ல் முழுதாகப் போகிறது. |
| `functions/src/http/util.ts` `rateLimited` | Server instance memory மட்டும்; உறுதியான வரம்பு அல்ல. |

---

## 2. இப்போது இருப்பவை — மீண்டும் பயன்படுத்தக்கூடியவை

| தேவை | இருப்பது | திட்டம் |
|---|---|---|
| Customer contact form, AI chat lead | `support_tickets`, `submitSupportRequest`, Admin → Support → "AI leads" | நகல் எடுக்காமல் Callback view-ல் link காட்டுதல் |
| Phone enquiry follow-up | `enquiries` (handler, followUpAt, history, Converted), Quick Fare desk queue | Follow-ups view-ல் படிக்க மட்டும் + desk-க்கு link |
| Follow-up reminder sound | `admin/src/utils/followUpReminders.ts` | அதே logic |
| Booking உருவாக்கம் | `createBooking`, `createAdminBooking`, `convertMulticityEnquiry` | மாற்றமில்லை; வெற்றிக்குப் பின் hook |
| Fare | `quoteBooking` → `priceBooking` | மாற்றமில்லை; server பதிலிலிருந்து fare பதிவு |
| Payment நிலை | booking `paymentSummary`, `awaitingOnlinePayment`, `gateway_orders`, Razorpay webhook | படிக்க மட்டும் |
| Number மறைத்தல் / reveal | `revealCustomerNumber`, `customer_number_views` | அதே முறை |
| Permission | `requirePermission`, `requireAction`, Staff matrix | புதிய module |
| Audit | `audit_logs`, `auditInTx` | அதே |
| Settings save + version check | `ratingPopupConfig.ts` முறை | அதே + history/restore |
| Notification | `notify()` + `dedupeKey` | அதே |
| ⓘ | `admin/src/components/ui/InfoTip.tsx` (Tamil: `ta.help.ts`) | அதே |
| WhatsApp | `wa.me` link (staff கையால் அனுப்புவது) | அதே; தானாக அனுப்புதல் இல்லை |

**இல்லாதவை (புதிது):** activity tracking, anonymous session, abandoned கண்டறிதல், callback form, lead பட்டியல், funnel analytics, consent / Do Not Contact பதிவு.

---

## 3. Architecture

```
3 websites (leadTracker.ts — fire-and-forget; booking-ஐ ஒருபோதும் நிறுத்தாது)
   │ stage மாறும்போது மட்டும் அனுப்பும்
   ▼
Vercel API: recordLeadActivity / requestLeadCallback / getLeadClientConfig
   │                      ▲
   │                      └─ hook (http/call.ts): quoteBooking, createBooking, createAdminBooking,
   │                         convertMulticityEnquiry, createRazorpayOrder, verifyRazorpayPayment
   ▼
Firestore (client நேரடி access இல்லை; server மட்டும்)
   ▼
Admin → Customer Leads (callables; 60 விநாடி refresh, tab திறந்திருக்கும்போது மட்டும்)
Timer: /api/cron/leads (புதிது, lead வேலை மட்டும்)
```

- Hook நேர வரம்புடன் (time cap), தனி try/catch-ல். Hook தோற்றாலும் booking / quote பதில் மாறாது.
- `quote.ts`, `commerce.ts`, `payments.ts` ஆகியவற்றின் உள்ளே மாற்றம் இல்லை.
- System OFF என்றால் site எதையும் அனுப்பாது.

### Guest session
- Server தரும் random session id + secret; server-ல் secret-ன் hash மட்டும். Browser-ல் `sessionStorage` (tab மூடினால் போகும்). Fingerprinting இல்லை. IP சேமிப்பதில்லை.
- Login ஆனதும் அதே session அந்த customer-உடன் **ஒரு முறை** இணையும். வேறு கணக்கு login ஆனால் புதிய session — பழைய data கலக்காது. Logout-ல் session அழியும்.

### Status — 18-ஐ ஒரே field-ல் வைத்தால் முரண்படும்
| வகை | மதிப்புகள் | யார் மாற்றுவார் |
|---|---|---|
| Booking stage | Guest Visitor, Searching Ride, Fare Enquiry, Logged In — Not Booked, Vehicle Selected, Booking Incomplete, Abandoned Booking, Payment Verification Pending, Converted | System |
| Work status | New, Follow-up Pending, Follow-up Scheduled, Contacted, Interested, Not Interested, Closed | Staff / system |
| Flags | Assistance Required, **Do Not Contact** (மற்ற எல்லாவற்றுக்கும் மேல்) | Customer / staff |
| Live | Active Visitor (last activity-யிலிருந்து கணக்கு; சேமிப்பதில்லை) | — |

- Booking உருவானதும் **Converted** (server). Payment நிலை தனி field.
- Stage நேரத்தின் அடிப்படையில் **படிக்கும்போது** கணக்கிடப்படும்; அதனால் timer இல்லாவிட்டாலும் admin பட்டியல் சரியாகக் காட்டும். Timer notification-க்கு மட்டும்.

---

## 4. Database (புதிய collections)

| Collection | முக்கிய fields |
|---|---|
| `lead_sessions/{sessionId}` | keyHash, brand, platform, customerId?, stage, reached{}, trip{type, pickup, drop, pickupAt, categoryId}, fare{amount, at}, events[] (அதிகபட்சம் 50, id-ஆல் dedupe), errorCount, promptCount, lastActivityAt, createdAt, expiresAt |
| `customer_leads/{leadId}` | brand, platform, customerId?, sessionIds[], journeyStage, workStatus, assistanceRequired, contact (callback number), consent{given, at, textVersion}, assigneeId, nextFollowUpAt, attempts, bookingId?, convertedAt, recoveredBy, open, version |
| `customer_leads/{id}/activities` | follow-up, note, contact attempt, status மாற்றம் (append-only) |
| `lead_keys/{hash}` | ஒரு customer/session + brand-க்கு ஒரே open lead (duplicate தடுப்பு) |
| `contact_preferences/{key}` | doNotContact — lead நீங்கினாலும் நிலைக்கும் |
| `lead_config/current`, `lead_config_history/{version}` | settings; old, new, who, when, reason |
| `lead_daily_stats/{date_brand_platform_trip}` | funnel counters |

Pickup/drop: இடத்தின் பெயர் மட்டும்; guest-க்கு முழு முகவரி, lat/lng சேமிப்பதில்லை. Password, OTP, card, chat, keystroke சேமிப்பதில்லை.

### Rules
`firestore.rules`-ல் ஏற்கனவே default deny (`match /{document=**}`) உள்ளது. எல்லா access-உம் server வழி என்பதால் **rules திறக்கவோ publish செய்யவோ தேவையில்லை**. Live rules-ல் அந்த default deny இருப்பதை Console-ல் ஒருமுறை உறுதி செய்ய வேண்டும்.

### Indexes (Console-ல் கையால் உருவாக்க வேண்டும்)
| Collection | Fields |
|---|---|
| customer_leads | open ↑, lastActivityAt ↓ |
| customer_leads | brand ↑, lastActivityAt ↓ |
| customer_leads | journeyStage ↑, lastActivityAt ↓ |
| customer_leads | workStatus ↑, nextFollowUpAt ↑ |
| customer_leads | assigneeId ↑, nextFollowUpAt ↑ |
| lead_sessions | brand ↑, lastActivityAt ↓ |
| lead_sessions | customerId ↑, lastActivityAt ↓ |

Pagination 50 வரிசை. பல filters சேர்த்தால்: ஒரு index query + server-ல் மீதி filter.

---

## 5. API

| பெயர் | யார் | பாதுகாப்பு |
|---|---|---|
| `getLeadClientConfig` | public | public பகுதி மட்டும் |
| `recordLeadActivity` | public / customer | origin, session secret, payload வரம்பு, event whitelist, session-க்கு event வரம்பு, idempotent |
| `requestLeadCallback` | public / customer | consent கட்டாயம், honeypot, number-க்கு cooldown |
| `getLeadBoard`, `getLeadDetail`, `getLeadAnalytics` | staff | View |
| `updateLead` (note, status, follow-up, close, DNC) | staff | Edit; version check |
| `assignLead` | staff | Assign |
| `revealLeadNumber` | staff | Reveal; காரணம் + log |
| `recordLeadContact` | staff | Contact; DNC / consent / நேரம் / attempt வரம்பு சோதனை |
| `exportLeadReport` | staff | Export; number மறைத்தே |
| `getLeadSettings`, `saveLeadSettings`, `getLeadSettingsHistory`, `restoreLeadSettings` | staff | Manage Settings / Audit |
| `/api/cron/leads` | timer | `CRON_SECRET` |

Client அனுப்பும் fare, payment நிலை, customer id நம்பப்படாது.

---

## 6. Admin பக்கங்கள்

- Sidebar: Operations-ல் **ஒரே "Customer Leads"** item; உள்ளே 10 tabs. எந்த setting-உம் 2 click-ல். இப்போதைய sidebar அமைப்பு மாறாது.
- Lead விவரம்: **நடுவில் popup** (admin-ல் பக்கவாட்டு drawer வேண்டாம் என்று நீங்கள் முன்பு சொன்னதால்).
- Settings: ஒரே white sheet; ⓘ-ல் விளக்கம் (what, current, default, range, unit, example, affects, on/off விளைவு) — English + Tamil.

---

## 7. Settings, default, range

எல்லா master switch-உம் **deploy ஆகும்போது OFF** (என் பரிந்துரை).

| பிரிவு | Setting | Default | Range |
|---|---|---|---|
| A | System, guest tracking, signed-in tracking, recovery, callback, admin notification, reminders | OFF | on/off |
| B | 4 platforms × (leads, tracking, assistance, callback) | OFF | on/off |
| C | 9 tracking categories | ON | on/off (audit, payment reconciliation இதில் இல்லை) |
| D | Active visitor window | 5 நிமி | 2–15 |
| D | Searching too long | 5 நிமி | 2–30 |
| D | Fare enquiry inactivity | 10 நிமி | 5–60 |
| D | Incomplete booking timeout | 10 நிமி | 5–60 |
| D | Logged in, not booked | 15 நிமி | 5–120 |
| D | Abandoned timeout | 20 நிமி | 10–240; ≥ incomplete |
| D | Session expiry | 30 நிமி | 30–240; ≥ abandoned |
| D | Duplicate lead cooldown | 60 நிமி | 15–1440 |
| E | Assistance, callback button | OFF | on/off |
| E | After inactivity | ON | on/off |
| E | After booking errors | 3 | 2–10 |
| E | Popup delay | 60 விநாடி | 20–600 |
| E | Prompts per visit | 1 | 0–3 |
| E | Prompt cooldown | 30 நிமி | 10–1440 |
| E | English / Tamil message (platform-க்குத் தனி) | "Need help booking?" | 5–120 எழுத்து |
| F | Callback, payment, overdue notification | ON | on/off |
| F | Logged-in, fare enquiry, incomplete, abandoned | OFF | on/off |
| F | Badge / sound | ON / OFF | on/off |
| F | Priority | Normal (payment, callback: High) | Normal / High |
| F | Cooldown | 15 நிமி | 1–240 |
| F | Duplicate தடுப்பு | ON | பூட்டு |
| F | Office hours / after hours | 8 AM–9 PM / காலை வரை நிறுத்து | நேரம் / நிறுத்து அல்லது அமைதியாக |
| G | Assignment | Manual | Manual / Auto (round robin) |
| G | Reminder interval | 15 நிமி | 5–240 |
| G | Max contact attempts | 3 | 1–6 |
| G | Attempt cooldown | 240 நிமி | 30–2880 |
| G | Follow-up hours | 9 AM–8 PM | நேரம் |
| G | Quiet lead-ஐ close | 7 நாள் | 1–60 |
| G | Priority வரிசை | Payment → Callback → Abandoned → Fare | வரிசை |
| G | Overdue escalation | 60 நிமி | 15–1440 |
| G | Recovery credit window | 7 நாள் | 1–30 |
| H | Anonymous / incomplete / closed / follow-up retention | 30 / 90 / 180 / 365 நாள் | 7–90 / 30–180 / 30–365 / 180–730 |

நீங்கள் கேட்டதிலிருந்து வேறுபாடு:
- **"Recipients / department"**: பொது inbox என்பதால் முதல் கட்டத்தில் இல்லை. வேண்டுமானால் notification அமைப்பில் தனி மாற்றம்.
- **Retention**: நீக்கும் job-ஐ நீங்கள் தனியாக ஒப்புக்கொள்ளும் வரை, பயனில்லாத setting காட்டாமல், கொள்கையைப் **படிக்க மட்டும்** காட்டுவேன்.
- **Customer app** controls: app இணைப்பு ஒப்புக்கொள்ளும் வரை காட்டப்படாது.

---

## 8. Permission matrix

புதிய Staff module `Customer Leads` + தனி rights. பழைய role-based staff-க்கு **தானாக எதுவும் கிடைக்காது** (இல்லையெனில் "operations" role எல்லாருக்கும் export உட்பட கிடைத்துவிடும்).

| Right | Master | Booking executive (பரிந்துரை) | View-only staff |
|---|---|---|---|
| View Customer Leads | ✔ | ✔ | ✔ |
| View Customer Activity | ✔ | ✔ | ✔ |
| Reveal contact | ✔ | ✔ (log உடன்) | ✖ |
| Assign leads | ✔ | ✖ | ✖ |
| Follow-up notes | ✔ | ✔ | ✖ |
| Contact customers | ✔ | ✔ | ✖ |
| Create booking | ✔ | ✔ (Bookings → Create-உம் வேண்டும்) | ✖ |
| Export reports | ✔ | ✖ | ✖ |
| Manage settings | ✔ | ✖ | ✖ |
| View audit history | ✔ | ✖ | ✖ |

Server-லேயே சோதிக்கப்படும். `permissions.ts` இரண்டு நகல்களும் ஒன்றாக மாற வேண்டும்.

---

## 9. Privacy, consent

- Login = promotional அனுமதி **அல்ல**. Callback consent அந்தக் கோரிக்கைக்கு மட்டும்.
- Callback கேட்காத, logged-in-ஆனால்-book-செய்யாத customer-ஐ staff அழைக்கலாமா என்பது **சட்ட ஆலோசனை** தேவைப்படும் கேள்வி. அது தெளிவாகும் வரை: callback consent அல்லது நடப்பு booking இருந்தால் மட்டும் Call / WhatsApp button இயங்கும்.
- Do Not Contact → lead screens-ல் contact, reveal தடுக்கப்படும். Customers page, notification campaign-க்கு இது இப்போது பொருந்தாது.
- Privacy policy-ல் சேர்க்க: booking activity பதிவு, guest session, callback, retention, opt-out. 3 sites + app text, மற்றும் admin legal document-ன் புதிய version. **புதிய version publish செய்தால் எல்லா customer-ம் மீண்டும் accept செய்யக் கேட்கப்படுவார்கள்.**
- DPDP Act 2023, அதன் Rules, TRAI commercial-call விதிகள் — launch-க்கு முன் வழக்கறிஞர் சரிபார்க்க வேண்டும். நான் சட்ட இணக்கத்தை உறுதி செய்ய முடியாது.

---

## 10. Analytics கணக்கு விதிகள்

| அளவு | விதி |
|---|---|
| Visitor | ஒரு session (நபர் அல்ல) |
| Funnel stage | ஒரு session-ல் ஒரு stage ஒரு முறை |
| Conversion rate | booking ஆன sessions ÷ visitors |
| Drop-off | முந்தைய stage-லிருந்து குறைவு |
| Recovered booking | Abandoned ஆன பின், staff contact அல்லது callback பதிவுடன், அதே customer + brand, window-க்குள் booking. ஒரு booking ஒரு lead-க்கு மட்டும் |
| Self return | contact இல்லாமல் திரும்பியது — தனியாகக் காட்டப்படும் |
| Recovery rate | recovered ÷ abandoned |
| Recovered revenue | **Completed** recovered booking-களின் fare |
| Potential | open lead-களின் கடைசி server quote — தனியாக |
| Callback conversion | booking ஆன callback leads ÷ callback leads |
| Staff performance | assigned, contacted, converted, overdue |

---

## 11. Firebase பயன்பாடு (அனுமானம் — உங்கள் உண்மையான traffic எனக்குத் தெரியாது)

அனுமானம்: session-க்கு ~5 அனுப்புதல், 30% lead ஆகிறது, 2 staff 8 மணி நேரம் பக்கம் திறந்து வைக்கிறார்கள், refresh-ல் மாறியவை மட்டும் படிப்பு.

| ஒரு நாளுக்கு | 500 sessions | 2,000 sessions |
|---|---|---|
| Firestore writes | ~5,000 | ~20,000 |
| Firestore reads (customer + admin) | ~15,000 | ~35,000 |
| Vercel function calls | ~4,000 | ~13,000 |
| Storage (30 நாள்) | ~50 MB | ~200 MB |

Firestore இலவச வரம்பு: நாளுக்கு 50,000 reads, 20,000 writes — இது **இப்போதைய app பயன்பாட்டுடன் பகிரப்படும்**. 500 sessions அளவில் கூடுதல் செலவு மிகக் குறைவாக இருக்க வாய்ப்பு; 2,000-ல் writes வரம்பைத் தாண்டும் (pay-as-you-go-ல் சிறிய தொகை). Vercel plan வரம்பை நீங்கள் பார்க்க வேண்டும். கட்டண விலைகளை அன்றைய price list-ல் சரிபார்க்கவும்.

---

## 12. ஆபத்துகள்

| ஆபத்து | தடுப்பு |
|---|---|
| Timer இல்லாவிட்டால் notification தாமதம் | தனி `/api/cron/leads` + 5 நிமிட pinger |
| Public endpoint-ஐ spam செய்தல் | session வரம்பு, payload வரம்பு, origin, number cooldown, master OFF switch. App Check இல்லை |
| 3 sites-ல் code நகல் விலகுதல் | ஒரே `leadTracker.ts`, அதற்கு test |
| Commit ஆகாத பெரிய மாற்றங்கள் (Nesam_Cabs 268, People Taxi 28, One Way 28 files), இன்னொரு session | புதிய files; இருக்கும் files-ல் சிறிய இணைப்புகள் மட்டும் |
| Server-க்கு முன் app/site deploy | **server → admin → websites** வரிசை |
| Policy re-accept popup | publish நேரத்தை நீங்கள் தேர்வு |

## 13. இருக்கும் வசதிகள் மீது தாக்கம்

| பகுதி | தொடும் அளவு |
|---|---|
| Fare, GST, payout, dispatch, priority, wallet, coupon, cancel, refund, Razorpay | மாற்றம் இல்லை |
| OTP / login | மாற்றம் இல்லை (login ஆனது என்பதைக் கவனிப்பது மட்டும்) |
| `http/call.ts`, `registry.ts` | hook + புதிய பெயர்கள் |
| `permissions.ts` (2) | புதிய module |
| Admin `navConfig`, `App.tsx`, Quick Fare | புதிய item; optional prefill |
| 3 websites booking pages | tracking அழைப்புகள் + assistance card (OFF-ல் எதுவும் தெரியாது) |
| Driver, Partner, Fleet Driver apps | தொடப்படாது |

---

## 14. கட்டங்கள், சோதனை

1. **2A** — server, settings, permissions, admin பக்கங்கள் (எல்லாம் OFF)
2. **2B** — NESAM website tracking + assistance
3. **2C** — People Taxi, One Way
4. **2D** — analytics, export
5. **2E** — customer app (தனி ஒப்புதல்; புதிய build)

சோதனை: Firebase emulator (`.env` இல்லாத நகலில்), sample data; நீங்கள் பட்டியலிட்ட 21 நிலைகள், typecheck, build, "system OFF → booking அப்படியே" சோதனை. உண்மையான payment / SMS / WhatsApp / call இல்லை.

---

## 15. நீங்கள் முடிவு செய்ய வேண்டியவை

| # | கேள்வி | என் பரிந்துரை |
|---|---|---|
| 1 | Guest fare: login கட்டாயம் அப்படியே? | அப்படியே |
| 2 | NESAM customer app இப்போதே? | பிறகு (2E) |
| 3 | Timer: இலவச pinger / Vercel Pro / timer இல்லாமல் | தனி endpoint + pinger |
| 4 | Privacy policy திருத்தம் + மீண்டும் accept | ஆம்; text-ஐ நீங்கள் / வழக்கறிஞர் பார்த்த பின் |
| 5 | Callback கேட்காத customer-ஐ அழைப்பது | சட்ட ஆலோசனை வரை தடை |
| 6 | Retention: தானாக நீக்கும் job | இப்போது வேண்டாம் |
| 7 | Sidebar: ஒரு item + 10 tabs | ஆம் |
| 8 | பழைய role staff-க்கு தானாக access | வேண்டாம் |
