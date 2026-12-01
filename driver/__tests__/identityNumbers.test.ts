import { compactNumber, keepStoredFuel, keepStoredNumbers, plateKey,sameLicenceNumber, samePlateNumber, storedCabOf, storedLicenceOf } from '../src/utils/identityNumbers';

const vectors = require('../../shared/ocr/test/id-vectors.json') as { licence: [string, string, boolean][]; vehicle: [string, string, boolean][] };

describe('licence and vehicle numbers in a resubmission', () => {
  it('reads numbers the same way as the server and the document reader', () => {
    for (const [raw, normal] of vectors.licence) expect(compactNumber(raw)).toBe(normal);
    for (const [raw, normal] of vectors.vehicle) expect(plateKey(raw)).toBe(normal);
  });

  it('knows one number written in two ways', () => {
    expect(sameLicenceNumber('TN01 20190000070', 'tn01-2019-0000070')).toBe(true);
    expect(samePlateNumber('TN 1 AB 12', 'TN01AB0012')).toBe(true);
    expect(samePlateNumber('TN01AB0012', 'TN01AB0013')).toBe(false);
  });

  it('keeps the stored spelling of an old record', () => {
    const stored = { licenseNumber: 'TN01 20190000070', licenseInfo: { number: 'TN01-20190000070' }, vehicleNumber: 'TN 01 AB 1234', vehicleInfo: { vehicleNumber: 'TN 01 AB 1234' } };
    const sent = { licenseNumber: 'TN0120190000070', licenseInfo: { number: 'TN0120190000070', expiryDate: '2030-01-01' }, vehicleNumber: 'TN01AB1234', vehicleInfo: { vehicleNumber: 'TN01AB1234', insuranceExpiry: '2029-01-01' }, docStatus: 'Pending' };
    expect(keepStoredNumbers(sent, stored)).toEqual({
      licenseNumber: 'TN01 20190000070', licenseInfo: { number: 'TN01-20190000070', expiryDate: '2030-01-01' },
      vehicleNumber: 'TN 01 AB 1234', vehicleInfo: { vehicleNumber: 'TN 01 AB 1234', insuranceExpiry: '2029-01-01' }, docStatus: 'Pending',
    });
    expect(storedLicenceOf(stored)).toBe('TN01 20190000070');
    expect(storedCabOf({ vehicleInfo: { vehicleNumber: 'X1' } })).toBe('X1');
  });

  it('never adds a number the record does not have, and never blanks one', () => {
    const out = keepStoredNumbers({ licenseNumber: '', licenseInfo: { number: '', expiryDate: '2030-01-01' } }, { licenseInfo: { number: 'TN0120190000071' } });
    expect(out).toEqual({ licenseInfo: { number: 'TN0120190000071', expiryDate: '2030-01-01' } });
  });

  it('keeps the saved cab fuel type: only the office changes it', () => {
    const sent = { vehicleInfo: { fuelType: 'Diesel', color: 'White' } };
    expect(keepStoredFuel(sent, { vehicleInfo: { fuelType: 'CNG' } })).toEqual({ vehicleInfo: { fuelType: 'CNG', color: 'White' } });
    expect(keepStoredFuel(sent, { vehicleInfo: { fuelType: '' } })).toEqual(sent);
    expect(keepStoredFuel({ photoUrl: 'x' }, { vehicleInfo: { fuelType: 'CNG' } })).toEqual({ photoUrl: 'x' });
  });

  it('leaves a payload without numbers alone', () => {
    expect(keepStoredNumbers({ photoUrl: 'x' }, { licenseNumber: 'A' })).toEqual({ photoUrl: 'x' });
  });
});
