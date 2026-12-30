import { TIER_IDS } from '../engines/rules.js';
import { plural } from './ui.js';

const TEXT = {
  easy: { title: 'Легкий', all: 'Усі легкі рівні пройдено' },
  mid: { title: 'Середній', all: 'Усі середні рівні пройдено' },
  hard: { title: 'Важкий', all: 'Усі важкі рівні пройдено' },
  genius: { title: 'Геніальний', all: 'Усі геніальні рівні пройдено' },
};

export const TIER_COUNT = TIER_IDS.length;

export function tiersOf(activity) {
  return TIER_IDS.map((id, rank) => {
    const items = [];
    for (const pack of activity.packs) {
      pack.levels.forEach((level, index) => {
        if ((TIER_IDS.includes(level.tier) ? level.tier : TIER_IDS[0]) === id) items.push({ pack, index, level });
      });
    }
    return { id, rank, ...TEXT[id], items };
  }).filter((t) => t.items.length);
}

const least = (tier, done) => Math.min(...tier.items.map(done));
const same = (a, b) => a.pack.id === b.pack.id && a.index === b.index;

export const tierDone = (tier, done) => least(tier, done) > 0;

export function pick(tier, done) {
  const m = least(tier, done);
  return tier.items.find((it) => done(it) === m);
}

export function locate(tiers, ref) {
  for (const tier of tiers) {
    const at = tier.items.findIndex((it) => same(it, ref));
    if (at >= 0) return { tier, at };
  }
  return null;
}

export function after(tier, at, done) {
  const m = least(tier, done);
  if (m >= done(tier.items[at])) return null;
  for (let i = 1; i < tier.items.length; i++) {
    const it = tier.items[(at + i) % tier.items.length];
    if (done(it) === m) return it;
  }
  return null;
}

export function firstOpen(tiers, done) {
  const tier = tiers.find((t) => !tierDone(t, done));
  return tier ? { tier, item: pick(tier, done) } : null;
}

export function leastPlayed(tiers, done) {
  let best = null;
  for (const tier of tiers) {
    const m = least(tier, done);
    if (!best || m < best.m) best = { tier, m };
  }
  return best ? { tier: best.tier, item: pick(best.tier, done) } : null;
}

export function sizeLabel(tier, engine) {
  if (!engine || !engine.size || !engine.unit) return '';
  const sizes = tier.items.map((it) => engine.size(it.level));
  const min = Math.min(...sizes);
  const max = Math.max(...sizes);
  return `${min === max ? max : `${min}–${max}`} ${plural(max, engine.unit)}`;
}
