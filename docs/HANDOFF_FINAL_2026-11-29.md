# Nesam Cabs — இறுதி Handoff (29 Nov 2026)

**நிலை: commit செய்யவில்லை, deploy செய்யவில்லை.** HEAD `64c4d03`. Live database, live settings எதையும் தொடவில்லை.
`Nesam_Cabs` மட்டும்; `People_Taxi-main`, `One_Way_Car_Rentals-main` தொடவில்லை.

இதுவே தற்போதைய handoff. பழைய மூன்று (`HANDOFF_AUTO_PUBLISH_PRIORITY`, `HANDOFF_ADMIN_FUEL_PAYOUT`, `HANDOFF_FUEL_AUDIENCE`)
பின்னணிக்கு மட்டும்; முரண்பட்டால் இந்த file-தான் செல்லும்.

## 0B. Testing சுற்று (29 Nov) — **தற்போதைய test நிலை இதுவே**

கீழே 0A, 0, 6-ல் உள்ள test முடிவுகளும் “சோதிக்கப்படவில்லை” குறிப்புகளும் இதற்கு முந்தையவை. App / server source code மாறவில்லை;
tests, `functions/package.json` test list, இந்த handoff மட்டும் மாறின. Commit, deploy, live data மாற்றம் இல்லை.

| சோதனை | முடிவு |
|---|---|
| Functions build; backend non-e2e (45 files) | Pass; **536 / 536** |
| `scripts/*.test.cjs` | 146 / 146 |
| Driver typecheck, jest, web bundle | Pass, **185 / 185**, Pass |
| Vendor typecheck, jest, web bundle | Pass, **83 / 83**, Pass |
| Customer app typecheck, jest, web bundle | Pass, 104 / 104, Pass |
| Customer web typecheck, build, vitest | Pass, Pass, 107 / 107 (`categories.test.ts` load ஆகவில்லை; முன்பே பதிவானது) |
| Admin typecheck, build (0A-ல் ஓடியது; பிறகு admin code மாறவில்லை) | Pass |

ESLint ஓட்டவில்லை. Web build-ன் SEO script `sitemap.xml` தேதிகளை மாற்றியது; அந்த மாற்றத்தை நீக்கிவிட்டேன்.

**புதிய tests:** `functions/test/vendorPriorityReliability.test.js` (25: முதல் குழு, decline / timeout fallback, Vendor Reliability,
immediate Local / Rental-க்கு Local Duty gate, Ride now / Schedule); `vendor/__tests__/priorityOffer.test.tsx` (8).

**பழைய எதிர்பார்ப்புகளைத் திருத்தியவை:**
- Backend: Local Pickup & Drop test data-வின் இரு முனைகள் இப்போது அருகில்; owner board immediate priority order-ஐக் காட்டுகிறது.
- Driver: board இப்போது server-உடையது (app-ல் உருவாக்கிய Owner list tests நீக்கம்; அந்த விதிகள் backend tests-ல்);
  `localBookingArrives`-க்கு running duty + அது இல்லாத / பொருந்தாத 8 cases; `localDuty`, `nx-render` பழைய screen வாசகம், layout
  (Drive page-ல் vehicle panel, live request card, category pills இல்லை; request `IncomingRequest`-ல்). பகுதி 6-ன் 8 driver
  failures-ம் இதில் தீர்ந்தன.

**கவனித்தது (code மாற்றவில்லை):** Owner Driver order-ஐ hand back செய்தால் அவர் அந்த duty-யிலிருந்து விலக்கப்படுவதில்லை
(HEAD-லும் அப்படியே). Priority ON என்றால் மறுபடியும் அவருக்கே offer போகலாம்.

**இன்னும் ஓடாதவை:** emulator (Java இல்லை): rules, indexes, உண்மையான concurrent claim, 30 e2e (பகுதி 7-ன்படி இரண்டு முதலில்
update தேவை); phone; staging; Admin screens browser சோதனை.

## 0A. மூன்றாவது சுற்று (29 Nov) — முதல் குழுத் தேர்வு, Driver priority screen

**முதல் குழு** (All eligible partners + Fixed payout + Priority ON மட்டும்; `domain/priorityScore.ts` `firstGroupOf`): அதிக
score உள்ள Vendor, Vendor Driver, Owner Driver தலா ஒருவர்; ஒரு தரப்பில் தகுதியானவர் இல்லையென்றால், அல்லது குழு 3-க்கு மேல்
என்றால், மீதமுள்ளவர்களில் rank படி. குழு 3-க்குக் குறைவு என்றால் அந்த மூவரில் சிறந்தவர்கள். Drivers-only: முன்புபோல் top N.
Score கணக்குகள், timeout, fallback, Bidding மாறவில்லை. 150-க்குக் கீழே rank உள்ள குழு உறுப்பினரும் `ranking`-ல் சேமிக்கப்படுவார்;
history-ல் overall rank. Admin description text புதுப்பிக்கப்பட்டது.

**குறிப்பு:** தேர்வாகும் Vendor Driver, தேர்வான அதே Vendor-ன் driver ஆகவும் இருக்கலாம் (requirement தடுக்கவில்லை).

**Admin → Driver priority “permission” error:** புதிய admin code `dispatch_config/priority`-ஐப் படிக்கிறது. அதற்கான rule commit /
deploy ஆகாத `firestore.rules`-ல் மட்டும் உள்ளது (HEAD-ல் `dispatch_config` இல்லை), எனவே live project மறுக்கிறது என்பதே
code-லிருந்து கிடைக்கும் காரணம்; live rules-ஐ நேரடியாகப் பார்க்கவில்லை. Save / Preview / Activity / Reliability-க்கு புதிய
functions-ம் தேவை. சரியாக rules + functions deploy வேண்டும் (பகுதி 8; பயனரின் அனுமதி பெற்ற பின்). இப்போது screen-ல் விளக்கமும்
“Try again” button-ம் உள்ளன (browser-ல் பார்த்துச் சரிபார்க்கவில்லை).

**ஓடியவை** (பகுதி 0-ன் “எதுவும் சோதிக்கப்படவில்லை” என்பதில் backend, admin-க்கு இது புதிய நிலை):
- Functions build, admin typecheck, admin build: pass.
- Backend non-e2e, 44 files: 511-ல் **508 pass, 3 fail**. புதிய குழு விதி இல்லாமலும் அதே fail-கள் (அவை உள்ள files உடன் ஒப்பிட்டது):
  - `partnerResponsibility.test.js` scheduled Pickup & Drop 2 cases: test data-வில் distance 8 km, ஆனால் coordinates Theni–Madurai.
    Scratchpad copy-ல் அருகிலுள்ள coordinates வைத்தால் 26/26 pass. Test data update தேவை.
  - `vendorDriverAudience.test.js` “PRIORITY drivers-only Local”: owner board priority offer-ஐக் காட்டக் கூடாது என்ற பழைய
    எதிர்பார்ப்பு. இரண்டாவது சுற்றில் அது வேண்டுமென்றே மாற்றப்பட்டது.
- குழு விதிக்கு scratchpad-ல் 10/10 (memory DB): தேர்வு, நிரப்புதல், ஒரே `createdAt` / `firstStageEndsAt`, ஒரே winner,
  Drivers-only, Bidding. Project test files-ல் இவற்றைச் சேர்க்கவில்லை; உண்மையான concurrent claim emulator-ல் சோதிக்கவில்லை.
- ஓடாதவை: driver / vendor / customer apps, emulator, rules, phone, staging.

## 0. இரண்டாவது சுற்று (29 Nov மாலை) — implementation மட்டும், **அப்போது எதுவும் சோதிக்கப்படவில்லை**

Tests, typecheck, build, emulator, phone, staging எதுவும் ஓடவில்லை; test files மாற்றவில்லை. **பகுதி 6-ன் test முடிவுகள் இந்தச்
சுற்றுக்கு முந்தையவை.** கீழே பகுதி 1, 4.2, 4.6, 9-ன் “Owner Driver Local Duty list” குறிப்புகள் இந்தப் பகுதியால் மாறுகின்றன.

### செய்தவை
1. **Vendor Reliability** (`domain/vendorReliability.ts`, `vendorReliability.ts`, `getVendorReliability`): 30 நாள், Completion 60% +
   On-time 40%, 5 records-க்குக் குறைவு “Not enough data”, ranking-ல் மட்டும் 75. Admin → Vendor Profile → Overview.
   On-time-க்கு booking-ல் புதிய `vendorAssignmentDuty.{vendorId}` + `vendorAssignmentAt`.
2. **Priority:** Fixed + All eligible partners-ல் Vendor-ம் ranking-ல்; Vendor App-ல் offer, Accept, Decline, countdown, “Duty already
   taken”. Local auto release, partner failure republish, Owner Driver hand back ஆகியவையும் priority வழியே. Rules + index
   (`dispatch_offers.vendorPartyId`).
3. **Immediate Local / Rental:** push, ring, card, priority ranking, accept: Online + running Local Duty + order type + duty vehicle
   category + service area. Ring-ல் accept செய்த order அந்த duty-ல் சேரும். Owner Driver board-ம் server board.
   `StartDutyDialog` எங்கும் காட்டப்படாமல் இருந்தது; Drive page, closed duty page-ல் “Start Local Duty” button.
4. **Explicit Schedule:** Customer web / app `pickupChoice` (`now` / `scheduled`) அனுப்புகின்றன.
5. கண்டறிந்து சரிசெய்தது: `releaseLocalBooking` transaction-ல் write-க்குப் பின் read (உண்மையான Firestore மறுக்கும்; emulator-ல்
   உறுதிசெய்யவில்லை).

### அடுத்த சுற்றில்
- Typecheck, build, backend / driver / vendor / customer tests, emulator (rules, புதிய index, concurrent claim: vendor எதிர் driver).
  `claims.ts` ↔ `localShifts.ts` circular import runtime-ல் மட்டுமே பயன்படுகிறது; build-ல் உறுதிசெய்யவும்.
- **பழைய விதியை எதிர்பார்க்கும் tests update தேவை** (எதிர்பார்ப்பு; ஓட்டவில்லை): `driver/__tests__/vendorDriverBoard.test.tsx`
  (app-ல் உருவாகும் Owner board), `localBookingArrives.test.tsx` (running duty இல்லாமல் ring), Local Duty இல்லாமல் immediate
  duty accept / notification எதிர்பார்க்கும் backend tests, priority ranking-ல் driver மட்டும் எதிர்பார்க்கும் `all` cases.
  Vendor tests `vendorService`-ஐ mock செய்தால் `subscribeToMyPriorityOffers` சேர்க்கவும்.
- Vendor Reliability, vendor priority, `pickupChoice`, Local Duty gate-க்கு புதிய tests.

### தெரிந்திருக்க வேண்டியவை
- புதிய records இல்லாத vendor-ன் ranking 75; புதிய driver-ன் score சுமார் 22.5. `all` priority முதல் குழுவில் மூன்று
  தரப்புக்கும் இடம் உண்டு (0A); காலியாகும் அல்லது கூடுதல் இடங்களுக்கு rank படி vendors முன்னால் வருவார்கள்.
- On-time assignment deploy-க்குப் பின் உருவாகும் bookings-லிருந்தே சேரும். Completion பழைய records-ஐயும் படிக்கும்.
- Vendor failure: பதிவான partner failures + office cancel “Driver / partner mistake”. Office remove / reassign மட்டும் செய்தால்
  கணக்கில் வராது.
- Ranking-ல் vendor தகுதி = அவரது claim விதிகள் (approved, documents, penalty, released அல்ல); fleet vehicle category பார்க்காது.
- Office / phone bookings, People Taxi, One Way, பழைய app builds `pickupChoice` அனுப்பாது; அவற்றுக்கு notice நேரத்தை வைத்தே முடிவு.
- Republish / hand back: Open ஆகி priority-க்கு மாறும் இடையே மிகச் சிறிய இடைவெளி.
- **Deploy:** Functions, rules, indexes, Driver, Vendor, Admin, customer builds ஒன்றாக. பழைய Driver build-ல் Local Duty
  தொடங்க வழியில்லை; அதனுடன் உடனடி Local / Rental வராது.

## 1. கிடைக்காத முக்கிய விவரம்

**Vendor Reliability:** இதற்கான வரையறை repo, code, பழைய handoffs, மூன்று sessions-ன் பயனர் messages எதிலும் இல்லை; code-ம் இல்லை.
**உருவாக்கவில்லை.** தேவை: கணக்கீட்டு விதி, எந்தத் தரவு, எங்கே காட்ட வேண்டும், duty dispatch-ஐப் பாதிக்குமா.

## 2. Requirement வாரியாக நிலை

| Requirement | முன்பே இருந்தது (verify செய்தது) | இப்போது fix செய்தது |
|---|---|---|
| 1. Service labels | Admin, Driver, Vendor | Customer app/web; server-ன் Local Duty பெயர்கள்; Priority labels |
| 2. Duty routing | Vendor Driver Local Duty → server board | கீழே 3.1 |
| 3. Audience / Priority | Vendors-only, Drivers-only, Priority groups, fallback, Bidding award | கீழே 3.2 |
| 4. Admin, Fuel, Payout | Auto Approve / Publish, retry, Publish drawer, history, VEHICLE / FUEL column, Fuel filter, 1280px-க்குக் கீழே cards, Diesel/CNG, ₹5,338.02 | மாற்றம் தேவைப்படவில்லை |
| 4. Ratings | Driver star rating, Active Duty Hours, completed trips (Admin → Drivers → Activity & Ratings) | Vendor Reliability: பகுதி 1 |
| 4. Penalty routing | Owner Driver accept, Vendor accept, award | கீழே 3.3 |

Service IDs, stored values (`Local Rental`, `Airport Taxi`...), பழைய booking records மாறவில்லை. காட்டும் பெயர் மட்டுமே.

## 3. இந்த session-ல் கண்டுபிடித்துச் சரிசெய்தவை

### 3.1 Duty routing
- Scheduled Rental Local Duty board-ல் வந்தது. இப்போது Bookings-ல் மட்டும்.
- Owner Driver-ன் Local Duty list, **எல்லா** Open duty-யையும் (One Way, Airport, Round Trip) காட்டியது. இப்போது உடனடி Local / Rental
  மட்டும்; offline என்றால் காலி; duty ஏற்கும் வகைகள் மட்டும்; விடுவிக்கப்பட்ட partner-க்கு வராது. Pickup நேரமும் கட்டணமும் இல்லாத
  இடங்களில் போட்ட மாதிரி மதிப்புகள் (இப்போதைய நேரம், ₹450) நீக்கம்.
- Owner Driver-ன் Bookings-ல் உடனடி Local / Rental வந்தது. இப்போது எந்த driver-க்கும் வராது; Local Duty-ல் ring ஆகும் (accept வழி மாறவில்லை).
- 3 மணி நேரத்துக்குள் உள்ள Airport / உள்ளூரல்லாத One Way, driver offline-ல் அல்லது trip-ல் இருந்தால் Bookings-ல் மறைந்தது. சரிசெய்தது.
- Server-ல் Owner Driver-ம் Local Duty-ல் duty எடுக்க Online ஆக இருக்க வேண்டும் (duty start செய்தால் Online ஆகும்).
- Office minimum notice-ஐ 30 நிமிடத்துக்கு மேல் வைத்தாலும் “Ride now” உடனடியாகவே கருதப்படும்.

### 3.2 Audience, Bidding
- **All eligible partners** duty-ஐ Vendor Driver accept செய்ய முடியவில்லை (One Way, Airport, Multicity-க்கு எந்த வழியும் இல்லை).
  இப்போது claim, Local Duty, notification, rules, app query ஐந்திலும் அனுமதி; payout Vendor-க்கு ஒருமுறை.
- Failed commitment-ஆல் விடுவிக்கப்பட்ட partner, Local Duty வழியாக மீண்டும் எடுக்க முடிந்தது; republish notice-ம் போனது. சரிசெய்தது.
- Round Trip request / approval-ல் claim cutoff, விடுவிக்கப்பட்ட partner, vendor documents, vendor penalty சோதனை இல்லை. சேர்த்தது.
- முதல் bid வந்ததும் Driver App-ல் duty மறைந்தது; bid தொகை (`lastCounterRate`) offer-ல் பதிவானது. இப்போது தகுதியுள்ளவர்களுக்குத்
  தொடர்ந்து தெரியும்; தொகை பதிவாகாது. Winner selection மாறவில்லை.

### 3.3 பொறுப்பான ID மற்றும் payout
- Local Duty-ல் published duty எடுத்தால் பொறுப்பாளர் பதிவே ஆகவில்லை → ஆகிறது (Owner Driver ID / Vendor ID); hand back செய்தால் நீங்கும்.
- Vendor Driver accept-ல் பொறுப்பு **driver ID**-ஆகப் பதிவானது → இப்போது **Vendor ID**.
- Round Trip request approval-ல் **vendor payout-ம் பொறுப்பாளரும் பதிவாகவே இல்லை** (HEAD code-லும் அப்படியே) → இரண்டும் பதிவாகும்.

## 4. நான் எடுத்த முடிவுகள் — உறுதிசெய்யவும்

1. **“Immediate”** = “Ride now” (booking செய்ததிலிருந்து pickup 40 நிமிடத்துக்குள், அல்லது office minimum notice + 10 நிமிடம், எது அதிகமோ),
   அல்லது pickup நேரம் இல்லாதது. Scheduled Local Pickup & Drop கடைசி 15 நிமிடத்தில் Local Duty-க்கு வரும் (இருந்த விதி). Scheduled Rental
   இனி கடைசி 15 நிமிடத்திலும் Bookings-ல்தான்.
2. **“Local Duty-க்குத் தயார்”:** Local Duty order list-க்கு running duty + Online தேவை. ஆனால் உடனடி request, Online driver-க்கு duty
   start செய்யாவிட்டாலும் ring ஆகும் (Owner Driver-ன் இருந்த flow; Vendor Driver-க்கும் அதே). “Duty ON ஆனவருக்கு மட்டும்” என்பது
   நிறுத்தி வைத்த Local Duty switch வேலை.
3. `all` duty-ஐ Vendor Driver நேரடியாக accept செய்வதால், புதிய Driver build-ல் **Round Trip “Request” button இனி வராது.**
4. `all` duty-ல் vendor-ன் படிக்காத penalty, அவருடைய driver-ஐயும் தடுக்கும். `drivers` duty-ல் driver-ன் penalty மட்டும் (முன்பு போல).
5. Release waves ON என்றால் Vendor Driver, driver wave-ல் வருவார் (vendor wave-ல் அல்ல).
6. **Priority groups Fixed payout + Drivers only-க்கு மட்டும்** (முன்பு அங்கீகரித்த விதி). All / Vendors-ல் குழுக்கள் இல்லை.
7. Vendor Driver no-show-க்கு தானாக penalty இல்லை; Vendor ID பதிவுடன் office review (இருந்த விதி). Vendor Driver bid செய்ய முடியாது (மாறவில்லை).
8. Labels: customer nav-ல் **“Outstation”** குழுத் தலைப்பு (உள்ளே One Way, Round Trip) அப்படியே. Local + Rental பக்கத் தலைப்பு “Local · Rental”.
   Marketing / SEO உரை, route pages, policy / legal உரை, AI chat அறிமுகம், GST invoice தரவு, பயன்பாட்டில் இல்லாத `PlanStep` மாற்றவில்லை.
   Customer receipt-ல் “service · tripType” பதிலாக ஒரே service பெயர்.
9. Driver app-ல் “fleet assigns your trips” வாசகம், driver தானும் accept செய்யலாம் என்று திருத்தப்பட்டது.

## 5. இந்த session-ல் மாற்றிய files

Working tree-ல் உள்ள மற்ற uncommitted files முந்தைய sessions-உடையவை; பாதுகாக்கப்பட்டன.

- **`functions/src/`:** `claims.ts`, `localShifts.ts`, `marketplace.ts`, `driverTripRequests.ts`, `domain/localShift.ts`, `domain/priorityScore.ts`
- **Rules / config:** `firestore.rules`, `functions/package.json` (test script)
- **`functions/test/`:** `partnerResponsibility.test.js` (புதிது, 26), `vendorDriverAudience.test.js`, `audienceAndRetry.test.js`, `priorityDispatch.test.js`
- **`driver/src/`:** `components/IncomingRequest.tsx`, `components/nx/{Duties,DriveHome}.tsx`, `context/DriverData.tsx`,
  `screens/{HomeScreen,MarketplaceScreen}.tsx`, `services/{driverService,localDutyService}.ts`, `types/driver.ts`, `utils/{dispatch,driverRole}.ts`
- **`driver/__tests__/`:** `incomingRequest.test.tsx`, `vendorDriverBoard.test.tsx`
- **`admin/src/services/priorityService.ts`**
- **`user/app/`:** `src/utils/tripLabel.ts` (புதிது), `__tests__/tripLabel.test.ts` (புதிது), `src/types/index.ts`, `src/services/rideService.ts`,
  `src/data/serviceCopy.ts`, `src/navigation/MainNavigator.tsx`, `src/components/{SiteFooter,TripReceipt,brand}.tsx`,
  `src/screens/{ActiveRide,ChooseRide,ConfirmBooking,LocalRentals,PaymentHistory,Trips}Screen.tsx`
- **`user/web/src/`:** `components/{Shell.tsx,serviceBar.ts}`, `i18n/ta.booking.ts`, `lib/{receipt,serviceCopy,services}.ts`,
  `pages/{AboutPage,TripsPage}.tsx`, `pages/book/{BookingForm,ChooseStep,DonePage,HeroRentalMap}.tsx`, `pages/book/content.ts`,
  `pages/localRentals/{LocalRentalsPage,OutstationDialog}.tsx`, `pages/ride/{RidePage,dialogs}.tsx`

## 6. உண்மையில் ஓடிய tests

| சோதனை | முடிவு |
|---|---|
| Functions build (`tsc`) | Pass |
| Emulator தேவையில்லாத backend tests (44 files) | **511 / 511** (தொடக்கத்தில் 43 files, 485 / 485) |
| `scripts/*.test.cjs` (9 files; ₹5,338.02 table / drawer / history உட்பட) | 146 / 146 |
| Admin `npm run typecheck`, vite build | Pass |
| Driver typecheck, web bundle | Pass |
| **Driver jest** | **171 / 179 — 8 fail** |
| Vendor typecheck, jest, web bundle (இந்த session-ல் code மாற்றம் இல்லை) | Pass, 75 / 75, Pass |
| Customer app typecheck, jest, web bundle | Pass, 104 / 104, Pass |
| Customer web typecheck, vite build | Pass |
| Customer web vitest | 107 / 107 tests pass; **`categories.test.ts` file load ஆகவில்லை** (import வழியாக `react-native`, parse error; முன்பே பதிவானது) |

Builds-ன் output scratchpad-க்கு; project `dist` மாறவில்லை. Customer web `npm run build`-ல் உள்ள SEO generation script ஓட்டவில்லை.

**Driver jest 8 failures-ன் காரணம்:** `localDuty.test.tsx` (7), `nx-render.test.tsx` (1) பழைய screen வாசகத்தை எதிர்பார்க்கின்றன
(“Ready when you are.”, “hourly rental NT-R”, “All categories” போன்றவை). அந்த வாசகம் 28–29 Nov-ல் commit ஆன UI redesign / பெயர்
மாற்றத்துக்குப் பின் app-ல் இல்லை; tests update ஆகவில்லை. இந்த session-ன் முதல் சுற்று driver edits-ஐ நீக்கி ஓட்டியபோதும் அதே 8 பெயர்கள்
fail ஆயின; இறுதி ஓட்டத்திலும் அதே பெயர்கள். **அவற்றை இந்த session-ல் சரிசெய்யவில்லை**, எனவே அந்தத் திரைகளில் automated பாதுகாப்பு குறைவு.

### Scratchpad audience cases (RULE1a, 1b, 1d, 2b)
| எப்போது | முடிவு |
|---|---|
| எந்த edit-க்கும் முன், அன்றைய current code | 7 / 7 pass (நான்கும் 15:25-லேயே fix ஆகியிருந்தன) |
| Fix-க்குப் பின், அதே file மாற்றாமல் | **6 / 7 — RULE2b fail.** அதன் test booking 5 மணி நேரம் கழித்துள்ள Rental; requirement 2-ன்படி அது இனி Bookings-ல்தான் |
| அதே cases, pickup 10 நிமிடம் + `createdAt` மட்டும் மாற்றி | 7 / 7 pass |

புதிய இடைவெளிகளைக் காட்டிய தனி probes (fix-க்கு முன் 11-ல் 9 fail) இப்போது `partnerResponsibility.test.js`-ல் நிரந்தரச் சோதனைகள்.

### மாற்றிய test எதிர்பார்ப்புகள் (புதிய விதிகளால்)
| Test | முன்பு | இப்போது |
|---|---|---|
| `priorityDispatch` 4f, `all` | Vendor Driver மறுப்பு | Accept; Vendor-க்கு payout; vendor மீண்டும் claim → “already”, மாற்றம் இல்லை |
| `vendorDriverAudience`, `audienceAndRetry` board tests | 5 மணி நேரம் கழித்துள்ள Rental board-ல் | உடனடி booking பயன்படுத்தப்படுகிறது (`createdAt`, driver location சேர்ப்பு) |
| `incomingRequest`: 60 நிமிடத்தில் Airport | Bookings அல்ல | Bookings |
| `incomingRequest`: Vendor Driver, audience இல்லாத duty | ring ஆகாது | ring ஆகும்; `vendors` duty-க்கு மட்டும் அமைதி |
| `vendorDriverBoard`: Owner Driver Bookings | உடனடி Local / Rental உண்டு | இல்லை |

## 7. Verify ஆகாதவை — deployment-க்கு முன் அவசியம்

### Emulator (Java install ஆகவில்லை; எதுவும் ஓடவில்லை)
- **Firestore security rules** (மாற்றிய driver / vendor driver read விதி உட்பட) — brackets சமநிலையை மட்டுமே பார்த்தேன்.
- Driver app-ன் புதிய query (`status in` + `audience in`) மற்றும் indexes.
- 30 `*.e2e.test.js`. **ஓட்டும் முன் update தேவை:** `integration.e2e.test.js` (சுமார் வரி 171), `_tmp_publish.e2e.test.js` Vendor Driver
  accept-க்கு `employee-denied` எதிர்பார்க்கின்றன.
- உண்மையான **concurrent accept**, **priority fallback timer**, **Auto Publish retry**. In-memory tests transactions-ஐ ஒன்றன்பின் ஒன்றாக
  ஓட்டுகின்றன; அவை logic-ஐ மட்டுமே நிரூபிக்கின்றன.

### Phone / staging (எதுவும் ஓடவில்லை)
- Owner Driver, Vendor Driver: ring → accept; Local Duty list; Bookings; Bidding card; priority countdown / decline / “Duty already taken”.
- Vendor app: Vendors-only claim → assign → driver-ன் My Trips.
- Customer web / app: Diesel / CNG தேர்வு click, புதிய labels (English, Tamil), receipt.
- Admin: Auto Publish settings, Publish drawer, Fuel filter, narrow screen (உண்மையான backend உடன்; Admin UI harness project-ல் இல்லை).
- Push notifications, Vercel Queues / Cloud Tasks, cron.

### Live settings / data (படிக்க மட்டும்; மாற்ற தனி அனுமதி)
1. `settings/operations.dutyRelease.enabled` ON என்றால் Priority OFF-ல் “எல்லாருக்கும் உடனே” நடக்காது (waves). வேண்டாம் என்றால் OFF.
2. **ஏற்கனவே உள்ள Bidding offers-ல் `lastCounterRate`** அடுத்த bid வரும்வரை இருக்கும்; புதிய rules driver-க்கு Bidding offers-ஐ
   படிக்க அனுமதிக்கின்றன. Deploy-க்கு முன் அந்த field-ஐ நீக்க வேண்டும் (live data மாற்றம்).
3. `fulfilmentRoute: 'driver'` ஆகி vendor payout இல்லாத bookings (Round Trip approval வழி) உள்ளனவா பார்க்கவும்.
   `requestRoundTripDuty`, `decideDriverTripRequest` API allow-list (`registry.ts`)-ல் இல்லை (HEAD-லும் இல்லை), எனவே இருக்க வாய்ப்பு
   குறைவு. Allow-list-ல் சேர்ப்பதா, request screens-ஐ நீக்குவதா என்று தீர்மானிக்கவும்.

## 8. Deploy வரிசை (அனுமதி பெற்ற பின்)

1. **Functions, `firestore.rules`, indexes, புதிய Driver build, Vendor build ஒன்றாக.** பழைய Driver / Vendor builds-ன் open duty queries
   புதிய rules-ல் மறுக்கப்படும்; புதிய Driver query பழைய rules-ல் Vendor Driver-க்கு மறுக்கப்படும்.
2. Admin functions-உடன் (Auto Publish setting). Customer web / app builds (fuel, labels).
3. Deploy ஆனதும் periodic job-ஐ ஒருமுறை ஓட்டவும் (`audience: 'all'` backfill); scheduled job / cron உண்மையில் ஓட வேண்டும்.
4. Deploy-க்கு முன் publish ஆன offers-ல் `rideNow` இல்லை; publish நேரத்தை வைத்து மதிப்பிடப்படும்.
5. Priority, phone-ல் சோதித்த பிறகே service வாரியாக ON.
6. GST fixes-ன் தனி gates: `GST_FIX_REPORT_2026-11-29.md` (workspace root).

## 9. தனியாகத் தீர்மானிக்க வேண்டியவை (தொடவில்லை)

- Bid auto-assign; Vendor Driver Local Duty ON/OFF switch; பழைய Local Duty removal; Vendor Driver bidding.
- Vendor Driver ஒரு order-ஐ Local Duty-ல் hand back செய்தால் அது Vendor-க்கே `Confirmed` ஆகத் திரும்பும். Open Duties-க்குப் போக வேண்டுமா?
- **Owner Driver-ன் Local Duty list இன்னும் app-லேயே உருவாகிறது.** தூரம் எப்போதும் “2 km”; coordinates / trip km / vehicle இல்லாத
  இடங்களில் மாதிரி மதிப்புகள்; pickup பகுதி city பெயரால் வடிகட்டப்படுகிறது, radius-ஆல் அல்ல. அதன் வேலை செய்யும் flow-ஐப் பாதுகாக்க
  மாற்றவில்லை. Vendor Driver போல server board-க்கு இணைப்பது பரிந்துரை.
