export const chars = (s) => Array.from(String(s == null ? '' : s).toUpperCase().replace(/\s+/g, ''));

export function canCompose(word, letters) {
  const pool = letters.slice();
  for (const c of word) {
    const i = pool.indexOf(c);
    if (i < 0) return false;
    pool.splice(i, 1);
  }
  return true;
}

export const TIER_IDS = ['easy', 'mid', 'hard', 'genius'];

function tierOf(lv, pack, problems, where) {
  const tier = lv.tier || pack.tier;
  if (TIER_IDS.includes(tier)) return tier;
  problems.push(`${where}: "tier" must be one of ${TIER_IDS.join(', ')}`);
  return TIER_IDS[0];
}

export function normalizeAnagram(pack, problems = []) {
  if (!pack || !pack.id || !Array.isArray(pack.levels)) {
    problems.push('pack must have "id" and "levels"');
    return null;
  }
  const seen = new Set();
  const levels = [];
  for (const lv of pack.levels) {
    const where = `level ${lv && lv.id ? lv.id : '?'}`;
    if (!lv || !lv.id) { problems.push(`${where}: missing "id"`); continue; }
    if (seen.has(lv.id)) { problems.push(`${where}: duplicate id`); continue; }
    const letters = chars(lv.letters);
    if (letters.length < 2) { problems.push(`${where}: "letters" is too short`); continue; }
    if (!Array.isArray(lv.words) || !lv.words.length) { problems.push(`${where}: no "words"`); continue; }

    let ok = true;
    const words = [];
    for (const w of lv.words) {
      const cs = chars(w && w.w);
      const text = cs.join('');
      if (cs.length < 2) { problems.push(`${where}: empty word`); ok = false; break; }
      if (!canCompose(cs, letters)) { problems.push(`${where}: "${text}" cannot be built from "${letters.join('')}"`); ok = false; break; }
      if (words.some((x) => x.text === text)) { problems.push(`${where}: "${text}" is listed twice`); ok = false; break; }
      words.push({ text, cs, emoji: w.emoji || '', image: w.image || '', hint: w.hint || '' });
    }
    if (!ok) continue;

    const bonus = [];
    for (const b of lv.bonus || []) {
      const cs = chars(b);
      const text = cs.join('');
      if (!text || bonus.includes(text)) continue;
      if (words.some((x) => x.text === text)) { problems.push(`${where}: bonus "${text}" is also a hidden word (ignored)`); continue; }
      if (!canCompose(cs, letters)) { problems.push(`${where}: bonus "${text}" cannot be built from "${letters.join('')}" (ignored)`); continue; }
      bonus.push(text);
    }

    const skip = (lv.skip || []).map((x) => chars(x).join('')).filter(Boolean);

    seen.add(lv.id);
    levels.push({ id: String(lv.id), tier: tierOf(lv, pack, problems, where), letters, words, bonus, skip, picture: lv.picture || pack.picture || 'always' });
  }
  if (!levels.length) {
    problems.push('pack has no valid levels');
    return null;
  }
  return { ...pack, levels };
}

function cardList(list, problems, where) {
  const out = [];
  (list || []).forEach((c, i) => {
    if (typeof c === 'string' && c) out.push({ key: String(i), a: c, b: c });
    else if (c && c.a && c.b) out.push({ key: String(i), a: String(c.a), b: String(c.b) });
    else problems.push(`${where}: card #${i + 1} must be a string or { "a", "b" }`);
  });
  return out;
}

export function normalizeMemory(pack, problems = []) {
  if (!pack || !pack.id || !Array.isArray(pack.levels)) {
    problems.push('pack must have "id" and "levels"');
    return null;
  }
  const sets = {};
  for (const [name, list] of Object.entries(pack.sets || {})) sets[name] = cardList(list, problems, `set "${name}"`);
  const base = cardList(pack.cards, problems, 'cards');

  const seen = new Set();
  const levels = [];
  for (const lv of pack.levels) {
    const where = `level ${lv && lv.id ? lv.id : '?'}`;
    if (!lv || !lv.id) { problems.push(`${where}: missing "id"`); continue; }
    if (seen.has(lv.id)) { problems.push(`${where}: duplicate id`); continue; }
    const pairs = Number(lv.pairs);
    if (!(pairs >= 2)) { problems.push(`${where}: "pairs" must be 2 or more`); continue; }
    const names = [].concat(lv.set || []);
    const missing = names.filter((n) => !sets[n]);
    if (missing.length) { problems.push(`${where}: unknown set "${missing.join(', ')}"`); continue; }
    let cards = base;
    if (lv.cards) cards = cardList(lv.cards, problems, where);
    else if (names.length) {
      const seenFace = new Set();
      cards = [];
      for (const n of names) {
        for (const c of sets[n]) {
          const face = `${c.a}|${c.b}`;
          if (seenFace.has(face)) continue;
          seenFace.add(face);
          cards.push({ ...c, key: `${n}:${c.key}` });
        }
      }
    }
    if (pairs > cards.length) { problems.push(`${where}: needs ${pairs} different cards, has ${cards.length}`); continue; }
    seen.add(lv.id);
    levels.push({
      id: String(lv.id),
      tier: tierOf(lv, pack, problems, where),
      pairs,
      cols: Number(lv.cols) || (pairs <= 4 ? 2 : pairs <= 6 ? 3 : 4),
      showMs: Number(lv.showMs) || 0,
      set: names.join('+'),
      cards,
    });
  }
  if (!levels.length) {
    problems.push('pack has no valid levels');
    return null;
  }
  const { sets: _sets, cards: _cards, ...rest } = pack;
  return { ...rest, levels };
}

export const CARD_KINDS = ['letter', 'syllable', 'word'];

export function normalizeQuiz(pack, problems = []) {
  if (!pack || !pack.id || !Array.isArray(pack.cards)) {
    problems.push('pack must have "id" and "cards"');
    return null;
  }
  const text = (v) => String(v == null ? '' : v).trim();
  const seen = new Set();
  const cards = [];
  for (const [i, c] of pack.cards.entries()) {
    const where = `card ${c && c.id ? c.id : `#${i + 1}`}`;
    if (!c || !c.id) { problems.push(`${where}: missing "id"`); continue; }
    if (seen.has(c.id)) { problems.push(`${where}: duplicate id`); continue; }
    if (!CARD_KINDS.includes(c.kind)) { problems.push(`${where}: "kind" must be one of ${CARD_KINDS.join(', ')}`); continue; }
    const show = text(c.show);
    const read = text(c.read);
    if (!show || !read) { problems.push(`${where}: needs "show" and "read"`); continue; }
    const card = { id: String(c.id), kind: c.kind, show, read, say: text(c.say), sound: text(c.sound), eg: text(c.eg), note: text(c.note) };
    if (c.kind === 'word') {
      card.mean = text(c.mean);
      card.pic = text(c.pic);
      if (!card.mean) { problems.push(`${where}: a word needs "mean"`); continue; }
    } else {
      card.wrong = [].concat(c.wrong || []).map(text).filter(Boolean);
      if (card.wrong.length !== 2 || card.wrong[0] === card.wrong[1] || card.wrong.includes(read)) { problems.push(`${where}: needs 2 different "wrong" answers`); continue; }
    }
    seen.add(c.id);
    cards.push(card);
  }
  const words = cards.filter((c) => c.kind === 'word');
  if (words.length && new Set(words.map((c) => c.mean)).size < 3) problems.push('words need 3 or more different meanings');
  if (!cards.length || (words.length && words.length < 3)) {
    problems.push('pack has no valid cards');
    return null;
  }
  return { ...pack, levels: [], cards };
}

export const RULES = { anagram: normalizeAnagram, memory: normalizeMemory, quiz: normalizeQuiz };

export function shuffle(list) {
  for (let i = list.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [list[i], list[j]] = [list[j], list[i]];
  }
  return list;
}
