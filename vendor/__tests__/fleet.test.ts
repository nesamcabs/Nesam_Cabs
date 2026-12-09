import { readFileSync } from 'fs';
import { join } from 'path';
import { buildFleetDetails, displayPlate, emptyVehicle, fleetIsComplete, isPlate, normalizePlate, validateVehicle, vehicleFromPlate } from '../src/utils/fleet';
import { buildVendorSignupRecord, missingSections, vehicleDocsMissing, vendorDocsComplete } from '../src/services/onboardingService';
import type { FleetDriver, FleetVehicleDoc, VendorRecord } from '../src/types/vendor';
import { driverDocState } from '../src/screens/fleet/logic';
import { setPartnerRules } from '../src/utils/partnerRules';

const vehicle = (plate = 'TN01AB1234'): FleetVehicleDoc => vehicleFromPlate(plate);

describe('fleet: a vehicle needs only its registration number', () => {
  it('accepts a vehicle known only by its plate', () => {
    expect(validateVehicle(vehicle(), { others: [] })).toEqual({});
    expect(vehicle()).toMatchObject({ registrationNumber: 'TN01AB1234', source: 'manual', rcFiles: [], insuranceUpto: '' });
  });

  it('refuses a malformed plate and a plate already in the application', () => {
    expect(validateVehicle({ registrationNumber: 'NOTAPLATE' }, { others: [] }).registrationNumber).toBeTruthy();
    expect(validateVehicle({ registrationNumber: '' }, { others: [] }).registrationNumber).toBeTruthy();
    expect(validateVehicle(vehicle(), { others: ['TN01AB1234'] }).registrationNumber).toMatch(/already in your application/i);
  });

  it('plates ignore case, spaces and hyphens', () => {
    expect(normalizePlate('tn-01 ab 1234')).toBe('TN01AB1234');
    expect(isPlate('TN 01 AB 1234')).toBe(true);
    expect(isPlate('22 BH 1234 AA')).toBe(true);
    expect(isPlate('TN01')).toBe(false);
    expect(displayPlate('tn01ab1234')).toBe('TN 01 AB 1234');
  });

  it('builds the stored fleet with per-document aggregates', () => {
    const f = buildFleetDetails([vehicle('TN01AB1234'), { ...vehicle('TN02CD5678'), category: 'SUV' }]);
    expect(f.fleetSize).toBe(2);
    expect(f.plates).toEqual(['TN01AB1234', 'TN02CD5678']);
    expect(f.vehicleTypes).toEqual(['SUV']);
    expect(f.rcFiles).toHaveLength(0);
  });

  it('only a fleet of bikes alone is listed as bikes only (the database rules rely on it)', () => {
    const bike = { ...vehicle('TN01AB1234'), category: 'Bike' };
    expect(buildFleetDetails([bike, { ...vehicle('TN02CD5678'), category: 'Bike' }]).vehicleTypes).toEqual(['Bike']);
    expect(buildFleetDetails([bike, vehicle('TN02CD5678')]).vehicleTypes).toEqual(['Bike', 'Car']);
    expect(buildFleetDetails([bike, { ...vehicle('TN02CD5678'), category: 'Auto' }]).vehicleTypes).toEqual(['Bike', 'Auto']);
    expect(buildFleetDetails([vehicle()]).vehicleTypes).toEqual([]);
  });

  describe('documents by vehicle type', () => {
    const file = (name: string) => ({ path: `vendor/${name}.jpg`, name, contentType: 'image/jpeg' }) as FleetVehicleDoc['rcFiles'][number];
    const withDocs = (plate: string, category: string, keys: ('rcFiles' | 'insuranceFiles' | 'fitnessFiles' | 'permitFiles' | 'frontPhotoFiles' | 'backPhotoFiles')[]): FleetVehicleDoc =>
      keys.reduce((v, k) => ({ ...v, [k]: [file(`${plate}-${k}`)] }), { ...vehicle(plate), category } as FleetVehicleDoc);
    const CAR_KEYS = ['rcFiles', 'insuranceFiles', 'fitnessFiles', 'permitFiles', 'frontPhotoFiles'] as const;
    const BIKE_KEYS = ['rcFiles', 'insuranceFiles', 'frontPhotoFiles', 'backPhotoFiles'] as const;
    const application = (...fleet: FleetVehicleDoc[]) => ({ documents: { identityProof: { files: [file('id')] } }, fleet: buildFleetDetails(fleet) }) as unknown as VendorRecord;

    it.each([['Car', ''], ['Auto', 'Auto']])('%s: RC, insurance, FC, permit and a vehicle photo, each one required', (_name, category) => {
      const full = withDocs('TN01AB1234', category, [...CAR_KEYS]);
      expect(vehicleDocsMissing(full)).toEqual([]);
      expect(vendorDocsComplete(application(full))).toBe(true);
      for (const key of CAR_KEYS) {
        const gap = { ...full, [key]: [] };
        expect(vehicleDocsMissing(gap)).toHaveLength(1);
        expect(vendorDocsComplete(application(gap))).toBe(false);
      }
    });

    it('Bike: RC, insurance, front and back photos; no FC or permit', () => {
      const full = withDocs('TN01AB1234', 'Bike', [...BIKE_KEYS]);
      expect(vehicleDocsMissing(full)).toEqual([]);
      expect(vendorDocsComplete(application(full))).toBe(true);
      expect(vehicleDocsMissing({ ...full, rcFiles: [] })).toEqual(['RC']);
      expect(vehicleDocsMissing({ ...full, insuranceFiles: [] })).toEqual(['Insurance']);
      expect(vehicleDocsMissing({ ...full, frontPhotoFiles: [] })).toEqual(['Front photo']);
      expect(vehicleDocsMissing({ ...full, backPhotoFiles: [] })).toEqual(['Back photo']);
    });

    it('a mixed fleet checks every vehicle by its own type: bike papers never excuse a car or an auto', () => {
      const bike = withDocs('TN01AB1111', 'Bike', [...BIKE_KEYS]);
      for (const category of ['', 'Auto']) {
        const other = withDocs('TN02CD2222', category, [...CAR_KEYS]);
        const mixed = application(bike, other);
        expect(vendorDocsComplete(mixed)).toBe(true);
        expect((mixed.fleet?.vehicles ?? []).map((v) => vehicleDocsMissing(v))).toEqual([[], []]);
        // The bike has no FC or permit, so the fleet has none once the other vehicle's are missing.
        const bare = application(bike, { ...other, fitnessFiles: [], permitFiles: [] });
        expect(vendorDocsComplete(bare)).toBe(false);
        expect(vehicleDocsMissing(bare.fleet!.vehicles![1]!)).toEqual(['Fitness (FC)', 'Permit']);
        expect(missingSections(bare)).toContain('fleet');
        expect(bare.fleet?.vehicleTypes).not.toEqual(['Bike']);
      }
    });
  });

  it('a stored fleet is complete when it lists valid, unique plates', () => {
    expect(fleetIsComplete(null)).toBe(false);
    expect(fleetIsComplete(buildFleetDetails([]))).toBe(false);
    expect(fleetIsComplete(buildFleetDetails([vehicle()]))).toBe(true);
    expect(fleetIsComplete(buildFleetDetails([vehicle(), vehicle()]))).toBe(false);
    expect(fleetIsComplete(buildFleetDetails([{ ...emptyVehicle(), registrationNumber: 'BAD' }]))).toBe(false);
  });

  it('missing sections: business, account details, business documents and vehicle documents', () => {
    const base: VendorRecord = { uid: 'v1', phone: '+919800000001', status: 'INCOMPLETE', onboardingStep: 0, business: null, documents: null, fleet: null, payoutSummary: null, review: null, submittedAt: null };
    // Bank details are added after approval, so they are never "missing" here.
    expect(missingSections(base).sort()).toEqual(['business', 'documents', 'fleet']);
    const file = (path: string) => ({ path, name: path, contentType: 'application/pdf', size: 1 }) as never;
    const documented = { ...vehicle(), rcFiles: [file('rc')], insuranceFiles: [file('ins')], fitnessFiles: [file('fc')], permitFiles: [file('permit')], frontPhotoFiles: [file('photo')] };
    const done: VendorRecord = {
      ...base,
      business: { vendorName: 'Ravi', businessName: 'Sri Balaji', email: '', altPhone: '', address: { line1: '', line2: '', city: '', state: '', pincode: '' } },
      payoutSummary: { accountHolderName: 'Ravi', bankLast4: '9012', ifsc: 'SBIN0001234', upiId: '' },
      documents: { businessRegistration: { type: 'GST', number: '33ABCDE1234F1Z5', files: [file('gst')] }, identityProof: { type: 'PAN', maskedNumber: '••••234F', files: [file('pan')] } },
      fleet: buildFleetDetails([vehicle()]),
    };
    // A vehicle known only by its plate is not enough: RC, insurance, FC, permit and a photo are required.
    expect(missingSections(done)).toEqual(['fleet']);
    expect(vehicleDocsMissing(vehicle())).toEqual(['RC', 'Insurance', 'Fitness (FC)', 'Permit', 'Vehicle photo']);
    const complete = { ...done, fleet: buildFleetDetails([documented]) };
    expect(missingSections(complete)).toEqual([]);
    expect(vendorDocsComplete(complete)).toBe(true);
    // Business proof (GST etc.) is optional.
    const noBusinessProof = { ...complete, documents: { ...complete.documents!, businessRegistration: { type: 'GST' as const, number: '', files: [] } } };
    expect(vendorDocsComplete(noBusinessProof)).toBe(true);
    expect(missingSections(noBusinessProof)).not.toContain('documents');
    expect(vendorDocsComplete(done)).toBe(false);
  });
});

describe('sign-up', () => {
  const business = { vendorName: 'Suresh', businessName: 'Balaji', email: 'a@b.com', altPhone: '', operatingCity: 'Theni', estimatedFleetSize: 1 };
  const record = buildVendorSignupRecord('uid1', '+919876543210', business);

  it('creates a draft from the business details, with a blank vehicle for the vehicle step to fill', () => {
    expect(record).toMatchObject({ uid: 'uid1', role: 'vendor', phone: '+919876543210', status: 'INCOMPLETE', onboardingStep: 1, fleetSize: 1, totalFleetSize: 1, companyName: 'Balaji', contactPerson: 'Suresh' });
    expect('submittedAt' in record).toBe(false);
    expect(record.business).toMatchObject(business);
    // firestore.rules (vendorSelfCreateOk) wants a non-empty vehicle list.
    expect(record.fleet.vehicles).toHaveLength(1);
    expect(record.fleet.vehicles[0]!.registrationNumber).toBe('');
    expect(fleetIsComplete(record.fleet)).toBe(false);
  });

  it('only writes keys the Firestore rules let a vendor own (vendorOwnerKeys)', () => {
    const rules = readFileSync(join(__dirname, '../../firestore.rules'), 'utf8');
    const block = /function vendorOwnerKeys\(\) \{\s*return \[([^\]]*)\]/.exec(rules);
    expect(block).not.toBeNull();
    const allowed = new Set([...block![1].matchAll(/'([A-Za-z]+)'/g)].map((m) => m[1]));
    const extra = Object.keys(record).filter((k) => !allowed.has(k));
    expect(extra).toEqual([]);
  });
});

describe('a bike in onboarding', () => {
  const file = [{ path: 'p', name: 'a.jpg', contentType: 'image/jpeg', size: 1 }];
  const bike = { ...emptyVehicle(), registrationNumber: 'TN01AB1234', category: 'Bike', rcFiles: file, insuranceFiles: file, frontPhotoFiles: file, backPhotoFiles: file };
  const record = (vehicles: typeof bike[]) => ({ documents: { identityProof: { files: file } }, fleet: buildFleetDetails(vehicles) }) as never;

  it('needs RC, insurance and both photos, never FC or permit', () => {
    expect(vehicleDocsMissing(bike)).toEqual([]);
    expect(vehicleDocsMissing({ ...bike, backPhotoFiles: [] })).toEqual(['Back photo']);
    expect(vehicleDocsMissing({ ...emptyVehicle(), category: 'Bike' })).toEqual(['RC', 'Insurance', 'Front photo', 'Back photo']);
    expect(vendorDocsComplete(record([bike]))).toBe(true);
  });

  it('still asks a fleet with a car for FC and permit', () => {
    const car = { ...bike, registrationNumber: 'TN02CD5678', category: '', backPhotoFiles: [] };
    expect(vendorDocsComplete(record([bike, car]))).toBe(false);
    expect(vendorDocsComplete(record([bike, { ...car, fitnessFiles: file, permitFiles: file }]))).toBe(true);
  });
});

describe('"Expiring soon" follows the office (Rules & Limits: expiryWarningDays)', () => {
  const licence = (days: number) => ({ approvalStatus: 'Approved', licenseExpiry: new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date(Date.now() + days * 86400000)) }) as unknown as FleetDriver;
  afterAll(() => setPartnerRules(undefined));

  it('is 30 days unless changed', () => {
    setPartnerRules(undefined);
    expect([driverDocState(licence(45)), driverDocState(licence(20))]).toEqual(['Verified', 'Expiring soon']);
  });

  it('uses the saved number of days', () => {
    setPartnerRules({ partnerRules: { expiryWarningDays: 60 } });
    expect(driverDocState(licence(45))).toBe('Expiring soon');
    setPartnerRules({ partnerRules: { expiryWarningDays: 10 } });
    expect(driverDocState(licence(20))).toBe('Verified');
  });
});

describe('sign-up without a vehicle (office switch off)', () => {
  const business = { vendorName: 'Suresh', businessName: 'Balaji', email: 'a@b.com', altPhone: '', operatingCity: 'Theni', estimatedFleetSize: 1 };
  const base = buildVendorSignupRecord('uid1', '+919876543210', business) as unknown as VendorRecord;
  const file = [{ path: 'p', name: 'n', size: 1, contentType: 'image/jpeg' }];
  const withId = (fleet: VendorRecord['fleet']) => ({ ...base, documents: { businessRegistration: { type: 'GST', number: '', files: [] }, identityProof: { type: 'AADHAAR', maskedNumber: '', files: file } }, fleet }) as unknown as VendorRecord;
  const skipped = { ...buildFleetDetails([emptyVehicle()]), fleetSize: 0, vehicleSkipped: true };

  it('is complete with the identity proof alone, and has no fleet section to finish', () => {
    expect(vendorDocsComplete(withId(skipped))).toBe(true);
    expect(missingSections(withId(skipped))).toEqual([]);
  });

  it('without the mark the blank vehicle is still missing, and a real vehicle always needs its papers', () => {
    expect(missingSections(withId(buildFleetDetails([emptyVehicle()])))).toEqual(['fleet']);
    expect(vendorDocsComplete(withId({ ...skipped, vehicles: [vehicle()] }))).toBe(false);
    expect(missingSections(withId({ ...skipped, vehicles: [vehicle()] }))).toEqual(['fleet']);
  });
});
