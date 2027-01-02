import cfg from '../../config.js';
import * as db from './db.js';
import { access, saveAccess, clearAccess, canWrite } from './access.js';
import { log, mergeRemote, pendingEvents, replaceEvents, resendOwn } from './log.js';

const configured = !!(cfg.supabaseUrl && cfg.supabaseKey);

export const syncState = {
  enabled: false,
  busy: false,
  lastOk: null,
  lastError: null,
  cursor: 0,
};

const refresh = () => { syncState.enabled = configured && !!access.key; };

const subs = new Set();
export function onSync(fn) {
  subs.add(fn);
  return () => subs.delete(fn);
}
const emit = () => subs.forEach((fn) => {
  try { fn(syncState); } catch (err) { console.warn(err); }
});

export const pendingCount = () => pendingEvents().length;

async function rpc(fn, body, { keepalive = false, timeout = 15000 } = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeout);
  try {
    const res = await fetch(`${cfg.supabaseUrl.replace(/\/+$/, '')}/rest/v1/rpc/${fn}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', apikey: cfg.supabaseKey },
      body: JSON.stringify(body),
      keepalive,
      signal: ctrl.signal,
    });
    if (!res.ok) throw new Error(`${fn}: HTTP ${res.status} ${(await res.text()).slice(0, 200)}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

const who = () => ({ p_key: access.key, p_device: log.deviceId });

const toRow = (e) => ({
  id: e.id,
  session_id: e.session_id,
  seq: e.seq,
  ts: e.ts,
  app_version: e.app_version,
  content_version: e.content_version,
  type: e.type,
  payload: e.payload,
});

const fromRow = (r) => ({
  id: r.id,
  v: 1,
  device_id: r.device_id,
  session_id: r.session_id,
  seq: Number(r.seq) || 0,
  ts: new Date(r.ts).toISOString(),
  app_version: r.app_version,
  content_version: r.content_version,
  type: r.type,
  payload: r.payload || {},
  synced: 1,
});

export async function push({ keepalive = false } = {}) {
  if (!syncState.enabled || !(canWrite() || access.role === 'family') || syncState.busy) return;
  if (navigator.onLine === false) return;
  syncState.busy = true;
  emit();
  try {
    for (;;) {
      const batch = pendingEvents().slice(0, keepalive ? 50 : 200);
      if (!batch.length) break;
      await rpc('push_events', { ...who(), p_events: batch.map(toRow) }, { keepalive });
      batch.forEach((e) => { e.synced = 1; });
      await db.putEvents(batch);
      if (keepalive) break;
    }
    syncState.lastOk = new Date().toISOString();
    syncState.lastError = null;
    db.setMeta('lastSyncOk', syncState.lastOk);
  } catch (err) {
    syncState.lastError = String((err && err.message) || err);
  } finally {
    syncState.busy = false;
    emit();
  }
}

async function fetchAfter(after, each) {
  let cursor = after;
  for (;;) {
    const rows = await rpc('pull_events', { ...who(), p_after: cursor, p_limit: 1000 });
    if (!Array.isArray(rows) || !rows.length) break;
    cursor = rows.reduce((m, r) => Math.max(m, Number(r.n) || 0), cursor);
    await each(rows.map(fromRow));
    if (rows.length < 1000) break;
  }
  return cursor;
}

async function setCursor(n) {
  syncState.cursor = n;
  await db.setMeta('cursor', n);
}

let pulling = null;
export function pull() {
  if (!syncState.enabled) return Promise.resolve(0);
  if (pulling) return pulling;
  pulling = (async () => {
    let added = 0;
    try {
      const cursor = await fetchAfter(syncState.cursor, async (rows) => { added += await mergeRemote(rows); });
      await setCursor(cursor);
      syncState.lastError = null;
    } catch (err) {
      syncState.lastError = String((err && err.message) || err);
    } finally {
      pulling = null;
      emit();
    }
    return added;
  })();
  return pulling;
}

export async function join(key) {
  if (!configured) throw new Error('sync is off');
  const info = await rpc('join_profile', { p_key: key, p_device: log.deviceId });
  const first = !access.key;
  const same = access.key === key;
  saveAccess({ key, role: info.role, label: info.label || '' });
  refresh();
  if (same) {
    await pull();
    return info;
  }
  await setCursor(0);
  if (first && canWrite()) {
    await resendOwn();
    await push();
  }
  const all = [];
  const cursor = await fetchAfter(0, async (rows) => { all.push(...rows); });
  await replaceEvents(all, first && canWrite());
  await setCursor(cursor);
  emit();
  return info;
}

export async function claim() {
  if (!configured || access.key) return false;
  try {
    const found = await rpc('claim_profile', { p_device: log.deviceId });
    if (!found || !found.key) return false;
    await join(found.key);
    return true;
  } catch {
    return false;
  }
}

export async function leave() {
  clearAccess();
  refresh();
  await setCursor(0);
  emit();
}

let watching = null;
let watchDone = null;
let lastCheck = 0;

function checkSoon() {
  if (!syncState.enabled || document.visibilityState === 'hidden' || navigator.onLine === false) return;
  lastCheck = Date.now();
  pull().then((added) => {
    if (watchDone) watchDone(added);
  });
}

export function watch(ms, done) {
  clearInterval(watching);
  watching = null;
  watchDone = ms ? done : null;
  if (!ms || !syncState.enabled) return;
  if (Date.now() - lastCheck > 3000) checkSoon();
  watching = setInterval(checkSoon, ms);
}

export async function checkNow() {
  if (!syncState.enabled || navigator.onLine === false) return false;
  lastCheck = Date.now();
  await pull();
  return !syncState.lastError;
}

let timer = null;
export function scheduleSync(ms = 4000) {
  if (!syncState.enabled) return;
  clearTimeout(timer);
  timer = setTimeout(() => push(), ms);
}

export async function initSync() {
  syncState.lastOk = (await db.getMeta('lastSyncOk')) || null;
  syncState.cursor = Number(await db.getMeta('cursor')) || 0;
  refresh();
  if (!configured) return;
  window.addEventListener('online', () => push());
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') push({ keepalive: true });
    else if (watching) checkSoon();
  });
  setInterval(() => { if (pendingCount()) push(); }, 60000);
}
