// How the server finds an uploaded photo, and how it tells a missing file, a missing bucket, a refused permission and any
// other storage failure apart. Cloud Storage is faked here; test/selfieCapture.e2e.test.js runs the same code against the
// Storage emulator.  node --test test/photoStorage.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const { findUploadedPhoto, problemOf, storageErrorInfo, bucketLabel, logPhotoEvent } = require('../lib/photoStorage');

const PROJECT = 'demo-nesam';
const APP = 'demo-nesam.firebasestorage.app';
const OLD = 'demo-nesam.appspot.com';
const PATH = 'drivers/d1/shifts/s1/verification/c1/selfie-1.jpg';

/** A storage error shaped like @google-cloud/storage's ApiError. */
const apiError = (code, reason, message = 'secret detail: sa@project.iam.gserviceaccount.com https://storage/x?token=abc') => Object.assign(new Error(message), { code, errors: [{ reason, message }] });

/**
 * `buckets[name]` = { object: true | Error, exists: true | false | Error }. A name that is not listed does not exist.
 * Records every bucket and object path asked for.
 */
function fakeStorage(configured, buckets, asked = []) {
  const bucket = (name = configured) => {
    if (!name) throw Object.assign(new Error('Bucket name not specified'), { code: 'storage/invalid-argument' });
    const b = buckets[name] ?? { object: apiError(404, 'notFound'), exists: false };
    return {
      name,
      file: (path) => ({
        path,
        getMetadata: async () => {
          asked.push(`${name}:${path}`);
          if (b.object === true) return [{ size: '20000', contentType: 'image/jpeg' }];
          throw b.object ?? apiError(404, 'notFound');
        },
      }),
      // The bucket probe: a one-item listing. A bucket that is not there answers 404.
      getFiles: async (options) => {
        assert.deepEqual(options, { maxResults: 1, autoPaginate: false });
        if (b.exists instanceof Error) throw b.exists;
        if (b.exists === false) throw apiError(404, 'notFound');
        return [[]];
      },
    };
  };
  return { bucket };
}

const find = (configured, buckets, asked) => findUploadedPhoto(PATH, fakeStorage(configured, buckets, asked), PROJECT);

test('a photo in the configured bucket is found there, and no other bucket is asked', async () => {
  const asked = [];
  const r = await find(APP, { [APP]: { object: true } }, asked);
  assert.equal(r.found, true);
  assert.equal(r.role, 'configured');
  assert.equal(r.meta.contentType, 'image/jpeg');
  assert.deepEqual(asked, [`${APP}:${PATH}`]);
});

test('a wrongly configured bucket that does not exist: the photo is found in the project bucket the apps upload to', async () => {
  const r = await find(OLD, { [APP]: { object: true } });
  assert.equal(r.found, true);
  assert.equal(r.role, 'app');
  assert.deepEqual(r.checks.map((c) => [c.role, c.outcome]), [['configured', 'no-bucket'], ['app', 'found']]);
});

test('a configured bucket the server may not read (403) does not stop the project bucket from being tried', async () => {
  const r = await find('someone-elses-bucket', { 'someone-elses-bucket': { object: apiError(403, 'forbidden') }, [APP]: { object: true } });
  assert.equal(r.found, true);
  assert.equal(r.role, 'app');
  assert.equal(r.checks[0].outcome, 'denied');
  assert.equal(r.checks[0].status, 403);
});

test('an invalid configured name (400) or no configured bucket at all still reaches the project bucket', async () => {
  const invalid = await find('"quoted"', { '"quoted"': { object: apiError(400, 'invalid') }, [APP]: { object: true } });
  assert.equal(invalid.found, true);
  const unset = await find('', { [APP]: { object: true } });
  assert.equal(unset.found, true);
  assert.equal(unset.checks[0].bucket, 'not set');
});

test('missing file: the bucket exists and the object does not', async () => {
  const r = await find(APP, { [APP]: { object: apiError(404, 'notFound'), exists: true } });
  assert.deepEqual([r.found, r.problem], [false, 'missing']);
  assert.equal(r.checks.length, 1);
});

test('missing file with a wrong configured bucket: the project bucket decides', async () => {
  const r = await find(OLD, { [APP]: { exists: true } });
  assert.equal(r.problem, 'missing');
  assert.deepEqual(r.checks.map((c) => c.outcome), ['no-bucket', 'no-object']);
});

test('incorrect bucket: no bucket exists to look in', async () => {
  const r = await find(OLD, {});
  assert.equal(r.problem, 'storage-bucket');
  assert.deepEqual(r.checks.map((c) => c.outcome), ['no-bucket', 'no-bucket']);
});

test('permission failure on the project bucket is a server problem, never "upload not finished"', async () => {
  const r = await find(OLD, { [APP]: { object: apiError(403, 'forbidden') } });
  assert.equal(r.problem, 'storage-denied');
  const unauthorised = await find(APP, { [APP]: { object: apiError(401, 'authError') } });
  assert.equal(unauthorised.problem, 'storage-denied');
});

test('any other storage or sign-in failure is a storage error', async () => {
  assert.equal((await find(APP, { [APP]: { object: apiError(503, 'backendError') } })).problem, 'storage-error');
  const oauth = Object.assign(new Error('invalid_grant'), { code: '400', response: { status: 400 } });
  const r = await find(APP, { [APP]: { object: oauth } });
  assert.equal(r.problem, 'storage-error');
  assert.equal(r.checks[0].status, 400);
});

test('when the bucket may not be listed, a 404 stays a missing file', async () => {
  const r = await find(APP, { [APP]: { object: apiError(404, 'notFound'), exists: apiError(403, 'forbidden') } });
  assert.equal(r.problem, 'missing');
});

test('a project that only has the configured bucket still reports a missing file as missing', () => {
  assert.equal(problemOf([{ role: 'configured', bucket: OLD, outcome: 'no-object' }, { role: 'app', bucket: APP, outcome: 'no-bucket' }]), 'missing');
});

test('only the configured bucket and the project bucket are ever asked, with exactly the given path', async () => {
  const asked = [];
  await find(OLD, {}, asked);
  assert.deepEqual(asked, [`${OLD}:${PATH}`, `${APP}:${PATH}`]);
});

test('logged storage details carry a status and a machine code only: no messages, accounts, links or tokens', async () => {
  const r = await find(OLD, { [APP]: { object: apiError(403, 'forbidden') } });
  const lines = [];
  const original = console.error;
  console.error = (line) => lines.push(String(line));
  try {
    logPhotoEvent('storage_lookup_failed', { problem: r.problem, checks: r.checks }, 'error');
  } finally {
    console.error = original;
  }
  assert.equal(lines.length, 1);
  assert.match(lines[0], /^\[capture-photo\] \{"event":"storage_lookup_failed"/);
  assert.doesNotMatch(lines[0], /gserviceaccount|token=|https:|secret detail/);
  assert.deepEqual(storageErrorInfo(apiError(403, 'forbidden')), { status: 403, reason: 'forbidden' });
  assert.deepEqual(storageErrorInfo(Object.assign(new Error('x'), { code: 'ENOTFOUND' })), { reason: 'ENOTFOUND' });
  assert.deepEqual(storageErrorInfo(Object.assign(new Error('x'), { code: 'has spaces and\na secret' })), {});
  assert.deepEqual(storageErrorInfo(null), {});
});

test('a bucket setting that is not a standard Firebase bucket name is never written to the log', () => {
  assert.equal(bucketLabel(APP), APP);
  assert.equal(bucketLabel(OLD), OLD);
  for (const pasted of ['{"type":"service_account","private_key":"x"}', 'AIzaSyNotARealKey123', 'gs://demo-nesam.firebasestorage.app/extra']) {
    const label = bucketLabel(pasted);
    assert.equal(label, `non-standard bucket name (${pasted.length} characters)`);
  }
});
