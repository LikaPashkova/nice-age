import cfg from '../../config.js';
import { h, toast, celebrate, actionBtn, picture, icon } from '../core/ui.js';
import * as fx from '../core/platform.js';
import { loadDict } from '../core/dict.js';
import { shuffle, canCompose } from './rules.js';

const SIZES = [
  { cell: 40, tile: 72, slot: 56, picH: 92, emo: 60, txt: 20 },
  { cell: 36, tile: 66, slot: 52, picH: 84, emo: 54, txt: 19 },
  { cell: 32, tile: 60, slot: 48, picH: 72, emo: 46, txt: 18 },
  { cell: 28, tile: 54, slot: 44, picH: 62, emo: 40, txt: 17 },
  { cell: 24, tile: 48, slot: 40, picH: 54, emo: 36, txt: 16 },
];
const MIN_WORD = 2;
const OK_WIDTH = 88;
const OK_WIDTH_TIGHT = 64;

export const anagram = {
  size: (level) => level.letters.length,
  unit: ['буква', 'букви', 'букв'],

  mount(root, { pack, level, saved, bonusFound: bonusSaved, bonusIcon = '⭐', log, award, complete }) {
    const lang = pack.lang || cfg.ttsLang;
    const picAlways = level.picture !== 'hint';

    const base = level.letters.map((ch, id) => ({ id, ch }));
    const byId = new Map(base.map((t) => [t.id, t]));
    const targets = new Set(level.words.map((w) => w.text));
    let tiles = base.slice();
    for (let i = 0; i < 12; i++) {
      tiles = shuffle(base.slice());
      if (!targets.has(tiles.map((t) => t.ch).join(''))) break;
    }

    const words = level.words.map((w) => {
      const hs = saved && saved.hint ? saved.hint[w.text] : null;
      return {
        ...w,
        found: !!(saved && saved.found && saved.found.includes(w.text)),
        pic: !!(hs && hs.pic),
        locked: new Set(((hs && hs.letters) || []).filter((i) => i >= 0 && i < w.cs.length)),
      };
    });
    if (words.every((w) => w.found)) words.forEach((w) => { w.found = false; });

    const bonusFound = new Set(bonusSaved || []);
    let bonusNow = 0;

    const bonusAll = new Set(level.bonus);
    const skip = new Set(level.skip);
    let dictReady = !pack.dictUrl;
    let waiting = false;

    const firstOpen = () => words.findIndex((w) => !w.found);
    let sel = firstOpen();
    let typed = [];
    let busy = false;
    let wrong = 0;
    let hints = 0;
    let size = 0;
    let dead = false;
    const timers = [];
    const later = (fn, ms) => timers.push(setTimeout(() => { if (!dead) fn(); }, ms));

    function place(tile) {
      if (busy || sel < 0 || typed.includes(tile.id)) return;
      typed.push(tile.id);
      fx.sfx('tap');
      draw();
    }

    function unplace(k) {
      if (busy || k < 0 || k >= typed.length) return;
      typed.splice(k, 1);
      fx.sfx('tap');
      draw();
    }

    function submit() {
      if (busy || sel < 0) return;
      if (typed.length < MIN_WORD) {
        toast('Спершу складіть слово з букв');
        return;
      }
      const entered = typed.map((id) => byId.get(id).ch).join('');

      const hit = words.find((x) => !x.found && x.text === entered);
      if (hit) {
        found(hit);
        return;
      }
      if (targets.has(entered)) {
        toast('Це слово вже знайдено');
        typed = [];
        draw();
        return;
      }

      if (!dictReady) {
        busy = true;
        waiting = true;
        return;
      }

      if (bonusAll.has(entered)) {
        typed = [];
        if (bonusFound.has(entered)) {
          toast('Це слово ви вже знаходили');
          draw();
          return;
        }
        bonusFound.add(entered);
        bonusNow++;
        award(1, { reason: 'bonus_word', word: entered });
        fx.sfx('win');
        fx.vibrate(40);
        celebrate(bonusIcon, `Бонусне слово: ${entered}`, '+1');
        draw();
        later(() => fx.speak(entered.toLowerCase(), lang), 900);
        return;
      }

      busy = true;
      wrong++;
      log('attempt_wrong', { entered, target: words[sel].text });
      fx.sfx('bad');
      fx.vibrate(60);
      draw('shake');
      later(() => {
        typed = [];
        busy = false;
        draw();
      }, 700);
    }

    function found(hit) {
      busy = true;
      hit.found = true;
      typed = [];
      log('word_found', { word: hit.text, letters_revealed: hit.locked.size, picture_used: hit.pic && !picAlways });
      fx.sfx('ok');
      fx.vibrate(25);
      draw();
      later(() => fx.speak(hit.text.toLowerCase(), lang), 450);
      later(() => {
        const next = firstOpen();
        if (next < 0) {
          sel = -1;
          fx.sfx('win');
          draw();
          complete(
            { words: words.length, wrong, hints, bonus: bonusNow, bonus_found: bonusFound.size, bonus_total: bonusAll.size },
            'Усі слова знайдено',
          );
          return;
        }
        if (sel < 0 || words[sel].found) sel = next;
        busy = false;
        draw();
      }, 800);
    }

    function hint() {
      if (busy || sel < 0) return;
      const w = words[sel];

      if (!picAlways && !w.pic && (w.emoji || w.image || w.hint)) {
        w.pic = true;
        hints++;
        log('hint_used', { word: w.text, kind: 'picture' });
        fx.sfx('tap');
        draw();
        return;
      }

      const k = w.cs.findIndex((_, i) => !w.locked.has(i));
      if (k < 0) return;
      w.locked.add(k);
      hints++;
      log('hint_used', { word: w.text, kind: 'letter', index: k });
      fx.sfx('tap');
      if (w.locked.size === w.cs.length) {
        found(w);
        return;
      }
      draw();
    }

    function draw(effect) {
      if (dead) return;
      const width = Math.min(window.innerWidth || 360, 560);
      const w = sel >= 0 ? words[sel] : null;
      const S = SIZES[size];

      const count = base.length;
      const need = w ? w.cs.length : 0;
      const tight = count > 8;
      const gap = tight ? 3 : count > 6 ? 4 : 6;
      const slotH = Math.max(44, S.slot);
      const slot = Math.max(18, Math.min(S.slot, Math.floor((width - 50 - (tight ? OK_WIDTH_TIGHT : OK_WIDTH) - 8 - gap * (count - 1)) / count)));
      const slotF = Math.round(Math.min(slotH * 0.56, slot * 0.82));
      const perRow = tiles.length <= 5 ? tiles.length : Math.ceil(tiles.length / 2);
      const tile = Math.max(40, Math.min(S.tile, Math.floor((width - 54 - 10 * (perRow - 1)) / perRow)));
      const css = { slot, 'slot-h': slotH, 'slot-f': slotF, gap, tile, mini: S.cell, 'pic-h': S.picH, 'pic-emo': S.emo, 'pic-txt': S.txt };
      for (const [k, v] of Object.entries(css)) root.style.setProperty(`--${k}`, `${v}px`);

      const used = new Set(typed);

      const grid = h('div', { class: 'ana-list' }, words.map((word, i) => {
        const isSel = i === sel && !word.found;
        return h('div', {
          class: ['chip', word.found && 'found', isSel && 'active'].filter(Boolean).join(' '),
          'data-word': i,
          onclick: !word.found && !isSel ? () => { if (!busy) { sel = i; fx.sfx('tap'); draw(); } } : null,
        }, word.cs.map((c, k) => h('span', { class: `mini${!word.found && word.locked.has(k) ? ' locked' : ''}` },
          word.found || word.locked.has(k) ? c : '')));
      }));

      const bonusLine = pack.dictUrl || level.bonus.length || bonusFound.size
        ? h('div', { class: 'ana-bonus', 'data-bonus': bonusFound.size },
          h('span', { class: 'bonus-lbl' }, `${bonusIcon} Інші слова з цих букв: ${bonusFound.size}`),
          [...bonusFound].slice(-3).map((b) => h('span', { class: 'bchip' }, b)))
        : null;

      let prompt = null;
      if (w && (picAlways || w.pic) && (w.emoji || w.image || w.hint)) {
        prompt = h('div', { class: 'ana-pic' }, picture(w.image || w.emoji), w.hint ? h('div', { class: 'txt' }, w.hint) : null);
      } else if (w) {
        prompt = h('div', { class: 'ana-tip' }, 'Складіть слово з букв');
      }

      const input = w
        ? h('div', { class: `ana-input${effect === 'shake' ? ' shake' : ''}` },
          h('div', { class: 'ana-head' },
            h('span', { class: 'ana-cap' }, 'Ваше слово'),
            h('button', {
              class: `ibtn back1${typed.length ? '' : ' ghost'}`,
              'aria-label': 'Стерти останню букву',
              onclick: () => unplace(typed.length - 1),
            }, icon('erase'))),
          h('div', { class: 'ana-row' },
            h('div', { class: 'ana-typed' }, base.map((_, k) => {
              const has = k < typed.length;
              return h('div', {
                class: `slot ${k < need ? 'need' : 'extra'}${has ? ' typed' : ''}`,
                'data-slot': k,
                onclick: has ? () => unplace(k) : null,
              }, has ? byId.get(typed[k]).ch : '');
            })),
            h('button', { class: `btn ok${tight ? ' tight' : ''}${typed.length >= MIN_WORD ? '' : ' idle'}`, 'data-act': 'ok', onclick: submit }, tight ? null : icon('check'), h('span', null, 'ОК'))))
        : null;

      root.replaceChildren(
        h('div', { class: 'ana' },
          h('div', { class: 'ana-top' }, grid, bonusLine),
          prompt,
          input,
          h('div', { class: 'tiles' },
            h('span', { class: 'ana-cap' }, 'Букви'),
            h('div', { class: 'tiles-row', style: { maxWidth: `${perRow * (tile + 10)}px` } }, tiles.map((t) => h('button', {
              class: `ltile${used.has(t.id) ? ' used' : ''}`,
              'data-ch': t.ch,
              onclick: () => place(t),
            }, t.ch))))),
        h('div', { class: 'actions' },
          actionBtn('hint', picAlways ? 'Відкрити букву' : 'Підказка', hint, 'hint'),
          actionBtn('shuffle', 'Перемішати', () => { if (!busy) { shuffle(tiles); fx.sfx('tap'); draw(); } })),
      );
      fit(effect);
    }

    function fit(effect) {
      const top = root.querySelector('.ana-top');
      if (!top || !top.isConnected) return;
      if (top.scrollHeight > top.clientHeight + 1 && size < SIZES.length - 1) {
        size++;
        draw(effect);
      }
    }

    const onResize = () => { size = 0; draw(); };
    window.addEventListener('resize', onResize);

    function dictArrived(all) {
      if (dead || dictReady) return;
      const max = level.letters.length;
      for (const word of all) {
        if (word.length < 3 || word.length > max || targets.has(word) || skip.has(word)) continue;
        if (canCompose(Array.from(word), level.letters)) bonusAll.add(word);
      }
      for (const word of skip) bonusAll.delete(word);
      dictReady = true;
      if (waiting) {
        waiting = false;
        busy = false;
        submit();
      }
    }
    if (pack.dictUrl) {
      loadDict(pack.dictUrl).then(dictArrived);
      later(() => dictArrived([]), 6000);
    }

    draw();
    requestAnimationFrame(() => { if (!dead) fit(); });

    return {
      destroy() {
        dead = true;
        timers.forEach(clearTimeout);
        window.removeEventListener('resize', onResize);
        document.querySelector('.pop')?.remove();
      },
    };
  },
};
