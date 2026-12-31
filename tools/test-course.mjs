#!/usr/bin/env node

import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { normalizeQuiz } from '../js/engines/rules.js';
import { foldCourse, buildLesson, paceCheck, courseView, courseSummary, addDays } from '../js/core/course.js';

const here = dirname(fileURLToPath(import.meta.url));
const ACT = 'italian';

function seeded(seed = 7) {
  let x = seed;
  return () => {
    x = (x * 1103515245 + 12345) % 2147483648;
    return x / 2147483648;
  };
}

function smallPack() {
  const letter = (ch, read) => ({ id: `l-${ch.toLowerCase()}`, kind: 'letter', show: ch, read, wrong: ['x', 'y'] });
  const word = (show, mean) => ({ id: `w-${show.toLowerCase()}`, kind: 'word', show, read: show.toLowerCase(), mean, pic: '' });
  return normalizeQuiz({
    id: 'p',
    cards: [
      letter('A', 'a'), letter('B', 'b'), letter('C', 'c'), letter('D', 'd'), letter('E', 'e'), letter('F', 'f'),
      word('ONE', 'm1'), word('TWO', 'm2'), word('SIX', 'm3'), word('TEN', 'm4'),
      letter('G', 'g'), letter('H', 'h'), letter('I', 'i'), letter('J', 'j'), letter('K', 'k'), letter('L', 'l'),
      letter('M', 'm'), letter('N', 'n'), letter('O', 'o'), letter('P', 'p'),
    ],
  });
}

const ev = (pack, type, day, payload) => ({ type, ts: `${day}T10:00:00.000Z`, payload: { activity: ACT, pack: pack.id, day, ...payload } });

function play(pack, events, day, answer = () => true, rnd = seeded()) {
  const plan = buildLesson(pack, foldCourse(pack, events, ACT), day, rnd);
  for (const it of plan.items) {
    if (it.intro) events.push(ev(pack, 'card_new', day, { card: it.card.id, lesson: plan.n }));
    else events.push(ev(pack, 'quiz_answer', day, { card: it.card.id, step: it.step, ok: !!answer(it), first: true, lesson: plan.n }));
  }
  events.push(ev(pack, 'level_complete', day, { level: `u${plan.n}`, lesson: plan.n }));
  const check = paceCheck(foldCourse(pack, events, ACT));
  if (check) events.push(ev(pack, 'course_check', day, check));
  return plan;
}

const questions = (plan) => plan.items.filter((it) => !it.intro);
const card = (pack, events, id) => foldCourse(pack, events, ACT).cards.get(id);
const D = (n) => addDays('2027-01-01', n);

const tests = [];
const test = (name, fn) => tests.push([name, fn]);

test('first lesson teaches four cards, each asked twice after its intro', () => {
  const pack = smallPack();
  const plan = buildLesson(pack, foldCourse(pack, [], ACT), D(0), seeded());
  assert.equal(plan.n, 1);
  assert.equal(plan.fresh, 4);
  assert.deepEqual(plan.items.filter((it) => it.intro).map((it) => it.card.id), ['l-a', 'l-b', 'l-c', 'l-d']);
  assert.equal(questions(plan).length, 8);
  for (const id of ['l-a', 'l-b', 'l-c', 'l-d']) {
    assert.equal(questions(plan).filter((q) => q.card.id === id).length, 2);
    const at = plan.items.findIndex((it) => it.card.id === id);
    assert.ok(plan.items[at].intro && !plan.items[at + 1].intro && plan.items[at + 1].card.id === id);
  }
});

test('a card moves up once a day with gaps of 1, 2 and 4 days, then it is known', () => {
  const pack = smallPack();
  const events = [];
  play(pack, events, D(0));
  assert.deepEqual([card(pack, events, 'l-a').box, card(pack, events, 'l-a').due], [1, D(1)]);
  play(pack, events, D(0));
  assert.deepEqual([card(pack, events, 'l-a').box, card(pack, events, 'l-a').due], [1, D(1)]);
  play(pack, events, D(1));
  assert.deepEqual([card(pack, events, 'l-a').box, card(pack, events, 'l-a').due], [2, D(3)]);
  play(pack, events, D(2));
  assert.equal(card(pack, events, 'l-a').box, 2);
  play(pack, events, D(3));
  assert.deepEqual([card(pack, events, 'l-a').box, card(pack, events, 'l-a').due], [3, D(7)]);
  play(pack, events, D(7));
  assert.equal(card(pack, events, 'l-a').done, true);
  const view = courseView(pack, foldCourse(pack, events, ACT), D(7));
  assert.ok(view.known >= 4);
});

test('a mistake sends the card back and it comes first in the next lesson', () => {
  const pack = smallPack();
  const events = [];
  play(pack, events, D(0));
  play(pack, events, D(1), (q) => q.card.id !== 'l-b');
  const b = card(pack, events, 'l-b');
  assert.deepEqual([b.box, b.due, b.miss], [0, D(1), true]);
  const plan = play(pack, events, D(1));
  assert.ok(questions(plan).some((q) => q.card.id === 'l-b' && q.mode === 'due'));
  assert.deepEqual([card(pack, events, 'l-b').box, card(pack, events, 'l-b').due, card(pack, events, 'l-b').miss], [1, D(2), false]);
});

test('new cards stop at the daily limit and the lesson is still full', () => {
  const pack = smallPack();
  const events = [];
  const first = play(pack, events, D(0));
  const second = play(pack, events, D(0));
  const third = play(pack, events, D(0));
  assert.deepEqual([first.fresh, second.fresh, third.fresh], [4, 2, 0]);
  assert.equal(questions(third).length, 8);
  assert.ok(questions(third).every((q) => q.mode === 'extra'));
  assert.equal(courseView(pack, foldCourse(pack, events, ACT), D(0)).rest, true);
  assert.equal(courseView(pack, foldCourse(pack, events, ACT), D(1)).rest, false);
});

test('reviews come before new cards', () => {
  const pack = smallPack();
  const events = [];
  play(pack, events, D(0));
  play(pack, events, D(0));
  const plan = play(pack, events, D(1));
  assert.equal(questions(plan).filter((q) => q.mode === 'due').length, 6);
  assert.equal(plan.fresh, 1);
  const st = foldCourse(pack, events, ACT);
  for (const c of st.cards.values()) if (c.intro) c.due = D(1);
  for (const id of ['l-g', 'l-h']) Object.assign(st.cards.get(id), { intro: D(1), due: D(1), seen: 1 });
  assert.equal(buildLesson(pack, st, D(1), seeded()).fresh, 0);
});

test('a word climbs three steps: with the reading, without it, then from the meaning', () => {
  const pack = normalizeQuiz({ id: 'w', cards: ['UNO', 'DUE', 'TRE', 'SEI'].map((w, i) => ({ id: `w-${i}`, kind: 'word', show: w, read: w.toLowerCase(), mean: `m${i}` })) });
  const events = [];
  const steps = [];
  for (let day = 0; day < 30 && !card(pack, events, 'w-0').done; day++) {
    const plan = play(pack, events, D(day));
    const q = questions(plan).find((it) => it.card.id === 'w-0' && it.mode !== 'extra');
    if (q) steps.push(q.step);
    for (const it of questions(plan)) {
      assert.equal(it.others.length, 2);
      assert.notEqual(it.others[0].id, it.others[1].id);
      assert.ok(it.others.every((o) => o.id !== it.card.id));
    }
  }
  assert.deepEqual(steps, ['hint', 'hint', 'hint', 'hint', 'mean', 'mean', 'mean', 'mean', 'back', 'back', 'back', 'back']);
  assert.equal(card(pack, events, 'w-0').done, true);
});

test('a known card answered wrong goes back to work', () => {
  const pack = smallPack();
  const events = [];
  for (const day of [0, 1, 3, 7]) play(pack, events, D(day));
  assert.equal(card(pack, events, 'l-a').done, true);
  events.push(ev(pack, 'quiz_answer', D(8), { card: 'l-a', step: 'sound', ok: false, first: true, lesson: 99 }));
  const a = card(pack, events, 'l-a');
  assert.deepEqual([a.done, a.box, a.miss], [false, 0, true]);
});

test('the pace check runs every tenth lesson and follows the share of right answers', () => {
  const pack = smallPack();
  const good = [];
  for (let i = 0; i < 10; i++) play(pack, good, D(i));
  const up = foldCourse(pack, good, ACT);
  assert.deepEqual(up.checks.map((c) => [c.lesson, c.from, c.to]), [[10, 2, 3]]);
  assert.equal(up.pace, 3);
  assert.equal(paceCheck(up), null);

  const bad = [];
  let n = 0;
  for (let i = 0; i < 10; i++) play(pack, bad, D(i), () => n++ % 2 === 0);
  assert.equal(foldCourse(pack, bad, ACT).pace, 1);
  for (let i = 10; i < 30; i++) play(pack, bad, D(i), () => n++ % 2 === 0);
  assert.deepEqual(foldCourse(pack, bad, ACT).checks.map((c) => c.to), [1, 1, 1]);

  const even = [];
  n = 0;
  for (let i = 0; i < 10; i++) play(pack, even, D(i), () => n++ % 6 !== 0);
  assert.equal(foldCourse(pack, even, ACT).pace, 2);
  const sum = courseSummary(pack, foldCourse(pack, even, ACT));
  assert.equal(sum.lessons, 10);
  assert.equal(sum.days, 10);
  assert.ok(sum.total > 0 && sum.right < sum.total && sum.hard.length > 0);
});

test('events of other packs and unknown cards are ignored', () => {
  const pack = smallPack();
  const events = [
    { type: 'quiz_answer', ts: '2027-01-01T10:00:00.000Z', payload: { activity: ACT, pack: 'other', card: 'l-a', step: 'sound', ok: true, first: true } },
    ev(pack, 'quiz_answer', D(0), { card: 'gone', step: 'sound', ok: true, first: true, lesson: 1 }),
    ev(pack, 'quiz_answer', D(0), { card: 'l-a', step: 'sound', ok: false, first: false, lesson: 1 }),
  ];
  const st = foldCourse(pack, events, ACT);
  assert.equal(st.cards.get('l-a').seen, 0);
  assert.equal(st.lessons, 0);
});

test('a progress reset starts the course again', () => {
  const pack = smallPack();
  const events = [];
  play(pack, events, D(0));
  events.push({ type: 'progress_reset', ts: `${D(0)}T12:00:00.000Z`, payload: {} });
  const st = foldCourse(pack, events, ACT);
  assert.deepEqual([st.lessons, st.cards.get('l-a').seen, courseView(pack, st, D(0)).learning], [0, 0, 0]);
  assert.equal(buildLesson(pack, st, D(0), seeded()).fresh, 4);
});

test('the real course runs for sixty days without a broken lesson', async () => {
  const raw = JSON.parse(await readFile(resolve(here, '../content/packs/italian.json'), 'utf8'));
  const problems = [];
  const pack = normalizeQuiz(raw, problems);
  assert.deepEqual(problems, []);
  const rnd = seeded(11);
  const events = [];
  for (let day = 0; day < 60; day++) {
    for (let k = 0; k < 4; k++) {
      const before = foldCourse(pack, events, ACT);
      const plan = play(pack, events, D(day), () => rnd() < 0.85, rnd);
      const qs = questions(plan);
      assert.ok(qs.length >= 1 && qs.length <= 8);
      const shown = new Set();
      plan.items.forEach((it, i) => {
        if (it.intro) { shown.add(it.card.id); return; }
        if (!before.cards.get(it.card.id).seen) assert.ok(shown.has(it.card.id));
        if (i && !plan.items[i - 1].intro) assert.notEqual(plan.items[i - 1].card.id, it.card.id);
        if (it.card.kind === 'word') {
          assert.equal(it.others.length, 2);
          assert.equal(new Set([it.card.mean, ...it.others.map((o) => o.mean)]).size, 3);
          assert.equal(new Set([it.card.show, ...it.others.map((o) => o.show)]).size, 3);
        }
      });
    }
  }
  const sum = courseSummary(pack, foldCourse(pack, events, ACT));
  assert.equal(sum.lessons, 240);
  assert.ok(sum.known > 20);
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
