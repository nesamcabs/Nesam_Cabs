// Finding a photo an app uploaded to Cloud Storage, and saying WHY when it cannot be read.
//
// The apps upload to the project's `<project>.firebasestorage.app` bucket. The server's default bucket comes from a
// deployment setting (admin.ts: NESAM_STORAGE_BUCKET), so a wrong value makes every upload look missing. Both buckets are
// therefore looked in. Their names come only from the server's own configuration and project id, never from a request,
// and the object path is built or checked by the caller before it gets here.
//
// Cloud Storage answers 404 both for a missing object and for a missing bucket, and 401/403 when the server may not read
// it; those are kept apart so that a server problem is never reported to the driver as "upload not finished".
//
// Nothing logged from here may carry a credential: only HTTP status codes, short machine reason codes and bucket names
// of the two standard Firebase forms. Error messages from Google are never logged (they can name accounts and URLs).
import type { FileMetadata } from '@google-cloud/storage'; // types only; the SDK comes with firebase-admin
import { getApp } from 'firebase-admin/app';
import { getStorage } from 'firebase-admin/storage';

type Bucket = ReturnType<ReturnType<typeof getStorage>['bucket']>;
type StorageFile = ReturnType<Bucket['file']>;

export interface StorageLike {
  bucket(name?: string): Bucket;
}

export type BucketOutcome = 'found' | 'no-object' | 'no-bucket' | 'denied' | 'error';

export interface BucketCheck {
  /** `configured` = the server's default bucket; `app` = the project bucket the apps upload to. */
  role: 'configured' | 'app';
  bucket: string;
  outcome: BucketOutcome;
  /** HTTP status Cloud Storage (or Google's sign-in) answered with. */
  status?: number;
  reason?: string;
}

export type PhotoProblem = 'missing' | 'storage-denied' | 'storage-bucket' | 'storage-error';

export type PhotoLookup =
  | { found: true; file: StorageFile; meta: FileMetadata; role: BucketCheck['role']; checks: BucketCheck[] }
  | { found: false; problem: PhotoProblem; checks: BucketCheck[] };

const MACHINE_CODE = /^[A-Za-z0-9_./-]{1,60}$/;

/** The parts of a storage / Google sign-in error that are safe to log: its status and a short machine code. */
export function storageErrorInfo(err: unknown): { status?: number; reason?: string } {
  const e = (err ?? {}) as { code?: unknown; status?: unknown; response?: { status?: unknown; statusCode?: unknown }; errors?: { reason?: unknown }[] };
  const status = [e.code, e.response?.status, e.response?.statusCode, e.status].map(Number).find((n) => Number.isInteger(n) && n >= 100 && n <= 599);
  const raw = e.errors?.[0]?.reason ?? (typeof e.code === 'string' && !/^\d+$/.test(e.code) ? e.code : undefined);
  const reason = typeof raw === 'string' && MACHINE_CODE.test(raw) ? raw : undefined;
  return { ...(status === undefined ? {} : { status }), ...(reason === undefined ? {} : { reason }) };
}

/**
 * A bucket name for the log. The configured name is a secret setting on the host: if something else was pasted into it,
 * only its length is shown. The two standard Firebase forms are public (every app ships them) and are shown as they are.
 */
export function bucketLabel(name: string): string {
  return /^[a-z0-9][a-z0-9-]{3,61}\.(appspot\.com|firebasestorage\.app)$/.test(name) ? name : `non-standard bucket name (${name.length} characters)`;
}

const projectOf = (): string => {
  try {
    return String(getApp().options.projectId ?? process.env.GCLOUD_PROJECT ?? '');
  } catch {
    return String(process.env.GCLOUD_PROJECT ?? '');
  }
};

/**
 * After a 404: is it the object that is missing, or the whole bucket? A one-item listing answers 404 only for a bucket
 * that is not there (reading the bucket's own settings would need a further permission). The listed name is not used.
 */
async function probeBucket(bucket: Bucket): Promise<BucketOutcome> {
  try {
    await bucket.getFiles({ maxResults: 1, autoPaginate: false });
    return 'no-object';
  } catch (err) {
    // Any other answer (say, listing is not allowed) proves nothing about the bucket: the object's own 404 stands.
    return storageErrorInfo(err).status === 404 ? 'no-bucket' : 'no-object';
  }
}

async function look(bucket: Bucket, role: BucketCheck['role'], path: string): Promise<{ check: BucketCheck; file?: StorageFile; meta?: FileMetadata }> {
  const name = bucketLabel(bucket.name);
  try {
    const file = bucket.file(path);
    const [meta] = await file.getMetadata();
    return { check: { role, bucket: name, outcome: 'found' }, file, meta };
  } catch (err) {
    const info = storageErrorInfo(err);
    const outcome: BucketOutcome = info.status === 404 ? await probeBucket(bucket) : info.status === 401 || info.status === 403 ? 'denied' : 'error';
    return { check: { role, bucket: name, outcome, ...info } };
  }
}

/**
 * What to report when no bucket gave the photo. The app bucket is where uploads go, so its answer decides; the configured
 * bucket decides only when the app bucket does not exist (or is the configured bucket itself).
 */
export function problemOf(checks: BucketCheck[]): PhotoProblem {
  const app = checks.find((c) => c.role === 'app');
  const configured = checks.find((c) => c.role === 'configured');
  const decisive = app && !(app.outcome === 'no-bucket' && configured && configured.outcome !== 'no-bucket') ? app : configured ?? app;
  switch (decisive?.outcome) {
    case 'no-object': return 'missing';
    case 'denied': return 'storage-denied';
    case 'no-bucket': return 'storage-bucket';
    default: return 'storage-error';
  }
}

export async function findUploadedPhoto(path: string, storage: StorageLike = getStorage(), projectId: string = projectOf()): Promise<PhotoLookup> {
  const checks: BucketCheck[] = [];
  const appName = projectId ? `${projectId}.firebasestorage.app` : '';
  const candidates: { role: BucketCheck['role']; bucket: Bucket }[] = [];
  let configuredName = '';
  try {
    const configured = storage.bucket();
    configuredName = configured.name;
    candidates.push({ role: 'configured', bucket: configured });
  } catch (err) {
    checks.push({ role: 'configured', bucket: 'not set', outcome: 'error', ...storageErrorInfo(err) });
  }
  if (appName && appName !== configuredName) candidates.push({ role: 'app', bucket: storage.bucket(appName) });

  // A failure on one bucket never stops the other from being tried.
  for (const c of candidates) {
    const r = await look(c.bucket, c.role, path);
    checks.push(r.check);
    if (r.file && r.meta) return { found: true, file: r.file, meta: r.meta, role: c.role, checks };
  }
  return { found: false, problem: problemOf(checks), checks };
}

/** One JSON line per event, so a host's log viewer shows and searches it as a whole. */
export function logPhotoEvent(event: string, fields: Record<string, unknown>, level: 'warn' | 'error' = 'warn'): void {
  console[level](`[capture-photo] ${JSON.stringify({ event, ...fields })}`);
}
