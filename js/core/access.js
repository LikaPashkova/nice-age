import * as db from './db.js';
import { lsGet, lsSet } from './platform.js';

const STORE = 'nice-age.access';
const MODE = 'nice-age.mode';

export const access = { key: '', role: '', label: '' };

function apply(saved) {
  access.key = (saved && saved.key) || '';
  access.role = (saved && saved.role) || '';
  access.label = (saved && saved.label) || '';
}

function persist() {
  const saved = access.key ? { key: access.key, role: access.role, label: access.label } : null;
  lsSet(STORE, saved ? JSON.stringify(saved) : '');
  db.setMeta('access', saved);
}

export async function initAccess() {
  let saved = null;
  try {
    saved = JSON.parse(lsGet(STORE) || 'null');
  } catch {
    saved = null;
  }
  if (!saved || !saved.key) saved = (await db.getMeta('access')) || null;
  apply(saved);
  if (access.key) persist();
}

export function saveAccess(saved) {
  apply(saved);
  persist();
}

export function clearAccess() {
  apply(null);
  persist();
}

export const canWrite = () => access.role === 'owner';
export const hasModes = () => access.role === 'family' || access.label === 'test';
export const editing = () => hasModes() && lsGet(MODE) === 'edit';
export const setEditing = (on) => lsSet(MODE, on ? 'edit' : '');
export const shared = (type) => String(type).startsWith('shop_');
export const canSend = (type) => canWrite() || (access.role === 'family' && shared(type) && editing());

export function takeLinkKey() {
  const found = /[#&]k=([A-Za-z0-9_-]{8,128})/.exec(location.hash || '');
  if (!found) return '';
  try {
    history.replaceState(history.state, '', location.pathname + location.search);
  } catch {  }
  return found[1];
}
