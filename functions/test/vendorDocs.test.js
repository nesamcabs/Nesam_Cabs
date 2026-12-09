const test = require('node:test');
const assert = require('node:assert/strict');
const { vendorDocsComplete, bikesOnly } = require('../lib/domain/vendorDocs');

const files = [{ path: 'p' }];
const base = { rcFiles: files, insuranceFiles: files, vehiclePhotos: files };
const vendor = (fleet) => ({ documents: { identityProof: { files } }, fleet });
const bike = { category: 'Bike' };
const car = { category: '' };

test('a vendor with only bikes needs no FC or permit', () => {
  assert.equal(vendorDocsComplete(vendor({ ...base, vehicles: [bike, bike] })), true);
});

test('one car or auto in the fleet keeps FC and permit required', () => {
  for (const other of [car, { category: 'Auto' }, { category: 'Sedan' }]) {
    assert.equal(vendorDocsComplete(vendor({ ...base, vehicles: [bike, other] })), false);
    assert.equal(vendorDocsComplete(vendor({ ...base, vehicles: [bike, other], fcFiles: files })), false);
    assert.equal(vendorDocsComplete(vendor({ ...base, vehicles: [bike, other], fcFiles: files, permitFiles: files })), true);
  }
});

test('older applications without a vehicle list are judged as before', () => {
  assert.equal(vendorDocsComplete(vendor(base)), false);
  assert.equal(vendorDocsComplete(vendor({ ...base, vehicles: [] })), false);
  assert.equal(vendorDocsComplete(vendor({ ...base, fcFiles: files, permitFiles: files })), true);
  assert.equal(bikesOnly(undefined), false);
});

test('a bike vendor still needs identity, RC, insurance and a photo', () => {
  assert.equal(vendorDocsComplete({ fleet: { ...base, vehicles: [bike] } }), false);
  for (const missing of ['rcFiles', 'insuranceFiles', 'vehiclePhotos']) {
    assert.equal(vendorDocsComplete(vendor({ ...base, [missing]: [], vehicles: [bike] })), false, missing);
  }
});

test('a partner who signed up without a vehicle owes only the identity proof', () => {
  const blank = { registrationNumber: '', category: '' };
  assert.equal(vendorDocsComplete(vendor({ vehicles: [blank], vehicleSkipped: true })), true);
  assert.equal(vendorDocsComplete({ documents: { identityProof: { files: [] } }, fleet: { vehicles: [blank], vehicleSkipped: true } }), false);
  // Without the mark the blank vehicle still needs its papers, and a real vehicle always does.
  assert.equal(vendorDocsComplete(vendor({ vehicles: [blank] })), false);
  assert.equal(vendorDocsComplete(vendor({ vehicles: [{ registrationNumber: 'TN01AB1234' }], vehicleSkipped: true })), false);
});
