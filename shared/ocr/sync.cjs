// node shared/ocr/sync.cjs — copies the shared document reader into the apps that use it. shared/ocr is the only place
// it is edited; run this afterwards. run-tests.cjs fails when a copy has drifted.
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..', '..');
const COMMON = ['types.ts', 'ids.ts', 'text.ts', 'parsers.ts', 'autofill.ts', 'engine.ts', 'odometer.ts', 'index.ts'];
// `as`: a different name for the copy. Expo's bundler would load a file named engine.web.ts in place of engine.ts on
// the web, so the Vendor app's copy of the browser reader is webEngine.ts.
const TARGETS = [
  { dir: 'admin/src/ocr', files: [...COMMON, 'engine.web.ts'] },
  { dir: 'vendor/src/ocr', files: [...COMMON, 'engine.web.ts'], as: { 'engine.web.ts': 'webEngine.ts' } },
  // The Driver app reads the odometer from a photo (web only; the phone app has no reader yet).
  { dir: 'driver/src/ocr', files: [...COMMON, 'engine.web.ts'], as: { 'engine.web.ts': 'webEngine.ts' } },
];
const copyName = (name, as) => (as && as[name]) || name;
const header = (name) => `// Copy of shared/ocr/${name}. Do not edit here: change it there and run node shared/ocr/sync.cjs.\n`;
const text = (file) => fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');

/** The copies that differ from the source, as repository paths. */
function drifted() {
  return TARGETS.flatMap(({ dir, files, as }) => files
    .filter((name) => { const copy = path.join(root, dir, copyName(name, as)); return !fs.existsSync(copy) || text(copy) !== header(name) + text(path.join(__dirname, name)); })
    .map((name) => `${dir}/${copyName(name, as)}`));
}

module.exports = { drifted };

if (require.main === module) {
  for (const { dir, files, as } of TARGETS) {
    fs.mkdirSync(path.join(root, dir), { recursive: true });
    for (const name of files) fs.writeFileSync(path.join(root, dir, copyName(name, as)), header(name) + text(path.join(__dirname, name)));
    console.log(`${files.length} files copied to ${dir}`);
  }
}
