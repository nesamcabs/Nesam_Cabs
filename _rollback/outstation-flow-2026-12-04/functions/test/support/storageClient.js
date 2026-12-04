// The apps' own Firebase client SDK, signed in against the emulators, so photo uploads in the tests go through the real
// storage.rules exactly as the Driver app's do. The SDK is the one installed for the Driver app (functions has none).
const path = require('node:path');
const { createRequire } = require('node:module');

const driverRequire = createRequire(path.resolve(__dirname, '../../../driver/package.json'));
const { initializeApp } = driverRequire('firebase/app');
const { getAuth, connectAuthEmulator, signInWithCustomToken } = driverRequire('firebase/auth');
const { getStorage, connectStorageEmulator, ref, uploadBytes } = driverRequire('firebase/storage');

const jpeg = require('jpeg-js');

const [STORAGE_HOST, STORAGE_PORT] = (process.env.FIREBASE_STORAGE_EMULATOR_HOST || '127.0.0.1:9299').split(':');
const AUTH_HOST = process.env.FIREBASE_AUTH_EMULATOR_HOST || '127.0.0.1:9099';

const clients = new Map();

/** A signed-in client app for `uid` whose default bucket is `bucket` (what the app is built with). */
async function storageFor(admin, uid, bucket) {
  const key = `${uid}|${bucket}`;
  if (clients.has(key)) return clients.get(key);
  const app = initializeApp({ apiKey: 'fake', projectId: 'demo-nesam', storageBucket: bucket }, key);
  const auth = getAuth(app);
  connectAuthEmulator(auth, `http://${AUTH_HOST}`, { disableWarnings: true });
  await signInWithCustomToken(auth, await admin.auth().createCustomToken(uid));
  const storage = getStorage(app);
  connectStorageEmulator(storage, STORAGE_HOST, Number(STORAGE_PORT));
  storage.maxUploadRetryTime = 5000;
  clients.set(key, storage);
  return storage;
}

/** A real, decodable JPEG of random blocks (over the 10 KB minimum, and different every time). */
function cameraJpeg(width = 720, height = 960) {
  const data = Buffer.alloc(width * height * 4);
  const seed = Math.floor(Math.random() * 1e9);
  let n = seed;
  const next = () => (n = (n * 1103515245 + 12345) % 2147483648);
  for (let by = 0; by < height; by += 8) {
    for (let bx = 0; bx < width; bx += 8) {
      const [r, g, b] = [next() % 230, next() % 230, next() % 230];
      for (let y = by; y < Math.min(by + 8, height); y++) {
        for (let x = bx; x < Math.min(bx + 8, width); x++) data.set([r, g, b, 255], (y * width + x) * 4);
      }
    }
  }
  return jpeg.encode({ data, width, height }, 80).data;
}

/** Uploads the way driver/src/services/verificationService.ts uploadCapture does. */
async function uploadAsApp(storage, storagePath, sessionId, slot, bytes = cameraJpeg(), metadata = {}) {
  await uploadBytes(ref(storage, storagePath), bytes, {
    contentType: 'image/jpeg',
    customMetadata: { source: 'camera_session', sessionId, slot, ...metadata },
  });
}

module.exports = { storageFor, cameraJpeg, uploadAsApp };
