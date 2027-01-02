import cfg from '../../config.js';
import * as db from './db.js';
import { applyEvent, emptyProgress } from './progress.js';
import { uuid, lsGet, lsSet } from './platform.js';
import { access, canSend } from './access.js';

export const EVENT_SCHEMA = 1;

export const log = {
  events: [],
  progress: emptyProgress(),
  deviceId: '',
  sessionId: uuid(),
  seq: 0,
  contentVersion: null,
};

const subs = new Set();
export function onEvent(fn) {
  subs.add(fn);
  return () => subs.delete(fn);
}

const byTime = (a, b) => (a.ts < b.ts ? -1 : a.ts > b.ts ? 1 : a.seq - b.seq);

export function refold() {
  log.progress = log.events.reduce(applyEvent, emptyProgress());
}

export async function initLog() {
  log.deviceId = lsGet('nice-age.device') || (await db.getMeta('device')) || uuid();
  lsSet('nice-age.device', log.deviceId);
  db.setMeta('device', log.deviceId);

  log.events = (await db.getAllEvents()).sort(byTime);
  refold();
  log.seq = log.events.reduce((m, e) => (e.device_id === log.deviceId && e.seq > m ? e.seq : m), 0);
}

export function logEvent(type, payload = {}) {
  const e = {
    id: uuid(),
    v: EVENT_SCHEMA,
    device_id: log.deviceId,
    session_id: log.sessionId,
    seq: ++log.seq,
    ts: new Date().toISOString(),
    app_version: cfg.appVersion,
    content_version: log.contentVersion,
    type,
    payload,
    synced: 0,
  };
  if (access.role === 'family' && !canSend(type)) e.local = 1;
  log.events.push(e);
  applyEvent(log.progress, e);
  db.putEvents([e]);
  subs.forEach((fn) => {
    try { fn(e); } catch (err) { console.warn(err); }
  });
  return e;
}

export async function mergeRemote(rows) {
  const have = new Set(log.events.map((e) => e.id));
  const add = rows.filter((r) => r && r.id && !have.has(r.id));
  if (!add.length) return 0;
  await db.putEvents(add);
  log.events = log.events.concat(add).sort(byTime);
  refold();
  log.seq = log.events.reduce((m, e) => (e.device_id === log.deviceId && e.seq > m ? e.seq : m), log.seq);
  return add.length;
}

export async function replaceEvents(rows, keepOwn) {
  const have = new Set(rows.map((r) => r.id));
  const kept = keepOwn ? log.events.filter((e) => e.device_id === log.deviceId && !have.has(e.id)) : [];
  log.events = rows.concat(kept).sort(byTime);
  await db.replaceEvents(log.events);
  refold();
  log.seq = log.events.reduce((m, e) => (e.device_id === log.deviceId && e.seq > m ? e.seq : m), log.seq);
}

export async function resendOwn() {
  const own = log.events.filter((e) => e.device_id === log.deviceId && !e.local);
  own.forEach((e) => { e.synced = 0; });
  await db.putEvents(own);
}

export const pendingEvents = () => log.events.filter((e) => !e.synced && !e.local);
