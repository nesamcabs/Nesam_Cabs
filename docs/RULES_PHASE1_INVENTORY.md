# NESAM Cabs — Rule inventory (Phase 1)

Generated 2026-12-01 from the **uncommitted working tree**. 191 rules. Line numbers are found by a script from the text of each rule's own line, so they shift if that file is edited.

- **Value** is the code default or fixed value. **Live saved values were not read** (no production access).
- **Limits** are the server's limits unless the cell says otherwise.
- **Applications** is derived from the rule's roles and source files. It is not a screen-by-screen check.
- There is no Admin Windows EXE source in this project, so no rule lists it.
- **Effective date, last modified, modified by, history and reset** depend on where a rule is stored. See "Change tracking by source" in [the audit report](RULES_PHASE1_AUDIT.md).

**Enforced by:** SRV server function · RULES database or storage rules · JOB scheduled server job · APP partner or customer app only · UI admin screen only · NONE not enforced.
**Plan:** **L** show locked · **K** keep the value where it is stored and edit or link it from the control centre · **E** make editable (needs approval) · **R** restricted editing · **D** needs your decision · **FIX** defect.
**Roles:** O owner driver · V vendor · VD vendor driver · VH vehicle · C customer · S office staff.

## Role pages (the same rules filtered by role, no copied values)

| Role page | Own rules (this role only) | Shared with another partner role |
|---|---|---|
| Owner driver (84) | R006, R030, R031, R034 | R001, R002, R003, R004, R005, R007, R032, R033, R035, R038, R039, R042, R045, R048, R049, R050, R051, R052, R053, R054, R055, R056, R057, R058, R072, R074, R075, R076, R077, R078, R079, R080, R081, R082, R083, R084, R087, R091, R093, R098, R099, R100, R101, R102, R103, R104, R105, R106, R108, R109, R110, R111, R113, R127, R128, R129, R132, R133, R135, R136, R138, R139, R144, R145, R147, R148, R149, R150, R151, R152, R153, R154, R155, R156, R158, R159, R161, R168, R173, R178 |
| Vendor (56) | R009, R010, R011, R012, R013, R014, R036, R037, R046, R134, R146, R181, R182, R183, R184 | R008, R015, R029, R038, R039, R040, R041, R045, R072, R080, R081, R082, R087, R093, R108, R109, R110, R113, R127, R128, R129, R132, R133, R135, R136, R138, R139, R145, R147, R148, R149, R150, R151, R152, R153, R154, R155, R156, R158, R159, R161 |
| Vendor driver (54) | R017, R018, R019, R020 | R002, R003, R004, R005, R007, R008, R016, R035, R039, R045, R048, R049, R050, R051, R052, R053, R054, R055, R056, R057, R058, R072, R074, R075, R076, R077, R078, R079, R081, R082, R083, R084, R091, R098, R099, R100, R101, R102, R103, R104, R105, R106, R111, R144, R148, R150, R159, R168, R173, R178 |
| Vehicle (23) | R021, R022, R023, R024, R025, R026, R027, R028, R043, R119 | R001, R002, R008, R015, R016, R029, R032, R033, R040, R041, R042, R045, R084 |

Rules marked role "All" are shared by every role page and are not repeated above.

## Driver Rules (7)

| ID | Rule | Value / default | Limits | Roles | Services | Enforced by | Applications | Changed today at | Plan | Defined at | Enforced / used at |
|---|---|---|---|---|---|---|---|---|---|---|---|
| R001 | Cab category an owner driver may take | Own category and all below (Hatchback&lt;Sedan&lt;Ertiga&lt;Carens&lt;Innova&lt;Crysta); Ertiga, Carens, Innova also SEE one above | fixed order | O, VH | All | SRV+APP | Server, Driver, Admin, Vendor | Code only | **L** | [domain/cabTier.ts:16](../functions/src/domain/cabTier.ts#L16) | [eligibility.ts:57](../functions/src/eligibility.ts#L57) |
| R002 | Auto and Bike take only their own duties | Own category only | - | O, VD, VH | All | SRV | Server, Driver, Admin, Vendor | Code only | **L** | [domain/eligibility.ts:27](../functions/src/domain/eligibility.ts#L27) | [eligibility.ts:57](../functions/src/eligibility.ts#L57) |
| R003 | Suspended or unapproved driver cannot work | Refused | - | O, VD | All | SRV | Server, Driver | Code only | **L** | [eligibility.ts:63](../functions/src/eligibility.ts#L63) | [trips.ts:74](../functions/src/trips.ts#L74) |
| R004 | Licence must stay valid until the trip ends | Refused otherwise | - | O, VD | All | SRV | Server, Driver | Code only | **L** | [eligibility.ts:67](../functions/src/eligibility.ts#L67) | [eligibility.ts:69](../functions/src/eligibility.ts#L69) |
| R005 | Driver minimum age | NO RULE: an age helper exists but nothing calls it | - | O, VD | - | NONE | Driver | - | **D** | [validation/kyc.ts:23](../driver/src/validation/kyc.ts#L23) | - |
| R006 | Owner driver's own duty switches and Go-To | Chosen on the phone; office cannot see them | - | O | All | APP | Driver | Device only | **L** | [services/drivePrefs.ts:30](../driver/src/services/drivePrefs.ts#L30) | - |
| R007 | Go-To: "on the way" thresholds | arrive within 8 km; at least 5 km closer; 10 km detour slack | - | O, VD | All | APP | Driver | Code only | **L** | [utils/goTo.ts:8](../driver/src/utils/goTo.ts#L8) | [utils/goTo.ts:10](../driver/src/utils/goTo.ts#L10) |

## Vendor Rules (8)

| ID | Rule | Value / default | Limits | Roles | Services | Enforced by | Applications | Changed today at | Plan | Defined at | Enforced / used at |
|---|---|---|---|---|---|---|---|---|---|---|---|
| R008 | Vendor documents gate | Identity, RC, insurance, vehicle photo; plus FC and permit unless every vehicle is a bike | fleet-level (any file counts) | V, VD, VH | All | SRV+RULES+APP | Server, DB rules, Vendor, Driver, Admin | Code only | **L** | [domain/vendorDocs.ts:13](../functions/src/domain/vendorDocs.ts#L13) | [claims.ts:45](../functions/src/claims.ts#L45) |
| R009 | Vendor never sees the customer's number | Always masked | - | V | All | SRV | Server, Vendor | Code only | **L** | [contacts.ts:77](../functions/src/contacts.ts#L77) | [contacts.ts:77](../functions/src/contacts.ts#L77) |
| R010 | Vendor cannot see immediate Local / Rental work | Drivers only | - | V | Local, Rental | SRV | Server, Vendor | Code only | **L** | [domain/localShift.ts:24](../functions/src/domain/localShift.ts#L24) | [marketplace.ts:643](../functions/src/marketplace.ts#L643) |
| R011 | Vendor Local Duty | Removed; creating one is refused | - | V | Local, Rental | SRV | Server, Vendor | Code only | **L** | [localShifts.ts:123](../functions/src/localShifts.ts#L123) | [localShifts.ts:123](../functions/src/localShifts.ts#L123) |
| R012 | Deadline to give an accepted duty to a driver | 2 h after accepting, not later than 1 h before pickup | 0-72 h each; window &gt; 0 | V | All | SRV+JOB | Server, Vendor | Fare Settings → Rules & penalties | **K** | [domain/bookingRules.ts:28](../functions/src/domain/bookingRules.ts#L28) | [partnerOps.ts:955](../functions/src/partnerOps.ts#L955) |
| R013 | Vendor counter-bid ceiling in the app | At most 3 times the offer | - | V | All | APP | Vendor | Code only | **D** | [services/vendorService.ts:62](../vendor/src/services/vendorService.ts#L62) | [services/vendorService.ts:248](../vendor/src/services/vendorService.ts#L248) |
| R014 | Vendor invitation validity | 72 h | 1-168 h | V | - | SRV | Server, Vendor | Chosen per invite | **L** | [vendorOnboarding.ts:20](../functions/src/vendorOnboarding.ts#L20) | [vendorOnboarding.ts:90](../functions/src/vendorOnboarding.ts#L90) |
| R015 | Fleet size on one application | At most 100 vehicles | - | V, VH | - | RULES | DB rules, Vendor, Admin, Driver | Code only | **L** | [firestore.rules:379](../firestore.rules#L379) | [firestore.rules:379](../firestore.rules#L379) |

## Vendor Driver Rules (5)

| ID | Rule | Value / default | Limits | Roles | Services | Enforced by | Applications | Changed today at | Plan | Defined at | Enforced / used at |
|---|---|---|---|---|---|---|---|---|---|---|---|
| R016 | Category a vendor driver may take | Only the paired vehicle's category | - | VD, VH | All | SRV+APP | Server, Driver, Admin, Vendor | Code only | **L** | [domain/cabTier.ts:7](../functions/src/domain/cabTier.ts#L7) | [eligibility.ts:57](../functions/src/eligibility.ts#L57) |
| R017 | Vendors-only duties are closed to vendor drivers | Refused; arrives only when the vendor assigns it | - | VD | All | SRV | Server, Driver | Code only | **L** | [domain/publishing.ts:24](../functions/src/domain/publishing.ts#L24) | [localShifts.ts:596](../functions/src/localShifts.ts#L596) |
| R018 | Duty types switched off by the office (general and per driver) | All six on | local, rental, one way, round trip, multicity, airport | VD | All | SRV | Server, Driver | Vendor Drivers &gt; Duty types (direct browser write, no audit) | **K** | [domain/vendorDriverDuties.ts:13](../functions/src/domain/vendorDriverDuties.ts#L13) | [localShifts.ts:584](../functions/src/localShifts.ts#L584) |
| R019 | No wallet or payout rights | Refused | - | VD | All | SRV | Server, Driver | Code only | **L** | [ledger.ts:201](../functions/src/ledger.ts#L201) | [ledger.ts:201](../functions/src/ledger.ts#L201) |
| R020 | Dues are settled by the vendor | Refused for the driver | - | VD | All | SRV | Server, Driver | Code only | **L** | [partnerOps.ts:673](../functions/src/partnerOps.ts#L673) | [partnerOps.ts:673](../functions/src/partnerOps.ts#L673) |

## Vehicle Rules (9)

| ID | Rule | Value / default | Limits | Roles | Services | Enforced by | Applications | Changed today at | Plan | Defined at | Enforced / used at |
|---|---|---|---|---|---|---|---|---|---|---|---|
| R021 | Which vehicle class may serve which duty class | sedan&gt;sedan; suv/innova/crysta classes serve lower classes; auto&gt;auto; bike&gt;bike | fixed matrix | VH | All | SRV | Server, Admin, Driver, Vendor | Code only | **L** | [domain/eligibility.ts:19](../functions/src/domain/eligibility.ts#L19) | [eligibility.ts:32](../functions/src/eligibility.ts#L32) |
| R022 | Passenger seats must cover the booking | Refused otherwise | - | VH | All | SRV | Server, Admin, Driver, Vendor | Code only | **L** | [domain/eligibility.ts:84](../functions/src/domain/eligibility.ts#L84) | [eligibility.ts:32](../functions/src/eligibility.ts#L32) |
| R023 | Office may give a duty to another category | Allowed with customer agreement and a 10-character record | - | S, VH | All | SRV | Server, Admin, Driver, Vendor | Code only | **L** | [eligibility.ts:38](../functions/src/eligibility.ts#L38) | [bookingOps.ts:472](../functions/src/bookingOps.ts#L472) |
| R024 | Vehicle papers must stay valid until the trip ends | Insurance, FC, permit, PUC, registration (when a date is saved) | - | VH | All | SRV | Server, Admin, Driver, Vendor | Code only | **L** | [eligibility.ts:42](../functions/src/eligibility.ts#L42) | [eligibility.ts:45](../functions/src/eligibility.ts#L45) |
| R025 | Vehicle must be approved and in service | docStatus Approved; not Inactive, Maintenance or Accident Hold | - | VH | All | SRV | Server, Admin, Driver, Vendor | Code only | **L** | [marketplace.ts:138](../functions/src/marketplace.ts#L138) | [marketplace.ts:139](../functions/src/marketplace.ts#L139) |
| R026 | Vehicle manufacturing year | 1990 to current year | - | VH | - | APP only (server does not check) | Admin, Driver, Vendor | Code only | **D** | [domain/vehicleYear.ts:4](../admin/src/domain/vehicleYear.ts#L4) | [fleet/VehicleForm.tsx:225](../vendor/src/components/fleet/VehicleForm.tsx#L225) |
| R027 | Vehicle age limit per service | NO RULE found | - | VH | - | NONE | Admin, Driver, Vendor | - | **D** | [domain/vehicleYear.ts:2](../admin/src/domain/vehicleYear.ts#L2) | - |
| R028 | Admin "Expiring" badge on Vehicles page | 30 days, fixed (does not follow Rules & Limits) | - | VH | - | APP | Admin, Driver, Vendor | Code only | **E** | [services/vehicleService.ts:27](../admin/src/services/vehicleService.ts#L27) | [services/vehicleService.ts:169](../admin/src/services/vehicleService.ts#L169) |
| R029 | Vehicle availability planning horizon | 90 days ahead | - | VH, V | - | SRV | Server, Admin, Driver, Vendor | Code only | **L** | [partnerOps.ts:499](../functions/src/partnerOps.ts#L499) | [partnerOps.ts:499](../functions/src/partnerOps.ts#L499) |

## Registration & KYC Rules (10)

| ID | Rule | Value / default | Limits | Roles | Services | Enforced by | Applications | Changed today at | Plan | Defined at | Enforced / used at |
|---|---|---|---|---|---|---|---|---|---|---|---|
| R030 | Owner driver step 1 papers | Selfie, licence number and expiry, licence front and back | - | O | - | APP + office approval | Driver | Code only | **L** | [validation/kyc.ts:101](../driver/src/validation/kyc.ts#L101) | [validation/kyc.ts:107](../driver/src/validation/kyc.ts#L107) |
| R031 | Aadhaar check | Optional; if typed, 12 digits with checksum | - | O | - | APP | Driver | Code only | **L** | [validation/kyc.ts:45](../driver/src/validation/kyc.ts#L45) | [validation/kyc.ts:113](../driver/src/validation/kyc.ts#L113) |
| R032 | Vehicle auto-detection from register | OFF: partner types the plate and picks a car type | on/off | O, VH | - | APP | Driver, Admin, Vendor | Code only | **L** | [validation/kyc.ts:71](../driver/src/validation/kyc.ts#L71) | [screens/RegistrationScreen.tsx:281](../driver/src/screens/RegistrationScreen.tsx#L281) |
| R033 | Owner vehicle types offered at registration | Cars only (no Auto, no Bike) | - | O, VH | - | APP | Driver, Admin, Vendor | Code only | **D** | [screens/RegistrationScreen.tsx:28](../driver/src/screens/RegistrationScreen.tsx#L28) | [screens/RegistrationScreen.tsx:432](../driver/src/screens/RegistrationScreen.tsx#L432) |
| R034 | Vehicle register look-up limit | 10 per hour; result cached 12 h | - | O | - | SRV | Server, Driver | Code only | **L** | [vehicleLookup.ts:26](../functions/src/vehicleLookup.ts#L26) | [vehicleLookup.ts:26](../functions/src/vehicleLookup.ts#L26) |
| R035 | New driver account starts unapproved | Pending unless the office pre-approved the invite; no bank, identity or history fields | - | O, VD | - | RULES | DB rules, Driver | Code only | **L** | [firestore.rules:481](../firestore.rules#L481) | [firestore.rules:485](../firestore.rules#L485) |
| R036 | New vendor account | Starts as draft or pending review; one phone, one role | - | V | - | RULES | DB rules, Vendor | Code only | **L** | [firestore.rules:410](../firestore.rules#L410) | [firestore.rules:421](../firestore.rules#L421) |
| R037 | Pre-approved vendor phone | Goes straight to Approved on first submit | - | V | - | RULES | DB rules, Vendor | Vendor invitation | **L** | [firestore.rules:364](../firestore.rules#L364) | [firestore.rules:383](../firestore.rules#L383) |
| R038 | Account number format | 8 to 20 digits | - | O, V | - | SRV | Server, Driver, Vendor | Code only | **L** | [partnerOps.ts:246](../functions/src/partnerOps.ts#L246) | [partnerOps.ts:246](../functions/src/partnerOps.ts#L246) |
| R039 | Partner link verification code | 5 min; resend 60 s; 5 tries; 5 sends per hour | - | O, VD, V | - | SRV | Server, Driver, Vendor | Code only | **L** | [partnerLinks.ts:26](../functions/src/partnerLinks.ts#L26) | [partnerLinks.ts:29](../functions/src/partnerLinks.ts#L29) |

## Document Rules (9)

| ID | Rule | Value / default | Limits | Roles | Services | Enforced by | Applications | Changed today at | Plan | Defined at | Enforced / used at |
|---|---|---|---|---|---|---|---|---|---|---|---|
| R040 | Bike documents (vendor) | RC, insurance, front photo, back photo | - | V, VH | - | APP + admin review; fleet gate on server | Vendor, Admin, Driver | Code only | **L** | [services/onboardingService.ts:321](../vendor/src/services/onboardingService.ts#L321) | [domain/verificationDocs.ts:149](../admin/src/domain/verificationDocs.ts#L149) |
| R041 | Car and auto documents (vendor onboarding) | RC, insurance, FC, permit, vehicle photo, with validity dates | - | V, VH | - | APP + admin review | Vendor, Admin, Driver | Code only | **L** | [services/onboardingService.ts:312](../vendor/src/services/onboardingService.ts#L312) | [onboarding/OnboardingWizard.tsx:562](../vendor/src/screens/onboarding/OnboardingWizard.tsx#L562) |
| R042 | Owner driver vehicle documents | RC, insurance, FC, permit, front photo for EVERY vehicle | - | O, VH | - | APP | Driver, Admin, Vendor | Code only | **D** | [validation/kyc.ts:133](../driver/src/validation/kyc.ts#L133) | [validation/kyc.ts:136](../driver/src/validation/kyc.ts#L136) |
| R043 | Fleet vehicle approval papers (admin) | Car/auto: RC, insurance, permit (FC optional). Bike: RC, insurance, 2 photos | - | VH, S | - | UI only | Admin, Driver, Vendor | Code only | **D** | [services/vehicleService.ts:185](../admin/src/services/vehicleService.ts#L185) | [services/vehicleService.ts:233](../admin/src/services/vehicleService.ts#L233) |
| R044 | Every uploaded document must be approved one by one | Approve blocked until all required are checked | - | S | - | UI only | Admin | Code only | **L** | [domain/verificationDocs.ts:220](../admin/src/domain/verificationDocs.ts#L220) | [domain/verificationDocs.ts:232](../admin/src/domain/verificationDocs.ts#L232) |
| R045 | Expiry reminder days | 20, 7, 3 and 1 days before, and on expiry | fixed list | O, V, VD, VH | - | JOB | Server, Driver, Vendor, Admin | Code only | **E** | [jobs.ts:152](../functions/src/jobs.ts#L152) | [jobs.ts:167](../functions/src/jobs.ts#L167) |
| R046 | "Expiring soon" label (vendor app) | 30 days | 7-90 | V | - | APP | Vendor | Rules & Limits page | **K** | [domain/partnerRules.ts:27](../functions/src/domain/partnerRules.ts#L27) | [fleet/logic.ts:34](../vendor/src/screens/fleet/logic.ts#L34) |
| R047 | Upload size and type (general) | Under 10 MB; image or PDF | - | All | - | RULES | DB rules, Admin, Driver, Vendor, Customer | Code only | **L** | [storage.rules:56](../storage.rules#L56) | [storage.rules:54](../storage.rules#L54) |
| R048 | Trip and duty verification photo | JPEG, 10 KB to 8 MB | - | O, VD | - | RULES+SRV | Server, DB rules, Driver | Code only | **L** | [domain/verification.ts:39](../functions/src/domain/verification.ts#L39) | [storage.rules:182](../storage.rules#L182) |

## Duty & Shift Rules (10)

| ID | Rule | Value / default | Limits | Roles | Services | Enforced by | Applications | Changed today at | Plan | Defined at | Enforced / used at |
|---|---|---|---|---|---|---|---|---|---|---|---|
| R049 | On Duty area radius | 15 km | 3-60 | O, VD | Local, Rental | SRV | Server, Driver | Rules & Limits page | **K** | [domain/partnerRules.ts:11](../functions/src/domain/partnerRules.ts#L11) | [localShifts.ts:154](../functions/src/localShifts.ts#L154) |
| R050 | Longest local duty | 16 h | 4-16 | O, VD | Local, Rental | SRV | Server, Driver | Rules & Limits page | **K** | [domain/partnerRules.ts:25](../functions/src/domain/partnerRules.ts#L25) | [localShifts.ts:150](../functions/src/localShifts.ts#L150) |
| R051 | Shortest duty / plan ahead / early start | 1 h / 7 days / 30 min | - | O, VD | Local, Rental | SRV | Server, Driver | Code only | **L** | [domain/localShift.ts:142](../functions/src/domain/localShift.ts#L142) | [domain/localShift.ts:227](../functions/src/domain/localShift.ts#L227) |
| R052 | Orders a driver may hold | 2 (current + next) | 1-2 | O, VD | Local, Rental | SRV+APP | Server, Driver | Rules & Limits page | **K** | [domain/partnerRules.ts:21](../functions/src/domain/partnerRules.ts#L21) | [domain/localShift.ts:254](../functions/src/domain/localShift.ts#L254) |
| R053 | A rental keeps the car | No other order during a rental; start next order before a rental | - | O, VD | Rental | SRV+APP | Server, Driver | Code only | **L** | [domain/localShift.ts:251](../functions/src/domain/localShift.ts#L251) | [domain/localShift.ts:258](../functions/src/domain/localShift.ts#L258) |
| R054 | Hand-backs per duty | 3 | 0-10 (office exempt) | O, VD | Local, Rental | SRV | Server, Driver | Rules & Limits page | **K** | [domain/partnerRules.ts:23](../functions/src/domain/partnerRules.ts#L23) | [localShifts.ts:745](../functions/src/localShifts.ts#L745) |
| R055 | Selfie to go On Duty | On; once a day for Local and Rental | on/off; 1-6 per day | O, VD | Local, Rental | SRV | Server, Driver | Fare Settings &gt; Driver verification | **K** | [domain/selfieRules.ts:20](../functions/src/domain/selfieRules.ts#L20) | [localShifts.ts:184](../functions/src/localShifts.ts#L184) |
| R056 | Duty area tolerance | 2 km beyond the radius | - | O, VD | Local, Rental | SRV+APP | Server, Driver | Code only | **L** | [localShifts.ts:53](../functions/src/localShifts.ts#L53) | [localShifts.ts:590](../functions/src/localShifts.ts#L590) |
| R057 | Local order board | 40 orders; overdue shown for 90 min | - | O, VD | Local, Rental | SRV | Server, Driver | Code only | **L** | [domain/localShift.ts:154](../functions/src/domain/localShift.ts#L154) | [domain/localShift.ts:156](../functions/src/domain/localShift.ts#L156) |
| R058 | Going online | Offline driver cannot take orders | - | O, VD | Local, Rental | SRV | Server, Driver | Code only | **L** | [localShifts.ts:529](../functions/src/localShifts.ts#L529) | [localShifts.ts:529](../functions/src/localShifts.ts#L529) |

## Booking Rules (13)

| ID | Rule | Value / default | Limits | Roles | Services | Enforced by | Applications | Changed today at | Plan | Defined at | Enforced / used at |
|---|---|---|---|---|---|---|---|---|---|---|---|
| R059 | Booking notice and horizon | 30 min notice; 30 days ahead | 0-10080 min; 1-365 days | C | All | SRV | Server, Customer (Nesam web + mobile, People Taxi, One Way) | Settings → Operations & Security (browser write) and Settings &gt; Booking (two screens, one value) | **K** | [domain/advanceBooking.ts:24](../functions/src/domain/advanceBooking.ts#L24) | [domain/advanceBooking.ts:33](../functions/src/domain/advanceBooking.ts#L33) |
| R060 | Customer mobile app copy of the window | Fixed 30 min / 30 days | - | C | All | APP | Customer (Nesam web + mobile, People Taxi, One Way) | Code only | **E** | [config/constants.ts:52](../user/app/src/config/constants.ts#L52) | [utils/bookingRules.ts:23](../user/app/src/utils/bookingRules.ts#L23) |
| R061 | Office booking horizon | At least 180 days | - | S | All | SRV | Server, Admin | Code only | **L** | [domain/advanceBooking.ts:27](../functions/src/domain/advanceBooking.ts#L27) | [adminBookings.ts:155](../functions/src/adminBookings.ts#L155) |
| R062 | Admin form minimum notice | Fixed 30 min (does not follow the saved notice) | - | S | All | UI | Admin | Code only | **E** | [services/adminBookingService.ts:204](../admin/src/services/adminBookingService.ts#L204) | [services/adminBookingService.ts:210](../admin/src/services/adminBookingService.ts#L210) |
| R063 | Ride now lateness allowed | 10 min | - | C | Local, Rental | SRV | Server, Customer (Nesam web + mobile, People Taxi, One Way) | Code only | **L** | [domain/advanceBooking.ts:61](../functions/src/domain/advanceBooking.ts#L61) | [domain/advanceBooking.ts:61](../functions/src/domain/advanceBooking.ts#L61) |
| R064 | Local trip definition | One Way up to 40 km inside a city | fixed | All | Local | SRV+APP | Server, Admin, Driver, Vendor, Customer | Code only (copied in 5 places) | **L** | [domain/localShift.ts:15](../functions/src/domain/localShift.ts#L15) | [domain/localShift.ts:194](../functions/src/domain/localShift.ts#L194) |
| R065 | Intermediate stops | Customer and office bookings: 8; enquiries: 10; Quick Fare desk: 4 | - | C, S | One Way, Round Trip, Multicity | SRV+UI | Server, Customer (Nesam web + mobile, People Taxi, One Way), Admin | Code only | **L** | [commerce.ts:91](../functions/src/commerce.ts#L91) | [adminBookings.ts:113](../functions/src/adminBookings.ts#L113) |
| R066 | Round trip longest duration (self-quoted) | 30 days; longer is quoted by office | set in tariff | C | Round Trip | SRV | Server, Customer (Nesam web + mobile, People Taxi, One Way) | Fare Settings rate card | **K** | [domain/tariff.ts:653](../functions/src/domain/tariff.ts#L653) | [domain/tariff.ts:926](../functions/src/domain/tariff.ts#L926) |
| R067 | Legal acceptance before booking | Current Terms and Privacy must be accepted | - | C | All | SRV | Server, Customer (Nesam web + mobile, People Taxi, One Way) | Terms & Privacy page | **L** | [legal.ts:43](../functions/src/legal.ts#L43) | [commerce.ts:73](../functions/src/commerce.ts#L73) |
| R068 | Service availability by place and date | Per service rule: Available / Limited / Paused, limits and categories | per rule | C | All | SRV | Server, Customer (Nesam web + mobile, People Taxi, One Way) | Service rules (server save, audited, versioned) | **K** | [serviceRules.ts:27](../functions/src/serviceRules.ts#L27) | [serviceRules.ts:174](../functions/src/serviceRules.ts#L174) |
| R069 | Services each brand may sell | Same five services for Nesam, People Taxi, One Way | - | C | All | SRV | Server, Customer (Nesam web + mobile, People Taxi, One Way) | Code only | **L** | [brandContext.ts:15](../functions/src/brandContext.ts#L15) | [brandContext.ts:75](../functions/src/brandContext.ts#L75) |
| R070 | Auto approve new bookings | Off | on/off | S, C | All | SRV | Server, Admin, Customer (Nesam web + mobile, People Taxi, One Way) | Fare Settings → Rules & penalties | **K** | [domain/bookingRules.ts:115](../functions/src/domain/bookingRules.ts#L115) | [domain/bookingRules.ts:115](../functions/src/domain/bookingRules.ts#L115) |
| R071 | Unassigned pickup alert windows | Warning 3 h, urgent 1 h | UI: warn 1-72, urgent &gt;0 and &lt;= warn | S | All | JOB | Server, Admin | Settings → Operations & Security (browser write) (direct browser write) | **K** | [domain/bookingFlow.ts:303](../functions/src/domain/bookingFlow.ts#L303) | [scheduler.ts:53](../functions/src/scheduler.ts#L53) |

## Dispatch & Matching Rules (15)

| ID | Rule | Value / default | Limits | Roles | Services | Enforced by | Applications | Changed today at | Plan | Defined at | Enforced / used at |
|---|---|---|---|---|---|---|---|---|---|---|---|
| R072 | Auto publish | Off; trip types, fixed or bid, drivers or vendors | - | S, O, V, VD | All | SRV | Server, Admin, Driver, Vendor | Fare Settings → Rules & penalties | **K** | [domain/publishing.ts:54](../functions/src/domain/publishing.ts#L54) | [autoPublish.ts:67](../functions/src/autoPublish.ts#L67) |
| R073 | Auto publish retries | 5 attempts, from 60 s apart | - | S | All | JOB | Server, Admin | Code only | **L** | [autoPublish.ts:16](../functions/src/autoPublish.ts#L16) | [autoPublish.ts:18](../functions/src/autoPublish.ts#L18) |
| R074 | Automatic release of waiting Local bookings | 30 min before pickup | 15-180 | C, O, VD | Local, Rental | JOB | Server, Customer (Nesam web + mobile, People Taxi, One Way), Driver | Rules & Limits page | **K** | [domain/partnerRules.ts:19](../functions/src/domain/partnerRules.ts#L19) | [marketplace.ts:415](../functions/src/marketplace.ts#L415) |
| R075 | Instant release window | Pickup within 15 min | fixed | C, O, VD | Local, Rental | SRV+APP | Server, Customer (Nesam web + mobile, People Taxi, One Way), Driver | Code only | **L** | [marketplace.ts:267](../functions/src/marketplace.ts#L267) | [commerce.ts:339](../functions/src/commerce.ts#L339) |
| R076 | Scheduled Pickup & Drop starts ringing | 15 min before pickup; Ride now = booked within 40 min | fixed | O, VD | Local | SRV+APP | Server, Driver | Code only | **L** | [domain/localShift.ts:26](../functions/src/domain/localShift.ts#L26) | [utils/dispatch.ts:11](../driver/src/utils/dispatch.ts#L11) |
| R077 | Rings at once within | 5 km | 1-30 | O, VD | Local, Rental | APP (push not delayed) | Driver | Rules & Limits page | **K** | [domain/partnerRules.ts:13](../functions/src/domain/partnerRules.ts#L13) | [utils/dispatch.ts:90](../driver/src/utils/dispatch.ts#L90) |
| R078 | Rings for farther drivers after | 120 s | 0-600 | O, VD | Local, Rental | APP | Driver | Rules & Limits page | **K** | [domain/partnerRules.ts:15](../functions/src/domain/partnerRules.ts#L15) | [utils/dispatch.ts:93](../driver/src/utils/dispatch.ts#L93) |
| R079 | Request stays on screen | 30 s | 15-90 | O, VD | Local, Rental | APP | Driver | Rules & Limits page | **K** | [domain/partnerRules.ts:17](../functions/src/domain/partnerRules.ts#L17) | [components/IncomingRequest.tsx:85](../driver/src/components/IncomingRequest.tsx#L85) |
| R080 | Duty release waves | Off; top owners first, all owners at 120 s, vendors at 180 s; top rating 4.5 | server 0-3600 s, rating 0-5. FORM HAS NO UPPER LIMIT | O, V | Fixed-payout duties | SRV | Server, Driver, Vendor | Settings → Operations & Security (browser write) (direct browser write) | **K** | [release.ts:18](../functions/src/release.ts#L18) | [release.ts:25](../functions/src/release.ts#L25) |
| R081 | Driver priority per service | Off; radius local 25, airport 40, outstation 0 (no limit) km | radius 0-300 | O, VD, V | Local, Airport, Outstation | SRV | Server, Driver, Vendor | Fare Settings &gt; Driver priority | **K** | [domain/priorityScore.ts:41](../functions/src/domain/priorityScore.ts#L41) | [priorityDispatch.ts:727](../functions/src/priorityDispatch.ts#L727) |
| R082 | Priority group, wait and weights | 3 partners, 30 s; trips 40, hours 35, rating 25; targets 20 trips, 24 h; 8 h daily cap | 0-20; 10-600 s; 0-100 | O, VD, V | Priority services | SRV | Server, Driver, Vendor | Fare Settings &gt; Driver priority | **K** | [domain/priorityScore.ts:44](../functions/src/domain/priorityScore.ts#L44) | [domain/priorityScore.ts:57](../functions/src/domain/priorityScore.ts#L57) |
| R083 | Priority activity freshness | online within 120 min; stale after 180 s; presence 10 min | 0-1440; 60-900 | O, VD | Priority services | SRV | Server, Driver | Driver priority / CODE | **K** | [domain/priorityScore.ts:52](../functions/src/domain/priorityScore.ts#L52) | [priorityDispatch.ts:70](../functions/src/priorityDispatch.ts#L70) |
| R084 | Schedule gap between duties | 45 min buffer; 40 km/h repositioning; 180 min default trip | 0-600; 10-120; 30-2880 | O, VD, VH | All | SRV | Server, Driver, Admin, Vendor | Settings → Operations & Security (browser write) (direct browser write) | **K** | [domain/eligibility.ts:126](../functions/src/domain/eligibility.ts#L126) | [eligibility.ts:86](../functions/src/eligibility.ts#L86) |
| R085 | Office may assign over a clash | Needs 10-character reason | - | S | All | SRV | Server, Admin | Code only | **L** | [bookingOps.ts:464](../functions/src/bookingOps.ts#L464) | [bookingOps.ts:464](../functions/src/bookingOps.ts#L464) |
| R086 | Nearby partners shown to riders | 10 km; fresh 10 min; 25 max | - | C | Local | SRV | Server, Customer (Nesam web + mobile, People Taxi, One Way) | Code only | **L** | [localShifts.ts:965](../functions/src/localShifts.ts#L965) | [localShifts.ts:967](../functions/src/localShifts.ts#L967) |

## Cancellation & No-show Rules (11)

| ID | Rule | Value / default | Limits | Roles | Services | Enforced by | Applications | Changed today at | Plan | Defined at | Enforced / used at |
|---|---|---|---|---|---|---|---|---|---|---|---|
| R087 | Claim cutoff after pickup | 30 min | 0-720 | S, O, V | All | SRV | Server, Admin, Driver, Vendor | Fare Settings → Rules & penalties | **K** | [domain/bookingRules.ts:22](../functions/src/domain/bookingRules.ts#L22) | [domain/bookingRules.ts:155](../functions/src/domain/bookingRules.ts#L155) |
| R088 | Auto-cancel unclaimed bookings | On | on/off | S, C | All | JOB | Server, Admin, Customer (Nesam web + mobile, People Taxi, One Way) | Fare Settings → Rules & penalties | **K** | [domain/bookingRules.ts:117](../functions/src/domain/bookingRules.ts#L117) | [autoCancel.ts:46](../functions/src/autoCancel.ts#L46) |
| R089 | Auto-cancel wording and look-back | Text says 30 min; looks back 48 h | text is fixed | C, S | All | JOB | Server, Customer (Nesam web + mobile, People Taxi, One Way), Admin | Code only | **E** | [domain/autoCancel.ts:8](../functions/src/domain/autoCancel.ts#L8) | [domain/autoCancel.ts:13](../functions/src/domain/autoCancel.ts#L13) |
| R090 | Republish after a partner failure | On | on/off | S | All | SRV | Server, Admin | Fare Settings → Rules & penalties | **K** | [domain/bookingRules.ts:119](../functions/src/domain/bookingRules.ts#L119) | [bookingLifecycle.ts:86](../functions/src/bookingLifecycle.ts#L86) |
| R091 | Driver no-show wait | Not configured | 1-240 min | O, VD | All | JOB | Server, Driver | Fare Settings → Rules & penalties | **K** | [domain/bookingRules.ts:125](../functions/src/domain/bookingRules.ts#L125) | [bookingLifecycle.ts:175](../functions/src/bookingLifecycle.ts#L175) |
| R092 | Customer no-show wait | Not configured | 1-240 min | C | All | JOB | Server, Customer (Nesam web + mobile, People Taxi, One Way) | Fare Settings → Rules & penalties | **K** | [domain/bookingRules.ts:126](../functions/src/domain/bookingRules.ts#L126) | [bookingLifecycle.ts:216](../functions/src/bookingLifecycle.ts#L216) |
| R093 | Partner cancellation charges | Within 4 h of pickup Rs 1000; free 4 h after accepting; later Rs 500 | 0-72 h; Rs 0-1,00,000 | O, V | All | SRV | Server, Driver, Vendor | Fare Settings → Rules & penalties | **R** | [partnerOps.ts:78](../functions/src/partnerOps.ts#L78) | [partnerOps.ts:102](../functions/src/partnerOps.ts#L102) |
| R094 | Customer cancellation fee (scheduled) | Free over 1 h before pickup, then Rs 100 | SERVER DOES NOT CHECK IT; rules accept 0-500 | C | All | The customer app decides the amount; the server then uses it for the refund and the GST bill | Customer (Nesam web + mobile, People Taxi, One Way) | Code only (3 copies) | **FIX** | [config/constants.ts:61](../user/app/src/config/constants.ts#L61) | [bookingOps.ts:278](../functions/src/bookingOps.ts#L278) |
| R095 | Customer cancellation fee (instant) | Free until 3 min after assignment, then Rs 50; Local arrived Rs 50 | SERVER DOES NOT CHECK IT | C | Instant, Local | The customer app decides the amount; the server then uses it | Customer (Nesam web + mobile, People Taxi, One Way) | Code only (3 copies) | **FIX** | [config/constants.ts:58](../user/app/src/config/constants.ts#L58) | [gstDocuments.ts:151](../functions/src/gstDocuments.ts#L151) |
| R096 | Office cancellation charge and refund | Charge needs finance right; refund at most paid minus charge | Rs 0-10,00,000 | S | All | SRV | Server, Admin | Per booking | **L** | [bookingOps.ts:198](../functions/src/bookingOps.ts#L198) | [bookingOps.ts:220](../functions/src/bookingOps.ts#L220) |
| R097 | Cancel a started trip | Super admin only | - | S | All | SRV | Server, Admin | Code only | **L** | [bookingOps.ts:213](../functions/src/bookingOps.ts#L213) | [bookingOps.ts:213](../functions/src/bookingOps.ts#L213) |

## Trip Rules (11)

| ID | Rule | Value / default | Limits | Roles | Services | Enforced by | Applications | Changed today at | Plan | Defined at | Enforced / used at |
|---|---|---|---|---|---|---|---|---|---|---|---|
| R098 | Reporting time | 15 min before pickup | 0-240 | O, VD | All | SRV+APP | Server, Driver | Fare Settings → Rules & penalties | **K** | [domain/bookingRules.ts:26](../functions/src/domain/bookingRules.ts#L26) | [domain/bookingRules.ts:133](../functions/src/domain/bookingRules.ts#L133) |
| R099 | Trip start distance to pickup | 3 km | 0.1-25 | O, VD | All | SRV | Server, Driver | Settings → Operations & Security (browser write) (direct browser write) | **K** | [trips.ts:47](../functions/src/trips.ts#L47) | [trips.ts:44](../functions/src/trips.ts#L44) |
| R100 | GPS freshness and accuracy | 120 s; 200 m | 10-900 s; 10-2000 m | O, VD | All | SRV | Server, Driver | Settings → Operations & Security (browser write) | **K** | [trips.ts:48](../functions/src/trips.ts#L48) | [trips.ts:49](../functions/src/trips.ts#L49) |
| R101 | Trip start window | 360 min | 15-4320 | O, VD | All | SRV | Server, Driver | Settings → Operations & Security (browser write) | **K** | [trips.ts:50](../functions/src/trips.ts#L50) | [trips.ts:44](../functions/src/trips.ts#L44) |
| R102 | Trip-start photo set | Selfie, front, rear, interior (+ odometer on normal trips); local duty selfie only | fixed | O, VD | All | SRV+APP | Server, Driver | Code only | **L** | [domain/verification.ts:33](../functions/src/domain/verification.ts#L33) | [vehicleVerification.ts:336](../functions/src/vehicleVerification.ts#L336) |
| R103 | Photo capture timing | session 15 min; instruction 3 min; upload within 3 min | - | O, VD | All | SRV | Server, Driver | Code only | **L** | [domain/verification.ts:35](../functions/src/domain/verification.ts#L35) | [domain/verification.ts:37](../functions/src/domain/verification.ts#L37) |
| R104 | Reused or old photo detection | near-duplicate distance 6; flags over 1 day old | - | O, VD | All | SRV | Server, Driver | Code only | **L** | [domain/verification.ts:93](../functions/src/domain/verification.ts#L93) | [vehicleVerification.ts:268](../functions/src/vehicleVerification.ts#L268) |
| R105 | Boarding OTP attempts and lock | 5 tries; 10 min | 3-10; 1-60 | O, VD, C | All | SRV | Server, Driver, Customer (Nesam web + mobile, People Taxi, One Way) | Rules & Limits page | **K** | [domain/partnerRules.ts:44](../functions/src/domain/partnerRules.ts#L44) | [trips.ts:360](../functions/src/trips.ts#L360) |
| R106 | Trip distance and toll ceilings | 6000 km; Rs 50,000; 20 receipts | - | O, VD | All | SRV+RULES | Server, DB rules, Driver | Code only | **L** | [trips.ts:41](../functions/src/trips.ts#L41) | [trips.ts:82](../functions/src/trips.ts#L82) |
| R107 | Office overrides on a trip | Reached pickup: 10-char reason. Close trip: 5-char reason + finance | - | S | All | SRV | Server, Admin | Code only | **L** | [trips.ts:395](../functions/src/trips.ts#L395) | [trips.ts:459](../functions/src/trips.ts#L459) |
| R108 | Morning Return reminders | 5 h and 3 h before cutoff | - | C, O, V | Round Trip package | JOB | Server, Customer (Nesam web + mobile, People Taxi, One Way), Driver, Vendor | Code only | **L** | [morningReturn.ts:67](../functions/src/morningReturn.ts#L67) | [morningReturn.ts:73](../functions/src/morningReturn.ts#L73) |

## Pricing & Fare Rules (11)

| ID | Rule | Value / default | Limits | Roles | Services | Enforced by | Applications | Changed today at | Plan | Defined at | Enforced / used at |
|---|---|---|---|---|---|---|---|---|---|---|---|
| R109 | Fare rate cards (per km, minimums, bata, packages, local, airport, fixed routes) | DATA: many values per vehicle, city, fuel and brand; not listed one by one | per field | C, O, V | All | SRV | Server, Customer (Nesam web + mobile, People Taxi, One Way), Driver, Vendor | Service & Fare Settings (server save, audited, versioned) | **K** | [quote.ts:710](../functions/src/quote.ts#L710) | [tariffSections.ts:675](../functions/src/tariffSections.ts#L675) |
| R110 | Night Bata hours | 11 PM to 6 AM | fixed (approved) | C, O, V | Outstation | SRV | Server, Customer (Nesam web + mobile, People Taxi, One Way), Driver, Vendor | Amount: Fare Settings; hours: CODE | **L** | [domain/nightAllowance.ts:10](../functions/src/domain/nightAllowance.ts#L10) | [domain/nightAllowance.ts:11](../functions/src/domain/nightAllowance.ts#L11) |
| R111 | Local night fare hours | 10 PM to 5 AM | fixed (approved) | C, O, VD | Local | SRV | Server, Customer (Nesam web + mobile, People Taxi, One Way), Driver | Code only (server + admin copy) | **L** | [domain/localPricing.ts:30](../functions/src/domain/localPricing.ts#L30) | [domain/localPricing.ts:31](../functions/src/domain/localPricing.ts#L31) |
| R112 | Unused customer night helper | 10 PM to 6 AM; nothing calls it | - | C | - | NONE (dead code) | Customer (Nesam web + mobile, People Taxi, One Way) | Code only | **D** | [config/constants.ts:41](../user/app/src/config/constants.ts#L41) | [services/pricingService.ts:175](../user/app/src/services/pricingService.ts#L175) |
| R113 | Night allowance amount | Off until saved | Rs 0-1,00,000 | C, O, V | Outstation | SRV | Server, Customer (Nesam web + mobile, People Taxi, One Way), Driver, Vendor | Fare Settings (audited, versioned) | **K** | [domain/nightAllowance.ts:35](../functions/src/domain/nightAllowance.ts#L35) | [nightAllowanceConfig.ts:21](../functions/src/nightAllowanceConfig.ts#L21) |
| R114 | Platform fee | Off; 5%, min Rs 50, cap Rs 250 | 0-100%; Rs 0-1,00,000 | C | All | SRV | Server, Customer (Nesam web + mobile, People Taxi, One Way) | Fare Settings &gt; Platform fee | **K** | [domain/platformFee.ts:46](../functions/src/domain/platformFee.ts#L46) | [platformFeeConfig.ts:22](../functions/src/platformFeeConfig.ts#L22) |
| R115 | Global fare adjustment | None until saved | per form | C | All | SRV | Server, Customer (Nesam web + mobile, People Taxi, One Way) | Fare Settings (audited, versioned) | **K** | [fareConfig.ts:60](../functions/src/fareConfig.ts#L60) | [fareConfig.ts:60](../functions/src/fareConfig.ts#L60) |
| R116 | Office fare override | Finance + Accounts approve + 10-char reason; max Rs 10,00,000 | - | S | All | SRV | Server, Admin | Per booking | **L** | [adminBookings.ts:48](../functions/src/adminBookings.ts#L48) | [adminBookings.ts:504](../functions/src/adminBookings.ts#L504) |
| R117 | Strike-through price | At most 90% | - | C | All | SRV | Server, Customer (Nesam web + mobile, People Taxi, One Way) | Rate card | **L** | [domain/tariff.ts:616](../functions/src/domain/tariff.ts#L616) | [domain/tariff.ts:616](../functions/src/domain/tariff.ts#L616) |
| R118 | Coupons and offers | Per coupon | per coupon | C | All | SRV+RULES | Server, DB rules, Customer (Nesam web + mobile, People Taxi, One Way) | Offers & Coupons (browser write with edit right) | **K** | [firestore.rules:1159](../firestore.rules#L1159) | [firestore.rules:1163](../firestore.rules#L1163) |
| R119 | Vehicle categories (class, seats, status) | Per category | - | VH, C | All | SRV | Server, Admin, Driver, Vendor, Customer (Nesam web + mobile, People Taxi, One Way) | Vehicle categories (browser write, view right is enough) | **R** | [firestore.rules:592](../firestore.rules#L592) | [firestore.rules:596](../firestore.rules#L596) |

## GST & Tax Rules (7)

| ID | Rule | Value / default | Limits | Roles | Services | Enforced by | Applications | Changed today at | Plan | Defined at | Enforced / used at |
|---|---|---|---|---|---|---|---|---|---|---|---|
| R120 | Fallback GST rate | 5% inside the fare, only where nothing is configured | CA approval | C | All | SRV | Server, Customer (Nesam web + mobile, People Taxi, One Way) | Code only | **L** | [domain/gst.ts:11](../functions/src/domain/gst.ts#L11) | [domain/gst.ts:11](../functions/src/domain/gst.ts#L11) |
| R121 | Fare GST rules by brand, state, date | As saved (effective-from supported) | CA approval | C | All | SRV | Server, Customer (Nesam web + mobile, People Taxi, One Way) | Service & Fare Settings &gt; GST | **R** | [domain/gst.ts:18](../functions/src/domain/gst.ts#L18) | [domain/gst.ts:35](../functions/src/domain/gst.ts#L35) |
| R122 | Invoice tax policy (classification, SAC) | Built-in SAC 996412 / 996601 until approved | SAC 6-8 digits | S | All | SRV reads it | Server, Admin | Invoices &gt; Tax automation (browser write, no history) | **R** | [domain/gstInvoice.ts:112](../functions/src/domain/gstInvoice.ts#L112) | [pages/Invoices.tsx:510](../admin/src/pages/Invoices.tsx#L510) |
| R123 | GST registrations | Super admin only | GSTIN 15 chars | S | All | SRV | Server, Admin | GST registrations (server save, audited) | **R** | [gstActions.ts:230](../functions/src/gstActions.ts#L230) | [domain/gstin.ts:27](../functions/src/domain/gstin.ts#L27) |
| R124 | Invoice number and address rules | 16 characters; address from Rs 50,000 | statutory | C, S | All | SRV | Server, Customer (Nesam web + mobile, People Taxi, One Way), Admin | Code only | **L** | [domain/gstInvoice.ts:11](../functions/src/domain/gstInvoice.ts#L11) | [domain/gstInvoice.ts:13](../functions/src/domain/gstInvoice.ts#L13) |
| R125 | Invoice counter | Server only | - | S | All | RULES | DB rules, Admin | - | **L** | [firestore.rules:1294](../firestore.rules#L1294) | [firestore.rules:1294](../firestore.rules#L1294) |
| R126 | Automatic billing window | Trips ended within 30 days; older held for review | - | S | All | SRV | Server, Admin | Code only | **L** | [gstDocuments.ts:28](../functions/src/gstDocuments.ts#L28) | [gstDocuments.ts:163](../functions/src/gstDocuments.ts#L163) |

## Commission & Partner Payout Rules (5)

| ID | Rule | Value / default | Limits | Roles | Services | Enforced by | Applications | Changed today at | Plan | Defined at | Enforced / used at |
|---|---|---|---|---|---|---|---|---|---|---|---|
| R127 | Partner payout source | Partner rates in the fare rate cards | per rate | O, V | All | SRV | Server, Driver, Vendor | Fare Settings | **K** | [commission.ts:2](../functions/src/commission.ts#L2) | [commission.ts:10](../functions/src/commission.ts#L10) |
| R128 | Old commission policy | Still read if it was ever saved; NO SCREEN to see or change it | - | O, V | All | SRV | Server, Driver, Vendor | Hidden record, no screen business_config/commission | **R (show read-only)** | [commission.ts:8](../functions/src/commission.ts#L8) | [marketplace.ts:291](../functions/src/marketplace.ts#L291) |
| R129 | Settlement policy | under Rs 300 follows 'payout'; paid within 4 h | server Rs 0-1,00,000, 0-168 h. FORM HAS NO UPPER LIMIT ON AMOUNT | O, V | All | SRV | Server, Driver, Vendor | Settings → Operations & Security (browser write) (direct browser write) | **R** | [settlement.ts:43](../functions/src/settlement.ts#L43) | [settlement.ts:40](../functions/src/settlement.ts#L40) |
| R130 | Settlement paid proof | Transfer reference of 6+ characters | - | S | All | SRV | Server, Admin | Code only | **L** | [settlement.ts:137](../functions/src/settlement.ts#L137) | [settlement.ts:137](../functions/src/settlement.ts#L137) |
| R131 | Settlement limit per staff | Per Staff ID bank limit | per staff | S | All | SRV+RULES | Server, DB rules, Admin | Staff & Access | **L** | [permissions.ts:329](../functions/src/permissions.ts#L329) | [firestore.rules:139](../firestore.rules#L139) |

## Wallet & Deposit Rules (6)

| ID | Rule | Value / default | Limits | Roles | Services | Enforced by | Applications | Changed today at | Plan | Defined at | Enforced / used at |
|---|---|---|---|---|---|---|---|---|---|---|---|
| R132 | Wallet recharge limits | Rs 100 to Rs 1,00,000 | min 1-10000; max 10000-100000 | O, V | - | SRV | Server, Driver, Vendor | Rules & Limits page | **K** | [domain/partnerRules.ts:31](../functions/src/domain/partnerRules.ts#L31) | [partnerOps.ts:518](../functions/src/partnerOps.ts#L518) |
| R133 | Deposit payment limits | Same two settings; total deposit at most Rs 10,00,000 | total fixed | O, V | - | SRV | Server, Driver, Vendor | Rules & Limits page + CODE | **L** | [partnerOps.ts:974](../functions/src/partnerOps.ts#L974) | [partnerOps.ts:988](../functions/src/partnerOps.ts#L988) |
| R134 | Vendor security deposit "required" | Off; amount and message | Rs 0-10,00,000 | V | - | NOT ENFORCED: only changes text in the vendor wallet | Vendor, Admin | Security Deposit page (browser write, no audit) | **D** | [pages/SecurityDeposit.tsx:126](../admin/src/pages/SecurityDeposit.tsx#L126) | [money/WalletScreen.tsx:56](../vendor/src/screens/money/WalletScreen.tsx#L56) |
| R135 | Deposit top-up allowed states | Only Not paid or Active | - | O, V | - | SRV | Server, Driver, Vendor | Code only | **L** | [partnerOps.ts:976](../functions/src/partnerOps.ts#L976) | [partnerOps.ts:987](../functions/src/partnerOps.ts#L987) |
| R136 | Office wallet adjustment | At most Rs 1,00,000; 10-char reason | - | S, O, V | - | SRV | Server, Admin, Driver, Vendor | Code only | **L** | [walletAdjustments.ts:16](../functions/src/walletAdjustments.ts#L16) | [walletAdjustments.ts:27](../functions/src/walletAdjustments.ts#L27) |
| R137 | Wallet, ledger, payouts | Only the server writes money records | - | All | - | RULES | DB rules, Admin, Driver, Vendor, Customer | - | **L** | [firestore.rules:877](../firestore.rules#L877) | [firestore.rules:885](../firestore.rules#L885) |

## Payment & Payout Rules (8)

| ID | Rule | Value / default | Limits | Roles | Services | Enforced by | Applications | Changed today at | Plan | Defined at | Enforced / used at |
|---|---|---|---|---|---|---|---|---|---|---|---|
| R138 | Smallest payout | Rs 500 (hard floor Rs 100, ceiling Rs 1,00,00,000) | 100-10000 | O, V | - | SRV+APP | Server, Driver, Vendor | Rules & Limits page | **K** | [domain/partnerRules.ts:29](../functions/src/domain/partnerRules.ts#L29) | [ledger.ts:187](../functions/src/ledger.ts#L187) |
| R139 | Payout only from verified balance | Available ledger balance | - | O, V | - | SRV | Server, Driver, Vendor | Code only | **L** | [ledger.ts:206](../functions/src/ledger.ts#L206) | [ledger.ts:212](../functions/src/ledger.ts#L212) |
| R140 | Checkout payment options | Pay later, part (25%), full; visibility by date and district | part 1-99%; 60 districts | C | All | SRV | Server, Customer (Nesam web + mobile, People Taxi, One Way) | Fare Settings &gt; Payment options (audited, versioned) | **K** | [domain/paymentChoices.ts:30](../functions/src/domain/paymentChoices.ts#L30) | [paymentGateway.ts:68](../functions/src/paymentGateway.ts#L68) |
| R141 | Online payments master switch | On (needs gateway keys) | on/off | C | All | SRV | Server, Customer (Nesam web + mobile, People Taxi, One Way) | setOnlinePayments (finance) | **R** | [paymentGateway.ts:52](../functions/src/paymentGateway.ts#L52) | [payments.ts:134](../functions/src/payments.ts#L134) |
| R142 | Accepted manual payment methods | Built-in list unless a hidden document overrides | - | S | All | SRV | Server, Admin | Hidden record, no screen settings/payment_methods | **R (show)** | [bookingPayments.ts:28](../functions/src/bookingPayments.ts#L28) | [bookingPayments.ts:29](../functions/src/bookingPayments.ts#L29) |
| R143 | Receipt entry rules | Max Rs 1,00,00,000; non-cash needs 4+ char reference | - | S | All | SRV | Server, Admin | Code only | **L** | [bookingPayments.ts:18](../functions/src/bookingPayments.ts#L18) | [bookingPayments.ts:189](../functions/src/bookingPayments.ts#L189) |
| R144 | Cash recorded at Trip End | Automatic for pay-later trips | - | O, VD | All | SRV | Server, Driver | Code only | **L** | [domain/tripEndCash.ts:10](../functions/src/domain/tripEndCash.ts#L10) | [bookingPayments.ts:71](../functions/src/bookingPayments.ts#L71) |
| R145 | Dues payment order | Valid 30 min | - | O, V | - | SRV | Server, Driver, Vendor | Code only | **L** | [partnerOps.ts:601](../functions/src/partnerOps.ts#L601) | [partnerOps.ts:601](../functions/src/partnerOps.ts#L601) |

## Penalty Rules (7)

| ID | Rule | Value / default | Limits | Roles | Services | Enforced by | Applications | Changed today at | Plan | Defined at | Enforced / used at |
|---|---|---|---|---|---|---|---|---|---|---|---|
| R146 | Vendor Assignment Missed | Off until an amount is saved | Rs 1-1,00,000 | V | All | JOB | Server, Vendor | Fare Settings → Rules & penalties | **R** | [domain/bookingRules.ts:128](../functions/src/domain/bookingRules.ts#L128) | [domain/bookingRules.ts:107](../functions/src/domain/bookingRules.ts#L107) |
| R147 | Driver No-Show penalty | Off until an amount is saved | Rs 1-1,00,000 | O, V | All | JOB | Server, Driver, Vendor | Fare Settings → Rules & penalties | **R** | [domain/bookingRules.ts:131](../functions/src/domain/bookingRules.ts#L131) | [domain/bookingRules.ts:201](../functions/src/domain/bookingRules.ts#L201) |
| R148 | Late Arrival at Pickup | Off | Rs 1-1,00,000; by service | O, V, VD | Selected | SRV | Server, Driver, Vendor | Fare Settings → Rules & penalties | **R** | [domain/bookingRules.ts:92](../functions/src/domain/bookingRules.ts#L92) | [domain/bookingRules.ts:97](../functions/src/domain/bookingRules.ts#L97) |
| R149 | Cancellation charges on/off per party | On | on/off | O, V | All | SRV | Server, Driver, Vendor | Fare Settings → Rules & penalties | **R** | [domain/bookingRules.ts:113](../functions/src/domain/bookingRules.ts#L113) | [domain/bookingRules.ts:129](../functions/src/domain/bookingRules.ts#L129) |
| R150 | Manual penalty | Compliance right; 10-char reason; max Rs 1,00,000 | - | S, O, V, VD | All | SRV | Server, Admin, Driver, Vendor | Penalties page | **L** | [penalties.ts:14](../functions/src/penalties.ts#L14) | [penalties.ts:38](../functions/src/penalties.ts#L38) |
| R151 | Waive / dispute notes | Waiver 5 chars; dispute 10 chars | - | S, O, V | All | SRV | Server, Admin, Driver, Vendor | Code only | **L** | [penalties.ts:109](../functions/src/penalties.ts#L109) | [penalties.ts:192](../functions/src/penalties.ts#L192) |
| R152 | Unacknowledged penalty blocks new duties | Refused | - | O, V | All | SRV | Server, Driver, Vendor | Code only | **L** | [partnerOps.ts:947](../functions/src/partnerOps.ts#L947) | [localShifts.ts:635](../functions/src/localShifts.ts#L635) |

## Bidding Rules (6)

| ID | Rule | Value / default | Limits | Roles | Services | Enforced by | Applications | Changed today at | Plan | Defined at | Enforced / used at |
|---|---|---|---|---|---|---|---|---|---|---|---|
| R153 | Auto-publish bidding close | 120 min before pickup | 30-1440 | O, V | Bid duties | SRV | Server, Driver, Vendor | Rules & Limits page | **K** | [domain/partnerRules.ts:34](../functions/src/domain/partnerRules.ts#L34) | [marketplace.ts:677](../functions/src/marketplace.ts#L677) |
| R154 | Auto-publish rise step | 5% | 1-25 | O, V | Bid duties | SRV | Server, Driver, Vendor | Rules & Limits page | **K** | [domain/partnerRules.ts:36](../functions/src/domain/partnerRules.ts#L36) | [marketplace.ts:676](../functions/src/marketplace.ts#L676) |
| R155 | Auto-publish rise interval | 60 min | 10-720 | O, V | Bid duties | SRV | Server, Driver, Vendor | Rules & Limits page | **K** | [domain/partnerRules.ts:38](../functions/src/domain/partnerRules.ts#L38) | [marketplace.ts:676](../functions/src/marketplace.ts#L676) |
| R156 | Auto-publish highest payout | 1.2 times, never above fare | 1-2 | O, V | Bid duties | SRV | Server, Driver, Vendor | Rules & Limits page | **K** | [domain/partnerRules.ts:40](../functions/src/domain/partnerRules.ts#L40) | [marketplace.ts:672](../functions/src/marketplace.ts#L672) |
| R157 | Publish-by-hand bidding terms | Close 120 min; 1.2 times start; 5% every 1 h (step not editable on form) | per publish | S | Bid duties | UI | Admin | Code only | **D** | [domain/publishing.ts:85](../admin/src/domain/publishing.ts#L85) | [booking/DutyDrawers.tsx:131](../admin/src/components/booking/DutyDrawers.tsx#L131) |
| R158 | Bid never above ceiling or customer fare | Refused | - | O, V, S | Bid duties | SRV | Server, Driver, Vendor, Admin | Code only | **L** | [claims.ts:254](../functions/src/claims.ts#L254) | [claims.ts:254](../functions/src/claims.ts#L254) |

## Account & Approval Rules (3)

| ID | Rule | Value / default | Limits | Roles | Services | Enforced by | Applications | Changed today at | Plan | Defined at | Enforced / used at |
|---|---|---|---|---|---|---|---|---|---|---|---|
| R159 | Only the office approves partners | Partners cannot change their approval | - | O, V, VD | - | RULES | DB rules, Driver, Vendor | - | **L** | [firestore.rules:351](../firestore.rules#L351) | [firestore.rules:153](../firestore.rules#L153) |
| R160 | Account control rights per staff | Suspend / reactivate / inactive / dispute per partner type | per staff | S | - | SRV+RULES | Server, DB rules, Admin | Staff & Access | **L** | [shared.ts:217](../functions/src/shared.ts#L217) | [firestore.rules:149](../firestore.rules#L149) |
| R161 | Account deletion | Request only; office handles it; account left intact | - | C, O, V | - | SRV | Server, Customer (Nesam web + mobile, People Taxi, One Way), Driver, Vendor | Code only | **L** | [support.ts:206](../functions/src/support.ts#L206) | [support.ts:206](../functions/src/support.ts#L206) |

## Staff, Permission & Security Rules (10)

| ID | Rule | Value / default | Limits | Roles | Services | Enforced by | Applications | Changed today at | Plan | Defined at | Enforced / used at |
|---|---|---|---|---|---|---|---|---|---|---|---|
| R162 | Staff ID Settings access | View and Export only; saving Edit for a Staff ID is refused | - | S | - | SRV | Server, Admin | Code only | **L** | [permissions.ts:102](../functions/src/permissions.ts#L102) | [permissions.ts:301](../functions/src/permissions.ts#L301) |
| R163 | SECURITY GAP: a view right grants direct write | Settings view stores the system, pricing and content keys; database rules check only those keys. REPRODUCED on the emulator with local and last-committed rules | - | S | - | RULES too weak | DB rules, Admin | Code only | **FIX** | [permissions.ts:108](../functions/src/permissions.ts#L108) | [firestore.rules:1294](../firestore.rules#L1294) |
| R164 | Rules & Limits fields | Server-only; browser writes refused (in local rules, NOT published) | - | S | - | RULES+SRV | Server, DB rules, Admin | Rules & Limits page | **L** | [firestore.rules:1286](../firestore.rules#L1286) | [partnerRulesConfig.ts:33](../functions/src/partnerRulesConfig.ts#L33) |
| R165 | Staff & Access changes | Super admin only | - | S | - | SRV+RULES | Server, DB rules, Admin | Staff & Access | **L** | [staff.ts:78](../functions/src/staff.ts#L78) | [staffProfiles.ts:83](../functions/src/staffProfiles.ts#L83) |
| R166 | Staff login format | Username 3-32; password 8-128 | - | S | - | SRV | Server, Admin | Code only | **L** | [staffProfiles.ts:92](../functions/src/staffProfiles.ts#L92) | [staffProfiles.ts:93](../functions/src/staffProfiles.ts#L93) |
| R167 | Staff session | Heartbeat 2 min; expires after 30 min | - | S | - | UI | Admin | Code only | **L** | [services/staffSessionService.ts:12](../admin/src/services/staffSessionService.ts#L12) | [services/staffSessionService.ts:14](../admin/src/services/staffSessionService.ts#L14) |
| R168 | Driver device integrity | Not enforced by default; web trips allowed; verdict 24 h | 1-72 h | O, VD | - | SRV | Server, Driver | Settings &gt; Operations & Security (browser write, no audit) | **R** | [security.ts:75](../functions/src/security.ts#L75) | [security.ts:85](../functions/src/security.ts#L85) |
| R169 | Staff privacy policy | As saved | - | S | - | UI+RULES | DB rules, Admin | Customers &gt; privacy (browser write) | **R** | [services/privacyService.ts:95](../admin/src/services/privacyService.ts#L95) | [services/privacyService.ts:87](../admin/src/services/privacyService.ts#L87) |
| R170 | Full customer number for Staff IDs | Master-approved, single-use request (or handled booking right) | per staff | S | All | SRV | Server, Admin | Staff & Access / requests | **L** | [contacts.ts:102](../functions/src/contacts.ts#L102) | [contacts.ts:112](../functions/src/contacts.ts#L112) |
| R171 | Audit log | Server writes only; staff with reports or compliance read | - | S | - | RULES | DB rules, Admin | - | **L** | [firestore.rules:1346](../firestore.rules#L1346) | [firestore.rules:1346](../firestore.rules#L1346) |

## Notification & Customer Contact Rules (6)

| ID | Rule | Value / default | Limits | Roles | Services | Enforced by | Applications | Changed today at | Plan | Defined at | Enforced / used at |
|---|---|---|---|---|---|---|---|---|---|---|---|
| R172 | Channel switches (SMS, e-mail, WhatsApp, push) | On unless switched off | on/off | All | - | SRV | Server, Admin, Driver, Vendor, Customer | Settings &gt; Notifications (browser write) | **K** | [channelPolicy.ts:3](../functions/src/channelPolicy.ts#L3) | [notify.ts:276](../functions/src/notify.ts#L276) |
| R173 | Customer number opens to assigned driver | 8 h before pickup | 1-48 | O, VD | All | SRV | Server, Driver | Rules & Limits page | **K** | [domain/partnerRules.ts:42](../functions/src/domain/partnerRules.ts#L42) | [contacts.ts:88](../functions/src/contacts.ts#L88) |
| R174 | Customer verification code | 10 min; resend 60 s; 5 tries; 5 per booking and 8 per phone each hour | - | C | - | SRV | Server, Customer (Nesam web + mobile, People Taxi, One Way) | Code only | **L** | [customerVerification.ts:19](../functions/src/customerVerification.ts#L19) | [customerVerification.ts:23](../functions/src/customerVerification.ts#L23) |
| R175 | Broadcast size and schedule | 500 / 2000 recipients; 90 days ahead | - | S | - | SRV | Server, Admin | Code only | **L** | [broadcast.ts:17](../functions/src/broadcast.ts#L17) | [noticeCampaigns.ts:116](../functions/src/noticeCampaigns.ts#L116) |
| R176 | Notification sounds | As saved | - | All | - | SRV | Server, Admin, Driver, Vendor, Customer | Header &gt; sounds (server save, audited) | **K** | [notificationSounds.ts:53](../functions/src/notificationSounds.ts#L53) | [notificationSounds.ts:53](../functions/src/notificationSounds.ts#L53) |
| R177 | Support chat cancellation answer | Fixed text: Rs 100, 1 hour (no instant Rs 50) | - | C | - | TEXT | Customer (Nesam web + mobile, People Taxi, One Way) | Code only | **D** | [groqChat.ts:195](../functions/src/groqChat.ts#L195) | [groqChat.ts:195](../functions/src/groqChat.ts#L195) |

## Ratings & Reliability Rules (7)

| ID | Rule | Value / default | Limits | Roles | Services | Enforced by | Applications | Changed today at | Plan | Defined at | Enforced / used at |
|---|---|---|---|---|---|---|---|---|---|---|---|
| R178 | Low rating needs reason and words | 2 stars or fewer; 5 characters | - | C, O, VD | All | SRV+APP | Server, Customer (Nesam web + mobile, People Taxi, One Way), Driver | Code only | **L** | [domain/ratingPolicy.ts:8](../functions/src/domain/ratingPolicy.ts#L8) | [domain/ratingPolicy.ts:23](../functions/src/domain/ratingPolicy.ts#L23) |
| R179 | One rating per completed trip, 1-5 | Counted once | - | C | All | SRV+RULES | Server, DB rules, Customer (Nesam web + mobile, People Taxi, One Way) | Code only | **L** | [ratings.ts:135](../functions/src/ratings.ts#L135) | [firestore.rules:633](../firestore.rules#L633) |
| R180 | Exclude a rating from priority score | Engagement + Support edit; 5-char reason | - | S | Priority | SRV | Server, Admin | Driver Ratings | **L** | [priorityDispatch.ts:874](../functions/src/priorityDispatch.ts#L874) | [priorityDispatch.ts:880](../functions/src/priorityDispatch.ts#L880) |
| R181 | Vendor reliability look-back | 30 days | 7-180 | V | All | SRV | Server, Vendor | Rules & Limits page | **K** | [domain/partnerRules.ts:47](../functions/src/domain/partnerRules.ts#L47) | [vendorReliability.ts:47](../functions/src/vendorReliability.ts#L47) |
| R182 | Records needed for a rate | 5 | 1-20 | V | All | SRV | Server, Vendor | Rules & Limits page | **K** | [domain/partnerRules.ts:48](../functions/src/domain/partnerRules.ts#L48) | [vendorReliability.ts:46](../functions/src/vendorReliability.ts#L46) |
| R183 | Ranking score until then | 75 | 0-100 | V | Priority | SRV | Server, Vendor | Rules & Limits page | **K** | [domain/partnerRules.ts:49](../functions/src/domain/partnerRules.ts#L49) | [domain/vendorReliability.ts:58](../functions/src/domain/vendorReliability.ts#L58) |
| R184 | Reliability weights | Completion 60%, on-time 40% | fixed | V | All | SRV | Server, Vendor | Code only | **L** | [domain/vendorReliability.ts:24](../functions/src/domain/vendorReliability.ts#L24) | [domain/vendorReliability.ts:58](../functions/src/domain/vendorReliability.ts#L58) |

## System Limits (7)

| ID | Rule | Value / default | Limits | Roles | Services | Enforced by | Applications | Changed today at | Plan | Defined at | Enforced / used at |
|---|---|---|---|---|---|---|---|---|---|---|---|
| R185 | API request size | 1 MB | - | All | - | SRV | Server, Admin, Driver, Vendor, Customer | Code only | **L** | [http/call.ts:14](../functions/src/http/call.ts#L14) | [http/call.ts:14](../functions/src/http/call.ts#L14) |
| R186 | Server sweep frequency | periodic 5 min; morning return 5 min; unassigned alerts 10 min | - | - | - | JOB | Server | Code only | **L** | [jobs.ts:241](../functions/src/jobs.ts#L241) | [scheduler.ts:53](../functions/src/scheduler.ts#L53) |
| R187 | Priority queue delivery | retry 5 s; 20 deliveries | - | - | Priority | SRV | Server | functions/vercel.json | **L** | [functions/vercel.json:29](../functions/vercel.json#L29) | [functions/vercel.json:29](../functions/vercel.json#L29) |
| R188 | Route and city caches | routes 6 h (Google 30 d stored, OSRM 12 h); city 5 min | - | - | - | SRV | Server | Code only | **L** | [shared.ts:22](../functions/src/shared.ts#L22) | [quote.ts:76](../functions/src/quote.ts#L76) |
| R189 | Unused database sections | lt_* zone, ride and payment rules with no code using them | - | - | - | RULES | DB rules | - | **D** | [firestore.rules:1426](../firestore.rules#L1426) | [firestore.rules:1435](../firestore.rules#L1435) |
| R190 | Unused old constants | REVEAL_WINDOW_MS, LOCAL_RELEASE_MINUTES, MAX_RELEASES_PER_SHIFT, server BID_*, RECHARGE_MIN/MAX, DEPOSIT_TOPUP_MIN/MAX | - | - | - | NONE |  | Code only | **D** | [contacts.ts:20](../functions/src/contacts.ts#L20) | [marketplace.ts:268](../functions/src/marketplace.ts#L268) |
| R191 | Settings page: currency, time zone, language | Saved; no code found that reads them | - | S | - | NONE | Admin | Settings &gt; General (browser write) | **D** | [pages/Settings.tsx:273](../admin/src/pages/Settings.tsx#L273) | [pages/Settings.tsx:274](../admin/src/pages/Settings.tsx#L274) |
