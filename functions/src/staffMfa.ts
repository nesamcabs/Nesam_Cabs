// SEC-01 (Phase 0): staff two-step sign-in (TOTP authenticator app through Firebase Authentication / Identity Platform).
// Prepared, not enforced: nobody is required to use it until the Master turns it on for a person here, and that is
// refused until the person has enrolled an authenticator (so the switch can never lock anyone out). Recovery: the Master
// clears a lost authenticator (resetStaffMfa), which also ends the person's sessions. The Master's own lost authenticator is
// cleared from the Firebase console (NESAM_PHASE_0_IMPLEMENTATION/14_MANUAL_CONSOLE_ACTIONS_REQUIRED.md).
import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { getAuth } from 'firebase-admin/auth';
import { FieldValue } from 'firebase-admin/firestore';
import { db } from './admin';
import { auditInTx } from './audit';
import { notify } from './notify';
import { requireSuperAdmin, secondFactorUsed, text } from './shared';

const uidOf = (v: unknown) => {
  if (typeof v !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(v)) throw new HttpsError('invalid-argument', 'Choose a staff member.');
  return v;
};

/** Every active staff record with whether it must use, and has enrolled, a second factor. */
export const getStaffMfaStatus = onCall(async (request) => {
  await requireSuperAdmin(request.auth);
  const staff = await db.collection('admins').where('role', '==', 'admin').limit(300).get();
  const users = staff.size ? await getAuth().getUsers(staff.docs.map((d) => ({ uid: d.id }))) : { users: [] };
  const factors = new Map(users.users.map((u) => [u.uid, (u.multiFactor?.enrolledFactors ?? []).map((f) => ({ factorId: f.factorId, displayName: f.displayName ?? '', enrolledAt: f.enrollmentTime ?? '' }))]));
  return {
    yourSignInUsedSecondFactor: secondFactorUsed(request.auth?.token as never),
    staff: staff.docs.map((d) => ({
      uid: d.id, name: text(d.data().name, 80), email: text(d.data().email, 120), staffRole: text(d.data().staffRole, 40), status: text(d.data().status, 20),
      mfaRequired: d.data().mfaRequired === true, factors: factors.get(d.id) ?? [],
    })),
  };
});

/** Turns the requirement on or off for one person. On only when that person has an enrolled factor. */
export const setStaffMfaRequirement = onCall(async (request) => {
  const master = await requireSuperAdmin(request.auth);
  const uid = uidOf(request.data?.uid);
  const required = request.data?.required === true;
  const reason = text(request.data?.reason, 300);
  if (reason.length < 5) throw new HttpsError('invalid-argument', 'Give a reason.');
  if (required) {
    const user = await getAuth().getUser(uid).catch(() => null);
    if (!user) throw new HttpsError('not-found', 'No sign-in account for this staff record.');
    if (!(user.multiFactor?.enrolledFactors ?? []).length) throw new HttpsError('failed-precondition', 'This person has not set up an authenticator yet. Ask them to set it up from their profile first; requiring it now would lock them out.');
  }
  await db.runTransaction(async (tx) => {
    const ref = db.doc(`admins/${uid}`);
    const s = await tx.get(ref);
    if (!s.exists) throw new HttpsError('not-found', 'Staff record not found.');
    tx.update(ref, { mfaRequired: required, mfaChangedBy: master.uid, mfaChangedAt: FieldValue.serverTimestamp() });
    auditInTx(tx, { action: required ? 'staff_mfa_required' : 'staff_mfa_not_required', entity: 'staff', entityId: uid, performedBy: master.uid, performedByName: master.name, role: 'admin', reason, previous: { mfaRequired: s.data()!.mfaRequired === true }, next: { mfaRequired: required } });
  });
  return { uid, mfaRequired: required };
});

/** Recovery: clears a person's enrolled factors (a lost phone), lifts the requirement and ends their sessions. */
export const resetStaffMfa = onCall(async (request) => {
  const master = await requireSuperAdmin(request.auth);
  const uid = uidOf(request.data?.uid);
  const reason = text(request.data?.reason, 300);
  if (reason.length < 10) throw new HttpsError('invalid-argument', 'Give a reason of at least 10 characters (how the person was identified).');
  await getAuth().updateUser(uid, { multiFactor: { enrolledFactors: null } });
  await getAuth().revokeRefreshTokens(uid);
  await db.runTransaction(async (tx) => {
    const ref = db.doc(`admins/${uid}`);
    if ((await tx.get(ref)).exists) tx.update(ref, { mfaRequired: false, mfaResetBy: master.uid, mfaResetAt: FieldValue.serverTimestamp() });
    auditInTx(tx, { action: 'staff_mfa_reset', entity: 'staff', entityId: uid, performedBy: master.uid, performedByName: master.name, role: 'admin', reason, next: { factorsCleared: true, sessionsRevoked: true } });
  });
  await notify({ recipientType: 'admin', recipientId: 'admin', category: 'general', severity: 'warning', sound: 'general', push: true, title: 'Two-step sign-in reset', message: `${master.name} cleared a staff member's authenticator and signed them out: ${reason}` }).catch(() => null);
  return { uid, reset: true };
});
