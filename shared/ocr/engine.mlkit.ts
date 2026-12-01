// The Android and iOS reader. The ML Kit function is passed in by the app, so this file names no native package and
// nothing native reaches a web build. In an app:
//   import { recognizeText } from '@infinitered/react-native-mlkit-text-recognition';
//   export const engine = createMlKitEngine(recognizeText);
// ML Kit reads pictures only: a PDF is typed by hand on a phone.
import { guarded, OcrError, type OcrEngine, type ReadOptions } from './engine';

export interface MlKitText {
  blocks: { lines: { text: string; frame?: { top: number; left: number; bottom: number } }[] }[];
}

/** ML Kit groups text in blocks; a label and its value can fall in two. Lines at the same height are joined, left to right. */
export function linesFromMlKit(text: MlKitText): string[] {
  const all = text.blocks.flatMap((b) => b.lines).filter((l) => l.text?.trim());
  if (all.some((l) => !l.frame)) return all.map((l) => l.text);
  const rows: { mid: number; height: number; parts: { left: number; text: string }[] }[] = [];
  for (const l of [...all].sort((a, b) => a.frame!.top - b.frame!.top)) {
    const mid = (l.frame!.top + l.frame!.bottom) / 2;
    const height = Math.max(1, l.frame!.bottom - l.frame!.top);
    const row = rows.find((r) => Math.abs(r.mid - mid) < Math.min(r.height, height) * 0.5);
    if (row) row.parts.push({ left: l.frame!.left, text: l.text });
    else rows.push({ mid, height, parts: [{ left: l.frame!.left, text: l.text }] });
  }
  return rows.sort((a, b) => a.mid - b.mid).map((r) => r.parts.sort((a, b) => a.left - b.left).map((p) => p.text).join(' '));
}

/** `input` is the local file address of a photo (file://… or content://…). A web address is refused: nothing is fetched. */
export function createMlKitEngine(recognizeText: ((uri: string) => Promise<MlKitText>) | null | undefined): OcrEngine<string> {
  return {
    available: () => typeof recognizeText === 'function',
    accepts: (mime) => ['image/jpeg', 'image/png', 'image/webp'].includes(mime),
    read: (uri: string, options?: ReadOptions) => {
      if (!recognizeText) return Promise.reject(new OcrError('unavailable', 'Scanning is not available on this device. Type the details.'));
      if (!/^(file|content):\/\//i.test(uri)) return Promise.reject(new OcrError('unsupported-file', 'Take or choose a photo to scan.'));
      return guarded(async () => ({ lines: linesFromMlKit(await recognizeText(uri)), source: 'ocr' as const }), options);
    },
  };
}
