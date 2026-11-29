# Handoff: Auto Publish, offer audience, Driver Priority (29 Nov 2026, about 12:10 IST)

State: **uncommitted, undeployed. Do not deploy** (see Decision needed and Open items).

**Newer handoff (about 15:00): `HANDOFF_ADMIN_FUEL_PAYOUT_2026-11-29.md`.** The user has since confirmed "Option B" as final,
and the admin UI, fuel and payout work listed as open below is done.

## Vendor-driver rule: changed later (since confirmed by the user)
Updated 14:20. The audience round below was built to the instruction "a **Drivers-only** duty cannot be claimed through a vendor
or a fleet (vendor) driver". The priority session then changed it (files dated 12:10 to 14:15), reporting a direct answer from
the user in its own session ("Option B final"). The audience session has not heard that from the user.

Current code: a vendor driver sees and accepts a Drivers-only duty in the Driver app (`claims.ts`, `firestore.rules`); the
vendor is the payee (`assignedVendorId`, `vendorPayout`, no `driverPayout`). The vendor itself still cannot see or claim it.
Fleet local-duty board / take and round-trip requests still count as the vendor side. The `vendorDrivers` switch was reportedly
removed from the admin settings. Statements further down about refusing vendor drivers, the file list and the older test
counts describe the state at 12:10.

Check at 14:17: `tsc -p tsconfig.json` passed; all non-emulator tests 459 / 459 (the audience tests were rewritten by the
priority session to assert the new rule). Driver / vendor / admin checks, ESLint and emulator tests were not rerun by the
audience session after that change.

## Before you edit
- Several Claude sessions share this working tree. Run `ListAgents` and `git status` first and agree file ownership.
- Do not `git checkout` any modified file: much of the uncommitted work exists nowhere else.
- Never replace a block located by start/end markers.

## How it works now
- `publishDuty()` (`marketplace.ts`) is the only publish path for the manual callable and `autoPublish.ts`.
  Fixed payout + drivers + priority on → `Dispatching` (priority dispatch); otherwise an ordinary `Open` post.
- One audience rule, `audienceBlocker` (`domain/publishing.ts`): owner-driver = drivers side; vendor and its fleet drivers =
  vendor side. Applied to claim, bid, bid award, "assign independent driver", local duty board and take, round-trip request
  and approval, notifications, and `firestore.rules`.
- Office allocations (`assignDriver`, `assignVendor`) are not limited by audience.
- Release waves no longer delay a vendors-only duty.
- Local auto release skips a priority dispatch and queued / held Auto Publish bookings, and keeps an earlier audience.
- Auto Publish retry: `runQueuedAutoPublishes` runs in `runPeriodicJobs` and in the admin panel's minute check
  (`runBookingAutoCancel`). Passing faults wait 1, 2, 4, 8 minutes; the fifth failure goes to review. Business problems go to
  review at once (`autoPublish.state: 'review'`, `reason`). Unsent notices (`autoPublish.notified: false`) are resent, deduped.

## Files changed in this round
`functions/src/`: `domain/publishing.ts`, `marketplace.ts`, `claims.ts`, `localShifts.ts`, `driverTripRequests.ts`,
`bookingLifecycle.ts`, `autoPublish.ts`, `jobs.ts`, `autoCancel.ts`.
Tests: `functions/test/audienceAndRetry.test.js` (new), `functions/test/support/memoryDb.js` (dotted `where` fields, error code 6).
Rules and apps: `firestore.rules`, `vendor/src/services/vendorService.ts`, `driver/src/services/driverService.ts`,
`driver/src/services/localDutyService.ts`, `driver/src/context/DriverData.tsx`.

## Deployment order (when approved)
1. Partner list queries now filter on `audience`, and the rules require it. **Old driver and vendor app builds will be refused
   their open-duty list**, so ship the new builds together with the rules.
2. Run the periodic job once straight after deploying: it stamps `audience: 'all'` on older open offers, which new apps and
   rules would otherwise hide.
3. The scheduled job must really run (Firebase scheduler or an external cron); no cron is configured in `vercel.json`.

## Verification
| Check | Result |
|---|---|
| `tsc -p tsconfig.json` (functions) | Pass (12:09) |
| All non-emulator files in `functions/test` (12:09) | 452 / 452 |
| `audienceAndRetry.test.js` | 28 / 28 |
| driver and vendor `tsc --noEmit` | Pass |
| vendor jest | 75 / 75 |
| driver jest | 159 / 167; the same 8 fail without this round's driver edits (screen text in `localDuty`, `nx-render`) |
| ESLint on the 4 changed app files | 0 errors (unused-import warnings) |

The earlier failure `time on a trip or offline…` was resolved by the priority session, which changed the test's expectation to
active 60 / trip 120 under the rule that a gap straddling a state change counts for neither (`creditHeartbeat` unchanged).
The alternative, keeping 120 / 60 with `t <= t0 + 120000` in the test, was put to that session; the user asked that the
expected output not simply be changed, so confirm the rule is the intended one.

**Not run:** the 30 `*.e2e.test.js` files and anything needing the Firebase emulator (no Java installed). So the security
rules, the new list queries against them (including the vendor-driver query), indexes, real concurrent transactions, queue
delivery and app screens are unverified. The in-memory test database runs transactions one at a time.

## Open items
1. Driver app has no priority UI (`dispatch_offers`, decline, countdown tick, heartbeat). Keep priority off until it exists.
2. Admin UI not done: Auto Publish switch and fields, publish audience, review reason on the booking, history.
3. Rest of the original task: save Diesel as `fuelType`, Vehicle / Fuel column and filter, publish drawer, drawer rounding
   `₹5,338.02` to `₹5,338`, the Published duty drawer querying bids by `createdAt` (server writes `submittedAt` and
   `vendorCounterRate`).
4. After the first bid a duty becomes `Bidding`, which other owner-drivers cannot read.
5. The new test files are not in the `npm test` script.
