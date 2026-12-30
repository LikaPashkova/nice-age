import { h, actionBtn, picture } from '../core/ui.js';
import * as fx from '../core/platform.js';
import { shuffle } from './rules.js';

const isImage = (face) => /\.(png|jpe?g|webp|svg|gif|avif)(\?.*)?$/i.test(face);
const faceKind = (face) => (isImage(face) ? '' : /^[\p{L}\p{N}]{1,2}$/u.test(face) ? ' glyph' : /\p{L}/u.test(face) ? ' text' : '');

export const memory = {
  size: (level) => level.pairs * 2,
  unit: ['картка', 'картки', 'карток'],

  mount(root, { pack, level, log, complete }) {
    const picked = shuffle(level.cards.slice()).slice(0, level.pairs);
    const deck = shuffle(picked.flatMap((c) => [{ key: c.key, face: c.a }, { key: c.key, face: c.b }]))
      .map((c, id) => ({ ...c, id, open: false, matched: false, el: null }));
    const showMs = level.showMs || Number(pack.showMs) || 1500;

    let first = null;
    let busy = false;
    let moves = 0;
    let misses = 0;
    let hints = 0;
    let dead = false;
    const timers = [];
    const later = (fn, ms) => timers.push(setTimeout(() => { if (!dead) fn(); }, ms));

    function tap(card) {
      if (busy || card.open || card.matched) return;
      card.open = true;
      card.el.classList.add('open');
      fx.sfx('flip');
      if (!first) {
        first = card;
        return;
      }
      const a = first;
      first = null;
      moves++;
      if (a.key === card.key) {
        a.matched = true;
        card.matched = true;
        later(() => {
          a.el.classList.add('matched');
          card.el.classList.add('matched');
          fx.sfx('ok');
          fx.vibrate(25);
          if (deck.every((c) => c.matched)) {
            busy = true;
            later(() => {
              fx.sfx('win');
              complete({ pairs: level.pairs, moves, misses, hints }, `Усі пари знайдено. Ходів: ${moves}`);
            }, 400);
          }
        }, 380);
        return;
      }
      busy = true;
      misses++;
      later(() => {
        a.open = false;
        card.open = false;
        a.el.classList.remove('open');
        card.el.classList.remove('open');
        busy = false;
      }, showMs);
    }

    function hint() {
      if (busy) return;
      busy = true;
      hints++;
      log('hint_used', { kind: 'peek' });
      fx.sfx('tap');
      deck.forEach((c) => { if (!c.matched) c.el.classList.add('open'); });
      later(() => {
        deck.forEach((c) => { if (!c.matched && !c.open) c.el.classList.remove('open'); });
        busy = false;
      }, 2600);
    }

    const grid = h('div', { class: 'mem' }, deck.map((card) => {
      card.el = h('button', { class: 'card', 'data-key': card.key, 'aria-label': 'Картка', onclick: () => tap(card) },
        h('span', { class: 'card-in' },
          h('span', { class: 'face back' }, '?'),
          h('span', { class: `face front${faceKind(card.face)}` }, picture(card.face, 'pic'))));
      return card.el;
    }));

    function layout() {
      const cols = level.cols;
      const rows = Math.ceil(deck.length / cols);
      const gap = cols >= 4 ? 8 : 12;
      const W = Math.min(window.innerWidth || 360, 560) - 24;
      const H = (window.innerHeight || 700) - 72 - 44 - 104 - 16;
      const cell = Math.max(48, Math.floor(Math.min((W - gap * (cols - 1)) / cols, (H - gap * (rows - 1)) / rows, 170)));
      root.style.setProperty('--cols', cols);
      root.style.setProperty('--cell', `${cell}px`);
      root.style.setProperty('--gap', `${gap}px`);
    }

    const onResize = () => layout();
    window.addEventListener('resize', onResize);
    layout();

    root.replaceChildren(
      h('div', { class: 'mem-wrap' }, h('div', { class: 'ana-tip' }, 'Знайдіть однакові картки'), grid),
      h('div', { class: 'actions' }, actionBtn('hint', 'Підказка', hint, 'hint')),
    );

    return {
      destroy() {
        dead = true;
        timers.forEach(clearTimeout);
        window.removeEventListener('resize', onResize);
      },
    };
  },
};
