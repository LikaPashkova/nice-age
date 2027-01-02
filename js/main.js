import cfg from '../config.js';
import { h, icon, toast } from './core/ui.js';
import * as db from './core/db.js';
import { initLog, log, logEvent } from './core/log.js';
import { loadContent } from './core/content.js';
import { loadDict } from './core/dict.js';
import { initSync, push, pull, join, claim, leave, scheduleSync, syncState, pendingCount, watch } from './core/sync.js';
import { access, initAccess, takeLinkKey, hasModes, editing, setEditing } from './core/access.js';
import * as fx from './core/platform.js';
import { levelKey, bonusBalance, localDay } from './core/progress.js';
import { TIER_COUNT, tiersOf, tierDone, pick, locate, after, firstOpen, leastPlayed, sizeLabel } from './core/tiers.js';
import { praise } from './core/praise.js';
import { foldCourse, buildLesson, paceCheck, courseView } from './core/course.js';
import { engines } from './engines/index.js';
import { screenAdmin } from './screens/admin.js';
import { screenShop, refreshShop, leaveShop, shopList, shopLabel } from './screens/shop.js';

const app = document.getElementById('app');

let content = null;
let cleanup = null;

const stack = [{ name: 'home' }];
const top = () => stack[stack.length - 1];
let historyOk = true;
let navAt = 0;
let navGen = 0;

function tooFast() {
  const now = Date.now();
  if (now - navAt < 350) return true;
  navAt = now;
  return false;
}

function pushHistory(d) {
  if (!historyOk) return;
  try { history.pushState({ d }, ''); } catch { historyOk = false; }
}

function go(route) {
  if (tooFast()) return;
  navGen++;
  stack.push(route);
  pushHistory(stack.length);
  render();
}

function replace(route) {
  navGen++;
  stack[stack.length - 1] = route;
  render();
}

function unwind(count) {
  if (stack.length < 2 || tooFast()) return;
  const target = Math.max(1, stack.length - count);
  const gen = ++navGen;
  const manual = () => {
    if (stack.length > target) {
      stack.length = target;
      render();
    }
  };
  if (!historyOk) return manual();
  try {
    history.go(target - stack.length);
  } catch {
    historyOk = false;
    return manual();
  }
  setTimeout(() => {
    if (gen === navGen && stack.length > target) {
      historyOk = false;
      manual();
    }
  }, 700);
}

const goBack = () => unwind(1);
const goHome = () => unwind(stack.length - 1);

function onPop(ev) {
  navGen++;
  const d = (ev.state && ev.state.d) || 0;
  if (d < 1) {
    pushHistory(1);
    if (stack.length > 1) {
      stack.length = 1;
      render();
    }
    return;
  }
  if (d < stack.length) {
    stack.length = d;
    render();
  }
}

function fitTitle(el) {
  requestAnimationFrame(() => {
    let size = parseFloat(getComputedStyle(el).fontSize) || 20;
    while (size > 16 && el.scrollWidth > el.clientWidth) {
      size -= 1;
      el.style.fontSize = `${size}px`;
    }
  });
  return el;
}

function bar({ title, back = true, home = true }) {
  const snd = h('button', {
    class: 'ibtn',
    'aria-label': 'Звук',
    onclick: () => {
      const on = !fx.isSoundOn();
      fx.setSound(on);
      logEvent('setting_change', { key: 'sound', value: on });
      snd.replaceChildren(icon(on ? 'soundOn' : 'soundOff'));
      snd.classList.toggle('off', !on);
      if (on) fx.sfx('ok');
    },
  }, icon(fx.isSoundOn() ? 'soundOn' : 'soundOff'));
  snd.classList.toggle('off', !fx.isSoundOn());

  return h('header', { class: `bar${!back && !home ? ' solo' : ''}` },
    !back && !home ? h('span', { class: 'ibtn ghost' }) : null,
    back ? h('button', { class: 'ibtn wide', 'data-nav': 'back', onclick: goBack }, icon('back'), h('span', null, 'Назад')) : null,
    home ? h('button', { class: 'ibtn', 'data-nav': 'home', 'aria-label': 'На головну', onclick: goHome }, icon('home')) : null,
    fitTitle(h('div', { class: 'title' }, title)),
    snd);
}

const actById = (id) => content.activities.find((a) => a.id === id);
const packById = (a, id) => a.packs.find((p) => p.id === id);
const doneTimes = (a, p, l) => (log.progress.levels[levelKey(a.id, p.id, l.id)] || {}).done || 0;
const doneOf = (a) => (it) => doneTimes(a, it.pack, it.level);

function tile({ ico, title, sub, cls = '', done = false, onTap, attrs = {} }) {
  return h('button', { class: `tile ${cls}`.trim(), onclick: onTap, ...attrs },
    ico ? h('span', { class: 'emo' }, ico) : null,
    h('span', { class: 'tile-text' }, h('span', { class: 'tile-title' }, title),
      [].concat(sub || []).filter(Boolean).map((line) => h('span', { class: 'sub' }, line))),
    done ? icon('check', 'done-mark') : null);
}

function starsPill() {
  const n = bonusBalance(log.progress);
  return h('div', { class: 'stars', 'data-stars': n },
    h('span', { class: 'stars-ico' }, content.bonus.icon),
    h('span', { class: 'stars-n' }, String(n)),
    h('span', { class: 'lbl' }, content.bonus.name));
}

function modeSwitch() {
  if (!hasModes()) return null;
  const on = editing();
  const set = (edit) => () => {
    if (edit === editing()) return;
    setEditing(edit);
    fx.sfx('tap');
    render();
  };
  return h('div', { class: 'modes', 'data-modes': on ? 'edit' : 'view' },
    h('button', { class: `btn small${on ? '' : ' on'}`, 'data-mode-set': 'view', onclick: set(false) }, '👁 Дивлюсь'),
    h('button', { class: `btn small${on ? ' on edit' : ''}`, 'data-mode-set': 'edit', onclick: set(true) }, '✏️ Змінюю'));
}

function screenHome() {
  const list = shopList();
  const shop = !!list || editing() || !!access.key;
  const modes = hasModes();
  let taps = 0;
  let tapAt = 0;
  const foot = h('button', {
    class: 'foot',
    'data-nav': 'version',
    onclick: () => {
      const now = Date.now();
      taps = now - tapAt < 700 ? taps + 1 : 1;
      tapAt = now;
      if (taps >= 5) {
        taps = 0;
        navAt = 0;
        go({ name: 'admin' });
      }
    },
  }, `версія ${cfg.appVersion}${content.version ? ` · ${content.version}` : ''}${roleNote()}`);

  return [
    bar({ title: content.title, back: false, home: false }),
    h('main', { class: `screen home${shop ? ' with-shop' : ''}${modes ? ' with-modes' : ''}` },
      modes ? modeSwitch() : h('p', { class: 'lead' }, 'Що робимо сьогодні?'),
      starsPill(),
      shop ? tile({
        ico: '🛒',
        title: 'Покупки',
        sub: list ? shopLabel(list) : editing() ? 'Новий список' : 'Подивитись список',
        cls: 'shop-tile',
        onTap: () => go({ name: 'shop' }),
        attrs: { 'data-nav': 'shop' },
      }) : null,
      content.modes.map((m) => h('button', {
        class: `tile big mode-${m.id}`,
        'data-mode': m.id,
        onclick: () => go({ name: 'mode', mode: m.id }),
      }, h('span', { class: 'emo' }, m.icon || ''), h('span', { class: 'tile-title' }, m.title))),
      foot),
  ];
}

function screenMode(r) {
  const mode = content.modes.find((m) => m.id === r.mode);
  const acts = content.activities.filter((a) => a.mode === mode.id);
  return [
    bar({ title: mode.title, home: false }),
    h('main', { class: 'screen' }, acts.map((a) => tile({
      ico: a.icon,
      title: a.title,
      sub: a.about,
      cls: `mode-${mode.id}`,
      attrs: { 'data-activity': a.id },
      onTap: () => go({ name: 'levels', activity: a.id }),
    }))),
  ];
}

function confirmDialog({ title, text, yes, no, onYes }) {
  if (app.querySelector('.overlay')) return;
  const box = h('div', { class: 'overlay' },
    h('div', { class: 'dialog', role: 'dialog', 'aria-label': title },
      h('h2', null, title),
      h('p', null, text),
      h('button', { class: 'btn primary', 'data-nav': 'yes', onclick: () => { box.remove(); onYes(); } }, yes),
      h('button', { class: 'btn', 'data-nav': 'no', onclick: () => box.remove() }, no)));
  app.append(box);
}

function screenCourse(a, p) {
  const v = courseView(p, foldCourse(p, log.events, a.id), localDay(Date.now()));
  return [
    bar({ title: a.title }),
    h('main', { class: 'screen' },
      h('button', {
        class: 'btn primary start',
        'data-nav': 'start',
        onclick: () => go({ name: 'game', activity: a.id, pack: p.id, index: 0 }),
      }, icon('play'), h('span', null, 'Почати')),
      h('div', { class: 'course' },
        h('div', { class: 'course-n', 'data-course': 'lesson' }, `Урок ${v.n}`),
        h('div', { class: 'course-row' }, '✅ Вже знаєш: ', h('b', { 'data-course': 'known' }, String(v.known))),
        h('div', { class: 'course-row' }, '📖 Вчимо зараз: ', h('b', { 'data-course': 'learning' }, String(v.learning))),
        v.rest ? h('div', { class: 'course-rest', 'data-course': 'rest' }, 'Нові слова будуть завтра') : null)),
  ];
}

function lessonOf(a, p) {
  const day = localDay(Date.now());
  const plan = buildLesson(p, foldCourse(p, log.events, a.id), day);
  if (!plan.items.length) throw new Error('empty lesson');
  return { id: `u${plan.n}`, n: plan.n, day, lang: p.lang, fresh: plan.fresh, items: plan.items };
}

function screenLevels(r) {
  const a = actById(r.activity);
  const course = a.packs.find((p) => p.cards);
  if (course) return screenCourse(a, course);
  const tiers = tiersOf(a);
  const done = doneOf(a);
  const play = (it) => go({ name: 'game', activity: a.id, pack: it.pack.id, index: it.index });
  const again = (title, it) => confirmDialog({ title, text: 'Пройти їх ще раз?', yes: 'Так, ще раз', no: 'Ні', onYes: () => play(it) });
  const open = firstOpen(tiers, done);

  return [
    bar({ title: a.title }),
    h('main', { class: 'screen' },
      h('button', {
        class: 'btn primary start',
        'data-nav': 'start',
        onclick: () => (open ? play(open.item) : again('Усі рівні пройдено', leastPlayed(tiers, done).item)),
      }, icon('play'), h('span', null, 'Почати')),
      h('p', { class: 'lead left' }, 'Рівень'),
      tiers.map((t) => {
        const all = tierDone(t, done);
        return h('button', {
          class: `tile tier tier-${t.id}${all ? ' all-done' : ''}`,
          'data-tier': t.id,
          onclick: () => (all ? again(t.all, pick(t, done)) : play(pick(t, done))),
        },
        h('span', { class: 'dots', 'aria-hidden': 'true' }, Array.from({ length: TIER_COUNT }, (_, i) => h('i', { class: i <= t.rank ? 'on' : null }))),
        h('span', { class: 'tile-text' },
          h('span', { class: 'tile-title' }, t.title),
          h('span', { class: 'sub' }, all ? 'усі пройдено' : sizeLabel(t, engines[a.engine]))),
        all ? icon('check', 'done-mark') : null);
      })),
  ];
}

function screenGame(r) {
  const a = actById(r.activity);
  const p = packById(a, r.pack);
  const level = p.cards ? lessonOf(a, p) : p.levels[r.index];
  if (!level) throw new Error('level not found');
  const index = p.cards ? level.n - 1 : r.index;

  const ids = { activity: a.id, pack: p.id, level: level.id };
  const saved = log.progress.levels[levelKey(a.id, p.id, level.id)];
  const snapshot = saved ? { found: saved.found.slice(), hint: JSON.parse(JSON.stringify(saved.hint)) } : null;
  const startedAt = Date.now();
  let finished = false;

  const root = h('main', { class: 'game' });
  logEvent('level_start', { ...ids, index, resumed: !!(snapshot && snapshot.found.length) });
  fx.keepAwake(true);

  const bonusFound = (log.progress.bonusWords[levelKey(a.id, p.id, level.id)] || []).slice();

  const inst = engines[a.engine].mount(root, {
    bonusFound,
    bonusIcon: content.bonus.icon,
    award: (amount, payload = {}) => {
      logEvent('bonus_earned', { ...ids, amount, ...payload });
      scheduleSync();
    },
    pack: p,
    level,
    saved: snapshot,
    log: (type, payload = {}) => logEvent(type, { ...ids, ...payload }),
    complete: (stats = {}, message = '') => {
      if (finished) return;
      finished = true;
      const durationMs = Date.now() - startedAt;
      const prev = lastResult(ids);
      logEvent('level_complete', { ...ids, index, duration_ms: durationMs, ...stats });
      if (p.cards) {
        const check = paceCheck(foldCourse(p, log.events, a.id));
        if (check) logEvent('course_check', { activity: a.id, pack: p.id, ...check });
      }
      push();
      setTimeout(() => { if (top() === r) finishDialog(r, a, p, message, stats, durationMs, prev); }, 800);
    },
  });

  cleanup = () => {
    fx.keepAwake(false);
    if (inst && inst.destroy) inst.destroy();
    if (!finished) logEvent('level_exit', { ...ids, index, duration_ms: Date.now() - startedAt });
  };

  const here = locate(tiersOf(a), { pack: p, index: r.index });
  return [bar({ title: p.cards ? `Урок ${level.n}` : here ? `${here.tier.title} ${here.at + 1}` : `Рівень ${r.index + 1}` }), root];
}

function lastResult(ids) {
  for (let i = log.events.length - 1; i >= 0; i--) {
    const e = log.events[i];
    const pl = e.payload || {};
    if (e.type === 'level_complete' && pl.activity === ids.activity && pl.pack === ids.pack && pl.level === ids.level) return pl;
  }
  return null;
}

function dayCounts() {
  const days = log.progress.days;
  const now = Date.now();
  const todayKey = localDay(now);
  const count = (k) => (days[k] || {}).levels || 0;
  return {
    today: count(todayKey),
    yesterday: count(localDay(now - 24 * 60 * 60 * 1000)),
    best: Math.max(0, ...Object.keys(days).filter((k) => k !== todayKey).map(count)),
  };
}

function finishDialog(r, a, p, message, stats = {}, durationMs = 0, prev = null) {
  const ico = content.bonus.icon;
  const tiers = tiersOf(a);
  const done = doneOf(a);
  const here = locate(tiers, { pack: p, index: r.index });
  const inTier = here ? after(here.tier, here.at, done) : null;
  const open = inTier ? null : firstOpen(tiers, done);
  const next = p.cards ? { pack: p, index: 0 } : inTier || (open && open.item);
  const words = praise({ stats, fallback: message, durationMs, prev, ...dayCounts() });
  const title = !next ? 'Усе пройдено!' : inTier || !here ? words.title : `${here.tier.all}!`;
  app.append(h('div', { class: 'overlay' },
    h('div', { class: 'dialog', role: 'dialog', 'aria-label': title },
      icon('star', 'bigstar'),
      h('h2', null, title),
      words.fact ? h('p', { class: 'fact' }, words.fact) : null,
      words.plain ? h('p', null, words.plain) : null,
      words.day ? h('p', { class: 'day' }, words.day) : null,
      stats.bonus > 0 ? h('p', { class: 'bonus-won' }, `${ico} +${stats.bonus} за бонусні слова`) : null,
      open ? h('p', { class: 'muted' }, `Далі — «${open.tier.title}»`) : null,
      next ? h('button', { class: 'btn primary', 'data-nav': 'next', onclick: () => replace({ ...r, pack: next.pack.id, index: next.index }) }, h('span', null, 'Далі'), icon('next')) : null,
      h('button', { class: 'btn', 'data-nav': 'main', onclick: goHome }, icon('home'), h('span', null, 'Головний екран')))));
}

const SCREENS = {
  home: screenHome,
  mode: screenMode,
  levels: screenLevels,
  game: screenGame,
  shop: () => {
    cleanup = leaveShop;
    return screenShop({ bar, content, goHome, modeSwitch });
  },
  admin: () => screenAdmin({
    bar, cfg, log, logEvent, syncState, pendingCount, push, pull, leave, access, fx, db,
    content: () => content,
    rerender: () => { applySettings(); render(); },
  }),
};

function render() {
  if (reloadWhenHome && top().name === 'home') {
    reloadWhenHome = false;
    location.reload();
    return;
  }
  if (cleanup) {
    try { cleanup(); } catch (err) { console.warn(err); }
    cleanup = null;
  }
  let nodes;
  try {
    nodes = SCREENS[top().name](top());
  } catch (err) {
    console.warn('render failed, going home', err);
    stack.length = 1;
    nodes = screenHome();
  }
  app.replaceChildren(...nodes.flat(Infinity).filter(Boolean));
  watch(top().name === 'shop' ? 5000 : top().name === 'home' ? 300000 : 0, afterPull);
}

function screenNoContent() {
  app.replaceChildren(h('main', { class: 'screen center' },
    h('p', { class: 'lead' }, 'Потрібен інтернет'),
    h('p', null, 'Для першого запуску потрібне підключення до мережі.'),
    h('button', { class: 'btn primary', onclick: () => location.reload() }, 'Спробувати ще раз')));
}

function registerServiceWorker() {
  if (!('serviceWorker' in navigator)) return;
  const local = ['localhost', '127.0.0.1'].includes(location.hostname);
  if (location.protocol !== 'https:' && !local) return;
  navigator.serviceWorker.register('sw.js').catch((err) => console.warn('service worker', err));
}

const envInfo = () => ({
  standalone: fx.isStandalone(),
  online: navigator.onLine,
  w: window.innerWidth,
  h: window.innerHeight,
  dpr: window.devicePixelRatio,
  lang: navigator.language,
  tz: Intl.DateTimeFormat().resolvedOptions().timeZone,
  ua: navigator.userAgent,
  persistent_db: db.isPersistent(),
});

const NEW_SESSION_MS = 5 * 60 * 1000;
const REFRESH_MS = 30 * 60 * 1000;
let hiddenAt = 0;
let reloadWhenHome = false;

function onVisibility() {
  if (document.visibilityState === 'hidden') {
    hiddenAt = Date.now();
    logEvent('app_hidden', { screen: top().name });
    return;
  }
  const away = hiddenAt ? Date.now() - hiddenAt : 0;
  hiddenAt = 0;
  if (!content || away < NEW_SESSION_MS) return;
  if (away >= REFRESH_MS && top().name === 'home') {
    location.reload();
    return;
  }
  if (away >= REFRESH_MS) reloadWhenHome = true;
  log.sessionId = fx.uuid();
  logEvent('app_open', { ...envInfo(), resumed: true, away_min: Math.round(away / 60000) });
  scheduleSync(1500);
  pull().then(afterPull);
}

function roleNote() {
  if (access.role === 'family') return editing() ? ' · змінюю' : ' · перегляд';
  return access.label === 'test' ? ' · тест' : '';
}

function afterPull(added) {
  if (!(added > 0)) return;
  applySettings();
  if (top().name === 'shop') refreshShop();
  else if (top().name !== 'game') render();
}

async function connect(key) {
  try {
    await join(key);
    applySettings();
    if (top().name !== 'game') render();
    toast('Профіль підключено');
  } catch (err) {
    const text = String((err && err.message) || err);
    toast(/unknown key|wrong device/.test(text) ? 'Це посилання тут не підходить' : 'Немає зв’язку. Відкрийте посилання ще раз');
  }
}

let errorCount = 0;
function reportError(msg, extra = {}) {
  if (errorCount++ >= 20 || !log.deviceId) return;
  logEvent('error', { message: String(msg).slice(0, 300), ...extra });
}

const applySettings = () => fx.setSound(log.progress.settings.sound !== false);

async function boot() {
  await initLog();
  const hadHistory = log.events.length > 0;
  await initAccess();
  const linkKey = takeLinkKey();
  applySettings();
  document.addEventListener('visibilitychange', onVisibility);
  await initSync();

  window.addEventListener('error', (ev) => reportError(ev.message, { src: String(ev.filename || '').split('/').pop(), line: ev.lineno }));
  window.addEventListener('unhandledrejection', (ev) => reportError((ev.reason && ev.reason.message) || ev.reason));

  let pulled = false;
  if (!linkKey && syncState.enabled && !log.events.length) {
    const job = pull();
    const added = await Promise.race([job, new Promise((r) => setTimeout(() => r(-1), 5000))]);
    if (added === -1) job.then(afterPull);
    applySettings();
    pulled = true;
  }

  try {
    content = await loadContent();
  } catch (err) {
    console.warn(err);
    screenNoContent();
    return;
  }
  log.contentVersion = content.version;
  for (const a of content.activities) for (const p of a.packs) if (p.dictUrl) loadDict(p.dictUrl);

  logEvent('app_open', envInfo());

  if (cfg.testHooks) {
    window.__openLevel = (activity, pack, index) => {
      navAt = 0;
      go({ name: 'game', activity, pack, index });
    };
  }

  try {
    history.replaceState({ d: 0 }, '');
    history.pushState({ d: 1 }, '');
  } catch {
    historyOk = false;
  }
  window.addEventListener('popstate', onPop);

  render();
  scheduleSync(1500);
  if (linkKey) connect(linkKey);
  else if (!access.key && hadHistory) claim().then((ok) => afterPull(ok ? 1 : 0));
  else if (!pulled) pull().then(afterPull);
  fx.persistStorage();
  setTimeout(() => {
    const langs = fx.voiceLangs();
    const seen = langs.join(',');
    if (!langs.length || fx.lsGet('nice-age.voices') === seen) return;
    logEvent('voices', { langs });
    fx.lsSet('nice-age.voices', seen);
    scheduleSync(1500);
  }, 4000);
  registerServiceWorker();
}

boot().catch((err) => {
  console.error(err);
  screenNoContent();
});
