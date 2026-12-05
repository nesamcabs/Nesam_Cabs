# Customer Leads — final report (6 Dec 2026)

Nothing is committed, pushed, deployed or published. Everything is **off by default**.

## What was built
| Part | Where |
|---|---|
| Rules (pure, tested) | `functions/src/domain/leads.ts` |
| Storage helpers, alerts | `functions/src/leadStore.ts` |
| Website calls (public) | `functions/src/leads.ts`: `getLeadClientConfig`, `recordLeadActivity`, `requestLeadCallback` |
| Booking hooks | `functions/src/leadHooks.ts`, called at the end of `http/call.ts` (2.5 s limit, never changes the answer) |
| Timer work | `functions/src/leadSweep.ts`, `GET /api/cron/leads` (own endpoint, starts no booking job) |
| Admin calls | `functions/src/leadAdmin.ts` |
| Permissions | new Staff & Access module **Customer Leads** + 6 separate rights (both `permissions.ts` copies) |
| Admin UI | Operations → **Customer Leads** (10 tabs), `admin/src/pages/CustomerLeads.tsx`, `components/leads/*` |
| Websites | `lib/leadTracker.ts`, `components/LeadAssist.tsx` in NESAM, People Taxi, One Way (same file, only the brand line differs) |
| Not touched | Driver, Partner, Fleet Driver apps; NESAM customer app (not connected); fares, GST, payments, wallet, dispatch, OTP, login code |

## Deploy order (only with your approval)
1. Functions API (new code, new `api/cron/leads.js`).
2. Create the Firestore index in `firestore.indexes.json` (`customer_leads` open + lastActivityMs). Other queries use single fields or equality + a range on the same field.
3. Admin, then the three websites.
4. Firestore **rules: nothing to publish**. All new collections have no rule, so the existing default deny (`match /{document=**}`) applies. Confirm in the Console that the live rules still end with it.
5. In Customer Leads → Lead Settings: turn on the system, then the sites, then tracking. Optional: a free pinger on `/api/cron/leads` every 5 minutes with `Authorization: Bearer <CRON_SECRET>`. Without it, the sweep also runs (at most every 2 minutes) whenever someone opens the Customer Leads page.

## Collections (server-only)
`lead_config/current` (+ `notify`, `sweep` state) · `lead_config_history/{version}` · `lead_sessions` · `customer_leads` (+ `activities`) · `lead_keys` · `contact_preferences` · `lead_daily_stats`. Customer numbers revealed to staff are logged in the existing `customer_number_views`; changes in the existing `audit_logs`.

## Permission matrix
Module row **Customer Leads** (Staff & Access): `view` open page and see leads · `edit` notes, status, follow-up, close, Do Not Contact · `send` contact customers · `export` reports. Separate rights: viewActivity, revealContact, assign, createBooking (also needs Bookings → Create), manageSettings, viewAudit.
Old role-based staff get **nothing** automatically; the Manager preset does not include it. Every call checks on the server. Contacting needs `send` + `revealContact`. Removing Do Not Contact and changing the system, tracking and contact-permission switches are Master only.

## Settings inventory (default → range)
All switches default **off** unless shown. Numbers are validated on the server; the screen reads limits from the server.
- Master: system, guest tracking, signed-in tracking, recovery, callbacks, notifications, reminders. Platforms (3 websites × leads, tracking, assistance, callback + own English/Tamil message).
- Tracking categories (all on): location search, fare search, fare enquiry, vehicle selection, login completion, incomplete, abandoned, callback request, payment assistance.
- Timing: active 5 (2–15) · searching too long 5 (2–30) · fare idle 10 (5–60) · incomplete 10 (5–60) · logged in not booked 15 (5–120) · abandoned 20 (10–240, ≥ incomplete) · session 30 (30–240, ≥ abandoned) · cooldown 60 (15–1440) — minutes.
- Assistance: show off · callback button off · after inactivity on · errors 3 (2–10) · delay 60 s (20–600) · prompts 1 (0–3) · cooldown 30 min (10–1440) · English / Tamil message.
- Notifications: 7 events (callback, payment, overdue on; others off) each Normal/High · badge on · sound off · cooldown 15 (1–240) · office hours 08:00–21:00 · after hours hold/silent.
- Follow-up: manual/automatic in turn (+ staff list) · priority order · reminder 15 (5–240) · max attempts 3 (1–6) · gap 240 (30–2880) · contact hours 09:00–20:00 · close quiet lead 7 days (1–60) · escalate 60 min (15–1440) · recovery window 7 days (1–30).
- Contact: **call without a callback request: on (your decision of 6 Dec)**; WhatsApp without request: off.
- Retention: shown, read-only (30/90/180/365 days proposed). **No automatic deletion exists.**

## Rules worth knowing
- One stage per journey, worked out when read from the activity and the office timings; Converted is set only by the server when the booking is created. Payment verification is shown separately (booking `awaitingOnlinePayment` + gateway order status). A failed payment is "failed" only if the provider said so.
- Fares on a lead come only from the server's own quote. Sites send place names, trip type, vehicle, steps.
- Callback: consent tick required; a typed number never links to an account; the stored consent text is the one shown.
- Recovery credit: staff contact on an abandoned/callback lead, then a booking inside the window. Contact-free returns are "returned without staff". Revenue counts only Completed trips; potential value is separate.
- Quick Fare follow-ups and AI-chat requests are shown beside, not copied.

## Tests run (all local; no real payment, SMS, WhatsApp or call)
- Server unit: 8/8 new (`test/leads.test.js`); all other non-emulator tests 811/812 — the one failure (`bookingFuel`) is a port clash with another program started on 5 Dec (port 8791), not related.
- Emulator end to end: 12/12 new (`test/leads.e2e.test.js`: off state, settings and history, guest session, sign-in linking, account switch, server-only fare, rights, contact checks, callback, Do Not Contact, conversion, payment pending/failed, abandoned + sweep + recovery + revenue, auto-close, switch-off, restore) and 7/7 staff-access suites after the permission change.
- Type checks: functions, admin, 3 websites pass. Builds: admin and 3 websites build. Admin tests 14/14. Website tests: tracker 6/6 each, Tamil check passes in each.
- Admin screens were rendered in a browser with sample data (not the real server): overview, popup, settings, analytics, Tamil.

## Not done / not tested
- The website help card and tracking were **not run in a browser against the server**. Their decisions are unit tested; sending is not.
- Form errors on the booking form are not reported (only fare errors count toward "after errors").
- Payment-started / failed events are accepted by the server but no site sends them; payment help comes from the booking records.
- Sidebar badge depends on alerts carrying `leadBadge`; checked in code, not signed in.
- Create Booking opens Quick Fare; it does not fill the form (needs a change in the Quick Fare desk).
- Real traffic cost is an estimate. The first live check should be done with one staff account and one test customer.
- Privacy policy text and the re-accept popup are not changed (see draft below). Legal review (DPDP Act, TRAI call rules) is yours to arrange.
- NESAM customer app is not connected.

## Draft for the privacy policy (not published)
"Booking activity: while you plan a booking we note the steps you take (trip type, places, vehicle, how far you got) to help you finish it and to improve our service. We do not record passwords, OTPs, card details or what you type. If you are signed in and leave a booking unfinished, our team may call you about it. You can ask us to stop at any time. If you ask for a callback we use your number only for that."

## Production readiness
Server logic and permissions are tested on the emulator. Not yet ready for customers until: the website flow is tried once in a browser on a test deploy, the index is created, the policy text is approved, and you decide who gets which Customer Leads rights.
