// Agent accounts (functions/src/agents.ts): a separate sign-in inside the Partner app, reached by "Agent Login" or by
// the office's 12-hour invite link (<portal>/?agent=CODE).
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Platform } from 'react-native';
import { doc, onSnapshot } from 'firebase/firestore';
import { ref, uploadBytes } from 'firebase/storage';
import { auth, db, storage } from '../config/firebase';
import { callPublic } from './backend';
import { callFunction } from './callables';
import { PickerError, uriToBlob, type LocalFile } from './storageService';

export type AgentStatus = 'PENDING' | 'APPROVED' | 'REJECTED' | 'SUSPENDED';
export interface AgentRecord { code?: string; name?: string; business?: string; status: AgentStatus; reason?: string }
export interface AgentGate { on: boolean; invite?: 'open' | 'expired' | 'used' | 'cancelled' | 'invalid'; expiresAtMs?: number }
export interface AgentForm { name: string; business: string; address: string; idKind: 'Aadhaar' | 'PAN'; upi: string }

const KEY = 'nesam.agentMode';

const readLink = (): string => {
  if (Platform.OS !== 'web' || typeof window === 'undefined') return '';
  const m = /[?&]agent=([A-Za-z0-9_-]{20,64})/.exec(window.location?.search ?? '');
  return m ? m[1]! : '';
};

let linkToken = readLink();
let agentMode = !!linkToken;

export const agentLinkToken = (): string => linkToken;
export const isAgentMode = (): boolean => agentMode;

export function setAgentMode(on: boolean): void {
  agentMode = on;
  void (on ? AsyncStorage.setItem(KEY, '1') : AsyncStorage.removeItem(KEY)).catch(() => undefined);
}

/** Remembered across a reload or app restart, so a signed-in agent never sees the fleet screens. */
export async function restoreAgentMode(): Promise<void> {
  if (linkToken) return setAgentMode(true);
  try {
    if ((await AsyncStorage.getItem(KEY)) === '1') agentMode = true;
  } catch {
    // Starts as the fleet sign-in.
  }
  return undefined;
}

/** Leaving the agent side: forget the choice and take the invite code off the address. */
export function leaveAgentMode(): void {
  if (linkToken && typeof window !== 'undefined') window.history?.replaceState(null, '', window.location.pathname);
  linkToken = '';
  setAgentMode(false);
}

export const getAgentGate = (token = ''): Promise<AgentGate> => callPublic<AgentGate>('getAgentGate', token ? { token } : {});

export function subscribeToAgent(uid: string, onData: (agent: AgentRecord | null) => void, onError: (e: unknown) => void): () => void {
  return onSnapshot(doc(db, 'agents', uid), (snap) => onData(snap.exists() ? (snap.data() as AgentRecord) : null), onError);
}

/** One photo into the applicant's own folder (storage.rules agents/{uid}). Returns its path. */
async function uploadPhoto(kind: 'idproof' | 'selfie', file: LocalFile): Promise<string> {
  const uid = auth.currentUser?.uid;
  if (!uid) throw new PickerError('Your session has expired. Please sign in again.');
  if (!/^image\/(jpeg|png|webp)$/.test(file.mimeType)) throw new PickerError('Take a photo (JPG or PNG).');
  if (!file.size || file.size >= 10 * 1024 * 1024) throw new PickerError('The photo must be smaller than 10 MB.');
  const ext = file.mimeType === 'image/png' ? 'png' : file.mimeType === 'image/webp' ? 'webp' : 'jpg';
  const path = `agents/${uid}/${kind}-${Date.now()}.${ext}`;
  await uploadBytes(ref(storage, path), await uriToBlob(file.uri), { contentType: file.mimeType });
  return path;
}

export async function submitAgentApplication(token: string, form: AgentForm, idFile: LocalFile, selfieFile: LocalFile): Promise<void> {
  const [idPhoto, selfie] = await Promise.all([uploadPhoto('idproof', idFile), uploadPhoto('selfie', selfieFile)]);
  await callFunction('submitAgentApplication', { token, form: { ...form, idPhoto, selfie } });
}
