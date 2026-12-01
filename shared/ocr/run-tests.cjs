// node shared/ocr/run-tests.cjs  — type-checks and builds the shared reader into a temporary folder, then tests it.
// It writes nothing into the repository and installs nothing.
const { execFileSync, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const root = path.join(__dirname, '..', '..');
const stale = require('./sync.cjs').drifted();
if (stale.length) { console.error(`These copies differ from shared/ocr. Run node shared/ocr/sync.cjs:\n  ${stale.join('\n  ')}`); process.exit(1); }
const tsc = ['admin', 'functions', 'driver'].map((a) => path.join(root, a, 'node_modules', 'typescript', 'bin', 'tsc')).find((p) => fs.existsSync(p));
const out = fs.mkdtempSync(path.join(os.tmpdir(), 'nesam-ocr-'));
try {
  execFileSync(process.execPath, [tsc, '-p', path.join(__dirname, 'tsconfig.json'), '--outDir', out], { stdio: 'inherit' });
  const run = spawnSync(process.execPath, ['--test', path.join(__dirname, 'test', 'ocr.test.cjs')], { stdio: 'inherit', env: { ...process.env, OCR_BUILD: out } });
  process.exitCode = run.status ?? 1;
} finally {
  fs.rmSync(out, { recursive: true, force: true });
}
