import cfg from '../../config.js';
import * as db from './db.js';
import { RULES } from '../engines/rules.js';
import { normalizeShop } from './shop.js';

const SHAPE = 4;

async function fetchJson(url, ms = 8000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  try {
    const res = await fetch(url, { cache: 'no-cache', signal: ctrl.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status} ${url}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

async function fetchContent() {
  const base = new URL(cfg.contentUrl, document.baseURI);
  const m = await fetchJson(base);

  const activities = [];
  for (const a of m.activities || []) {
    if (!a || !a.id || a.enabled === false || !RULES[a.engine]) continue;
    const loaded = await Promise.all((a.packs || []).map(async (ref) => {
      try {
        const packUrl = new URL(ref, base);
        const raw = await fetchJson(packUrl);
        if (!raw || raw.enabled === false) return null;
        if (raw.setsFrom && !raw.sets) raw.sets = await fetchJson(new URL(raw.setsFrom, packUrl));
        const problems = [];
        const pack = RULES[a.engine](raw, problems);
        if (problems.length) console.warn(`content: ${ref}`, problems);
        if (pack && raw.dict) pack.dictUrl = new URL(raw.dict, packUrl).href;
        return pack;
      } catch (err) {
        console.warn(`content: pack ${ref} failed`, err);
        return null;
      }
    }));
    const packs = loaded.filter(Boolean);
    if (packs.length) activities.push({ ...a, packs });
  }

  let shop = null;
  if (m.shop) {
    try {
      shop = normalizeShop(await fetchJson(new URL(m.shop, base)));
    } catch (err) {
      console.warn('content: shop failed', err);
    }
  }

  const modes = (m.modes || []).filter((md) => md && md.id && md.enabled !== false && activities.some((a) => a.mode === md.id));
  if (!modes.length) throw new Error('content: nothing to show');

  return {
    version: String(m.version || ''),
    title: m.title || 'Розминка',
    bonus: { name: (m.bonus && m.bonus.name) || 'Зірочки', icon: (m.bonus && m.bonus.icon) || '⭐' },
    modes,
    activities,
    shop,
    fetchedAt: new Date().toISOString(),
    shape: SHAPE,
  };
}

export async function loadContent() {
  const stored = await db.getMeta('content');
  const cached = stored && stored.shape === SHAPE ? stored : null;
  const net = fetchContent().then(async (c) => {
    await db.setMeta('content', c);
    return c;
  });
  if (!cached) return net;
  const quiet = net.catch((err) => {
    console.warn('content: using cached copy', err);
    return null;
  });
  const fast = await Promise.race([quiet, new Promise((r) => setTimeout(() => r(null), 2500))]);
  return fast || cached;
}
