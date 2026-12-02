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

test('a letter read where a licence needs a digit is offered as the digit, and never taken unchecked', () => {
  const r = ocr.parseDocument('licence', ['DL No : TNO1 2O19OOO1234', 'Valid Till (Transport) : 09-01-2029'], { today: '2026-12-01' });
  assert.deepEqual(r.fields.licenceNumber, { value: 'TN0120190001234', confidence: 'check' });
  assert.ok(r.warnings.some((w) => w.code === 'look-alike' && w.field === 'licenceNumber'));
  assert.equal(ocr.reviewRows(r, { licenceNumber: '' })[0].preselected, false);
  const clean = ocr.parseDocument('licence', ['DL No : TN01 20190001234'], { today: '2026-12-01' });
  assert.equal(clean.fields.licenceNumber.confidence, 'good');
});

test('a registration number with no readable label is offered only to be checked', () => {
  const r = ocr.parseDocument('rc', ['GOVERNMENT OF TAMIL NADU', 'TN 09 AB 0123', 'CHASSIS MA3EXAMPLE0000123'], { today: '2026-12-01' });
  assert.deepEqual(r.fields.vehicleNumber, { value: 'TN09AB0123', confidence: 'check' });
  const two = ocr.parseDocument('rc', ['TN 09 AB 0123', 'KA 01 CD 4567'], { today: '2026-12-01' });
  assert.equal(two.fields.vehicleNumber, undefined);
});

test('a letter read where a registration number needs a digit is offered as the digit, to be checked', () => {
  const r = ocr.parseDocument('rc', ['Regn No : TNO9AB0I23'], { today: '2026-12-01' });
  assert.deepEqual(r.fields.vehicleNumber, { value: 'TN09AB0123', confidence: 'check' });
  assert.ok(r.warnings.some((w) => w.code === 'look-alike' && w.field === 'vehicleNumber'));
  assert.equal(ocr.parseDocument('insurance', ['Vehicle No: TN09AB0123', 'Valid up to: 01-01-2028'], { today: '2026-12-01' }).fields.vehicleNumber.confidence, 'good');
});

test('the registration number label in front of a maker or model name is dropped', () => {
  const r = ocr.parseDocument('rc', ["Maker's Name: Regn. Number MARUTI SUZUKI INDIA LTD", 'Model Name: DZIRE TOUR S CNG'], { today: '2026-12-01' });
  assert.deepEqual([r.fields.make.value, r.fields.model.value], ['MARUTI SUZUKI INDIA LTD', 'DZIRE TOUR S CNG']);
});

test('a misread maker or model is left to the person', () => {
  const r = ocr.parseDocument('rc', ["Maker's Name: MARUT] SUZUKI", 'Model Name: DZIRE VX)'], { today: '2026-12-01' });
  assert.deepEqual([r.fields.make, r.fields.model], [undefined, undefined]);
});

test('a smart card: the issue date is never the validity, and the transport date under "Valid till" is the one taken', () => {
  const at = { today: '2026-12-01' };
  const head = ['DL.No. TN99 20150000001', 'Date of Issue Valid Till'];
  for (const rows of [['11-06-2015 NT 10-06-2035', 'T 20-01-2025'], ['11-06-2015 10-06-2035 NT', '20-01-2025 T']]) {
    const r = ocr.parseDocument('licence', [...head, ...rows, 'Name', 'TEST PERSON'], at);
    assert.equal(r.fields.issueDate.value, '2015-06-11');
    assert.deepEqual(r.fields.expiryDate, { value: '2025-01-20', confidence: 'check' });
    assert.ok(r.warnings.some((w) => w.code === 'expired'));
    assert.equal(r.fields.name.value, 'TEST PERSON');
  }
  // The marks unreadable: the lower, earlier date is offered to be checked, with both dates shown.
  for (const lines of [[...head, '11-06-2015 10-06-2035', '20-01-2025'], ['Date of Issue', '11-06-2015', 'Valid Till', '10-06-2035', '20-01-2025']]) {
    const r = ocr.parseDocument('licence', lines, at);
    assert.equal(r.fields.issueDate.value, '2015-06-11');
    assert.deepEqual(r.fields.expiryDate, { value: '2025-01-20', confidence: 'check' });
    assert.deepEqual(r.warnings.find((w) => w.code === 'transport-date-assumed').choices, ['2035-06-10', '2025-01-20']);
    assert.ok(r.warnings.some((w) => w.code === 'expired'));
    assert.equal(ocr.reviewRows(r, { expiryDate: '' }).find((x) => x.field === 'expiryDate').preselected, false);
  }
  // Not stacked, the lower one later, or three dates: nothing is picked.
  for (const rows of [['11-06-2015 10-06-2035 20-01-2025'], ['11-06-2015 20-01-2025', '10-06-2035'], ['11-06-2015 10-06-2035', '20-01-2025', '05-05-2030']]) {
    assert.equal(ocr.parseDocument('licence', [...head, ...rows], at).fields.expiryDate, undefined, rows.join(' | '));
  }
  const one = ocr.parseDocument('licence', ['Date of Issue : 11-06-2015 Valid Till : 10-06-2035'], at);
  assert.deepEqual([one.fields.issueDate.value, one.fields.expiryDate.value], ['2015-06-11', '2035-06-10']);
  const onlyIssue = ocr.parseDocument('licence', [...head, '11-06-2015'], at);
  assert.equal(onlyIssue.fields.expiryDate, undefined);
});

test('a smart card as a phone reader returns it: broken labels, noise, and the name above the relation line', () => {
  const r = ocr.parseDocument('licence', ['union oF INDIA Driving Licence (Tamil Nadu) { A', '@, oL.No. TN99 20150000001 =', 'Ir Date of Issue Valid Till i :', 'Td 11-06-2015 10-06-2035 EB', '. Lit © 20-01-2025', 'Date of Birth Blood Group... , :', 'Na 01-01-1990 & Bs =ia', 'TESTPERSON N a Espa', 'ay', 'S yughter/Wife of BaSak :', 'PARENTNAME'], { today: '2026-12-01' });
  assert.equal(r.fields.licenceNumber.value, 'TN9920150000001');
  assert.equal(r.fields.issueDate.value, '2015-06-11');
  assert.deepEqual(r.fields.expiryDate, { value: '2025-01-20', confidence: 'check' });
  assert.deepEqual(r.fields.name, { value: 'TESTPERSON N', confidence: 'check' });
  const nameOf = (line) => ocr.parseDocument('licence', [line, 'Son/Daughter/Wife of', 'PARENT NAME'], { today: '2026-12-01' }).fields.name?.value;
  // One initial survives the stray marks after it; a read vertical line or a run of lone letters does not.
  assert.deepEqual([nameOf('TESTPERSON I a Espa'), nameOf('TESTPERSON N K a'), nameOf('TESTPERSON K. =ia'), nameOf('N a Espa')], ['TESTPERSON', 'TESTPERSON N', 'TESTPERSON K.', undefined]);
  const clean = ocr.parseDocument('licence', ['TEST PERSON K', 'Son/Daughter/Wife of', 'PARENT NAME'], { today: '2026-12-01' });
  assert.equal(clean.fields.name.value, 'TEST PERSON K');
  for (const lines of [['Date of Birth', 'Son/Daughter/Wife of', 'PARENT NAME'], ['UNION OF INDIA', 'S/O PARENT NAME'], ['TEST PERSON']]) {
    assert.equal(ocr.parseDocument('licence', lines, { today: '2026-12-01' }).fields.name, undefined, lines.join(' | '));
  }
});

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

test('registration certificate: seats are flagged and PETROL/CNG is a CNG vehicle', () => {
  const r = ocr.parseDocument('rc', [
    'Regn No: TN 9 AB 123', "Maker's Name: MARUTI SUZUKI", 'Model Name: DZIRE VXI', 'Fuel Used: PETROL/CNG', 'Colour: WHITE',
    'Month & Year of Mfg: 03/2022', 'Seating Capacity: 5', 'Regn Valid Upto: 21-08-2037', 'Owner Name: PRIVATE PERSON', 'Chassis No: ABC123',
  ], ctx);
  assert.deepEqual(values(r), { vehicleNumber: 'TN09AB0123', make: 'MARUTI SUZUKI', model: 'DZIRE VXI', fuelType: 'CNG', colour: 'WHITE', year: '2022', seatsAsPrinted: '5', expiryDate: '2037-08-21' });
  assert.equal(r.fields.seatsAsPrinted.confidence, 'check');
  assert.ok(!codes(r).includes('two-fuels'));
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

test('a validity printed as a period ends on its "To" date; a period of another paper is left out', () => {
  for (const lines of [['Permit Validity : From 15-08-2026 To 14-08-2030'], ['Permit Validity', 'From 15-08-2026 To 14-08-2030'], ['Permit Valid From 15-08-2026 To 14-08-2030']]) {
    assert.equal(ocr.parseDocument('permit', lines, ctx).fields.expiryDate?.value, '2030-08-14', lines.join(' | '));
  }
  assert.equal(ocr.parseDocument('permit', ['Insurance Validity : From 15-08-2026 To 14-08-2027'], ctx).fields.expiryDate, undefined);
});

test('a photo that reads badly is cleaned and tried each way up, and only until what is wanted is there', async () => {
  const run = async (goodAt) => {
    const turns = [];
    const { runtime, log } = fakeWeb({
      createWorker: async () => { log.workers += 1; return { recognize: async (image) => ({ data: { text: image.turn === goodAt ? 'Valid Upto: 09-06-2027' : '~~ | oo' } }), terminate: async () => { log.ended += 1; } }; },
      cleanPicture: async (_file, turn) => { turns.push(turn); return { turn }; },
    });
    const out = await ocr.scanDocument(createWebEngine(runtime, { pdf: false }), 'puc', [blob('image/jpeg')], ctx);
    await new Promise((r) => setImmediate(r));
    assert.deepEqual(log, { workers: 1, ended: 1 }, 'one worker serves every try');
    return { turns, value: out.result.fields.expiryDate?.value };
  };
  assert.deepEqual(await run(undefined), { turns: [], value: '2027-06-09' }); // the picture as taken reads well
  assert.deepEqual(await run(3), { turns: [0, 3], value: '2027-06-09' });
  assert.deepEqual(await run('never'), { turns: [0, 3, 1, 2], value: undefined });
});

test('two validity columns beside a misread "Issue Date": the transport date is taken, never the issue date', () => {
  for (const head of ['sueDate Validity (NT) Validity (TR)', 'lssueDate Validity (NT) Validity (TR)', '~~ Validity (NT) Validity (TR)']) {
    const r = ocr.parseDocument('licence', ['DL No: TN99 20150000001', head, '11-06-2015 10-06-2035 20-01-2029'], ctx);
    assert.equal(r.fields.expiryDate?.value, '2029-01-20', head);
    assert.equal(r.fields.issueDate?.value, '2015-06-11', head);
    assert.ok(!r.warnings.some((w) => w.code === 'several-values'));
  }
});

test('marks read beside "Name" are not the name; the capital words above the relation line are offered', () => {
  const r = ocr.parseDocument('licence', ['DL No: TN99 20150000001', 'Name: wel E', 'TEST PERSON ~~ ab', 'Date of Birth: 01-01-1990', 'Son/Daughter/Wife of:', 'TEST PARENT'], ctx);
  assert.deepEqual(r.fields.name, { value: 'TEST PERSON', confidence: 'check' });
});

test('RC fuel: PETROL/CNG is CNG even with the label unread; other pairs stay a choice', () => {
  const fuel = (lines) => ocr.parseDocument('rc', lines, ctx).fields.fuelType?.value;
  for (const line of ['PETROL/CNG', 'PETROLCNG MURS', 'PETROL / CNG', 'PETROL(E20)/CNG', 'CNG/PETROL']) assert.equal(fuel(['Regn No: TN99AB1234', line]), 'CNG', line);
  assert.equal(fuel(['Regn No: TN99AB1234', 'DIESEL']), 'Diesel');
  assert.equal(fuel(['Fuel: PETROL']), 'Petrol');
  assert.equal(fuel(['1 PETROL BUNK STREET']), undefined);
  assert.equal(fuel(['Fuel: PETROL/ELECTRIC']), undefined);
});

test('RC front: the registration year comes from the registration date, never from the card issue date', () => {
  const front = ocr.parseDocument('rc', ['Chassis Number', 'SEES TN99AB1234 08-12-2021 AsperFitness', 'Card Issue Date 14-12-2023'], ctx);
  assert.equal(front.fields.regYear?.value, '2021');
  assert.equal(front.fields.year, undefined);
  assert.equal(ocr.parseDocument('rc', ['Date of Regn: 05-03-2020'], ctx).fields.regYear?.value, '2020');
  assert.equal(ocr.parseDocument('rc', ['Card Issue Date 14-12-2023'], ctx).fields.regYear, undefined);
});

test('RC: a label standing beside "Colour" is not taken as the colour', () => {
  assert.equal(ocr.parseDocument('rc', ['Colour Fuel', 'WHITE PETROL/CNG'], ctx).fields.colour, undefined);
  assert.equal(ocr.parseDocument('rc', ['Colour: PEARL WHITE'], ctx).fields.colour.value, 'PEARL WHITE');
});

test('odometer: the whole number beside km is taken; the trip meter, clock and year are not', () => {
  const km = (lines) => ocr.parseOdometer(lines)?.km;
  assert.equal(km(['ODO', '048210 km']), '48210');
  assert.equal(km(['TRIP A 123.4 km', 'ODO 56789 km', '12:45']), '56789');
  assert.equal(km(['48 210']), '48210');
  assert.equal(km(['48,210 KM']), '48210');
  assert.equal(km(['123456', '98765']), '123456');
  assert.equal(km(['TRIP 245.6', 'Model 2021', '12:30']), undefined);
  assert.equal(km(['ODO 2021 km']), '2021');
  assert.equal(km(['80 km/h', '95 C']), undefined);
  assert.equal(km([]), undefined);
  assert.equal(ocr.parseOdometer(['ODO 70123 km']).labelled, true);
  assert.equal(ocr.parseOdometer(['70123']).labelled, false);
});
