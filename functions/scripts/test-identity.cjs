// npm run test:e2e:identity — runs the identity tests (test/identity*.e2e.test.js, test/sec13Hardening.e2e.test.js) against local emulators with the STRICT rules built from
// the current firestore.rules, in a temporary folder with its own ports. Needs Java on the PATH. Nothing outside the
// temporary folder is written, and no service credential is passed on.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { buildIdentityRules } = require('./build-identity-rules.cjs');

const functionsDir = path.join(__dirname, '..');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nesam-identity-'));
fs.writeFileSync(path.join(dir, 'firestore.rules'), buildIdentityRules(fs.readFileSync(path.join(functionsDir, '..', 'firestore.rules'), 'utf8')));
fs.writeFileSync(path.join(dir, 'firebase.json'), JSON.stringify({
  firestore: { rules: 'firestore.rules' },
  emulators: {
    auth: { port: 19099 }, firestore: { port: 18080 }, hub: { port: 14400 }, logging: { port: 14500 },
    ui: { enabled: false }, singleProjectMode: true,
  },
}, null, 2));

const env = { ...process.env, IDENTITY_LIB: process.env.IDENTITY_LIB || path.join(functionsDir, 'lib'), METADATA_SERVER_DETECTION: 'none' };
for (const key of ['NESAM_SERVICE_ACCOUNT', 'FIREBASE_SERVICE_ACCOUNT', 'GOOGLE_APPLICATION_CREDENTIALS']) delete env[key];
const tests = ['identity.e2e.test.js', 'identityBackfill.e2e.test.js', 'sec13Hardening.e2e.test.js'].map((name) => `\\"${path.join(functionsDir, 'test', name)}\\"`).join(' ');
const run = spawnSync(`npx firebase-tools@13 emulators:exec --config firebase.json --project demo-nesam-ocr --only auth,firestore "node --test --test-concurrency=1 ${tests}"`, { cwd: dir, env, stdio: 'inherit', shell: true });
fs.rmSync(dir, { recursive: true, force: true });
process.exit(run.status ?? 1);
