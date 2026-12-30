import { plural } from './ui.js';

const TITLES = ['Молодець!', 'Чудово!', 'Так тримати!', 'Розумниця!', 'Блискуче!', 'Прекрасно!'];
const ORDINALS = ['', 'перший', 'другий', 'третій', 'четвертий', 'п’ятий', 'шостий', 'сьомий', 'восьмий', 'дев’ятий', 'десятий'];
const LEVEL_FORMS = ['рівень', 'рівні', 'рівнів'];

let lastTitle = '';
let lastFact = '';

function facts(stats, durationMs, prev) {
  const out = [];
  const hints = stats.hints || 0;
  if (stats.wrong != null) {
    if (stats.wrong === 0 && hints === 0) out.push('Без помилок і без підказок!');
    else if (stats.wrong === 0) out.push('Жодної помилки!');
    else if (hints === 0) out.push('Без жодної підказки!');
  }
  if (stats.pairs) {
    if (stats.moves === stats.pairs) out.push('Усі пари з першої спроби!');
    else if (hints === 0) out.push('Без жодної підказки!');
  }
  if (prev) {
    if (durationMs > 0 && prev.duration_ms > 0 && durationMs < prev.duration_ms) out.push('Швидше, ніж минулого разу!');
    if (stats.wrong != null && prev.wrong != null && stats.wrong < prev.wrong) out.push('Менше помилок, ніж минулого разу!');
    if (stats.moves != null && prev.moves != null && stats.moves < prev.moves) out.push('Менше ходів, ніж минулого разу!');
  }
  return out;
}

function dayLine(today, yesterday, best) {
  if (today < 1) return '';
  if (best >= 3 && today === best + 1) return 'Сьогодні ваш найкращий день!';
  if (yesterday > 0 && today === yesterday + 1) return 'Сьогодні вже більше, ніж учора!';
  if (today === 1) return 'Перший рівень сьогодні';
  if (today < ORDINALS.length) return `Сьогодні це вже ${ORDINALS[today]} рівень`;
  return `Сьогодні вже ${today} ${plural(today, LEVEL_FORMS)}`;
}

export function praise({ stats = {}, fallback = '', durationMs = 0, prev = null, today = 0, yesterday = 0, best = 0 }, rnd = Math.random) {
  const titles = TITLES.filter((t) => t !== lastTitle);
  lastTitle = titles[Math.floor(rnd() * titles.length)];

  const list = facts(stats, durationMs, prev);
  const fresh = list.filter((f) => f !== lastFact);
  const fact = fresh.length ? fresh[Math.floor(rnd() * fresh.length)] : '';
  lastFact = fact;

  return { title: lastTitle, fact, plain: fact ? '' : fallback, day: dayLine(today, yesterday, best) };
}
