// Login devices of drivers and partners: the apps report their phone, the office (and, if allowed, a vendor) logs phones out.
// login_devices/{role}_{uid} and device_control/rules are server-only (firestore.rules denies everything it does not name).
import { onCall, HttpsError, type CallableRequest } from 'firebase-functions/v2/https';
import { FieldValue, type DocumentData } from 'firebase-admin/firestore';
import { getAuth } from 'firebase-admin/auth';
import { db } from './admin';
import { auditInTx, audit } from './audit';
import {
  DeviceEntry, DeviceRole, MAX_DEVICE_LIMIT, deviceRulesOf, deviceStateOf, limitApplies, limitOf, limitOnFor, planLogout, planRegister, validLimit,
} from './domain/deviceControl';
import { docId } from './marketplace';
import { sharedPhoneOver, sharedPhoneRuleOf, sharedPhoneWhoOf } from './domain/updates';
import { notify } from './notify';
import type { StaffModule } from './permissions';
import { requireAction, requireAdmin, requireSuperAdmin, text } from './shared';

const DEVICES = 'login_devices';
const rulesRef = () => db.doc('device_control/rules');
const stateRef = (role: DeviceRole, id: string) => db.doc(`${DEVICES}/${role}_${id}`);
const roleOf = (v: unknown): DeviceRole => {
  if (v === 'driver' || v === 'vendor') return v;
  throw new HttpsError('invalid-argument', 'Choose a driver or a partner.');
};
const authTimeOf = (auth: CallableRequest['auth']) => Number((auth?.token as { auth_time?: number } | undefined)?.auth_time) || 0;
const DEVICE_ID = /^[A-Za-z0-9_.:-]{6,128}$/;

/** True when this very sign-in was logged out. The HTTP API asks before running a partner's call. */
export async function sessionEnded(uid: string, authTime: number): Promise<boolean> {
  const docs = await db.getAll(stateRef('driver', uid), stateRef('vendor', uid));
  return docs.some((d) => deviceStateOf(d.data()).ended.some((e) => e.authTime === authTime));
}

/** A logged-out phone gets no more duty or money pushes. */
async function forgetPushTokens(uid: string, removed: DeviceEntry[]): Promise<void> {
  const tokens = new Set(removed.map((d) => d.pushToken).filter(Boolean));
  if (!tokens.size) return;
  const held = await db.collection('device_tokens').where('ownerId', '==', uid).get();
  await Promise.all(held.docs.filter((t) => tokens.has(String(t.data().token))).map((t) => t.ref.delete()));
}

// ── The app reports itself ──────────────────────────────────────────────────

export const registerDevice = onCall(async (request) => {
  const uid = request.auth?.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'Sign in required.');
  const input = (request.data ?? {}) as Record<string, unknown>;
  const role = roleOf(input.role);
  const deviceId = String(input.deviceId ?? '');
  if (!DEVICE_ID.test(deviceId)) throw new HttpsError('invalid-argument', 'This phone could not be identified.');
  const incoming = {
    id: deviceId, name: text(input.name, 80) || 'Unknown phone', platform: text(input.platform, 20), appVersion: text(input.appVersion, 20),
    authTime: authTimeOf(request.auth), pushToken: text(input.pushToken, 400),
  };
  const ref = stateRef(role, uid);
  const now = Date.now();

  const out = await db.runTransaction(async (tx) => {
    const [account, snap, rulesSnap, updatesSnap, running] = await Promise.all([
      tx.get(db.doc(`${role}s/${uid}`)), tx.get(ref), tx.get(rulesRef()), tx.get(db.doc('settings/updates')),
      role === 'driver' ? tx.get(db.collection('bookings').where('assignedDriverId', '==', uid).where('status', '==', 'Ongoing').limit(1)) : Promise.resolve(null),
    ]);
    // Still registering: nothing to protect yet.
    if (!account.exists) return null;
    const rules = deviceRulesOf(rulesSnap.data());
    const state = deviceStateOf(snap.data());
    const plan = planRegister(state, incoming, { on: limitApplies(rules, role, state), limit: limitOf(rules, role, state), busy: !!running && !running.empty, now });
    const before = state.devices.find((d) => d.id === deviceId);
    // Updates → Shared Phones: a phone new to this ID that already serves too many other IDs.
    const sharing = sharedPhoneRuleOf(updatesSnap.data(), sharedPhoneWhoOf(role, account.data()!.vendorId));
    let sharedBy = 0;
    if (sharing.on && !before && plan.result === 'ok') {
      const same = await tx.get(db.collection(DEVICES).where('deviceIds', 'array-contains', deviceId).limit(30));
      sharedBy = same.docs.filter((x) => x.id !== `${role}_${uid}`).length;
    }
    const sharedOver = sharedPhoneOver(sharing, sharedBy);
    if (sharedOver && sharing.action === 'block') {
      return { plan: { ...plan, result: 'blocked' as const, devices: state.devices, ended: state.ended, newDevice: false, loggedOut: [] }, limit: limitOf(rules, role, state), hadOthers: false, vendorId: '', name: text(account.data()!.companyName || account.data()!.name, 80), sharedOver, sharedBy, blocked: true };
    }
    // The app asks every few minutes: an unchanged phone is rewritten only now and then.
    const stale = !before || before.authTime !== incoming.authTime || before.pushToken !== incoming.pushToken || before.appVersion !== incoming.appVersion || now - before.lastAt > 10 * 60 * 1000;
    if ((plan.result === 'ok' && stale) || plan.loggedOut.length || plan.ended !== state.ended) {
      tx.set(ref, { role, accountId: uid, devices: plan.devices, ended: plan.ended, deviceIds: plan.devices.map((d) => d.id), updatedAt: FieldValue.serverTimestamp() }, { merge: true });
    }
    const a = account.data()!;
    return { plan, limit: limitOf(rules, role, state), hadOthers: state.devices.some((d) => d.id !== deviceId), vendorId: text(a.vendorId, 128), name: text(a.companyName || a.name, 80), sharedOver, sharedBy, blocked: false };
  });

  if (!out) return { result: 'ok' as const, tracked: false };
  const { plan } = out;
  if (out.sharedOver) {
    await notify({
      recipientType: 'admin', recipientId: 'admin', category: 'general', severity: 'warning', sound: 'general', push: true,
      title: out.blocked ? 'Sign-in refused: phone used by other IDs' : 'One phone on many IDs',
      message: `${out.name || 'An ID'} signed in on ${incoming.name}, a phone already used by ${out.sharedBy} other ID${out.sharedBy === 1 ? '' : 's'}.${out.blocked ? ' The sign-in was refused.' : ''}`,
      dedupeKey: `sharedphone_${deviceId}_${role}_${uid}`,
    }).catch((e) => console.warn('shared phone notify failed', e));
  }
  if (plan.loggedOut.length) await forgetPushTokens(uid, plan.loggedOut);
  if (plan.result === 'ok' && plan.newDevice && out.hadOthers) {
    const message = `Signed in on ${incoming.name}.${plan.loggedOut.length ? ` ${plan.loggedOut.map((d) => d.name).join(', ')} was signed out.` : ''}`;
    await notify({ recipientType: role, recipientId: uid, category: 'general', severity: 'warning', sound: 'general', push: true, title: 'New phone sign-in', message, sentBy: uid })
      .catch((e) => console.warn('device notify failed', e));
    if (role === 'driver' && out.vendorId) {
      await notify({ recipientType: 'vendor', recipientId: out.vendorId, category: 'general', severity: 'warning', sound: 'general', push: true, title: 'Driver signed in on a new phone', message: `${out.name}: ${message}`, sentBy: uid })
        .catch((e) => console.warn('device notify failed', e));
    }
  }
  return { result: plan.result, tracked: true, limit: out.limit };
});

// ── Who may see and log out an account's phones ─────────────────────────────

async function callerFor(request: CallableRequest, role: DeviceRole, accountId: string) {
  const uid = request.auth?.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'Sign in required.');
  const [account, adminDoc, rulesSnap] = await Promise.all([db.doc(`${role}s/${accountId}`).get(), db.doc(`admins/${uid}`).get(), rulesRef().get()]);
  if (!account.exists) throw new HttpsError('not-found', 'Account not found.');
  const a: DocumentData = account.data()!;
  const rules = deviceRulesOf(rulesSnap.data());
  if (adminDoc.exists) {
    const admin = await requireAdmin(request.auth);
    const module: StaffModule = role === 'vendor' ? 'Vendors' : text(a.vendorId, 128) ? 'Vendor Drivers' : 'Driver Partners';
    return { kind: 'office' as const, uid, name: admin.name, admin, module, rules, account: a };
  }
  const mine = (role === 'vendor' && accountId === uid) || (role === 'driver' && a.vendorId === uid);
  if (!mine || !(await db.doc(`vendors/${uid}`).get()).exists) throw new HttpsError('permission-denied', 'These are not your phones.');
  if (!rules.vendorLogout) throw new HttpsError('failed-precondition', 'NESAM has switched this off. Call the NESAM office to sign a phone out.', { code: 'vendor-logout-off' });
  return { kind: 'vendor' as const, uid, name: 'Nesam Partner', admin: null, module: null, rules, account: a };
}

export const listDevices = onCall(async (request) => {
  const role = roleOf(request.data?.role);
  const accountId = docId(request.data?.accountId ?? request.auth?.uid, role);
  const caller = await callerFor(request, role, accountId);
  if (caller.admin) requireAction(caller.admin, caller.module!, 'view');
  const snap = await stateRef(role, accountId).get();
  const state = deviceStateOf(snap.data());
  const mine = authTimeOf(request.auth);
  // The office is told when the same phone is also signed in on another ID.
  const shared = new Map<string, number>();
  if (caller.kind === 'office') {
    for (const d of state.devices.slice(0, MAX_DEVICE_LIMIT)) {
      const same = await db.collection(DEVICES).where('deviceIds', 'array-contains', d.id).limit(20).get();
      shared.set(d.id, same.docs.filter((x) => x.id !== `${role}_${accountId}`).length);
    }
  }
  return {
    devices: state.devices.map(({ pushToken: _token, authTime, ...d }) => ({ ...d, current: caller.uid === accountId && authTime === mine, otherIds: shared.get(d.id) ?? 0 })),
    blocked: state.blocked.map((id) => ({ id, name: state.ended.find((e) => e.id === id)?.name ?? 'Blocked phone' })),
    history: state.ended.slice(0, 10).map((e) => ({ name: e.name, at: e.at, why: e.why, by: e.by })),
    limit: limitOf(caller.rules, role, state), ownLimit: state.limit ?? null, off: state.off === true, rulesOn: limitOnFor(caller.rules, role),
  };
});

export const logoutDevices = onCall(async (request) => {
  const input = (request.data ?? {}) as Record<string, unknown>;
  const role = roleOf(input.role);
  const accountId = docId(input.accountId ?? request.auth?.uid, role);
  const caller = await callerFor(request, role, accountId);
  if (caller.admin) requireAction(caller.admin, caller.module!, 'edit');
  const deviceId = input.deviceId ? String(input.deviceId) : '';
  if (deviceId && !DEVICE_ID.test(deviceId)) throw new HttpsError('invalid-argument', 'Choose a phone.');
  const all = input.all === true;
  const block = input.block === true;
  const unblock = input.unblock === true;
  if ((block || unblock) && caller.kind !== 'office') throw new HttpsError('permission-denied', 'Only NESAM office can block a phone.');
  if (all === !!deviceId) throw new HttpsError('invalid-argument', 'Choose one phone, or all phones.');
  if ((block || unblock) && !deviceId) throw new HttpsError('invalid-argument', 'Choose a phone.');
  const ref = stateRef(role, accountId);

  const removed = await db.runTransaction(async (tx) => {
    const state = deviceStateOf((await tx.get(ref)).data());
    const plan = unblock
      ? { devices: state.devices, ended: state.ended, removed: [] as DeviceEntry[] }
      : planLogout(state, {
        deviceId: deviceId || undefined,
        // A vendor logging out "all" of their own keeps the phone in their hand.
        keepAuthTime: all && caller.uid === accountId ? authTimeOf(request.auth) : undefined,
        why: caller.kind, by: caller.name, now: Date.now(),
      });
    const blocked = unblock ? state.blocked.filter((id) => id !== deviceId) : block ? [...new Set([...state.blocked, deviceId])] : state.blocked;
    tx.set(ref, { role, accountId, devices: plan.devices, ended: plan.ended, blocked, deviceIds: plan.devices.map((d) => d.id), updatedAt: FieldValue.serverTimestamp() }, { merge: true });
    auditInTx(tx, {
      action: unblock ? 'login_device_unblocked' : block ? 'login_device_blocked' : 'login_device_logged_out', entity: role, entityId: accountId,
      performedBy: caller.uid, performedByName: caller.name, role: caller.kind === 'office' ? 'admin' : 'vendor',
      next: { all, phones: plan.removed.map((d) => d.name) },
    });
    return plan.removed;
  });

  await forgetPushTokens(accountId, removed);
  // A driver left with no phone must not stay Online and be sent duties. A running trip keeps its status.
  if (role === 'driver' && removed.length && !(await ref.get()).data()?.devices?.length && !['Offline', 'On Trip', undefined].includes(caller.account.presenceStatus)) {
    await db.doc(`drivers/${accountId}`).update({ presenceStatus: 'Offline', updatedAt: FieldValue.serverTimestamp() });
  }
  // An app built before this feature never reports its phone. Revoking the sign-in is what reaches it (within an hour).
  if (all && caller.kind === 'office') await getAuth().revokeRefreshTokens(accountId).catch((e) => console.warn('revoke failed', accountId, e));
  return { ok: true, loggedOut: removed.length };
});

// ── Office settings ─────────────────────────────────────────────────────────

export const getDeviceRules = onCall(async (request) => {
  await requireAdmin(request.auth);
  return deviceRulesOf((await rulesRef().get()).data());
});

export const saveDeviceRules = onCall(async (request) => {
  const admin = await requireSuperAdmin(request.auth).catch(() => { throw new HttpsError('permission-denied', 'Only the Master account can change the device rules.'); });
  const input = (request.data ?? {}) as Record<string, unknown>;
  if (!validLimit(input.driverLimit) || !validLimit(input.vendorLimit)) throw new HttpsError('invalid-argument', `Enter a number of phones from 1 to ${MAX_DEVICE_LIMIT}.`);
  const next = deviceRulesOf(input);
  await rulesRef().set({ ...next, updatedBy: admin.uid, updatedByName: admin.name, updatedAt: FieldValue.serverTimestamp() });
  await audit({ action: 'device_rules_saved', entity: 'settings', entityId: 'device_control', performedBy: admin.uid, performedByName: admin.name, role: 'admin', next: { ...next } });
  return next;
});

/** One person's own number of phones, or no limit for them. */
export const setAccountDeviceRule = onCall(async (request) => {
  const role = roleOf(request.data?.role);
  const accountId = docId(request.data?.accountId, role);
  const caller = await callerFor(request, role, accountId);
  if (!caller.admin) throw new HttpsError('permission-denied', 'Only NESAM office can change this.');
  requireAction(caller.admin, caller.module!, 'edit');
  const raw = request.data?.limit;
  if (raw !== null && !validLimit(raw)) throw new HttpsError('invalid-argument', `Enter a number of phones from 1 to ${MAX_DEVICE_LIMIT}.`);
  const off = request.data?.off === true;
  await stateRef(role, accountId).set({ role, accountId, limit: raw, off, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
  await audit({ action: 'device_limit_saved', entity: role, entityId: accountId, performedBy: caller.uid, performedByName: caller.name, role: 'admin', next: { limit: raw, off } });
  return { ok: true };
});

// ── Phones used by more than one ID ────────────────────────────────────────

export interface SharedPhone { deviceId: string; phone: string; accounts: { role: DeviceRole; id: string; name: string; mobile: string; lastAt: number }[] }

/** Groups the registered phones by device id and keeps those signed in under two or more different IDs. Pure. */
export function sharedPhonesOf(rows: { role: DeviceRole; id: string; name: string; mobile: string; devices: DeviceEntry[] }[]): SharedPhone[] {
  const by = new Map<string, SharedPhone>();
  for (const r of rows) {
    for (const d of r.devices) {
      const g = by.get(d.id) ?? { deviceId: d.id, phone: d.name, accounts: [] };
      if (!g.accounts.some((a) => a.role === r.role && a.id === r.id)) g.accounts.push({ role: r.role, id: r.id, name: r.name, mobile: r.mobile, lastAt: d.lastAt });
      by.set(d.id, g);
    }
  }
  return [...by.values()].filter((g) => g.accounts.length >= 2).sort((a, b) => b.accounts.length - a.accounts.length || a.deviceId.localeCompare(b.deviceId));
}

/** Security → Shared phones: the same phone signed in under different driver or partner IDs. A signal for review, not proof. */
export const sharedPhones = onCall({ timeoutSeconds: 120 }, async (request) => {
  const admin = await requireAdmin(request.auth);
  if (!admin.isSuper && !['system', 'reports', 'compliance'].some((p) => admin.permissions.includes(p as never))) {
    throw new HttpsError('permission-denied', 'Shared phones need system, reports or compliance access.');
  }
  const snap = await db.collection(DEVICES).limit(5000).get();
  const rows = snap.docs.flatMap((d) => {
    const m = /^(driver|vendor)_(.+)$/.exec(d.id);
    const devices = deviceStateOf(d.data()).devices;
    return m && devices.length ? [{ role: m[1] as DeviceRole, id: m[2]!, devices }] : [];
  });
  const groups = sharedPhonesOf(rows.map((r) => ({ ...r, name: '', mobile: '' }))).slice(0, 200);
  // Names only for the IDs that are in a group.
  const wanted = new Map<string, { role: DeviceRole; id: string }>();
  for (const g of groups) for (const a of g.accounts) wanted.set(`${a.role}_${a.id}`, { role: a.role, id: a.id });
  // getAll() with no documents throws, so with no shared phone there is nothing to look up.
  const profiles = wanted.size ? await db.getAll(...[...wanted.values()].map((w) => db.doc(`${w.role}s/${w.id}`))) : [];
  const label = new Map(profiles.map((p) => [`${p.ref.parent.id === 'vendors' ? 'vendor' : 'driver'}_${p.id}`, p.data()]));
  for (const g of groups) {
    for (const a of g.accounts) {
      const p = label.get(`${a.role}_${a.id}`);
      a.name = text(p?.companyName || p?.name, 120);
      a.mobile = text(p?.phone, 20);
    }
  }
  return { groups, scanned: snap.size, complete: snap.size < 5000 };
});
