import cfg from '../../config.js';
import * as db from './db.js';
import { log, mergeRemote, pendingEvents } from './log.js';

export const syncState = {
  enabled: !!(cfg.supabaseUrl && cfg.supabaseKey),
  busy: false,
  lastOk: null,
  lastError: null,
  restored: false,
};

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

const toRow = (e) => ({
  id: e.id,
  device_id: e.device_id,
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
  profile_id: r.profile_id,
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
  if (!syncState.enabled || syncState.busy) return;
  if (navigator.onLine === false) return;
  syncState.busy = true;
  emit();
  try {
    for (;;) {
      const batch = pendingEvents().slice(0, keepalive ? 50 : 200);
      if (!batch.length) break;
      await rpc('log_events', { p_profile: cfg.profileId, p_events: batch.map(toRow) }, { keepalive });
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

export async function restore() {
  if (!syncState.enabled) return 0;
  let offset = 0;
  let added = 0;
  for (;;) {
    const rows = await rpc('get_events', { p_profile: cfg.profileId, p_limit: 1000, p_offset: offset });
    if (!Array.isArray(rows) || !rows.length) break;
    added += await mergeRemote(rows.map(fromRow));
    offset += rows.length;
  }
  syncState.restored = true;
  await db.setMeta('restored', true);
  emit();
  return added;
}

let timer = null;
export function scheduleSync(ms = 4000) {
  if (!syncState.enabled) return;
  clearTimeout(timer);
  timer = setTimeout(() => push(), ms);
}

export async function initSync() {
  syncState.lastOk = (await db.getMeta('lastSyncOk')) || null;
  syncState.restored = !!(await db.getMeta('restored'));
  if (!syncState.enabled) return;
  window.addEventListener('online', () => push());
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') push({ keepalive: true });
  });
  setInterval(() => { if (pendingCount()) push(); }, 60000);
}
