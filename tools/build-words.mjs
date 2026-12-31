#!/usr/bin/env node

import { readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { TIER_IDS, canCompose, chars } from '../js/engines/rules.js';

const here = dirname(fileURLToPath(import.meta.url));
const packPath = resolve(here, '../content/packs/words.json');
const bankPath = resolve(here, '../content/bank/words-uk.json');
const dictPath = resolve(here, '../content/dict/uk.txt');

const SHAPES = {
  easy: [{ letters: 4, share: 0.2, min: 3, max: 3 }, { letters: 5, share: 0.8, min: 3, max: 4 }],
  mid: [{ letters: 5, share: 0.3, min: 4, max: 5 }, { letters: 6, share: 0.7, min: 4, max: 5 }],
  hard: [{ letters: 6, share: 0.2, min: 5, max: 6 }, { letters: 7, share: 0.8, min: 5, max: 6 }],
  genius: [
    { letters: 9, share: 0.3, min: 6, max: 6, prefer: [5, 4, 6, 3, 7], same: 2 },
    { letters: 8, share: 0.7, min: 6, max: 6, prefer: [5, 4, 6, 3, 7], same: 2 },
  ],
};
const MAX_SHORT = 2;
const MAX_USES = 5;
const SHORT = 3;
const GRID = { rows: 4, width: 364, gap: 8, cell: 28, space: 3, frame: 14 };

function rows(lengths) {
  let count = 1;
  let filled = 0;
  for (const n of lengths.slice().sort((a, b) => a - b)) {
    const chip = n * GRID.cell + (n - 1) * GRID.space + GRID.frame;
    if (filled && filled + GRID.gap + chip > GRID.width) {
      count++;
      filled = 0;
    }
    filled += (filled ? GRID.gap : 0) + chip;
  }
  return count;
}

const args = process.argv.slice(2);
const write = args.includes('--write');
const wanted = args.filter((a) => /^[a-z]+=\d+$/.test(a)).map((a) => a.split('=')).map(([tier, n]) => ({ tier, count: Number(n) }));
if (!wanted.length || wanted.some((x) => !SHAPES[x.tier])) {
  console.log('usage: node tools/build-words.mjs easy=20 mid=20 hard=20 genius=20 [--write]');
  console.log(`tiers: ${TIER_IDS.join(', ')}; without --write only the plan is printed`);
  process.exit(1);
}

const packText = await readFile(packPath, 'utf8');
const pack = JSON.parse(packText);
const bank = JSON.parse(await readFile(bankPath, 'utf8'));
const known = new Set((await readFile(dictPath, 'utf8')).toUpperCase().split(/\s+/).filter(Boolean));

const text = (s) => chars(s).join('');
const small = chars(bank.diminutive);
const entries = new Map();
for (const e of bank.words || []) entries.set(text(e.w), e);
const all = [...new Set([...entries.keys(), ...(bank.pool || []).map(text)])];
let longest = 0;
for (const w of known) if (w.length > longest) longest = w.length;
const fits = (w) => known.has(w) || w.length > longest;
const unknown = all.filter((w) => !fits(w));
const words = all.filter((w) => fits(w) && w.length >= SHORT);

const usage = new Map();
const used = (w) => usage.get(w) || 0;
const bump = (w) => usage.set(w, used(w) + 1);
const keyOf = (w) => Array.from(w).sort().join('');
const taken = new Set();
let lastId = 0;
for (const lv of pack.levels) {
  taken.add(keyOf(text(lv.letters)));
  for (const w of lv.words) bump(text(w.w));
  const n = Number(String(lv.id).replace(/\D/g, ''));
  if (n > lastId) lastId = n;
}

const parts = new Map();
for (const b of words) {
  const letters = Array.from(b);
  parts.set(b, words.filter((w) => w !== b && w.length <= b.length && canCompose(Array.from(w), letters)));
}

function related(a, b) {
  if (a.startsWith(b) || b.startsWith(a)) return true;
  for (const [x, y] of [[a, b], [b, a]]) {
    const inner = y[y.length - 2];
    if (y.length === x.length + 1 && small.includes(inner) && x.slice(0, -1) === y.slice(0, -2) && x[x.length - 1] === y[y.length - 1]) return true;
  }
  let n = 0;
  while (n < Math.min(a.length, b.length) && a[n] === b[n]) n++;
  return n >= 3 && n >= Math.min(a.length, b.length) - 1;
}

function variant(word, base) {
  const gap = base.length - word.length;
  if (gap < 1 || gap > 3 || word[word.length - 1] !== base[base.length - 1]) return false;
  if (gap === 1 && small.includes(base[base.length - 2]) && word.slice(0, -1) === base.slice(0, -2)) return true;
  let n = 0;
  while (n < word.length && word[n] === base[n]) n++;
  return n >= Math.max(3, word.length - 2);
}

const byText = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

function choose(base, shape) {
  const order = shape.prefer || [];
  const rank = (w) => {
    if (!order.length) return w.length < base.length ? -w.length : 0;
    const at = order.indexOf(w.length);
    return at < 0 ? order.length : at;
  };
  const pool = parts.get(base).filter((w) => used(w) < MAX_USES && !variant(w, base)).sort((a, b) => used(a) - used(b) || rank(a) - rank(b) || byText(a, b));
  const out = [];
  let short = 0;
  for (const w of pool) {
    if (out.length >= shape.max - 1) break;
    if (out.length >= shape.min - 1 && used(w) > 0) break;
    if (w.length === SHORT && short >= MAX_SHORT) continue;
    if (out.some((x) => related(w, x))) continue;
    if (shape.same && out.filter((x) => x.length === w.length).length >= shape.same) continue;
    if (rows([...out, w, base].map((x) => x.length)) > GRID.rows) continue;
    if (w.length === SHORT) short++;
    out.push(w);
  }
  if (out.length < shape.min - 1) return null;
  return { out, cost: out.reduce((sum, w) => sum + used(w), used(base)), variety: new Set(out.map((w) => w.length)).size };
}

const built = [];
for (const { tier, count } of wanted) {
  const shapes = SHAPES[tier];
  let left = count;
  shapes.forEach((shape, i) => {
    const quota = i === shapes.length - 1 ? left : Math.min(left, Math.round(count * shape.share));
    left -= quota;
    for (let n = 0; n < quota; n++) {
      let best = null;
      for (const base of words) {
        if (base.length !== shape.letters || taken.has(keyOf(base))) continue;
        const pick = choose(base, shape);
        if (!pick) continue;
        const better = !best
          || pick.cost - best.cost || best.out.length - pick.out.length || best.variety - pick.variety || byText(base, best.base);
        if (better === true || better < 0) best = { base, ...pick };
      }
      if (!best) {
        if (i === shapes.length - 1) console.log(`  ! ${tier}: no more words to build from (${quota - n} missing)`);
        else left += quota - n;
        break;
      }
      taken.add(keyOf(best.base));
      const list = best.out.slice().sort((a, b) => a.length - b.length || byText(a, b)).concat(best.base);
      list.forEach(bump);
      built.push({ tier, letters: best.base, words: list });
    }
  });
}

built.sort((a, b) => TIER_IDS.indexOf(a.tier) - TIER_IDS.indexOf(b.tier) || a.letters.length - b.letters.length || a.words.length - b.words.length);

const seen = new Map();
for (const lv of pack.levels) for (const w of lv.words) seen.set(text(w.w), (seen.get(text(w.w)) || 0) + 1);
const missing = new Set();
for (const lv of built) {
  lv.id = `w${String(++lastId).padStart(2, '0')}`;
  lv.items = lv.words.map((w) => {
    const e = entries.get(w);
    const hints = (e && e.hints) || [];
    const turn = seen.get(w) || 0;
    seen.set(w, turn + 1);
    if (!hints.length) missing.add(w);
    return { w, emoji: (e && e.emoji) || '', hint: hints.length ? hints[turn % hints.length] : '' };
  });
  console.log(`${lv.id} ${lv.tier.padEnd(6)} ${lv.letters.padEnd(9)} ${lv.words.join(' ')}`);
}

const fresh = new Set(built.flatMap((lv) => lv.words));
const spread = {};
for (const w of fresh) spread[used(w)] = (spread[used(w)] || 0) + 1;
console.log(`\nlevels: ${built.length}, riddles: ${built.reduce((n, lv) => n + lv.words.length, 0)}, different words: ${fresh.size}`);
console.log(`times a word is used in the whole pack: ${Object.entries(spread).map(([k, v]) => `${k}x ${v}`).join(', ')}`);
if (unknown.length) console.log(`not in the dictionary (ignored): ${unknown.join(' ')}`);
if (missing.size) console.log(`\nwords without hints in the bank (${missing.size}): ${[...missing].sort(byText).join(' ')}`);

if (!write) {
  console.log('\nplan only; add --write to append these levels to content/packs/words.json');
  process.exit(0);
}
if (missing.size || !built.length) {
  console.log('\nnothing written: every word needs an entry with "hints" in the bank');
  process.exit(1);
}

const q = (s) => JSON.stringify(s);
const tail = '\n  ]\n}';
const body = packText.trimEnd();
if (!body.endsWith(tail)) {
  console.log('\nnothing written: unexpected end of content/packs/words.json');
  process.exit(1);
}
const blocks = built.map((lv) => {
  const lines = lv.items.map((it) => `        {"w": ${q(it.w)}, ${it.emoji ? `"emoji": ${q(it.emoji)}, ` : ''}"hint": ${q(it.hint)}}`);
  return `    {\n      "id": ${q(lv.id)}, "letters": ${q(lv.letters)}, "tier": ${q(lv.tier)},\n      "words": [\n${lines.join(',\n')}\n      ]\n    }`;
});
await writeFile(packPath, `${body.slice(0, -tail.length)},\n${blocks.join(',\n')}${tail}\n`);
console.log(`\nwritten: ${built[0].id}–${built[built.length - 1].id}`);
