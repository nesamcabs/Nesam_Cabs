// Old trip and duty photos, deleted only when the office does it by hand (admin sidebar Updates → Old Photos).
// Master account only. What can be deleted is decided by cleanupPhotoOf (domain/updates.ts): nothing else in storage is
// ever touched. A trip that is not finished, needs attention or has a penalty keeps its photos.
import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { getApp } from 'firebase-admin/app';
import { getStorage } from 'firebase-admin/storage';
import { db } from './admin';
import { audit } from './audit';
import { requireSuperAdmin } from './shared';
import { CLEANUP_MIN_DAYS, cleanupPhotoOf, type CleanupKind } from './domain/updates';

/** Files looked at in one run, and deleted in one run: the office presses again for the rest. */
const SCAN = 20000;
const DELETE = 500;

interface Found { name: string; size: number; kind: CleanupKind; refId: string; remove: () => Promise<unknown> }

function buckets() {
  const storage = getStorage();
  const project = String(getApp().options.projectId ?? process.env.GCLOUD_PROJECT ?? '');
  const list = [storage.bucket()];
  const app = project ? `${project}.firebasestorage.app` : '';
  if (app && app !== list[0]!.name) list.push(storage.bucket(app));
  return list;
}

async function oldPhotos(kinds: CleanupKind[], before: number): Promise<{ found: Found[]; complete: boolean }> {
  const found: Found[] = [];
  let scanned = 0;
  for (const bucket of buckets()) {
    let pageToken: string | undefined;
    do {
      let files, next;
      try {
        [files, next] = await bucket.getFiles({ prefix: 'drivers/', maxResults: 1000, pageToken, autoPaginate: false });
      } catch (err) {
        if ((err as { code?: number }).code === 404) break; // this bucket does not exist
        throw err;
      }
      scanned += files.length;
      for (const f of files) {
        const photo = cleanupPhotoOf(f.name);
        const at = Date.parse(String(f.metadata.timeCreated ?? ''));
        if (!photo || !kinds.includes(photo.kind) || !(at < before)) continue;
        found.push({ name: f.name, size: Number(f.metadata.size) || 0, ...photo, remove: () => f.delete() });
      }
      pageToken = (next as { pageToken?: string } | null)?.pageToken;
      if (scanned >= SCAN) return { found, complete: false };
    } while (pageToken);
  }
  return { found, complete: true };
}

/** Trips whose photos are still evidence. */
async function heldTrips(ids: string[]): Promise<Set<string>> {
  const held = new Set<string>();
  for (let i = 0; i < ids.length; i += 20) {
    await Promise.all(ids.slice(i, i + 20).map(async (id) => {
      const [booking, penalty] = await Promise.all([db.doc(`bookings/${id}`).get(), db.collection('penalties').where('bookingId', '==', id).limit(1).get()]);
      const b = booking.data();
      if (!penalty.empty || (b && (!['Completed', 'Cancelled', 'Rejected'].includes(b.status) || b.needsAttention || b.fareReview?.status === 'Pending'))) held.add(id);
    }));
  }
  return held;
}

async function plan(data: unknown) {
  const input = (data ?? {}) as { days?: unknown; trip?: unknown; duty?: unknown };
  const days = Number(input.days);
  if (!Number.isInteger(days) || days < CLEANUP_MIN_DAYS || days > 3650) throw new HttpsError('invalid-argument', `Choose at least ${CLEANUP_MIN_DAYS} days.`);
  const kinds: CleanupKind[] = [...(input.trip === true ? ['trip' as const] : []), ...(input.duty === true ? ['duty' as const] : [])];
  if (!kinds.length) throw new HttpsError('invalid-argument', 'Choose which photos.');
  const { found, complete } = await oldPhotos(kinds, Date.now() - days * 86400000);
  const held = await heldTrips([...new Set(found.filter((f) => f.kind === 'trip').map((f) => f.refId))]);
  const deletable = found.filter((f) => !(f.kind === 'trip' && held.has(f.refId)));
  return { days, kinds, deletable, kept: found.length - deletable.length, complete };
}

const summary = (list: Found[]) => ({ count: list.length, megabytes: Math.round((list.reduce((n, f) => n + f.size, 0) / 1048576) * 10) / 10 });

export const previewPhotoCleanup = onCall({ timeoutSeconds: 60 }, async (request) => {
  await requireSuperAdmin(request.auth);
  const p = await plan(request.data);
  return { ...summary(p.deletable), kept: p.kept, complete: p.complete, perRun: DELETE };
});

export const runPhotoCleanup = onCall({ timeoutSeconds: 60 }, async (request) => {
  const actor = await requireSuperAdmin(request.auth);
  if (request.data?.confirm !== 'DELETE') throw new HttpsError('failed-precondition', 'Type DELETE to confirm.');
  const p = await plan(request.data);
  const batch = p.deletable.slice(0, DELETE);
  const done: Found[] = [];
  for (let i = 0; i < batch.length; i += 20) {
    await Promise.all(batch.slice(i, i + 20).map(async (f) => {
      try { await f.remove(); done.push(f); } catch (err) { console.warn('photo not deleted', f.name, err); }
    }));
  }
  await audit({ action: 'old_photos_deleted', entity: 'storage', entityId: 'verification_photos', performedBy: actor.uid, performedByName: actor.name, role: 'admin', meta: { olderThanDays: p.days, kinds: p.kinds, ...summary(done) } });
  return { ...summary(done), remaining: p.deletable.length - done.length, complete: p.complete };
});
