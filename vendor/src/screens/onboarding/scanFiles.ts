// The application keeps its papers as StoredFile records. These let the fleet's scan rows (DocRow, FrontBackRow) hold them.
import { uploadVendorFile, type LocalFile } from '../../services/storageService';
import type { UploadCategory } from '../../config/onboarding';
import type { StoredFile } from '../../types/vendor';

/** Which file is the front and which the back. Older uploads carry no side in their name: they count in order. */
export function sidesOf(files: StoredFile[]): { front?: StoredFile; back?: StoredFile } {
  const back = files.find((f) => /-back\./.test(f.name)) ?? files.filter((f) => !/-front\./.test(f.name))[1];
  const front = files.find((f) => /-front\./.test(f.name)) ?? files.find((f) => f !== back);
  return { front, back };
}

/** The two sides as the list that is saved, with one of them replaced. */
export function withSide(files: StoredFile[], side: 'front' | 'back', next: StoredFile): StoredFile[] {
  const sides = { ...sidesOf(files), [side]: next };
  return [sides.front, sides.back].filter((f): f is StoredFile => !!f);
}

/** A row's `save`: the file goes to the onboarding folder, under a name that says what it is. */
export function keepScan(category: UploadCategory, name: string, put: (file: StoredFile) => void) {
  return async (file: LocalFile, onProgress: (pct: number) => void): Promise<string> => {
    const ext = file.mimeType === 'application/pdf' ? 'pdf' : file.mimeType === 'image/png' ? 'png' : file.mimeType === 'image/webp' ? 'webp' : 'jpg';
    const stored = await uploadVendorFile(category, { ...file, name: `${name}.${ext}` }, onProgress).promise;
    put(stored);
    return stored.path;
  };
}
