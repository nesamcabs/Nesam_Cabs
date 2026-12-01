# Rules & Regulations Control Centre — Phase 1 audit and implementation plan

Date: 1 December 2026. Audit only. Nothing in this phase was committed, pushed or deployed, and no production data was read or changed.

| File | What it holds |
|---|---|
| This report | Findings, sidebar, architecture, Phase 2 plan, your decisions |
| [RULES_PHASE1_INVENTORY.md](RULES_PHASE1_INVENTORY.md) | 191 rules with value, limits, roles, services, enforcement, plan and exact file lines; role-page index |
| [RULES_PHASE1_APPENDIX.csv](RULES_PHASE1_APPENDIX.csv) | Machine-extracted list: 1,316 server refusal lines, 500 server constants, 341 database-rule and 50 storage-rule lines, 278 app number constants |

## 1. Most important findings

| # | Finding | Evidence | How sure |
|---|---|---|---|
| F1 | **A Staff ID with only Settings · View can change settings.** "View" stores the `system`, `pricing` and `content` keys, and the database rules check only the key. It could change trip-start distance, **driver device security**, company settings, tax policy, vehicle categories and services. Coupons are safe, because their rule also checks Edit. | [permissions.ts:107](../functions/src/permissions.ts#L107), [firestore.rules:1294](../firestore.rules#L1294), [firestore.rules:596](../firestore.rules#L596) | **Reproduced** on the emulator with the local rules and with the last committed rules. The live rules were not read, so live is likely but unconfirmed. The admin card also checks only `system` ([DispatchRulesCard.tsx:51](../admin/src/components/DispatchRulesCard.tsx#L51)), so its Save button should be active for such a user (from code, not tried on screen). |
| F2 | **The customer's app decides the cancellation fee.** The rules accept any value from ₹0 to ₹500. The server never calculates the published ₹100 / ₹50, yet it uses the written value to work out the refund and the GST bill. A changed app could write ₹0. | [firestore.rules:629](../firestore.rules#L629), [bookingOps.ts:278](../functions/src/bookingOps.ts#L278), [gstDocuments.ts:151](../functions/src/gstDocuments.ts#L151) | The write (0 and 500 accepted, 501 refused) was reproduced. The refund and GST use is from reading the code. |
| F3 | **"Vendor security deposit required" is not enforced.** It only changes what the vendor wallet shows. No server function or rule blocks a vendor who has not paid. | Inventory: Wallet & Deposit Rules | No reader found in the server or rules (searched) |
| F4 | **Some forms accept values the server silently ignores.** Duty release waves have no upper limit on the form, but the server uses its default above 3,600 seconds. The small-settlement amount has no upper limit on the form; above ₹1,00,000 the server uses ₹300. | [DispatchRulesCard.tsx:77](../admin/src/components/DispatchRulesCard.tsx#L77), [release.ts:18](../functions/src/release.ts#L18), [settlement.ts:43](../functions/src/settlement.ts#L43) | From code |
| F5 | **Many important settings are saved straight from the browser**, with no audit entry and no server check: trip-start and GPS limits, booking window, schedule gaps, release waves, settlement policy, device security, company settings, vendor-driver duty types, deposit policy, tax policy, privacy policy. | Section 4 | From code |

**Recommendation:** fix F1 first, as a separate small release, whether or not the control centre goes ahead.

### Conflicts and gaps that need a decision or a fix

| # | Conflict |
|---|---|
| C1 | **Owner drivers and bikes.** Vendor bikes need RC, insurance and two photos. Owner-driver registration offers only car types and asks every vehicle for FC and permit. |
| C2 | **Vendor document gate.** The server and rules check the fleet as a whole (any FC file counts). Only the vendor app and the office review check each vehicle. |
| C3 | **Admin car approval** does not require a vehicle photo; vendor onboarding does. |
| C4 | **Vehicle year (1990 to current)** is checked only in the apps, not by the server. The driver-app check I added today has **no effect now**, because vehicle auto-detection, its only source of a year, is switched off. |
| C5 | **No driver minimum age and no vehicle age limit.** An age helper exists but nothing calls it. These are listed as missing, not proposed as new rules. |
| C6 | **Fixed copies that ignore saved settings:** customer mobile app booking window (30 min / 30 days; the three websites read the saved one once signed in); admin phone-booking notice (30 min); admin vehicle "Expiring" badge (30 days); support-chat cancellation answer (₹100 only, no instant ₹50); auto-cancel wording (30 minutes). Published legal text also states the fees. |
| C7 | **Customer fee and window constants exist in three files:** Nesam customer app (Nesam web reads this one through [vite.config.ts:79](../user/web/vite.config.ts#L79)), People Taxi and One Way (`src/core/config/constants.ts`, lines 50–61 in both). Values match today. |
| C8 | **Intermediate stops:** booking 8, enquiry 10, Quick Fare desk 4. |
| C9 | **Vendor counter-bid ceiling (3 times)** exists only in the vendor app. |
| C10 | **Publish by hand** always uses 5% every hour; only automatic publishing follows Rules & Limits (as that section is titled today). |
| C11 | **Two screens edit the booking window** (Settings → Booking in hours; Operations & Security in minutes). Same stored value. |
| C12 | **Hidden records with no screen:** old commission policy (still affects payouts if one was saved) and the accepted payment-method list. |
| C13 | **No effect found:** Settings currency, time zone and language. `lt_*` database rules that no code uses. Unused old constants and an unused customer night helper (10 PM – 6 AM). |

**Not a conflict:** Night Bata (11 PM – 6 AM) and local night fare (10 PM – 5 AM) are two approved, separate rules and stay locked.

**Admin Windows EXE:** there is **no desktop app source** in this project: no Electron, Tauri or installer files, and nothing in the git history I searched. The admin has a web manifest, so an "installed app" on Windows may be the web admin. If a separate EXE exists, it was not audited.

## 2. What was audited, and how far

| Area | Depth |
|---|---|
| Server functions, scheduled jobs, API bridge configuration | Constants and refusal lines extracted by machine; rule-bearing files read selectively |
| Database and storage rules | Read for rule areas; all permission lines listed in the appendix |
| Admin web | Settings editors, permissions and rule copies read; other screens searched |
| Driver and vendor apps (web and mobile share one code base each) | Rule constants, registration, documents, duty and wallet rules read |
| Customer: Nesam web and mobile, People Taxi, One Way | Rule constants, booking window and cancellation read. **Screens were not audited line by line.** |

**Limits of this audit. I cannot promise that no rule is missing.**
- The inventory holds business, operational, financial and security rules. It does not list each input-format check one by one.
- The 1,316 refusal lines in the appendix were **not each reviewed**. Phase 2 should start by tagging each as "in inventory", "input check" or "new rule".
- **Fare rate cards** (per-km rates, minimums, bata, packages, local and fixed-route prices) are data with many values per vehicle, city and brand. They are one inventory entry that links to their editors.
- **Live saved values were not read.** "Value" means the code default.
- The line numbers refer to today's uncommitted working tree, which another session is also working in.

## 3. Classification

| Plan | Rules | Meaning |
|---|---|---|
| Locked (L) | 102 | Shown with the reason; legal, identity, authorisation, money integrity or app-structure rules |
| Keep and link (K) | 52 | Already adjustable; the value stays where it is |
| Restricted (R) | 15 | Money, tax or security: Master only, reason and confirmation |
| Your decision (D) | 14 | Gap or conflict |
| Make editable (E) | 5 | A fixed copy that should follow a saved value, or a safe operational number |
| Fix (FIX) | 3 | F1 (one entry) and F2 (two entries) |

Rules per role page: Owner driver 84, Vendor 56, Vendor driver 54, Vehicle 23. Rules overlap between roles by design; each exists once.

## 4. Change tracking by source

This is what exists **today** for "effective date, last modified, modified by, history, reset". In every row, "effective" means immediately unless it says otherwise.

| Source | Saved by | Audit entry | Stale-save check | Who and when | History / rollback |
|---|---|---|---|---|---|
| Rules & Limits (22) — local, **not deployed** | Server | Old and new values | Yes | Name and time | Security & Audit; "usual value" reset; no rollback |
| Booking rules and penalties | Server | Yes | Yes | In audit | Audit only |
| Driver priority; selfie rules | Server | Yes | Yes | In audit | Priority also has its own history; no rollback |
| Fare rate cards, local fares, fixed routes, night amount, platform fee, fare adjustment, payment options, service rules, sounds | Server | Yes | Yes | In audit | No rollback. Service rules and payment options have date ranges. |
| GST registrations; legal documents | Server | Yes | No | In audit | Legal keeps versions |
| Online-payment switch; staff access | Server | Yes (password reset and session revoke: none found in the function) | Staff profile and status only | In audit | No rollback |
| Fare GST rules | Server (with fare settings) | Yes | Yes | In audit | Supports an effective-from date |
| Operations & Security cards (`settings/operations`, `settings/security`) | **Browser** | **No** | **No** | Time only | **None** |
| General settings (`settings/config`) and booking window | **Browser** | **No** | **No** | Time only | **None** |
| Vendor-driver duty types; deposit policy; privacy policy | **Browser** | **No** | **No** | Stamp on the record | **None** |
| Invoice tax policy | **Browser** | **No** | Yes | Approver and time | **None** |
| Vehicle categories, coupons, services, packages, locations | **Browser** | Not found | Not checked | Not checked | None found |
| Code-only rules | Code release | Git | — | Git | Git |

## 5. Proposed sidebar

A new **top-level group "Rules & Regulations"** in the sidebar, beside Operations, Finance and the others. Step 1: open the group. Step 2: click a category, and its rules are on that page. No further levels.

| # | Page | Rules | # | Page | Rules |
|---|---|---|---|---|---|
| 1 | Overview — All Rules (search, filters) | 191 | 14 | GST & Tax | 7 |
| 2 | Driver Rules (role view) | 84 | 15 | Commission & Partner Payout | 5 |
| 3 | Vendor Rules (role view) | 56 | 16 | Wallet & Deposit | 6 |
| 4 | Vendor Driver Rules (role view) | 54 | 17 | Payment & Payout | 8 |
| 5 | Vehicle Rules (role view) | 23 | 18 | Penalty | 7 |
| 6 | Registration & KYC | 10 | 19 | Bidding | 6 |
| 7 | Document | 9 | 20 | Account & Approval | 3 |
| 8 | Duty & Shift | 10 | 21 | Staff, Permission & Security | 10 |
| 9 | Booking | 13 | 22 | Notification & Customer Contact | 6 |
| 10 | Dispatch & Matching | 15 | 23 | Ratings & Reliability (added: 7 rules exist) | 7 |
| 11 | Cancellation & No-show | 11 | 24 | System Limits | 7 |
| 12 | Trip | 11 | 25 | Rule Change History | — |
| 13 | Pricing & Fare | 11 | | | |

- **Role pages are filters, not copies.** Each has two parts: "Only this role" and "Shared", and every shared row names its source, for example "Inherited · Booking rules · Fare Settings".
- The pages for Driver, Vendor, Vendor Driver and Vehicle also include the rules marked for all roles, in a closed "Applies to everyone" part.
- The current **Administration → Rules & Limits** entry ([navConfig.ts:88](../admin/src/components/shell/navConfig.ts#L88)) moves into this group. Its 22 settings appear in their categories, using the same save function.
- Existing editor pages stay unchanged. The centre links to them.

## 6. Architecture

**One list of rules; values stay where they already live.** No new value store, so nothing can drift.

| Part | Design |
|---|---|
| Rule list (server) | `functions/src/domain/ruleRegistry.ts`: ID, name, description, category, roles, services, apps, source record and field, default **imported from the existing parser or constant**, limits, enforcement points, sensitivity, how a change takes effect, editor (inline, link or locked, with the lock reason). It holds no live values. |
| Read | New function `getRuleCentre` (needs Settings · View). It runs the **same parsers the rules already use** and returns the value actually in force, whether it was saved or is the default, version, who and when. No secrets. The admin keeps no second copy of the list. |
| Edit | Reuse the existing save functions. `savePartnerRules` stays. Browser writes move to new server functions with the same pattern: permission **and Edit right**, limit checks, expected version, audit entry, **same stored records**. |
| Restricted rules | Money, tax and security: Master only, typed reason, a confirmation showing old → new and what it affects, version check. |
| History | A server function over `audit_logs`, filtered by rule. The new saves record rule IDs. Changes made before this have only what their audit recorded; browser-saved ones have none. |
| Restore | "Restore the earlier value" is a **new, audited save** through the same function. It is refused if the value changed since, or if it is no longer within limits. It never edits bookings, invoices or wallet entries. |
| Effective time | Each rule states one of: *new quotes*, *new bookings*, *new partner commitments*, *new duties*, or *immediately, including running work*. No scheduling is added where none exists today. |
| One source for all platforms | Server decides. App-only values are read from the same records. Older app builds keep their built-in values until updated, and the page says so. There is no EXE-specific configuration. |

### Protection of work in progress (how it behaves today; Phase 2 keeps it)

| Already protected | Takes effect at once, including running work (the page will warn) |
|---|---|
| Accepted duties keep penalty amounts, no-show waits, cancellation policy and reporting time ([bookingRules.ts:164](../functions/src/domain/bookingRules.ts#L164)) | Boarding OTP tries and lock |
| Claim cutoff, payout and bidding terms are fixed at publication ([bookingRules.ts:143](../functions/src/domain/bookingRules.ts#L143)) | Customer-number opening time |
| A local duty keeps its saved area and end time | Held-order and hand-back limits |
| Bookings keep their fare snapshot; invoices and wallet entries are written only by the server | Trip-start distance, GPS and start-window limits; schedule gaps |
| | Payout and recharge limits (next request) |

The settlement policy is read when a settlement is worked out, so Phase 2 must test what a change does to pending ones.

## 7. Phase 2 implementation plan

Each stage ends with emulator tests and your approval before the next. Commit and deploy only when you say.

| Stage | Work | Main files | Done when |
|---|---|---|---|
| 0. Security fix (F1) | Settings and catalogue writes require the Edit right, in the rules and in the admin cards. Role-based staff keep what they have today. Review the other database and storage permission lines. A line-based count shows 69 database write rules using a permission key, only 10 checking an edit right on the same line; the rest are **not yet reviewed**. | `firestore.rules`, `storage.rules`, `DispatchRulesCard.tsx`, `OperationsSettingsCard.tsx`, `VendorDriverDuties.tsx` | A view-only Staff ID is refused for every probe; Master and current editors still save |
| 1. Read-only centre | Rule list, `getRuleCentre`, sidebar group, overview with search, category and role pages, links to editors. Finish tagging the appendix. No behaviour change. | new `ruleRegistry.ts`, `ruleCentre.ts`; `navConfig.ts`, `permissions.ts`, `App.tsx`, new pages | All rules shown; each value equals what its parser returns; two clicks to any rule |
| 2. Safe saving | Server functions for the browser-saved settings; then lock those records in the rules. | new save functions; the cards in section 4; `firestore.rules` | Every save is audited and versioned; direct writes are refused; old values unchanged |
| 3. History and restore | History page, per-rule history, restore | new function and page | Old, new, who and when shown; restore tests pass, including refusals |
| 4. Approved fixes | Only what you approve in section 8: for example, the server calculating the customer fee (F2), the form limits (F4), fixed copies reading saved values (C6) | per decision | Default behaviour unchanged unless you approved the change |
| 5. Full verification | For every editable rule: default and changed value, limits, permissions, reset, older-app payloads; Admin and Vendor screen tests on the emulator with outside network blocked | `functions/test/` | Written report; failures compared with the last committed version |

**Rollout order:** server → admin → apps → database rules last, because today's admin still writes directly. Stage 0 is the exception: its rules and admin change go together. Rules are published separately from the server in this project.

**Rollback:** each stage adds functions or pages without moving stored values, so the previous server and admin still read the same records. The one-way step is the stage 2 rules lock; keep the earlier rules file to publish back.

## 8. Decisions needed before Phase 2

| # | Question | My recommendation |
|---|---|---|
| Q1 | Fix F1 now, on its own? | Yes |
| Q2 | Customer cancellation fee: should the server calculate it from the published policy (₹100 / ₹50, same timings)? | Yes. It enforces your existing policy. |
| Q3 | Vendor deposit "required": block something until paid (what?), or rename it to a request? | Rename until you choose what to block |
| Q4 | Owner-driver bikes and autos: add those types with the same document rules as vendors, or keep owner registration for cars only? | Your business call; no change until then |
| Q5 | Should the server also check the vehicle year? | Yes, same 1990 – current rule |
| Q6 | Should the fixed copies in C6 follow the saved settings? | Yes |
| Q7 | Publish by hand: start from Rules & Limits values, or stay fixed? | Keep as is |
| Q8 | Who may change restricted money, tax and security rules? | Master only |
| Q9 | Currency, time zone and language settings: hide or keep? | Show locked as "not in use"; change no screen yet |
| Q10 | Is there a separate Admin Windows EXE? If so, where is its source? | — |
| Q11 | Approve the 25-page sidebar, including the added Ratings & Reliability page? | Yes |

### Optional future ideas (not existing rules, not part of Phase 2)
Driver minimum age; vehicle age limit per service; two-person approval for money rules; scheduled rule changes.

## 9. Earlier verification work: current state (separate from this audit)

Before your Phase 1 instruction, the verification pass had changed code. **All of it is uncommitted and not deployed.**

| Changed | |
|---|---|
| Vehicle year 1990 – current in the three apps (see C4 for the driver limit) | Rules & Limits saved through the server with audit log; database lock (local only) |
| Night-hours description in the fixed rules | Screens and messages that showed old numbers: driver contact text and held-order limit, vendor reliability text, auto-publish text, boarding lock and auto-release messages |
| Mixed fleet fix: a bike plus a new car was recorded as "bikes only" | Tests added for these |

| Check | Result |
|---|---|
| Driver app tests | 229 passed in the last full run; the year test added afterwards passes in its file (20 of 20) |
| Vendor app tests / admin script tests | 85 passed / 147 passed |
| Type-checks | Admin, driver and vendor passed; server passed today without writing files |
| Server unit tests | **Not re-run** after today's last server edits (611 passed earlier) |
| Bike, Auto, Car and mixed-fleet documents | Server, vendor and admin logic agree (C1–C3 are the exceptions) |
| End-to-end, first run | Invalid: the emulator could not load the server code within 10 s |
| End-to-end, second run | **Incomplete:** stopped by my 28-minute time limit. 255 passed and 31 failure lines; failures fall in 12 files, and 8 files show no result (one is the new test below). **Not compared with the last commit, so I do not know whether my changes caused any of them.** |
| 22 settings end to end | **Not verified.** `functions/test/partnerRules.e2e.test.js` is written but has never run. It has two wrong assumptions: it expects the view-only write to succeed (that is F1), and one account it expects to be refused was set up with a Settings edit right that the real staff screen would never save. It also has no `package.json` script. |
| Admin and Vendor screen tests; admin build after today's edits | **Not done** |
