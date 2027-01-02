const text = (v) => String(v == null ? '' : v).trim();

export function normalizeShop(raw, problems = []) {
  const stores = [];
  const products = [];
  const ids = new Set();
  const names = new Set();
  for (const s of (raw && raw.stores) || []) {
    if (!s || !text(s.id) || !text(s.title)) { problems.push('a store needs "id" and "title"'); continue; }
    if (ids.has(s.id)) { problems.push(`store ${s.id}: duplicate id`); continue; }
    ids.add(s.id);
    stores.push({ id: text(s.id), title: text(s.title) });
  }
  for (const p of (raw && raw.products) || []) {
    const name = text(p && p.name);
    if (!name) { problems.push('a product needs "name"'); continue; }
    const key = name.toLowerCase();
    if (names.has(key)) { problems.push(`product ${name}: duplicate name`); continue; }
    if (text(p.it) && !text(p.read)) problems.push(`product ${name}: "it" needs "read"`);
    names.add(key);
    products.push({ name, pic: text(p.pic), it: text(p.it), read: text(p.read) });
  }
  if (!stores.length) problems.push('shop needs stores');
  return { stores, products };
}

const item = (p) => ({ id: text(p && p.id), name: text(p && p.name), pic: text(p && p.pic), it: text(p && p.it), read: text(p && p.read), done: false, doneAt: null });

export function foldShop(events, { local = true } = {}) {
  let list = null;
  for (const e of events) {
    if (!String(e.type).startsWith('shop_') || (e.local && !local)) continue;
    const p = e.payload || {};
    if (e.type === 'shop_list_sent') {
      if (!p.list) continue;
      list = { id: p.list, store: text(p.store), title: text(p.title), at: e.ts, items: (p.items || []).map(item).filter((it) => it.id && it.name) };
      continue;
    }
    if (!list || p.list !== list.id) continue;
    if (e.type === 'shop_list_closed') {
      list = null;
    } else if (e.type === 'shop_item_added') {
      const it = item(p.item);
      if (it.id && it.name && !list.items.some((x) => x.id === it.id)) list.items.push(it);
    } else if (e.type === 'shop_item_removed') {
      list.items = list.items.filter((x) => x.id !== p.item);
    } else if (e.type === 'shop_item_toggled') {
      const it = list.items.find((x) => x.id === p.item);
      if (it) {
        it.done = !!p.on;
        it.doneAt = p.on ? e.ts : null;
      }
    }
  }
  return list;
}

export const doneCount = (list) => list.items.filter((it) => it.done).length;

export function suggest(products, typed, taken = [], limit = 6) {
  const q = text(typed).toLowerCase();
  if (!q) return [];
  const used = new Set(taken.map((n) => n.toLowerCase()));
  const free = products.filter((p) => !used.has(p.name.toLowerCase()));
  const starts = free.filter((p) => p.name.toLowerCase().startsWith(q));
  const inside = free.filter((p) => !p.name.toLowerCase().startsWith(q) && p.name.toLowerCase().includes(q));
  return starts.concat(inside).slice(0, limit);
}

export function productFor(products, typed) {
  const name = text(typed);
  if (!name) return null;
  const known = products.find((p) => p.name.toLowerCase() === name.toLowerCase());
  return known ? { ...known } : { name: name[0].toUpperCase() + name.slice(1), pic: '', it: '', read: '' };
}
