#!/usr/bin/env node

import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { RULES, canCompose } from '../js/engines/rules.js';
import { normalizeShop } from '../js/core/shop.js';

const here = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const showWords = args.includes('--words');
const manifestPath = resolve(args.find((a) => !a.startsWith('--')) || resolve(here, '../content/manifest.json'));
const base = dirname(manifestPath);

let bad = 0;
const fail = (msg) => { bad++; console.log(`  ✗ ${msg}`); };
const readJson = async (path) => JSON.parse(await readFile(path, 'utf8'));

let manifest;
try {
  manifest = await readJson(manifestPath);
} catch (err) {
  console.log(`✗ manifest: ${err.message}`);
  process.exit(1);
}

console.log(`manifest ${manifestPath}\n  version: ${manifest.version}`);
const modeIds = new Set((manifest.modes || []).map((m) => m.id));
if (!modeIds.size) fail('no "modes"');

const activityIds = new Set();
for (const a of manifest.activities || []) {
  console.log(`\nactivity "${a.id}" (${a.engine}, mode ${a.mode})${a.enabled === false ? ' [disabled]' : ''}`);
  if (!a.id) fail('missing "id"');
  if (activityIds.has(a.id)) fail(`duplicate activity id "${a.id}"`);
  activityIds.add(a.id);
  if (!modeIds.has(a.mode)) fail(`unknown mode "${a.mode}"`);
  if (!RULES[a.engine]) { fail(`unknown engine "${a.engine}" (the app will hide this activity)`); continue; }
  if (!a.packs || !a.packs.length) fail('no "packs"');

  const packIds = new Set();
  for (const ref of a.packs || []) {
    const packPath = resolve(base, ref);
    let raw;
    try {
      raw = await readJson(packPath);
      if (raw.setsFrom && !raw.sets) raw.sets = await readJson(resolve(dirname(packPath), raw.setsFrom));
    } catch (err) {
      fail(`${ref}: ${err.message}`);
      continue;
    }
    const problems = [];
    const pack = RULES[a.engine](raw, problems);
    if (raw.id && packIds.has(raw.id)) problems.push(`duplicate pack id "${raw.id}"`);
    packIds.add(raw.id);
    const what = raw.cards ? 'cards' : 'levels';
    const total = (raw[what] || []).length;
    const ok = pack ? pack[what].length : 0;
    console.log(`  ${problems.length ? '✗' : '✓'} ${ref}: "${raw.title}" ${what} ${ok}/${total}${raw.enabled === false ? ' [disabled]' : ''}`);
    for (const p of problems) fail(`  ${p}`);

    if (pack && raw.dict) {
      let dict;
      try {
        dict = (await readFile(resolve(dirname(packPath), raw.dict), 'utf8')).toUpperCase().split(/\s+/).filter(Boolean);
      } catch (err) {
        fail(`  dictionary ${raw.dict}: ${err.message}`);
        continue;
      }
      const known = new Set(dict);
      console.log(`    dictionary ${raw.dict}: ${dict.length} words`);
      for (const lv of pack.levels) {
        const riddles = new Set(lv.words.map((w) => w.text));
        const skip = new Set(lv.skip);
        const bonus = new Set(lv.bonus);
        for (const w of dict) {
          if (w.length >= 3 && w.length <= lv.letters.length && !riddles.has(w) && !skip.has(w) && canCompose(Array.from(w), lv.letters)) bonus.add(w);
        }
        for (const w of skip) bonus.delete(w);
        const notes = [];
        const unknown = [...riddles].filter((w) => !known.has(w));
        if (unknown.length) notes.push(`riddles not in the dictionary: ${unknown.join(' ')}`);
        const redundant = lv.bonus.filter((w) => known.has(w));
        if (redundant.length) notes.push(`"bonus" already in the dictionary: ${redundant.join(' ')}`);
        console.log(`    ${lv.id} ${lv.letters.join('')}: riddles ${riddles.size}, bonus words ${bonus.size}${notes.length ? `  (${notes.join('; ')})` : ''}`);
        if (showWords) {
          const byLen = {};
          for (const w of [...bonus].sort()) (byLen[w.length] ||= []).push(w);
          for (const n of Object.keys(byLen)) console.log(`        ${n}: ${byLen[n].join(' ')}`);
        }
      }
    }
  }
}

if (manifest.shop) {
  try {
    const problems = [];
    const shop = normalizeShop(await readJson(resolve(base, manifest.shop)), problems);
    console.log(`\n${problems.length ? '✗' : '✓'} ${manifest.shop}: stores ${shop.stores.length}, products ${shop.products.length}`);
    for (const p of problems) fail(`  ${p}`);
  } catch (err) {
    fail(`✗ ${manifest.shop}: ${err.message}`);
  }
}

console.log(bad ? `\n${bad} problem(s) found` : '\nall good');
process.exit(bad ? 1 : 0);
