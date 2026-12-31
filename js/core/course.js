import { localDay } from './progress.js';

export const STEPS = { letter: ['sound'], syllable: ['sound'], word: ['hint', 'mean', 'back'] };

const DEFAULTS = { size: 8, fresh: 2, freshMin: 1, freshMax: 3, daily: 3, first: 4, gaps: [1, 2, 4], every: 10, up: 0.9, down: 0.75 };

export const courseConfig = (pack) => ({ ...DEFAULTS, ...(pack.course || {}) });
export const stepsOf = (card) => STEPS[card.kind] || STEPS.letter;

export function addDays(day, n) {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

const blank = () => ({ step: 0, box: 0, due: null, intro: null, done: false, miss: false, seen: 0, right: 0, wrong: 0, last: 0 });

export function foldCourse(pack, events, activityId) {
  const cfg = courseConfig(pack);
  const ladders = new Map(pack.cards.map((c) => [c.id, stepsOf(c)]));
  const start = () => ({ cards: new Map(pack.cards.map((c) => [c.id, blank()])), lessons: 0, days: new Set(), pace: cfg.fresh, checks: [], byLesson: new Map(), freshByDay: new Map() });
  const st = { cfg, ...start() };
  let tick = 0;

  const meet = (c, day) => {
    if (c.intro) return;
    c.intro = day;
    st.freshByDay.set(day, (st.freshByDay.get(day) || 0) + 1);
  };

  for (const e of events) {
    const pl = e.payload || {};
    if (e.type === 'progress_reset') {
      Object.assign(st, start());
      continue;
    }
    if (pl.activity !== activityId || pl.pack !== pack.id) continue;
    const day = pl.day || localDay(e.ts);

    if (e.type === 'level_complete') {
      st.lessons++;
      st.days.add(day);
      continue;
    }
    if (e.type === 'course_check') {
      st.pace = Math.max(cfg.freshMin, Math.min(cfg.freshMax, Number(pl.to) || 0));
      st.checks.push({ lesson: pl.lesson, right: pl.right, total: pl.total, from: pl.from, to: pl.to });
      continue;
    }

    const c = st.cards.get(pl.card);
    if (!c) continue;
    if (e.type === 'card_new') {
      meet(c, day);
      continue;
    }
    if (e.type !== 'quiz_answer' || !pl.first) continue;

    meet(c, day);
    c.seen++;
    c.last = ++tick;
    if (pl.ok) c.right++;
    else c.wrong++;
    const tally = st.byLesson.get(pl.lesson) || { right: 0, total: 0 };
    tally.total++;
    if (pl.ok) tally.right++;
    st.byLesson.set(pl.lesson, tally);

    const steps = ladders.get(pl.card);
    if (steps[c.step] !== pl.step) continue;
    if (!pl.ok) {
      c.box = 0;
      c.due = day;
      c.miss = true;
      c.done = false;
      continue;
    }
    if (c.done || (c.due && day < c.due)) continue;
    c.miss = false;
    c.box++;
    if (c.box <= cfg.gaps.length) {
      c.due = addDays(day, cfg.gaps[c.box - 1]);
    } else if (c.step < steps.length - 1) {
      c.step++;
      c.box = 0;
      c.due = addDays(day, 1);
    } else {
      c.done = true;
      c.due = null;
    }
  }
  return st;
}

function load(pack, st, today) {
  const cfg = st.cfg;
  const all = pack.cards.map((card, at) => ({ card, at, s: st.cards.get(card.id) }));
  const met = all.filter((x) => x.s.intro);
  const open = met.filter((x) => !x.s.done);
  const again = open.filter((x) => x.s.miss);
  const due = open
    .filter((x) => !x.s.miss && (!x.s.due || x.s.due <= today))
    .sort((a, b) => ((a.s.due || '') < (b.s.due || '') ? -1 : (a.s.due || '') > (b.s.due || '') ? 1 : a.at - b.at));
  const review = again.concat(due).slice(0, cfg.size);
  const unseen = all.filter((x) => !x.s.intro);
  const left = Math.max(0, cfg.daily * st.pace - (st.freshByDay.get(today) || 0));
  let n = Math.min(st.pace, Math.floor((cfg.size - review.length) / 2), left);
  if (!met.length) n = Math.min(cfg.first, Math.floor(cfg.size / 2));
  const fresh = unseen.slice(0, Math.max(0, n));
  return { all, met, open, review, unseen, fresh, left };
}

export function courseView(pack, st, today) {
  const x = load(pack, st, today);
  return {
    n: st.lessons + 1,
    known: x.met.length - x.open.length,
    learning: x.open.length,
    rest: st.pace > 0 && x.unseen.length > 0 && !x.review.length && !x.fresh.length,
  };
}

function mix(list, rnd) {
  for (let i = list.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [list[i], list[j]] = [list[j], list[i]];
  }
  return list;
}

function others(card, x, rnd) {
  if (card.kind !== 'word') return [];
  const fits = (o) => o.kind === 'word' && o.id !== card.id && o.mean !== card.mean && o.show !== card.show && !(card.pic && o.pic === card.pic);
  const near = new Set(x.met.concat(x.fresh).map((m) => m.card.id));
  const known = mix(x.all.filter((m) => near.has(m.card.id) && fits(m.card)).map((m) => m.card), rnd);
  const at = x.all.findIndex((m) => m.card.id === card.id);
  const rest = x.all
    .filter((m) => !near.has(m.card.id) && fits(m.card))
    .sort((a, b) => Math.abs(a.at - at) - Math.abs(b.at - at))
    .map((m) => m.card);
  const out = [];
  for (const o of known.concat(rest)) {
    if (out.some((p) => p.mean === o.mean || p.show === o.show)) continue;
    out.push(o);
    if (out.length === 2) break;
  }
  return out;
}

export function buildLesson(pack, st, today, rnd = Math.random) {
  const cfg = st.cfg;
  const x = load(pack, st, today);
  const used = new Set(x.review.concat(x.fresh).map((m) => m.card.id));
  const weak = (a, b) => (a.s.done - b.s.done) || (a.s.box - b.s.box) || (b.s.wrong - a.s.wrong) || (a.s.last - b.s.last) || (a.at - b.at);
  let free = cfg.size - x.review.length - 2 * x.fresh.length;
  const extra = x.met.filter((m) => !used.has(m.card.id)).sort(weak).slice(0, Math.max(0, free));
  free -= extra.length;

  const ask = (m, mode) => ({ card: m.card, step: stepsOf(m.card)[m.s.step], mode, others: others(m.card, x, rnd) });
  const body = mix(x.review.map((m) => ask(m, 'due')).concat(extra.map((m) => ask(m, 'extra'))), rnd);
  const seq = [];
  if (x.fresh.length && body.length) seq.push(body.shift());
  for (const m of x.fresh) {
    seq.push(ask(m, 'new'));
    if (body.length) seq.push(body.shift());
  }
  seq.push(...body);
  for (const m of x.fresh) seq.push(ask(m, 'new'));

  const pool = x.review.concat(extra).sort(weak);
  for (let round = 0; free > 0 && round < 2 && pool.length; round++) {
    for (const m of pool) {
      if (free <= 0) break;
      seq.push(ask(m, 'extra'));
      free--;
    }
  }

  for (let i = 1; i < seq.length; i++) {
    if (seq[i].card.id !== seq[i - 1].card.id) continue;
    const j = seq.findIndex((q, k) => k > i && q.card.id !== seq[i].card.id && (k + 1 >= seq.length || seq[k + 1].card.id !== seq[i].card.id));
    if (j > 0) [seq[i], seq[j]] = [seq[j], seq[i]];
  }

  const shown = new Set();
  const items = [];
  for (const q of seq) {
    if (!st.cards.get(q.card.id).seen && !shown.has(q.card.id)) {
      shown.add(q.card.id);
      items.push({ intro: true, card: q.card });
    }
    items.push(q);
  }
  return { n: st.lessons + 1, items, fresh: x.fresh.length };
}

export function paceCheck(st) {
  const cfg = st.cfg;
  const n = st.lessons;
  if (!n || n % cfg.every || st.checks.some((c) => c.lesson === n)) return null;
  let right = 0;
  let total = 0;
  for (let i = n - cfg.every + 1; i <= n; i++) {
    const t = st.byLesson.get(i);
    if (t) {
      right += t.right;
      total += t.total;
    }
  }
  if (!total) return null;
  const share = right / total;
  const to = Math.max(cfg.freshMin, Math.min(cfg.freshMax, st.pace + (share > cfg.up ? 1 : share < cfg.down ? -1 : 0)));
  return { lesson: n, right, total, from: st.pace, to };
}

export function courseSummary(pack, st) {
  const list = pack.cards.map((card) => ({ card, s: st.cards.get(card.id) }));
  let right = 0;
  let total = 0;
  for (let i = Math.max(1, st.lessons - st.cfg.every + 1); i <= st.lessons; i++) {
    const t = st.byLesson.get(i);
    if (t) {
      right += t.right;
      total += t.total;
    }
  }
  return {
    lessons: st.lessons,
    days: st.days.size,
    cards: list.length,
    known: list.filter((m) => m.s.done).length,
    learning: list.filter((m) => m.s.intro && !m.s.done).length,
    right,
    total,
    pace: st.pace,
    checks: st.checks.slice(-5),
    hard: list
      .filter((m) => m.s.wrong > 0)
      .sort((a, b) => (b.s.wrong - a.s.wrong) || (a.s.right - b.s.right))
      .slice(0, 5)
      .map((m) => ({ show: m.card.show, seen: m.s.seen, right: m.s.right })),
  };
}
