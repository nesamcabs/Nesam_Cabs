// Agent accounts: office invite link (12 hours, one agent) → the agent signs in with OTP and submits details →
// the office approves. agents/{uid} and agent_invites/{hash} are written only here.
// Only the SHA-256 of a link's code is stored, so a database reader cannot use it.
import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { FieldValue, Timestamp } from 'firebase-admin/firestore';
import { createHash, randomBytes } from 'crypto';
import { db } from './admin';
import { audit } from './audit';
import { notify } from './notify';
import { requireAction, requirePermission, text } from './shared';
import { AGENT_INVITE_HOURS, agentApplicationOf, agentBookingOn, agentCode, agentMove, agentTokenOf, inviteStateOf } from './domain/agent';

const hashOf = (token: string): string => createHash('sha256').update(token).digest('hex');
const isOn = async (): Promise<boolean> => agentBookingOn((await db.doc('settings/updates').get()).data());
const OFF = 'Agent booking is switched off. Please contact NESAM.';

const STATE_MESSAGE = {
  invalid: 'This link is not valid. Ask NESAM for a new one.',
  used: 'This link was already used. Ask NESAM for a new one.',
  cancelled: 'This link was cancelled. Ask NESAM for a new one.',
  expired: 'This link has expired. Ask NESAM for a new one.',
} as const;

const inviteOf = (d: FirebaseFirestore.DocumentData | undefined) =>
  d ? { status: d.status, expiresAtMs: (d.expiresAt as Timestamp).toMillis() } : null;

/** Public: whether Agent Login is offered, and (for a link) whether it can still be used. Tells nothing else. */
export const getAgentGate = onCall(async (request) => {
  const on = await isOn();
  if (!request.data?.token) return { on };
  const token = agentTokenOf(request.data.token);
  const invite = token ? inviteOf((await db.doc(`agent_invites/${hashOf(token)}`).get()).data()) : null;
  return { on, invite: inviteStateOf(invite, Date.now()), expiresAtMs: invite?.expiresAtMs ?? 0 };
});

const office = async (auth: Parameters<typeof requirePermission>[0]) => {
  const admin = await requirePermission(auth, 'system');
  requireAction(admin, 'Settings', 'edit');
  return admin;
};

export const createAgentInvite = onCall(async (request) => {
  const admin = await office(request.auth);
  if (!(await isOn())) throw new HttpsError('failed-precondition', 'Switch Agent Booking on and save first.');
  const note = text(request.data?.note, 60);
  const token = randomBytes(24).toString('base64url');
  const id = hashOf(token);
  const expiresAt = Timestamp.fromMillis(Date.now() + AGENT_INVITE_HOURS * 3600_000);
  await db.doc(`agent_invites/${id}`).create({ id, note, status: 'Issued', expiresAt, issuedBy: admin.uid, issuedByName: admin.name, createdAt: FieldValue.serverTimestamp() });
  await audit({ action: 'agent_invite_created', entity: 'agent_invite', entityId: id, performedBy: admin.uid, performedByName: admin.name, role: 'admin', next: { note, expiresAtMs: expiresAt.toMillis() } });
  // The agent page is part of the Vendor web app.
  const base = (process.env.VENDOR_PORTAL_URL ?? '').trim().replace(/\/$/, '');
  return { token, invitationId: id, expiresAtMs: expiresAt.toMillis(), link: base ? `${base}/?agent=${token}` : '' };
});

export const revokeAgentInvite = onCall(async (request) => {
  const admin = await office(request.auth);
  const id = text(request.data?.invitationId, 80);
  if (!/^[a-f0-9]{64}$/.test(id)) throw new HttpsError('invalid-argument', 'Invalid link.');
  const ref = db.doc(`agent_invites/${id}`);
  await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) throw new HttpsError('not-found', 'Link not found.');
    if (snap.data()!.status !== 'Issued') throw new HttpsError('failed-precondition', 'Only an unused link can be cancelled.');
    tx.update(ref, { status: 'Revoked', revokedAt: FieldValue.serverTimestamp(), revokedBy: admin.uid });
  });
  await audit({ action: 'agent_invite_cancelled', entity: 'agent_invite', entityId: id, performedBy: admin.uid, performedByName: admin.name, role: 'admin' });
  return { ok: true };
});

export const submitAgentApplication = onCall(async (request) => {
  const uid = request.auth?.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'Sign in required.');
  const phone = request.auth?.token?.phone_number;
  if (typeof phone !== 'string' || !phone) throw new HttpsError('failed-precondition', 'Verify your mobile number first.');
  if (!(await isOn())) throw new HttpsError('failed-precondition', OFF);
  const token = agentTokenOf(request.data?.token);
  if (!token) throw new HttpsError('invalid-argument', STATE_MESSAGE.invalid);
  const checked = agentApplicationOf(request.data?.form, uid);
  if ('problem' in checked) throw new HttpsError('invalid-argument', checked.problem);
  const id = hashOf(token);
  const inviteRef = db.doc(`agent_invites/${id}`);
  const agentRef = db.doc(`agents/${uid}`);

  const created = await db.runTransaction(async (tx) => {
    const [inv, agent, samePan] = await Promise.all([
      tx.get(inviteRef), tx.get(agentRef), tx.get(db.collection('agents').where('panNumber', '==', checked.value.panNumber).limit(5)),
    ]);
    const d = inv.data();
    // A retry of a submission that already went through is not an error.
    if (d?.status === 'Used' && d.usedBy === uid && agent.exists) return false;
    const state = inviteStateOf(inviteOf(d), Date.now());
    if (state !== 'open') throw new HttpsError('failed-precondition', STATE_MESSAGE[state]);
    // Only a rejected applicant may apply again.
    if (agent.exists && agent.data()!.status !== 'REJECTED') throw new HttpsError('already-exists', 'This mobile number already has an agent account.');
    // One PAN, one agent account. A rejected application does not hold the PAN.
    if (samePan.docs.some((d) => d.id !== uid && d.data().status !== 'REJECTED')) throw new HttpsError('already-exists', 'This PAN already belongs to another agent account. Call NESAM support.');
    tx.update(inviteRef, { status: 'Used', usedBy: uid, usedAt: FieldValue.serverTimestamp() });
    tx.set(agentRef, { uid, phone, ...checked.value, status: 'PENDING', reason: '', invitationId: id, createdAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp() });
    return true;
  });

  if (created) {
    await notify({
      recipientType: 'admin', recipientId: 'admin', category: 'approvals', severity: 'info', sound: 'general',
      title: 'Agent application submitted', message: `${checked.value.name} (${checked.value.business}) asked to become an agent. Review it under Updates → Agent Booking.`,
      cta: { label: 'Review agent', page: 'updates-agent' }, dedupeKey: `agent_application_${uid}_${id}`, push: true,
    }).catch(() => null);
  }
  return { status: 'PENDING' as const };
});

export const decideAgent = onCall(async (request) => {
  const admin = await office(request.auth);
  const agentId = text(request.data?.agentId, 128);
  const move = agentMove(request.data?.action);
  if (!agentId || agentId.includes('/') || !move) throw new HttpsError('invalid-argument', 'Choose an agent and an action.');
  const reason = text(request.data?.reason, 200);
  if (move.needsReason && reason.length < 3) throw new HttpsError('invalid-argument', 'Enter the reason.');
  const agentRef = db.doc(`agents/${agentId}`);
  const counterRef = db.doc('counters/agents');

  const code = await db.runTransaction(async (tx) => {
    const [agent, counter] = await Promise.all([tx.get(agentRef), tx.get(counterRef)]);
    if (!agent.exists) throw new HttpsError('not-found', 'Agent not found.');
    const a = agent.data()!;
    if (a.status !== move.from) throw new HttpsError('failed-precondition', 'This agent was already updated. Check the list again.');
    let code = text(a.code, 20);
    // The agent number is given once, at the first approval.
    if (move.to === 'APPROVED' && !code) {
      const next = (Number(counter.data()?.last) || 0) + 1;
      code = agentCode(next);
      tx.set(counterRef, { last: next, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
    }
    tx.update(agentRef, {
      status: move.to, reason: move.needsReason ? reason : '', ...(code ? { code } : {}),
      decidedBy: admin.uid, decidedByName: admin.name, decidedAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp(),
    });
    return code;
  });
  await audit({ action: `agent_${request.data.action}`, entity: 'agent', entityId: agentId, performedBy: admin.uid, performedByName: admin.name, role: 'admin', next: { status: move.to, code, reason } });
  return { status: move.to, code };
});
