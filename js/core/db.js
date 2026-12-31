const NAME = 'nice-age';
const VERSION = 1;

let dbPromise = null;
let useMem = false;
const mem = { events: new Map(), meta: new Map() };

function open() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve) => {
    let req;
    try {
      req = indexedDB.open(NAME, VERSION);
    } catch {
      useMem = true;
      resolve(null);
      return;
    }
    req.onupgradeneeded = (ev) => {
      const db = req.result;
      if (ev.oldVersion < 1) {
        db.createObjectStore('events', { keyPath: 'id' });
        db.createObjectStore('meta', { keyPath: 'k' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => { useMem = true; resolve(null); };
  });
  return dbPromise;
}

async function run(store, mode, fn) {
  const db = await open();
  if (!db) return undefined;
  return new Promise((resolve, reject) => {
    let out;
    const tx = db.transaction(store, mode);
    tx.oncomplete = () => resolve(out);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
    const req = fn(tx.objectStore(store));
    if (req) req.onsuccess = () => { out = req.result; };
  });
}

export async function putEvents(list) {
  if (!list.length) return;
  await open();
  if (useMem) {
    list.forEach((e) => mem.events.set(e.id, e));
    return;
  }
  try {
    await run('events', 'readwrite', (s) => { list.forEach((e) => s.put(e)); });
  } catch (err) {
    console.warn('db.putEvents failed', err);
  }
}

export async function replaceEvents(list) {
  await open();
  if (useMem) {
    mem.events.clear();
    list.forEach((e) => mem.events.set(e.id, e));
    return;
  }
  try {
    await run('events', 'readwrite', (s) => {
      s.clear();
      list.forEach((e) => s.put(e));
    });
  } catch (err) {
    console.warn('db.replaceEvents failed', err);
  }
}

export async function getAllEvents() {
  await open();
  if (useMem) return [...mem.events.values()];
  try {
    return (await run('events', 'readonly', (s) => s.getAll())) || [];
  } catch (err) {
    console.warn('db.getAllEvents failed', err);
    return [];
  }
}

export async function getMeta(k) {
  await open();
  if (useMem) return mem.meta.get(k);
  try {
    const row = await run('meta', 'readonly', (s) => s.get(k));
    return row ? row.v : undefined;
  } catch {
    return undefined;
  }
}

export async function setMeta(k, v) {
  await open();
  if (useMem) {
    mem.meta.set(k, v);
    return;
  }
  try {
    await run('meta', 'readwrite', (s) => { s.put({ k, v }); });
  } catch (err) {
    console.warn('db.setMeta failed', err);
  }
}

export const isPersistent = () => !useMem;
