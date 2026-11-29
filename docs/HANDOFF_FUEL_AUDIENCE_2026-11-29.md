# Handoff: Fuel தேர்வு, Offer audience, Vendor Driver Local Duty (29 Nov 2026, சுமார் 15:25 IST)

நிலை: **commit செய்யவில்லை, deploy செய்யவில்லை.** முந்தைய குறிப்புகள்: `HANDOFF_ADMIN_FUEL_PAYOUT_2026-11-29.md`,
`HANDOFF_AUTO_PUBLISH_PRIORITY_2026-11-29.md`. அவற்றில் உள்ள **fuel ஊகிப்பு** மற்றும் **fleet driver audience** விதிகள் இந்தக்
குறிப்பால் மாறுகின்றன.

Admin UI, Auto Publish, Priority Dispatch, payout precision, Bidding winner selection ஆகியவற்றின் விதிகளை மாற்றவில்லை.

## 1. Fuel (final விதி)

- Customer அல்லது Admin உண்மையாகத் தேர்வு செய்த `diesel` / `cng` மட்டும் booking-ல் save ஆகும். தேர்வு இல்லாவிட்டால் `fuelType`
  field இல்லை; Admin “Not specified” காட்டும். Auto / Bike-க்கு `diesel` save ஆகாது (முன்பு போல).
- Fare, partner payout கணக்கு மாறவில்லை: “diesel” சொன்னாலும் சொல்லாவிட்டாலும் அதே standard rate (test-ல் ஒப்பிடப்பட்டது).
- Multicity conversion: quote CNG rate-ல் இருந்தால் `cng`; enquiry-ல் (`fuelType` அல்லது Quick Fare `deskTrip.fuel`) Diesel பதிவு
  இருந்தால் `diesel`; இல்லையெனில் எதுவும் இல்லை. (Multicity quote எப்போதும் standard rate-ல் கணக்கிடப்படுவதால், முன்பு எல்லா
  conversion-ம் `diesel` ஆனது.)
- Customer web / app: UI-ல் முதலில் highlight ஆகும் Diesel தேர்வாகக் கருதப்படாது. அதைக் **click / tap செய்தால்** தேர்வு. Cab-ஐத்
  தேர்வு செய்வது fuel தேர்வு அல்ல.
- Admin Quick Fare: Diesel button-ஐ அழுத்தினால் `diesel`; அழுத்தாவிட்டால் unspecified. Follow-up-ல் save ஆன `diesel` மீண்டும்
  திறக்கும்போதும் அப்படியே இருக்கும். Confirm dialog, follow-up list “Not specified” காட்டும்.
- Booking retry key-ல் fuel சேர்க்கப்பட்டது: network தோல்விக்குப் பின் fuel மாற்றினால் பழைய request ID பயன்படாது.
- பழைய records-க்கு bulk update இல்லை. முந்தைய uncommitted code `diesel` என்று ஊகித்தது; அது deploy ஆகவில்லை.

### Compatibility impact
- **`People_Taxi-main`, `One_Way_Car_Rentals-main`** இந்த வேலையின் scope-க்கு வெளியே; அவற்றின் files மாற்றவில்லை, அவற்றின் fuel
  code-ஐயும் சரிபார்க்கவில்லை. அவை Diesel value அனுப்பாத booking-கள் **“Not specified”** என்று காட்டப்படும்.
- ஏற்கனவே install / deploy ஆன பழைய Nesam web / app / admin builds-லிருந்து வரும் Diesel booking-களும் “Not specified” ஆகும்.
- Partner duty card, CNG அல்லாத எல்லா booking-ஐயும் முன்பு போல `diesel_petrol` (standard rate) என்று காட்டும்; அதை மாற்றவில்லை.

## 2. Audience மற்றும் Vendor Driver Local Duty

Fix-க்கு முன் current code-ல் மீண்டும் ஓட்டியது: RULE1a, 1b, 1d, 2b **fail**; fix-க்குப் பின் pass.

- **Vendors-only:** vendor assign செய்யும் வரை Vendor Driver-க்கு Local Duty board, take (vendor claim செய்த order உட்பட), Round Trip
  request, Firestore read rule, app query எதிலும் வராது. Vendor assign செய்ததும் driver-ன் trip (`assignedDriverId`).
- **Drivers-only:** Vendor Driver நேரடியாக accept செய்யலாம் (முன்பே சரி); இப்போது Local Duty board-லும் தெரியும், எடுக்கலாம். Vendor-க்கு
  ஒருமுறை payout (`vendorPayout`; `driverPayout` இல்லை). Release wave, penalty சரிபார்ப்பு `claimMarketplaceDuty` போல driver-க்கு.
- **Priority ON:** driver-க்கு offer ஆன immediate Local / Rental duty, Vendor Driver-ன் Local Duty board-ல் தெரியும்; அங்கிருந்து
  எடுத்தால் அதே priority gate (group, decline, live நிலை) பொருந்தும்.
- Vendor Driver **Offline** என்றால் server board காலி, take மறுப்பு.
- **App:** Vendor Driver-ன் Local Duty screen server `localShiftBoard`-ஐ அழைக்கும். அவருடைய Bookings-ல் immediate Local / Rental
  வராது (பின்னர் தேதியிட்டவை வரும்).
- **மாறாதவை:** `all` audience; office vendor-க்கு நேரடியாகக் கொடுத்த (publish ஆகாத) orders; Owner Driver-ன் board, Bookings.

## மாற்றிய files

- `functions/src/`: `domain/fuel.ts`, `domain/publishing.ts`, `commerce.ts`, `adminBookings.ts`, `multicityConversion.ts`,
  `localShifts.ts`, `driverTripRequests.ts`
- `firestore.rules`, `functions/package.json` (test script)
- `functions/test/`: `vendorDriverAudience.test.js` (புதிது), `audienceAndRetry.test.js`, `bookingFuel.test.js`, `adminCng.e2e.test.js`
- `driver/src/`: `components/nx/Duties.tsx`, `services/driverService.ts`, `services/localDutyService.ts`
- `driver/__tests__/vendorDriverBoard.test.tsx` (புதிது)
- `user/app/src/`: `context/BookingDraft.tsx`, `screens/ChooseRideScreen.tsx`, `screens/ConfirmBookingScreen.tsx`,
  `services/rideService.ts`; `user/app/__tests__/bookingFuelRequest.test.ts` (புதிது)
- `user/web/src/`: `components/CabParts.tsx`, `lib/draft.ts`, `lib/draft.test.ts`, `lib/fuelQuote.ts`, `pages/book/ChooseStep.tsx`,
  `pages/book/ReviewStep.tsx`
- `admin/src/`: `components/booking/QuickFare.tsx`, `components/quickFareDesk/{ConfirmBookingDialog,FareResults,FollowUpQueue}.tsx`,
  `components/quickFareDesk/deskTrip.ts`, `domain/quickFareDesk.ts`, `pages/QuickFare.tsx`,
  `services/{adminBookingService,enquiryService}.ts`

## மாற்றப்பட்ட test expected output (பழைய விதியிலிருந்து)

| Test | முன்பு | இப்போது |
|---|---|---|
| `audienceAndRetry`: Drivers only, Local (priority OFF / ON) | Fleet driver board மறைக்கும்; take மறுப்பு (`drivers-only` / `taken`) | OFF: board-ல் தெரியும். ON: அவருக்கு offer ஆகாதபோது காலி; take `not-released` |
| `audienceAndRetry`: Vendors only, Local | Fleet driver vendor-க்காக எடுக்கலாம் | Owner, fleet driver இருவருக்கும் தெரியாது, எடுக்க முடியாது |
| `bookingFuel`: தேர்வு இல்லாத booking | `diesel` | `fuelType` இல்லை |
| `adminCng.e2e`: standard booking | `diesel` | `fuelType` இல்லை (**ஓட்டவில்லை**) |

`priorityDispatch.test.js`-ன் முந்தைய expected output மாற்றத்தை இந்தச் சுற்றில் தொடவில்லை.

## உண்மையில் ஓடிய சோதனைகள்

| சோதனை | முடிவு |
|---|---|
| Functions build (`tsc`) | Pass |
| Emulator தேவையில்லாத backend tests (43 files) | **485 / 485** |
| `vendorDriverAudience` + `audienceAndRetry` | 41 / 41 |
| `bookingFuel` (office, customer web, customer app: Diesel, CNG, தேர்வு இல்லை) | 5 / 5 |
| `scripts/*.test.cjs` (9 files) | 146 / 146 |
| Admin typecheck, vite build | Pass |
| Driver typecheck | Pass |
| Driver jest | **167 / 175, 8 fail** (`localDuty`, `nx-render`). இந்த மாற்றத்துக்கு முன்பும் 8 fail (162 / 170) |
| Driver web bundle (`expo export`) | Pass |
| Customer app typecheck, jest, web bundle | Pass, **101 / 101**, Pass |
| Customer web typecheck, vite build | Pass |
| Customer web vitest | 107 / 107 tests pass; **ஒரு file load ஆகவில்லை** (`categories.test.ts`: import வழியாக `react-native`, parse error; அந்த test-ஐ மாற்றவில்லை) |
| Vendor typecheck, jest (code மாற்றம் இல்லை) | Pass, 75 / 75 |

Builds-ன் output scratchpad-க்கு அனுப்பப்பட்டது; project `dist` மாறவில்லை. Customer web-ன் `npm run build`-ல் உள்ள SEO generation script
(files எழுதும்) ஓட்டவில்லை. `commandDesk.test.js`, `customerDirectory.test.js` `npm test` script-ல் இல்லை (485-ல் அடங்கும்).

## Verify ஆகாதவை

- **Emulator / Java இல்லை:** Firestore **security rules** (மாற்றிய vendor driver clause உட்பட), indexes, 30 `*.e2e.test.js`, உண்மையான
  concurrent take / accept. In-memory database transactions-ஐ ஒன்றன்பின் ஒன்றாக ஓட்டும்.
- **Screen clicks:** web fuel radio-வின் `onClick`, app buttons, Quick Fare Diesel button, ChooseStep / ChooseRideScreen தேர்வு logic
  ஆகியவை typecheck / build மட்டும்; UI test இல்லை. Admin UI harness project-ல் இல்லை: **pending**.
- Phone-ல் Vendor Driver Local Duty screen (server board), உண்மையான backend, push notification, Vercel Queues, cron.

## தீர்மானிக்க வேண்டியவை (மாற்றவில்லை)

1. Vendor Driver Online-ல் இருந்து Local Duty **ஓடாதபோதும்**, Drivers-only immediate Local / Rental request ring ஆகும் (accept
   செய்யலாம்). “Local Duty ON ஆனவருக்கு மட்டும்” என்றால், நிறுத்தி வைத்த Local Duty switch வேலையுடன் சேர்க்க வேண்டும்.
2. Vendor Driver ஒரு Drivers-only order-ஐ Local Duty-ல் **hand back** செய்தால், அது vendor-க்கே `Confirmed` ஆகத் திரும்பும் (vendor
   மீண்டும் assign செய்யலாம்). Open Duties-க்குத் திரும்ப வேண்டுமா? (Code வாசிப்பு; மாற்றவில்லை.)
3. **Owner Driver**-ன் Local Duty screen இன்னும் app-லேயே list உருவாக்குகிறது; தரவு இல்லாத இடங்களில் மாதிரி மதிப்புகள் (lat 11.341,
   2 km, ₹450, Hatchback) போடுகிறது. இது முன்பே இருந்த code; “existing flow” என்பதால் தொடவில்லை. தனியாகச் சரிசெய்யப் பரிந்துரை.

## Deploy செய்யும்போது (அனுமதி பெற்ற பின்)

1. Functions, `firestore.rules`, புதிய Driver build ஒன்றாகப் போக வேண்டும்: பழைய Driver build-ன் vendor driver query (`all`, `vendors`)
   புதிய rules-ல் மறுக்கப்படும்.
2. Fuel: functions-உடன் Admin, customer web, customer app புதிய builds போக வேண்டும்.
3. முந்தைய handoff-களின் deploy படிகளும் பொருந்தும் (`audience: 'all'` backfill, cron, rules-உடன் Vendor build).
