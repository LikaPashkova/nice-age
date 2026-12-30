export const levelKey = (activity, pack, level) => `${activity}:${pack}:${level}`;
export const bonusBalance = (p) => p.bonus.earned - p.bonus.spent;

export function emptyProgress() {
  return {
    levels: {},
    days: {},
    totals: { sessions: 0, levels: 0, words: 0, hints: 0, wrong: 0 },
    settings: { sound: true },
    last: null,
    bonus: { earned: 0, spent: 0 },
    bonusWords: {},
  };
}

const pad = (n) => String(n).padStart(2, '0');

export function localDay(ts) {
  const d = new Date(ts);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function levelOf(p, pl) {
  const k = levelKey(pl.activity, pl.pack, pl.level);
  if (!p.levels[k]) p.levels[k] = { done: 0, found: [], hint: {}, hints: 0, wrong: 0, starts: 0, lastTs: null };
  return p.levels[k];
}

function dayOf(p, ts) {
  const k = localDay(ts);
  if (!p.days[k]) p.days[k] = { events: 0, levels: 0, words: 0, hints: 0, bonus: 0 };
  return p.days[k];
}

export function applyEvent(p, e) {
  const pl = e.payload || {};
  const day = dayOf(p, e.ts);
  day.events++;

  switch (e.type) {
    case 'app_open':
      p.totals.sessions++;
      break;

    case 'level_start': {
      const L = levelOf(p, pl);
      L.starts++;
      L.lastTs = e.ts;
      p.last = { activity: pl.activity, pack: pl.pack, level: pl.level };
      break;
    }

    case 'word_found': {
      const L = levelOf(p, pl);
      if (!L.found.includes(pl.word)) L.found.push(pl.word);
      p.totals.words++;
      day.words++;
      break;
    }

    case 'hint_used': {
      const L = levelOf(p, pl);
      L.hints++;
      p.totals.hints++;
      day.hints++;
      if (pl.word) {
        const hs = L.hint[pl.word] || (L.hint[pl.word] = { pic: false, letters: [] });
        if (pl.kind === 'picture') hs.pic = true;
        if (pl.kind === 'letter' && !hs.letters.includes(pl.index)) hs.letters.push(pl.index);
      }
      break;
    }

    case 'attempt_wrong':
      levelOf(p, pl).wrong++;
      p.totals.wrong++;
      break;

    case 'level_complete': {
      const L = levelOf(p, pl);
      L.done++;
      L.found = [];
      L.hint = {};
      L.lastTs = e.ts;
      p.totals.levels++;
      day.levels++;
      break;
    }

    case 'setting_change':
      p.settings[pl.key] = pl.value;
      break;

    case 'bonus_earned': {
      const amount = Number(pl.amount) || 0;
      p.bonus.earned += amount;
      day.bonus += amount;
      if (pl.word && pl.level) {
        const k = levelKey(pl.activity, pl.pack, pl.level);
        const list = p.bonusWords[k] || (p.bonusWords[k] = []);
        if (!list.includes(pl.word)) list.push(pl.word);
      }
      break;
    }

    case 'bonus_spent':
      p.bonus.spent += Number(pl.amount) || 0;
      break;

    case 'progress_reset':
      p.levels = {};
      p.last = null;
      p.totals.levels = 0;
      p.totals.words = 0;
      p.totals.hints = 0;
      p.totals.wrong = 0;
      break;

    default:
      break;
  }
  return p;
}
