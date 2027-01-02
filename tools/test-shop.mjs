#!/usr/bin/env node

import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { foldShop, doneCount, suggest, productFor, normalizeShop } from '../js/core/shop.js';

const here = dirname(fileURLToPath(import.meta.url));
let clock = 0;
const ev = (type, payload, extra = {}) => ({ type, ts: new Date(Date.UTC(2027, 0, 1, 10, 0, clock++)).toISOString(), payload, ...extra });
const milk = { id: 'a', name: 'Молоко', pic: '🥛', it: 'LATTE', read: 'латте' };
const bread = { id: 'b', name: 'Хліб', pic: '🍞', it: 'PANE', read: 'пане' };
const sent = (list = 'L1', items = [milk, bread]) => ev('shop_list_sent', { list, store: 'conad', title: 'Conad', items });

const tests = [];
const test = (name, fn) => tests.push([name, fn]);

test('no events, no list', () => {
  assert.equal(foldShop([]), null);
  assert.equal(foldShop([ev('level_complete', {})]), null);
});

test('a sent list has its store and items, nothing bought', () => {
  const list = foldShop([sent()]);
  assert.deepEqual([list.id, list.store, list.title, list.items.length, doneCount(list)], ['L1', 'conad', 'Conad', 2, 0]);
  assert.deepEqual(list.items[0], { ...milk, done: false, doneAt: null });
});

test('a tap marks an item and a second tap clears the mark', () => {
  const on = ev('shop_item_toggled', { list: 'L1', item: 'a', on: true });
  let list = foldShop([sent(), on]);
  assert.deepEqual([list.items[0].done, list.items[0].doneAt, doneCount(list)], [true, on.ts, 1]);
  list = foldShop([sent(), on, ev('shop_item_toggled', { list: 'L1', item: 'a', on: false })]);
  assert.deepEqual([list.items[0].done, list.items[0].doneAt, doneCount(list)], [false, null, 0]);
});

test('items can be added and removed after sending', () => {
  const cheese = { id: 'c', name: 'Сир', pic: '🧀', it: 'FORMAGGIO', read: 'формаджо' };
  const list = foldShop([sent(), ev('shop_item_added', { list: 'L1', item: cheese }), ev('shop_item_added', { list: 'L1', item: cheese }), ev('shop_item_removed', { list: 'L1', item: 'b' })]);
  assert.deepEqual(list.items.map((it) => it.name), ['Молоко', 'Сир']);
});

test('a closed list is gone and late events for it are ignored', () => {
  const events = [sent(), ev('shop_list_closed', { list: 'L1' }), ev('shop_item_toggled', { list: 'L1', item: 'a', on: true })];
  assert.equal(foldShop(events), null);
  const next = foldShop(events.concat(sent('L2', [bread])));
  assert.deepEqual([next.id, next.items.length, next.items[0].done], ['L2', 1, false]);
});

test('events of another list do not touch the open one', () => {
  const list = foldShop([sent(), ev('shop_item_toggled', { list: 'other', item: 'a', on: true }), ev('shop_list_closed', { list: 'other' })]);
  assert.deepEqual([list.id, doneCount(list)], ['L1', 0]);
});

test('marks made in view mode stay out of the shared list', () => {
  const events = [sent(), ev('shop_item_toggled', { list: 'L1', item: 'a', on: true }, { local: 1 })];
  assert.equal(doneCount(foldShop(events)), 1);
  assert.equal(doneCount(foldShop(events, { local: false })), 0);
});

test('broken items are dropped', () => {
  const list = foldShop([sent('L1', [milk, { id: '', name: 'x' }, { id: 'z' }, null])]);
  assert.deepEqual(list.items.map((it) => it.id), ['a']);
});

test('suggestions start with the typed letters and skip what is already in the list', () => {
  const products = [{ name: 'Молоко' }, { name: 'Морква' }, { name: 'Домашній сир' }, { name: 'Сир' }, { name: 'Лимони' }];
  assert.deepEqual(suggest(products, 'мо').map((p) => p.name), ['Молоко', 'Морква', 'Лимони']);
  assert.deepEqual(suggest(products, 'Сир').map((p) => p.name), ['Сир', 'Домашній сир']);
  assert.deepEqual(suggest(products, 'мо', ['молоко']).map((p) => p.name), ['Морква', 'Лимони']);
  assert.deepEqual(suggest(products, '  '), []);
});

test('a typed product is taken from the dictionary or kept as written', () => {
  const products = [{ name: 'Молоко', pic: '🥛', it: 'LATTE', read: 'латте' }];
  assert.deepEqual(productFor(products, ' молоко '), products[0]);
  assert.deepEqual(productFor(products, 'свічки'), { name: 'Свічки', pic: '', it: '', read: '' });
  assert.equal(productFor(products, '  '), null);
});

test('the real dictionary is valid', async () => {
  const problems = [];
  const shop = normalizeShop(JSON.parse(await readFile(resolve(here, '../content/shop.json'), 'utf8')), problems);
  assert.deepEqual(problems, []);
  assert.equal(shop.stores.length, 4);
  assert.ok(shop.products.length >= 100);
  const broken = [];
  normalizeShop({ stores: [], products: [{ name: 'A' }, { name: 'a' }, { name: 'B', it: 'X' }, {}] }, broken);
  assert.equal(broken.length, 4);
});

let failed = 0;
for (const [name, fn] of tests) {
  try {
    await fn();
    console.log(`  ✓ ${name}`);
  } catch (err) {
    failed++;
    console.log(`  ✗ ${name}\n    ${String(err.message).split('\n').join('\n    ')}`);
  }
}
console.log(failed ? `\n${failed} of ${tests.length} failed` : `\nall ${tests.length} passed`);
process.exit(failed ? 1 : 0);
