// Puts the document reader's files into public/ocr/ (before dev and build). The site hosts them itself: nothing is
// fetched from another server, and no document leaves the browser. public/ocr/ is generated and not committed.
import { copyFileSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const out = join(dirname(fileURLToPath(import.meta.url)), "..", "public", "ocr");
const folderOf = (name) => dirname(require.resolve(`${name}/package.json`));

rmSync(out, { recursive: true, force: true });
mkdirSync(join(out, "core"), { recursive: true });
mkdirSync(join(out, "lang"), { recursive: true });

const put = (pkg, from, to) => copyFileSync(join(folderOf(pkg), from), join(out, to));
for (const file of ["tesseract.min.js", "worker.min.js"]) put("tesseract.js", `dist/${file}`, file);
// The reader picks the build that suits the browser's processor.
for (const build of ["", "-simd", "-relaxedsimd"]) {
  for (const ext of ["js", "wasm", "wasm.js"]) put("tesseract.js-core", `tesseract-core${build}-lstm.${ext}`, `core/tesseract-core${build}-lstm.${ext}`);
}
put("@tesseract.js-data/eng", "4.0.0_best_int/eng.traineddata.gz", "lang/eng.traineddata.gz");
// PDF certificates (insurance, permit, fitness) need the PDF reader. Without its package the app still starts and
// pictures are read; a PDF is then saved but not read.
try {
  for (const file of ["pdf.min.mjs", "pdf.worker.min.mjs"]) put("pdfjs-dist", `build/${file}`, file);
  writeFileSync(join(out, "pdf-loader.mjs"), [
    "import * as pdfjs from './pdf.min.mjs';",
    "pdfjs.GlobalWorkerOptions.workerSrc = new URL('./pdf.worker.min.mjs', import.meta.url).href;",
    "window.nesamPdf = pdfjs;",
    "",
  ].join("\n"));
} catch {
  console.warn("PDF reader not installed (npm install pdfjs-dist@6.5.438): PDF files will not be read.");
}
console.log("document reader files copied to public/ocr");
