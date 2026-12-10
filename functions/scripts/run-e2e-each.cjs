// TEST-01 (Phase 0): runs every test/*.e2e.test.js file in its own emulator session (demo-nesam project, made-up data),
// so one file's records never leak into another's. The identity files run under scripts/test-identity.cjs (own ports).
//   node scripts/run-e2e-each.cjs [--only <regex>] [--skip <regex>] [--report <file.json>]
// Exits 1 when any file fails. Refuses to run where functions/.env exists: the functions emulator would load it, and with
// real provider keys a test could send a real SMS, e-mail or payment call. CI has no .env; locally use a copy of functions/
// that holds only .env.demo-nesam (NESAM_PHASE_0_IMPLEMENTATION/08_CI_AND_TEST_RESULTS.md).
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const functionsDir = path.join(__dirname, '..');
const root = path.join(functionsDir, '..');
const arg = (name) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : undefined; };
const only = arg('--only') ? new RegExp(arg('--only')) : null;
const skip = arg('--skip') ? new RegExp(arg('--skip')) : null;
const reportFile = arg('--report');

if (fs.existsSync(path.join(functionsDir, '.env'))) {
  console.error('functions/.env exists: refusing to start the functions emulator with real provider keys. Run in CI, or from a copy without .env.');
  process.exit(2);
}
for (const k of ['NESAM_SERVICE_ACCOUNT', 'FIREBASE_SERVICE_ACCOUNT', 'GOOGLE_APPLICATION_CREDENTIALS']) {
  if (process.env[k]) { console.error(`${k} is set: unset it first.`); process.exit(2); }
}
const STRICT_RUNNER = new Set(['identity.e2e.test.js', 'identityBackfill.e2e.test.js', 'sec13Hardening.e2e.test.js']);
const files = fs.readdirSync(path.join(functionsDir, 'test'))
  .filter((f) => f.endsWith('.e2e.test.js') && !f.startsWith('_') && !STRICT_RUNNER.has(f) && (!only || only.test(f)) && (!skip || !skip.test(f)))
  .sort();
const env = { ...process.env, METADATA_SERVER_DETECTION: 'none' };
const rows = [];
for (const f of files) {
  const started = Date.now();
  const r = spawnSync(`npx firebase-tools@13 emulators:exec --config firebase.e2e.json --project demo-nesam --only auth,firestore,functions,storage "node --test --test-concurrency=1 functions/test/${f}"`,
    { cwd: root, env, shell: true, encoding: 'utf8', timeout: 20 * 60_000, maxBuffer: 128 * 1024 * 1024 });
  const out = `${r.stdout ?? ''}\n${r.stderr ?? ''}`;
  const num = (k) => Number((out.match(new RegExp(`ℹ ${k} (\\d+)`)) ?? [])[1] ?? NaN);
  const row = { file: f, tests: num('tests'), pass: num('pass'), fail: num('fail'), exit: r.status, seconds: Math.round((Date.now() - started) / 1000) };
  rows.push(row);
  console.log(`${row.exit === 0 ? 'PASS' : 'FAIL'} ${f} ${row.pass}/${row.tests} in ${row.seconds}s`);
  if (row.exit !== 0) console.log(out.split('\n').filter((l) => /^✖|AssertionError|Error:/.test(l)).slice(0, 20).join('\n'));
}
const failed = rows.filter((r) => r.exit !== 0);
const total = rows.reduce((a, r) => ({ tests: a.tests + (r.tests || 0), pass: a.pass + (r.pass || 0), fail: a.fail + (r.fail || 0) }), { tests: 0, pass: 0, fail: 0 });
console.log(`\n${rows.length} files, ${total.pass}/${total.tests} tests passed, ${failed.length} file(s) failed`);
if (reportFile) fs.writeFileSync(reportFile, JSON.stringify({ total, files: rows }, null, 2));
process.exit(failed.length ? 1 : 0);
