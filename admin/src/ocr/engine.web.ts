// Copy of shared/ocr/engine.web.ts. Do not edit here: change it there and run node shared/ocr/sync.cjs.
// The browser reader (Admin Web, Driver, Vendor and Vendor Driver web): Tesseract.js for pictures, PDF.js for PDFs.
// The libraries are plain files the app hosts itself (no CDN) and are loaded only when a scan starts, so they work
// the same under Vite and under Expo Web. The site's security header must allow 'wasm-unsafe-eval'; without it the
// engine never answers, which the time limit turns into "type the details instead".
import { guarded, MAX_FILE_BYTES, OcrError, type OcrEngine, type ReadLines, type ReadOptions } from './engine';

export interface WebWorker {
  recognize(image: unknown): Promise<{ data: { text: string } }>;
  terminate(): Promise<unknown>;
}

export interface PdfPage {
  getTextContent(): Promise<{ items: { str?: string; hasEOL?: boolean }[] }>;
  getViewport(o: { scale: number }): { width: number; height: number };
  render(o: Record<string, unknown>): { promise: Promise<unknown> };
}

export interface PdfLibrary {
  getDocument(o: Record<string, unknown>): { promise: Promise<{ numPages: number; getPage(n: number): Promise<PdfPage> }> };
}

/** What the reader needs from the page. The default loads the hosted files; tests pass their own. */
export interface WebRuntime {
  createWorker(): Promise<WebWorker>;
  loadPdf(): Promise<PdfLibrary>;
  makeCanvas(width: number, height: number): { canvas: unknown; context: unknown };
  hasWebAssembly(): boolean;
  /** The picture in black and white with uneven light taken out, turned by this many quarter turns. */
  cleanPicture?(file: Blob, quarterTurns: number): Promise<unknown>;
  /** The picture only turned. On a card with a patterned background this reads where black and white does not. */
  turnPicture?(file: Blob, quarterTurns: number): Promise<unknown>;
}

const PICTURES = ['image/jpeg', 'image/png', 'image/webp'];
/** The ways a camera picture is held, likeliest first: upright, then on either side, then upside down. */
const TURNS = [0, 3, 1, 2];
/** No further try is started after this long, so the best reading so far is not lost to the time limit. */
const RETRY_BUDGET_MS = 30_000;
/** Pages of a PDF that are read: the papers NESAM asks for put their dates up front. */
export const MAX_PDF_PAGES = 3;

/** PDF text items joined into the lines they were printed on. */
export function linesFromPdfItems(items: { str?: string; hasEOL?: boolean }[]): string[] {
  const out: string[] = [];
  let line = '';
  for (const item of items) {
    line += item.str ?? '';
    if (item.hasEOL) { out.push(line); line = ''; } else if (item.str) line += ' ';
  }
  if (line.trim()) out.push(line);
  return out.map((l) => l.replace(/\s+/g, ' ').trim()).filter(Boolean);
}

export function createWebEngine(runtime: WebRuntime, options: { pdf: boolean }): OcrEngine<Blob> {
  const accepts = (mime: string) => PICTURES.includes(mime) || (options.pdf && mime === 'application/pdf');

  const read = (file: Blob, readOptions?: ReadOptions): Promise<ReadLines> => {
    if (!accepts(file.type)) return Promise.reject(new OcrError('unsupported-file', 'This kind of file cannot be scanned. Type the details instead.'));
    if (file.size > MAX_FILE_BYTES) return Promise.reject(new OcrError('too-large', 'This file is too large to scan.'));
    // One worker for one scan, ended afterwards: nothing of the document stays in memory.
    let worker: Promise<WebWorker> | null = null;
    let stopped = false;
    const stop = () => { stopped = true; void worker?.then((w) => w.terminate()).catch(() => undefined); worker = null; };
    const picture = async (image: unknown): Promise<string[]> => {
      if (stopped) return [];
      worker ??= runtime.createWorker();
      return (await (await worker).recognize(image)).data.text.split(/\r?\n/);
    };

    // A photo of a paper is often dim, shaded or sideways, and read as it is gives nothing. It is then cleaned and
    // read again, each way up, until what is wanted is there; the reading that holds the most is kept.
    const photo = async (): Promise<string[]> => {
      const started = Date.now();
      let best = await picture(file);
      const rate = readOptions?.rate;
      if (!rate || !runtime.cleanPicture) return best;
      let score = rate(best);
      const ways = TURNS.flatMap((turn) => [
        // Upright as taken has been read already.
        ...(turn && runtime.turnPicture ? [() => runtime.turnPicture!(file, turn)] : []),
        () => runtime.cleanPicture!(file, turn),
      ]);
      for (const way of ways) {
        if (score >= 1 || stopped || Date.now() - started > RETRY_BUDGET_MS) break;
        try {
          const lines = await picture(await way());
          const next = rate(lines);
          if (next > score) { best = lines; score = next; }
        } catch {
          break; // The reading in hand still stands.
        }
      }
      return best;
    };

    const job = async (): Promise<ReadLines> => {
      if (file.type !== 'application/pdf') return { lines: await photo(), source: 'ocr' };
      const pdfjs = await runtime.loadPdf();
      let doc;
      try {
        doc = await pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()), isEvalSupported: false }).promise;
      } catch (e) {
        if ((e as { name?: string })?.name === 'PasswordException') throw new OcrError('pdf-password', 'This PDF is locked with a password. Type the details instead.');
        throw e;
      }
      const pages = await Promise.all(Array.from({ length: Math.min(doc.numPages, MAX_PDF_PAGES) }, (_, i) => doc.getPage(i + 1)));
      const text = (await Promise.all(pages.map(async (p) => linesFromPdfItems((await p.getTextContent()).items)))).flat();
      // A PDF made by a computer carries its text; a scanned one has next to none and is read as pictures.
      if (text.join('').replace(/\W/g, '').length >= 20) return { lines: text, source: 'pdf-text' };
      const lines: string[] = [];
      for (const page of pages) {
        if (stopped) break;
        const viewport = page.getViewport({ scale: 2 });
        const { canvas, context } = runtime.makeCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height));
        await page.render({ canvas, canvasContext: context, viewport }).promise;
        lines.push(...await picture(canvas));
      }
      return { lines, source: 'ocr' };
    };

    return guarded(job, readOptions, stop).finally(stop);
  };

  return { available: () => runtime.hasWebAssembly(), accepts, read };
}

/**
 * Turns RGBA pixels into black print on white. Each point is compared with the average around it, not with one level
 * for the whole picture, so a shadow or a dim corner does not swallow the print. A light blur first removes grain.
 */
export function blackAndWhite(data: Uint8ClampedArray, w: number, h: number): void {
  const grey = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) grey[i] = (data[i * 4]! * 299 + data[i * 4 + 1]! * 587 + data[i * 4 + 2]! * 114) / 1000;
  const soft = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let total = 0;
      let count = 0;
      for (let b = Math.max(0, y - 1); b <= Math.min(h - 1, y + 1); b++) {
        for (let a = Math.max(0, x - 1); a <= Math.min(w - 1, x + 1); a++) { total += grey[b * w + a]!; count++; }
      }
      soft[y * w + x] = total / count;
    }
  }
  // Each cell of `sum` holds everything above and left of that point, so any square's average takes four look-ups.
  const row = w + 1;
  const sum = new Float64Array(row * (h + 1));
  for (let y = 0; y < h; y++) {
    let line = 0;
    for (let x = 0; x < w; x++) { line += soft[y * w + x]!; sum[(y + 1) * row + x + 1] = sum[y * row + x + 1]! + line; }
  }
  const reach = Math.max(8, Math.round(Math.max(w, h) / 48));
  for (let y = 0; y < h; y++) {
    const top = Math.max(0, y - reach);
    const bottom = Math.min(h, y + reach + 1);
    for (let x = 0; x < w; x++) {
      const left = Math.max(0, x - reach);
      const right = Math.min(w, x + reach + 1);
      const mean = (sum[bottom * row + right]! - sum[top * row + right]! - sum[bottom * row + left]! + sum[top * row + left]!) / ((right - left) * (bottom - top));
      const value = soft[y * w + x]! < mean * 0.85 ? 0 : 255;
      const i = (y * w + x) * 4;
      data[i] = data[i + 1] = data[i + 2] = value;
      data[i + 3] = 255;
    }
  }
}

/** The real page: files hosted under `base` (default /ocr/). */
export function browserRuntime(base = '/ocr/'): WebRuntime {
  const g = globalThis as unknown as { document: any; Tesseract?: any; nesamPdf?: PdfLibrary; WebAssembly?: unknown; location: { href: string } };
  const url = (p: string) => new URL(`${base.replace(/\/?$/, '/')}${p}`, g.document.baseURI ?? g.location.href).href;
  const loading = new Map<string, Promise<void>>();
  const script = (file: string, module = false) => {
    let job = loading.get(file);
    if (!job) {
      job = new Promise<void>((resolve, reject) => {
        const el = g.document.createElement('script');
        if (module) el.type = 'module';
        el.src = url(file);
        el.onload = () => resolve();
        el.onerror = () => { loading.delete(file); reject(new OcrError('unavailable', 'The scanner could not be loaded. Check the connection or type the details.')); };
        g.document.head.appendChild(el);
      });
      loading.set(file, job);
    }
    return job;
  };
  return {
    hasWebAssembly: () => typeof g.WebAssembly === 'object',
    createWorker: async () => {
      await script('tesseract.min.js');
      return g.Tesseract.createWorker('eng', 1, { workerPath: url('worker.min.js'), corePath: url('core'), langPath: url('lang'), workerBlobURL: false, errorHandler: () => undefined });
    },
    loadPdf: async () => {
      await script('pdf-loader.mjs', true);
      return g.nesamPdf!;
    },
    makeCanvas: (width, height) => {
      const canvas = g.document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      return { canvas, context: canvas.getContext('2d') };
    },
    cleanPicture: async (file, quarterTurns) => {
      // Small print needs size: for black and white a small photo is enlarged, at most to twice.
      const { canvas, context } = await turned(file, quarterTurns, 2);
      const image = context.getImageData(0, 0, canvas.width, canvas.height);
      blackAndWhite(image.data, canvas.width, canvas.height);
      context.putImageData(image, 0, 0);
      return canvas;
    },
    // Never enlarged: enlarging a patterned card makes the pattern compete with the print.
    turnPicture: async (file, quarterTurns) => (await turned(file, quarterTurns, 1)).canvas,
  };

  /** The picture on a canvas, turned by quarter turns. */
  async function turned(file: Blob, quarterTurns: number, mostScale: number) {
      const bitmap = await (globalThis as unknown as { createImageBitmap(b: Blob): Promise<any> }).createImageBitmap(file);
      const scale = Math.min(mostScale, Math.max(1, 1800 / Math.max(bitmap.width, bitmap.height)));
      const w0 = Math.round(bitmap.width * scale);
      const h0 = Math.round(bitmap.height * scale);
      const sideways = quarterTurns % 2 === 1;
      const canvas = g.document.createElement('canvas');
      canvas.width = sideways ? h0 : w0;
      canvas.height = sideways ? w0 : h0;
      const context = canvas.getContext('2d');
      context.translate(canvas.width / 2, canvas.height / 2);
      context.rotate((quarterTurns * Math.PI) / 2);
      context.drawImage(bitmap, -w0 / 2, -h0 / 2, w0, h0);
      bitmap.close?.();
      return { canvas, context };
  }
}
