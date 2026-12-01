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
}

const PICTURES = ['image/jpeg', 'image/png', 'image/webp'];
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

    const job = async (): Promise<ReadLines> => {
      if (file.type !== 'application/pdf') return { lines: await picture(file), source: 'ocr' };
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
  };
}
