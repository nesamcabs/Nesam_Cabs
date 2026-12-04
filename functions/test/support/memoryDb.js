// A small in-memory stand-in for the parts of Firestore the GST callables use. It checks logic and permissions in the
// functions; it is not an emulator: security rules, indexes and real transaction contention are not simulated.
const { FieldValue } = require('firebase-admin/firestore');
const { db } = require('../../lib/admin');

const clone = (v) => (Array.isArray(v) ? v.map(clone) : v && typeof v === 'object' && v.constructor === Object ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, clone(x)])) : v);
const isDelete = (v) => v instanceof FieldValue && v.isEqual(FieldValue.delete());

function install(t, seed = {}) {
  const store = new Map(Object.entries(clone(seed)));
  let auto = 0;
  const snapshot = (path) => ({ id: path.split('/').pop(), exists: store.has(path), data: () => clone(store.get(path)), ref: ref(path) });
  const write = (path, data, merge) => {
    const base = merge ? clone(store.get(path) ?? {}) : {};
    for (const [key, value] of Object.entries(data)) {
      const parts = key.split('.');
      let at = base;
      while (parts.length > 1) { const p = parts.shift(); at = at[p] = at[p] && typeof at[p] === 'object' ? at[p] : {}; }
      if (isDelete(value)) delete at[parts[0]]; else at[parts[0]] = clone(value);
    }
    store.set(path, base);
  };
  function ref(path) {
    return {
      path, id: path.split('/').pop(),
      get: async () => snapshot(path),
      set: async (data, opts) => write(path, data, opts?.merge || !!opts?.mergeFields),
      create: async (data) => { if (store.has(path)) throw Object.assign(new Error('already exists: ' + path), { code: 6 }); write(path, data); },
      update: async (data) => { if (!store.has(path)) throw new Error('missing: ' + path); write(path, data, true); },
      delete: async () => { store.delete(path); },
      collection: (name) => collection(`${path}/${name}`),
    };
  }
  function query(path, filters, max) {
    const rows = () => [...store.keys()]
      .filter((k) => k.startsWith(path + '/') && k.slice(path.length + 1).indexOf('/') < 0)
      .filter((k) => filters.every(([f, op, v]) => {
        const at = f.split('.').reduce((x, part) => x?.[part], store.get(k));
        return op === '==' ? at === v : op === 'in' ? v.includes(at) : true;
      }))
      .slice(0, max)
      .map(snapshot);
    return {
      where: (f, op, v) => query(path, [...filters, [f, op, v]], max),
      limit: (n) => query(path, filters, n),
      orderBy: () => query(path, filters, max),
      get: async () => { const docs = rows(); return { docs, empty: !docs.length, size: docs.length }; },
    };
  }
  function collection(path) {
    return { ...query(path, [], Infinity), doc: (id) => ref(`${path}/${id ?? `auto${++auto}`}`), add: async (data) => { const r = ref(`${path}/auto${++auto}`); await r.set(data); return r; } };
  }
  // Transactions run one at a time, like Firestore's serialisable outcome for conflicting documents.
  let queue = Promise.resolve();
  const runTransaction = (fn) => {
    const run = queue.then(() => fn({
      get: (target) => target.get(),
      set: (r, data, opts) => { write(r.path, data, opts?.merge || !!opts?.mergeFields); },
      create: (r, data) => { if (store.has(r.path)) throw new Error('already exists: ' + r.path); write(r.path, data); },
      update: (r, data) => { write(r.path, data, true); },
      delete: (r) => { store.delete(r.path); },
    }));
    queue = run.catch(() => undefined);
    return run;
  };
  t.mock.method(db, 'doc', (path) => ref(path));
  t.mock.method(db, 'collection', (path) => collection(path));
  t.mock.method(db, 'getAll', async (...refs) => Promise.all(refs.map((r) => r.get())));
  t.mock.method(db, 'runTransaction', runTransaction);
  return {
    store,
    get: (path) => clone(store.get(path)),
    list: (path) => [...store.keys()].filter((k) => k.startsWith(path + '/') && k.slice(path.length + 1).indexOf('/') < 0).map((k) => clone(store.get(k))),
  };
}

module.exports = { install };
