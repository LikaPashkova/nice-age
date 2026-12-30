#!/usr/bin/env node

import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chars, canCompose } from '../js/engines/rules.js';

const here = dirname(fileURLToPath(import.meta.url));
const [lettersArg, dictArg] = process.argv.slice(2);
if (!lettersArg) {
  console.log('usage: node tools/find-words.mjs <LETTERS> [dictionary.txt]');
  process.exit(1);
}

const letters = chars(lettersArg);
const dictPath = resolve(dictArg || resolve(here, '../content/dict/uk.txt'));
const dict = (await readFile(dictPath, 'utf8')).toUpperCase().split(/\s+/).filter(Boolean);

const byLen = {};
let total = 0;
for (const w of dict) {
  if (w.length < 3 || w.length > letters.length || !canCompose(Array.from(w), letters)) continue;
  (byLen[w.length] ||= []).push(w);
  total++;
}

console.log(`${letters.join('')}: ${total} words`);
for (const n of Object.keys(byLen).sort((a, b) => a - b)) console.log(`  ${n}: ${byLen[n].sort().join(' ')}`);
