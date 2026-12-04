// What each uploaded document shows on Personal details and Vehicle. The office decides file by file (Verification page) and
// saves it in approvalHistory; an older review desk saves only the account's docStatus and a note.
import type { DocumentStatus, DocVerdict } from '../types/driver';

export type DocState = 'missing' | 'verified' | 'review' | 'rejected';

/** The latest decision on each file, by URL. */
export function verdictsOf(history: unknown): Record<string, DocVerdict> {
  const out: Record<string, DocVerdict> = {};
  for (const entry of Array.isArray(history) ? history : []) {
    for (const x of Array.isArray(entry?.documents) ? entry.documents : []) {
      if (typeof x?.url === 'string' && x.url) out[x.url] = { ok: x.ok === true, why: String(x.why ?? ''), expiry: String(x.expiry ?? '') };
    }
  }
  return out;
}

const standing = (url: string, expiry: string, verdicts: Record<string, DocVerdict>): DocVerdict | undefined => {
  const v = verdicts[url];
  return v && v.expiry === expiry ? v : undefined;
};

export interface DocFile {
  url: string;
  expiry?: string;
}

export function docStates(files: DocFile[], docStatus: DocumentStatus, verdicts: Record<string, DocVerdict> = {}): { state: DocState; why: string }[] {
  // Rejected without naming any file on record: every file has to be sent again.
  const named = files.some((f) => f.url && standing(f.url, f.expiry ?? '', verdicts)?.ok === false);
  return files.map((f) => {
    if (!f.url) return { state: 'missing', why: '' };
    if (docStatus === 'Approved') return { state: 'verified', why: '' };
    const v = standing(f.url, f.expiry ?? '', verdicts);
    if (v && !v.ok) return { state: 'rejected', why: v.why };
    if (docStatus === 'Rejected' && !named) return { state: 'rejected', why: '' };
    return { state: v ? 'verified' : 'review', why: '' };
  });
}
