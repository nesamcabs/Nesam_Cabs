// Every sample here is made up. No real licence or vehicle paper belongs in this repository.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const build = process.env.OCR_BUILD;
const ocr = require(path.join(build, 'index.js'));
const { createWebEngine, linesFromPdfItems } = require(path.join(build, 'engine.web.js'));
const { createMlKitEngine, linesFromMlKit } = require(path.join(build, 'engine.mlkit.js'));
const vectors = require('./id-vectors.json');

const ctx = { today: '2026-12-01' };
const values = (r) => Object.fromEntries(Object.entries(r.fields).map(([k, v]) => [k, v.value]));
const codes = (r) => r.warnings.map((w) => w.code);

test('numbers written differently are one number', () => {
  for (const [raw, normal, ok] of vectors.licence) {
    assert.equal(ocr.normalizeLicenceNumber(raw), normal, raw);
    assert.equal(ocr.isLicenceNumber(raw), ok, raw);
  }
  for (const [raw, normal, ok] of vectors.vehicle) {
    assert.equal(ocr.normalizeVehicleNumber(raw), normal, raw);
    assert.equal(ocr.isVehicleNumber(raw), ok, raw);
  }
});

test('driving licence: transport validity wins, the parent\'s name is never taken', () => {
  const r = ocr.parseDocument('licence', [
    'SAMPLE DRIVING LICENCE', 'DL No : TN99 20190012345', 'Name : TEST PERSON', 'S/O : OTHER PERSON', 'Name of Father : OTHER PERSON',
    'Date of Issue : 14-03-2019', 'Valid Till (NT) : 13-03-2039', 'Valid Till (TR) : 13-03-2029', 'Class of Vehicle : LMV-TR, MCWG', 'DOB : 01-01-1990',
  ], ctx);
  assert.deepEqual(values(r), { licenceNumber: 'TN9920190012345', name: 'TEST PERSON', issueDate: '2019-03-14', expiryDate: '2029-03-13', licenceClass: 'LMV-TR, MCWG' });
  assert.deepEqual(codes(r), []);
  assert.ok(!JSON.stringify(r).includes('1990'), 'the date of birth is never extracted');
});

test('driving licence: a non-transport date alone is only offered to be checked', () => {
  const r = ocr.parseDocument('licence', ['Licence No: TN99 20190012345', 'Validity (NT): 13/03/2039'], ctx);
  assert.equal(r.fields.expiryDate.confidence, 'check');
  assert.ok(codes(r).includes('non-transport-only'));
});

test('nothing is guessed: unreadable, unlabelled and impossible values stay empty', () => {
  assert.deepEqual(ocr.parseDocument('licence', ['~~ ##', '..'], ctx).fields, {});
  const unlabelled = ocr.parseDocument('insurance', ['TN99AB1234', '04-12-2026', '05-12-2025'], ctx);
  assert.deepEqual(unlabelled.fields, {});
  const impossible = ocr.parseDocument('fitness', ['Vehicle No: TN99AB1234', 'Valid up to: 31-02-2027'], ctx);
  assert.equal(impossible.fields.expiryDate, undefined);
  const shortYear = ocr.parseDocument('puc', ['Vehicle No: TN99AB1234', 'Valid Upto: 09-06-27'], ctx);
  assert.equal(shortYear.fields.expiryDate, undefined);
  const dates = ocr.parseDocument('licence', ['DL No TN99 20190012345', 'Date of Issue: 14-03-2030', 'Valid Till: 13-03-2029'], ctx);
  assert.equal(dates.fields.expiryDate, undefined);
  assert.ok(codes(dates).includes('dates-disagree'));
});

test('registration certificate: seats are flagged and two fuels are left to the person', () => {
  const r = ocr.parseDocument('rc', [
    'Regn No: TN 9 AB 123', "Maker's Name: MARUTI SUZUKI", 'Model Name: DZIRE VXI', 'Fuel Used: PETROL/CNG', 'Colour: WHITE',
    'Month & Year of Mfg: 03/2022', 'Seating Capacity: 5', 'Regn Valid Upto: 21-08-2037', 'Owner Name: PRIVATE PERSON', 'Chassis No: ABC123',
  ], ctx);
  assert.deepEqual(values(r), { vehicleNumber: 'TN09AB0123', make: 'MARUTI SUZUKI', model: 'DZIRE VXI', colour: 'WHITE', year: '2022', seatsAsPrinted: '5', expiryDate: '2037-08-21' });
  assert.equal(r.fields.seatsAsPrinted.confidence, 'check');
  assert.deepEqual(r.warnings.find((w) => w.code === 'two-fuels').choices, ['Petrol', 'CNG']);
  assert.ok(!JSON.stringify(r).includes('PRIVATE PERSON') && !JSON.stringify(r).includes('ABC123'));
});

test('insurance takes the end of the period, on one line or two', () => {
  for (const lines of [
    ['Vehicle No: TN99AB1234', 'Period of Insurance From: 05-12-2025 To: 04-12-2026'],
    ['Registration No: TN99AB1234', 'Period of Insurance', 'From 05/12/2025 (00:00) To 04-Dec-2026 midnight'],
    ['Vehicle Number TN99AB1234', 'From: 05-12-2025', 'To: 04-12-2026'],
  ]) assert.equal(ocr.parseDocument('insurance', lines, ctx).fields.expiryDate?.value, '2026-12-04', lines.join(' | '));
});

test('fitness, permit and PUC', () => {
  assert.equal(ocr.parseDocument('fitness', ['Registration No: TN99AB1234', 'Certificate valid up to: 17-07-2027'], ctx).fields.expiryDate.value, '2027-07-17');
  assert.equal(ocr.parseDocument('puc', ['Vehicle No: TN99AB1234', 'Valid Upto: 09-06-2027'], ctx).fields.expiryDate.value, '2027-06-09');
  const permit = ocr.parseDocument('permit', ['Registration No: TN99AB1234', 'Permit Valid From: 02-02-2024', 'Permit Valid Upto: 01-02-2029', 'Authorisation Valid Upto: 31-03-2027'], ctx);
  assert.equal(permit.fields.expiryDate, undefined);
  assert.deepEqual(permit.warnings.find((w) => w.field === 'expiryDate').choices, ['2029-02-01', '2027-03-31']);
});

test('a paper for another vehicle and an expired paper are flagged, not rejected', () => {
  const r = ocr.parseDocument('fitness', ['Vehicle No: TN99AB1234', 'Valid up to: 17-07-2025'], { ...ctx, expectedVehicleNumber: 'TN 01 ZZ 9999' });
  assert.ok(codes(r).includes('number-differs') && codes(r).includes('expired'));
  assert.equal(r.fields.vehicleNumber.confidence, 'check');
  const same = ocr.parseDocument('fitness', ['Vehicle No: TN9AB12', 'Valid up to: 17-07-2027'], { ...ctx, expectedVehicleNumber: 'TN 09 AB 0012' });
  assert.ok(!codes(same).includes('number-differs'));
});

test('auto-fill never writes over typed values unless that field is ticked', () => {
  const r = ocr.parseDocument('licence', ['DL No: TN99 20190012345', 'Name: TEST PERSON', 'Valid Till: 13-03-2029'], ctx);
  const rows = ocr.reviewRows(r, { licenceNumber: '', name: 'Typed Name', expiryDate: '' });
  const ticked = new Set(rows.filter((x) => x.preselected).map((x) => x.field));
  assert.deepEqual(ocr.patchFrom(rows, ticked), { licenceNumber: 'TN9920190012345', expiryDate: '2029-03-13' });
  assert.equal(rows.find((x) => x.field === 'name').replaces, true);
  assert.deepEqual(ocr.patchFrom(rows, new Set()), {});
  assert.deepEqual(ocr.patchFrom(rows, new Set(['name']), { name: '  ' }), {});
});

const fakeWeb = (extra = {}) => {
  const log = { workers: 0, ended: 0 };
  return {
    log,
    runtime: {
      hasWebAssembly: () => true,
      createWorker: async () => { log.workers += 1; return { recognize: async () => ({ data: { text: 'Vehicle No: TN99AB1234\nValid Upto: 09-06-2027' } }), terminate: async () => { log.ended += 1; } }; },
      loadPdf: async () => ({ getDocument: () => ({ promise: Promise.resolve({ numPages: 1, getPage: async () => ({ getTextContent: async () => ({ items: [{ str: 'Vehicle No: TN99AB1234', hasEOL: true }, { str: 'Valid Upto: 09-06-2027', hasEOL: true }] }), getViewport: () => ({ width: 1, height: 1 }), render: () => ({ promise: Promise.resolve() }) }) }) }) }),
      makeCanvas: () => ({ canvas: {}, context: {} }),
      ...extra,
    },
  };
};
const blob = (type, size = 10) => ({ type, size, arrayBuffer: async () => new ArrayBuffer(4) });

test('web reader: picture, text PDF, and the worker is always ended', async () => {
  const { runtime, log } = fakeWeb();
  const engine = createWebEngine(runtime, { pdf: true });
  const picture = await ocr.scanDocument(engine, 'puc', [blob('image/jpeg')], ctx);
  assert.equal(picture.result.fields.expiryDate.value, '2027-06-09');
  const pdf = await engine.read(blob('application/pdf'));
  assert.equal(pdf.source, 'pdf-text');
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(log, { workers: 1, ended: 1 }, 'a text PDF needs no picture worker');
});

test('web reader: a silent engine, a cancel, a locked PDF and wrong files all end in manual entry', async () => {
  const silent = createWebEngine(fakeWeb({ createWorker: () => new Promise(() => {}) }).runtime, { pdf: true });
  assert.equal((await ocr.scanDocument(silent, 'puc', [blob('image/png')], ctx, { timeoutMs: 40 })).code, 'timeout');
  const abort = new AbortController();
  setTimeout(() => abort.abort(), 20);
  assert.equal((await ocr.scanDocument(silent, 'puc', [blob('image/png')], ctx, { signal: abort.signal, timeoutMs: 5000 })).code, 'cancelled');
  const locked = createWebEngine(fakeWeb({ loadPdf: async () => ({ getDocument: () => { const p = Promise.reject(Object.assign(new Error('x'), { name: 'PasswordException' })); p.catch(() => {}); return { promise: p }; } }) }).runtime, { pdf: true });
  assert.equal((await ocr.scanDocument(locked, 'insurance', [blob('application/pdf')], ctx)).code, 'pdf-password');
  assert.equal((await ocr.scanDocument(createWebEngine(fakeWeb().runtime, { pdf: false }), 'licence', [blob('application/pdf')], ctx)).code, 'unsupported-file');
  assert.equal((await ocr.scanDocument(silent, 'puc', [blob('image/png', 11 * 1024 * 1024)], ctx)).code, 'too-large');
  assert.equal((await ocr.scanDocument(ocr.noEngine, 'puc', [{}], ctx)).code, 'unavailable');
});

test('PDF items become printed lines', () => {
  assert.deepEqual(linesFromPdfItems([{ str: 'Valid' }, { str: 'Upto:', hasEOL: false }, { str: '09-06-2027', hasEOL: true }, { str: 'End' }]), ['Valid Upto: 09-06-2027', 'End']);
});

test('ML Kit reader: label and value in two blocks are one line; nothing is fetched from the web', async () => {
  const text = { blocks: [
    { lines: [{ text: 'Valid Upto:', frame: { top: 100, bottom: 130, left: 10 } }, { text: 'Vehicle No:', frame: { top: 40, bottom: 70, left: 10 } }] },
    { lines: [{ text: 'TN99AB1234', frame: { top: 42, bottom: 72, left: 300 } }, { text: '09-06-2027', frame: { top: 103, bottom: 132, left: 300 } }] },
  ] };
  assert.deepEqual(linesFromMlKit(text), ['Vehicle No: TN99AB1234', 'Valid Upto: 09-06-2027']);
  const engine = createMlKitEngine(async () => text);
  const r = await ocr.scanDocument(engine, 'puc', ['file:///tmp/photo.jpg'], ctx);
  assert.equal(r.result.fields.vehicleNumber.value, 'TN99AB1234');
  assert.equal((await ocr.scanDocument(engine, 'puc', ['https://example.test/x.jpg'], ctx)).code, 'unsupported-file');
  assert.equal(createMlKitEngine(null).available(), false);
});
