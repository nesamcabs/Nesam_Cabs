# Driver app Android release: Local / Rental trip meter

Status on 3 December 2026: code written, **not committed, not deployed, not tried on a physical phone**.

## 1. What this release does

For **Local Pickup & Drop** and **Hourly Rental** trips only, the driver types no kilometres and no fare.

| Rule | Behaviour |
|---|---|
| Rental hours | Counted from the server's Trip Started stamp. 15 minutes past the package are free; beyond that every started extra hour is added to the fare. |
| Rental km | GPS distance; km beyond the package are charged as before. |
| Pickup & Drop | The booked fare stands unless GPS distance is more than 1 km over the booked km. |
| Weak GPS | Never raises a Pickup & Drop fare. The booking gets `fareReview` so the office can check it. Rental uses the measured km (gaps estimated), or the included km when there is no record. |
| Partner share of extras (owner decision, 3 Dec) | Local Pickup & Drop: the partner's extra-km rate. Rental: the same share of the extra km and hours as the partner has of the package (the table has no separate partner rates). Added to a payout taken from the board or set by hand as well. The wallet settles as usual: cash trip, partner keeps the payout and owes the rest; money with NESAM, partner is paid the payout. |
| Trip end | Slide to End Trip → bill from the server → Confirm & End Trip. A cash trip records the cash on confirm. |

Outstation duties and the office close are unchanged.

## 2. Files for this feature

Server (`functions/`)
- New: `src/domain/tripMeter.ts`, `test/tripMeter.test.js`, `test/tripMeter.e2e.test.js`
- Changed: `src/trips.ts` (`recordTripTrack`, `previewTripEnd`, `advanceTrip` accepts `meter`), `src/domain/tariff.ts` (rental extra hours in `finalizeFare`, shown as the invoice "Time charge"; partner share of rental extras), `src/index.ts`, `src/registry.ts`, `package.json` (test lists), `test/localPricing.test.js` (new partner-share rule)
- Track data: `bookings/{id}/track`, written and read by the server only. No Firestore rules or index change.

Driver app (`driver/`)
- New: `src/services/tripMeter.ts`, `src/services/tripBackground.ts`, `src/hooks/useTripMeter.ts`, `src/components/nx/LocalRideView.tsx`, `__tests__/tripMeter.test.ts`, `__tests__/localRideFlow.test.tsx`
- Changed: `index.ts`, `app.config.ts`, `jest.setup.js`, `package.json` and `package-lock.json` (**new dependency `expo-task-manager`**), `src/screens/TripFlowScreen.tsx`, `src/navigation/MainNavigator.tsx`, `src/services/tripService.ts`, `src/services/locationService.ts`

Admin (`admin/`)
- Changed: `src/components/booking/TripMoneyPanels.tsx`, `src/types/index.ts` (shows what the meter measured and why a trip needs review)

## 3. Before anything: the working tree

The tree holds **many other uncommitted changes** (about 200 entries in `git status`), and some work was still in progress when this was written (`functions/src/domain/cabTier.ts`, `dutyVisibility.ts`). A server deploy ships all of it, not only this feature. Review and commit deliberately before deploying.

## 4. Release order

1. **Commit and push** the reviewed code, including `driver/package.json` and `driver/package-lock.json`.
2. **Server** (Vercel API project behind `https://nesam-travels-api.vercel.app`): `npm ci`, `npm run build`, run the tests, deploy. The two new functions are listed in `src/registry.ts`.
3. **Admin panel**: redeploy.
4. **Driver app test build**: in `driver/`, `npm ci`, then `npx eas-cli build -p android --profile preview` (APK). This profile talks to the **live** API.
5. Road test (section 8).
6. **Play build**: `npx eas-cli build -p android --profile production` (AAB), upload to a testing track first.

Compatibility: the installed (old) driver app keeps working against the new server (it still sends typed km, and no extra hours are added automatically). The new app against an old server falls back to the km form. This is a native change, so an over-the-air JavaScript update is **not** enough.

## 5. Check before the Play build

- **versionCode**: `app.config.ts` has `1`. `eas.json` production has `autoIncrement`, which needs EAS "remote" version source when the config is `app.config.ts`. Confirm, or raise it by hand above the one already on Play.
- **Signing**: upload with the upload key. `plugins/withReleaseSigning.js` falls back to the debug key when no keystore is supplied; confirm the AAB is not debug-signed.
- **Push**: `google-services.json` is not in the folder; the EAS file secret `GOOGLE_SERVICES_JSON` must exist.
- **Release shrinking** is on (ProGuard / resource shrink): do the road test with a release build, not only a dev build.

## 6. Android permissions

- Added: `FOREGROUND_SERVICE`, `FOREGROUND_SERVICE_LOCATION`.
- `ACCESS_BACKGROUND_LOCATION` is **not** requested and stays blocked. Do not add it; the foreground service works with "While using the app".
- Background audio playback is switched off in `app.config.ts`, so `FOREGROUND_SERVICE_MEDIA_PLAYBACK` is no longer requested. Check that the new-trip ring still sounds with the app open, and the push sound with it closed.

## 7. Play Console

**App content → Foreground service permissions → Location.** Description to paste:

> NESAM Driver is used by our taxi drivers. When a driver starts a Local or Rental trip, the app records the trip distance using a foreground service with a visible "NESAM trip in progress" notification, so the fare is calculated correctly while the driver uses navigation or the screen is off. Recording starts when the driver starts the trip and stops when the trip ends. Location is not collected in the background at any other time.

Google asks for a short screen recording: start a trip → notification appears → switch to Google Maps → return → end the trip → notification gone.

**Data safety**: precise location is collected for app functionality (fare, trip safety, showing the customer the cab), also while the app is in the background during a trip. Review the current answers against this.

**Privacy policy and in-app Location notice** (Admin → Legal): the current notice says location is used only while using trip features. Add:

> During a Local or Rental trip, NESAM Driver records your route to work out the fare, including while you use another app such as Google Maps or when the screen is off. A "NESAM trip in progress" notification is shown for as long as this happens, and recording stops when the trip ends.

(The vehicle photo notice also still mentions rear and dashboard photos, which the app no longer asks for.)

The app itself now says this on the trip screen before the driver starts the trip.

## 8. Road test (real phone, release build)

| Step | Expect |
|---|---|
| Start a Local trip | Notification "NESAM trip in progress" |
| Drive 3–4 km in Google Maps, screen off for 5 minutes | Notification stays |
| Slide to End Trip | km close to the vehicle's meter; no "GPS record was incomplete" line |
| Confirm & End Trip | Notification disappears; admin shows "good record" |
| Rental that runs 20 minutes past the package | 1 extra hour on the bill |
| Rental that runs 10 minutes past | no extra hour |
| Mobile data off during part of a trip, on again before ending | bill still complete |
| Repeat on a Xiaomi / Vivo / Oppo phone | same; if not, battery setting below |

Driver phone settings: precise location allowed "While using the app"; GPS on; battery for NESAM Driver set to "No restrictions"; do not Force stop the app during a trip.

## 9. Tests at the time of writing

- Server unit tests: 662 / 662.
- Emulator: meter 3/3 (incl. partner share and wallet), local pricing 11/11, rental hours 6/6, cash at trip end 6/6. The emulator is slow on this PC; run suites one at a time.
- Driver app: 276 / 278. The two failures are outside this feature: `reportingTimeScreens` expects a pickup time that the trip card no longer shows, and `cabTier` parity is the in-progress category change.
- Admin type check passes. Android and web bundles export.

## 10. Known limits and open decisions (owner)

- Partner share of extras applies to Local and Rental. Outstation payouts taken from the board are unchanged.
- The 15-minute grace and 1 km allowance are constants in `functions/src/domain/tripMeter.ts`, not admin settings.
- Background recording is Android only; web records while the page is open.
- A non-cash trip still needs the UPI / transfer reference typed, and toll receipts their amount.
- New Local ride screen design: the owner has not yet chosen the final design.
