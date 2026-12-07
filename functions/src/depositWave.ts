// The second notice of Security Deposit → "Paid first": partners who have not paid are told about a duty once the office's
// minutes are over. The duty keeps what is still to be told (marketplace_trips.depositWave); a delayed Vercel Queues message
// sends it on time and the periodic jobs send any that was missed (jobs.ts sendDepositWave).
import { Timestamp } from 'firebase-admin/firestore';
import { send as queueSend } from '@vercel/queue';
import { db } from './admin';

/** The queue the priority dispatch already uses (vercel.json); this message is told apart by its `kind`. */
const QUEUE_TOPIC = 'priority-dispatch';
export const DEPOSIT_WAVE = 'deposit-wave';

export async function scheduleDepositWave(bookingId: string, wave: { dueAt: number; audience: string; topRatedMin: number; tag: string }): Promise<void> {
  await db.doc(`marketplace_trips/${bookingId}`).update({ depositWave: { ...wave, dueAt: Timestamp.fromMillis(wave.dueAt), sentAt: null } }).catch((err) => console.warn('[deposit-wave] not recorded', bookingId, err));
  if (!process.env.VERCEL || process.env.PRIORITY_DISPATCH_QUEUE === 'off') return;
  const delay = Math.max(0, Math.ceil((wave.dueAt - Date.now()) / 1000));
  try {
    await queueSend(QUEUE_TOPIC, { kind: DEPOSIT_WAVE, bookingId }, { delaySeconds: delay, idempotencyKey: `dw_${bookingId}_${wave.dueAt}`, retentionSeconds: delay + 3600 });
  } catch (err) {
    console.warn('[deposit-wave] queue send failed; the periodic jobs will send it', bookingId, err);
  }
}
