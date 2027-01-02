import { h, icon } from '../core/ui.js';
import * as fx from '../core/platform.js';
import { shuffle } from './rules.js';

const label = (card) => [card.pic, card.mean].filter(Boolean).join(' ');
const reads = (card) => (/^не /.test(card.read) ? [h('b', null, card.read)] : ['читається: ', h('b', null, card.read)]);

function showSize(text) {
  const n = Array.from(text).length;
  if (n <= 2) return 92;
  const room = Math.min(window.innerWidth || 360, 560) - 70;
  return Math.max(34, Math.min(76, Math.floor(room / (n * 0.66))));
}

function fitShow(el) {
  requestAnimationFrame(() => {
    const box = el.parentElement;
    if (!el.isConnected || !box) return;
    const room = box.clientWidth - 2 * (parseFloat(getComputedStyle(box).paddingLeft) || 0);
    let size = parseFloat(el.style.fontSize) || 0;
    while (size > 24 && el.scrollWidth > room) {
      size -= 2;
      el.style.fontSize = `${size}px`;
    }
  });
  return el;
}

function face(item) {
  const c = item.card;
  if (item.step === 'back') {
    return {
      show: c.pic || c.mean,
      plain: !c.pic,
      sub: c.pic ? h('b', null, c.mean) : null,
      ask: 'Як це італійською?',
      answer: c.show,
      wrong: item.others.map((o) => o.show),
      sayFirst: false,
      after: reads(c),
      note: `«${c.mean}» — це ${c.show}.`,
    };
  }
  if (item.step === 'sound') {
    return {
      show: c.show,
      sub: null,
      ask: c.kind === 'letter' ? 'Як читається ця буква?' : 'Як це читається?',
      answer: c.read,
      wrong: c.wrong,
      sayFirst: true,
      after: c.eg || null,
      note: c.note || `${c.show} читається як «${c.read}».`,
    };
  }
  return {
    show: c.show,
    sub: item.step === 'hint' ? reads(c) : null,
    ask: 'Що це означає?',
    answer: label(c),
    wrong: item.others.map(label),
    sayFirst: true,
    after: reads(c),
    note: `${c.show} — це ${c.mean}.`,
  };
}

export const quiz = {
  mount(root, { pack, level, log, complete }) {
    const lang = level.lang || pack.lang || 'it-IT';
    const voice = fx.hasVoice(lang);
    const items = level.items;
    const total = items.filter((it) => !it.intro).length;
    const tag = { day: level.day, lesson: level.n };
    let at = 0;
    let asked = 0;
    let missed = 0;
    let dead = false;
    const timers = [];
    const later = (fn, ms) => timers.push(setTimeout(() => { if (!dead) fn(); }, ms));

    const say = (card) => {
      if (!voice) return;
      const word = card.say || card.show.toLowerCase();
      if (card.sound) fx.speakThen(card.sound, word, lang);
      else fx.speak(word, lang);
    };
    const dots = () => h('div', { class: 'quiz-dots' }, Array.from({ length: total }, (_, i) => h('span', { class: i < asked ? 'dot done' : i === asked ? 'dot now' : 'dot' })));
    const listen = (card) => (voice ? h('button', { class: 'btn quiz-say', 'data-act': 'say', onclick: () => say(card) }, icon('soundOn'), h('span', null, 'Послухати')) : null);
    const nextBtn = (text) => h('button', { class: 'btn primary quiz-next', 'data-act': 'next', onclick: next }, h('span', null, text), icon('next'));

    function drawIntro(item) {
      const c = item.card;
      log('card_new', { card: c.id, ...tag });
      root.replaceChildren(h('div', { class: 'quiz', 'data-card': c.id, 'data-step': 'intro' },
        dots(),
        h('div', { class: 'quiz-new' }, 'Нове'),
        h('div', { class: 'quiz-card' },
          fitShow(h('div', { class: 'quiz-show', style: { fontSize: `${showSize(c.show)}px` } }, c.show)),
          h('div', { class: 'quiz-read' }, reads(c)),
          listen(c)),
        c.kind === 'word' ? h('div', { class: 'quiz-note mean' }, label(c)) : [c.eg, c.note].filter(Boolean).map((line) => h('div', { class: 'quiz-note' }, line)),
        h('div', { class: 'quiz-foot' }, nextBtn('Зрозуміло'))));
      later(() => say(c), 350);
    }

    function drawAsk(item) {
      const c = item.card;
      const f = face(item);
      let solved = false;
      let taps = 0;
      const foot = h('div', { class: 'quiz-foot' });
      const sub = h('div', { class: 'quiz-read' }, f.sub);
      const list = h('div', { class: 'quiz-options' });

      function choose(text, btn) {
        if (solved || btn.disabled) return;
        const ok = text === f.answer;
        const first = taps++ === 0;
        log('quiz_answer', { card: c.id, step: item.step, mode: item.mode, show: c.show, picked: text, ok, first, ...tag });
        if (!ok) {
          if (first) missed++;
          btn.disabled = true;
          btn.classList.add('miss');
          fx.sfx('bad');
          return;
        }
        solved = true;
        fx.sfx('ok');
        fx.vibrate(25);
        btn.classList.add('hit');
        list.querySelectorAll('.quiz-opt').forEach((b) => { if (b !== btn) b.remove(); });
        if (f.after) sub.replaceChildren(...[].concat(f.after));
        if (!f.sayFirst) later(() => say(c), 250);
        asked++;
        foot.replaceChildren(
          h('div', { class: 'quiz-note' }, `Так! ${f.note}`),
          nextBtn(asked === total ? 'Готово' : 'Далі'));
      }

      shuffle([f.answer, ...f.wrong]).forEach((text) => {
        const btn = h('button', { class: 'btn quiz-opt', 'data-opt': text === f.answer ? 'right' : 'wrong', onclick: () => choose(text, btn) }, text);
        list.append(btn);
      });

      root.replaceChildren(h('div', { class: 'quiz', 'data-card': c.id, 'data-step': item.step },
        dots(),
        h('div', { class: 'quiz-card' },
          f.plain ? h('div', { class: 'quiz-show plain' }, f.show) : fitShow(h('div', { class: 'quiz-show', style: { fontSize: `${showSize(f.show)}px` } }, f.show)),
          sub,
          f.sayFirst ? listen(c) : null),
        h('div', { class: 'quiz-ask' }, f.ask),
        list,
        foot));
      if (f.sayFirst) later(() => say(c), 350);
    }

    function draw() {
      const item = items[at];
      if (item.intro) drawIntro(item);
      else drawAsk(item);
    }

    function next() {
      at++;
      if (at < items.length) {
        draw();
        return;
      }
      fx.sfx('win');
      complete({ items: total, mistakes: missed, fresh: level.fresh || 0, ...tag }, missed ? `Помилок: ${missed}` : 'Усі відповіді з першої спроби!');
    }

    draw();

    return {
      destroy() {
        dead = true;
        timers.forEach(clearTimeout);
        fx.hush();
      },
    };
  },
};
