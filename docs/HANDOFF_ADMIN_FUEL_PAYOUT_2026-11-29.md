# Handoff: Admin UI, Fuel, Payout (29 Nov 2026, சுமார் 15:00 IST)

நிலை: **commit செய்யவில்லை, deploy செய்யவில்லை.** Publish, audience, priority, retry பற்றிய முந்தைய குறிப்பு:
`HANDOFF_AUTO_PUBLISH_PRIORITY_2026-11-29.md`.

## உறுதியான விதி
**Option B final** (பயனர் உறுதி): தகுதியுள்ள Vendor Driver, Drivers-only duty-ஐ Driver App-ல் accept செய்யலாம். Trip அவருக்கு
assign ஆகும்; payout அவருடைய vendor-க்கு ஒருமுறை (`vendorPayout`; `driverPayout` இல்லை). இதன் code-ஐ priority session எழுதியது;
இந்தச் சுற்றில் மாற்றவில்லை; அதன் backend tests pass.

## தொடங்கும் முன்
- `Nesam_Cabs`-ல் பல sessions ஒரே working tree-ஐப் பகிர்கின்றன. `ListAgents`, `git status` பார்த்து file ownership முடிவு செய்யவும்.
- Commit ஆகாத வேலை நிறைய உள்ளது: `git checkout` செய்யக் கூடாது; marker வைத்து block-ஐ மாற்றக் கூடாது.

## செய்தவை
- **Booking Rules → Booking automation:** Auto Publish switch (default OFF), Apply to, Publish mode, Publish to, save bar-ல் ஒரு வரி summary.
  Auto Approve தனியாகவே இயங்கும்.
- **Publish drawer:** pickup, route, `Trip type · Vehicle · Fuel`, Booking ID; Fixed / Bidding-க்குப் பொருந்தும் fields மட்டும்;
  Included / Extra terms மூடிய section (ஒரு வரி summary); “Payout review required” போன்ற காரணம்; auto publish திட்டமிட்ட mode / audience
  முன்தேர்வு.
- **Payout:** table, drawer, backend மூன்றும் `pricing.partner.basePaise` (அல்லது அதே commission கணக்கு). Drawer இனி round செய்யாது.
  மாற்றாத தொகை server-க்கு அனுப்பப்படாது (`keepPayout` / tariff). Override முழு ரூபாயில் (server விதி); அப்போது “Suggested payout”,
  “Publish payout” தனித்தனியாக. `rupee()` இப்போது ₹5,338.50 என எழுதும்.
- **ஒரே publish:** drawer-ம் Marketplace “Post booking”-ம் `republish: false` அனுப்புகின்றன.
- **Bids:** “View dispatch” இனி server save செய்யும் `submittedAt` / `vendorCounterRate`-ஐப் படிக்கிறது (முன்பு `createdAt` / `amount`).
  Winner selection பழைய `awardMarketplaceBid` தான். “Auto allocate” வாசகம் நீக்கப்பட்டது: server-ல் தானாக ஒதுக்கும் code இல்லை.
  Vendor bids, Marketplace பக்கங்களிலும் paise round ஆகாது.
- **History:** Booking details → Activity-ல் manual / automatic, mode, audience, payout, நேரம், தோல்விக் காரணம். Local auto release event-ம்
  mode, audience பதிவு செய்கிறது.
- **Fuel:** புதிய booking (customer, office, multicity conversion) `fuelType: 'cng' | 'diesel'` save செய்கிறது. Auto, Bike-க்கு எதுவும்
  save ஆகாது. பழைய booking “Not specified”. Table / cards / details / drawer / CSV / More filters → Fuel type. Assigned vehicle fuel
  வேறானால் தனியாகக் காட்டப்படும். Customer fare, GST, checkout கணக்கு மாறவில்லை.
- **Table:** ஒரு row-க்கு ஒரு primary action + ⋯ menu (Approve / Publish / View dispatch / Assign / Review / View booking). Mobile எண்
  Details-ல் (search வேலை செய்யும்). 1280px-க்குக் கீழே cards; அகலமான tabs-ல் Actions column நிலையாக இருக்கும்.

### ஒரு தீர்மானம் (சரிபார்க்கவும்)
CNG அல்லாத car booking எல்லாம் `diesel` எனப் பதிகிறது; customer web இந்தக் கட்டணத்தை “Diesel” என்றும் app “Diesel / Petrol” என்றும்
காட்டுகிறது. CNG தேர்வே இல்லாத பயணங்களும் (உதா. hourly rental) இதில் அடங்கும். வேறு விதி வேண்டுமானால் `functions/src/domain/fuel.ts`.

## இந்தச் சுற்றில் மாறிய files
- `admin/src/`: `domain/{publishing(புதிது),fuel(புதிது),officeStage,bookingRules}.ts`, `services/bookingOpsService.ts`,
  `components/{BookingRulesCard.tsx, booking/{DutyDrawers,OfficeCells,BookingHistory(புதிது)}.tsx, dashboard/OfficeDashboard.tsx}`,
  `pages/{Bookings,BookingDetails,Dashboard,Marketplace,VendorBids}.tsx`, `index.css`; `admin/package.json` (`test:publishing`)
- `functions/src/`: `domain/fuel.ts` (புதிது), `commerce.ts`, `adminBookings.ts`, `multicityConversion.ts`, `marketplace.ts`
- Tests: `functions/test/bookingFuel.test.js` (புதிது), `autoPublishPriority.test.js`, `adminCng.e2e.test.js` (standard booking இனி `diesel`;
  ஓட்டவில்லை), `scripts/admin-publishing.test.cjs` (புதிது), `functions/package.json`

## சோதனை முடிவுகள் (14:53–14:56)
| சோதனை | முடிவு |
|---|---|
| Functions build (`tsc`) | Pass |
| Emulator தேவையில்லாத backend tests (42 files) | 471 / 471 |
| Admin typecheck, build | Pass |
| `scripts/*.test.cjs` (9 files) | 146 / 146 |
| UI checks, headless Chrome (390, 1100, 1280, 1366, 1440, 1920px) | 75 / 75 |
| Driver typecheck | Pass |
| Driver jest | 162 / 170. **8 fail** (`localDuty`, `nx-render`: screen வாசகம்). 12:00 சுற்றில் அந்தச் சுற்றின் driver edits-ஐ நீக்கியும் இதே பெயர்கள் fail ஆயின |
| Vendor typecheck, jest | Pass, 75 / 75 |

UI checks உண்மையான Admin components-ஐ மாதிரி data-வுடன் தனி harness-ல் (project-க்கு வெளியே) ஓட்டின; sign-in, Firestore, API stub.

## Verify ஆகாதவை
- **Java install ஆகவில்லை:** emulator, security rules tests, 30 `*.e2e.test.js` files ஓடவில்லை. அதனால் audience read rules, partner list
  queries, indexes, உண்மையான concurrent transactions சோதிக்கப்படவில்லை (in-memory database transactions-ஐ ஒன்றன்பின் ஒன்றாக ஓட்டும்).
- உண்மையான backend-உடன் staging browser சோதனை; customer web / app-லிருந்து `createBooking` fuel (office `createAdminBooking` மட்டும்
  callable வழியாகச் சோதிக்கப்பட்டது); phone-ல் Driver / Vendor app; Vercel Queues / Cloud Tasks timer; push delivery.

## Deploy செய்யும்போது (அனுமதி பெற்ற பின்)
1. Admin-உம் functions-உம் ஒன்றாகப் போக வேண்டும்: பழைய API Auto Publish setting-ஐப் புறக்கணிக்கும்.
2. Partner queries / rules `audience` கேட்கின்றன: பழைய Driver / Vendor builds open duty list பெறாது.
3. Deploy ஆனதும் periodic job-ஐ ஒருமுறை ஓட்டவும் (`audience: 'all'` backfill); scheduled job / cron உண்மையில் ஓட வேண்டும்.
4. Priority-ஐ service-வாரியாக ON செய்யும் முன் driver app-ன் priority UI-ஐ phone-ல் சோதிக்கவும்.

## காத்திருக்கும் வேலை (இந்தப் பணியின் scope-க்கு வெளியே)
`complete-project-36` பதிவு செய்தவை: bidding Local-க்கு வேண்டாம், bid auto-assign, bids பிறர் பார்க்காதது (`lastCounterRate`),
vendor driver local-duty ON/OFF, vendor-planned local duty நீக்கம்; ஒரு audience gap (அதன் session-ல் விவரம்). இவற்றில் சில இப்போதைய
Auto Publish Bidding விதியுடன் மோதலாம் — தொடங்கும் முன் பயனருடன் உறுதிசெய்யவும்.
