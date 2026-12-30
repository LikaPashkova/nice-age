import cfg from '../config.js';
import { h, icon } from './core/ui.js';
import * as db from './core/db.js';
import { initLog, log, logEvent } from './core/log.js';
import { loadContent } from './core/content.js';
import { loadDict } from './core/dict.js';
import { initSync, push, restore, scheduleSync, syncState, pendingCount } from './core/sync.js';
import * as fx from './core/platform.js';
import { levelKey, bonusBalance } from './core/progress.js';
import { engines } from './engines/index.js';
import { screenAdmin } from './screens/admin.js';

const app = document.getElementById('app');
const PRAISE = ['Молодець!', 'Чудово!', 'Так тримати!', 'Розумниця!'];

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
    h('div', { class: 'title' }, title),
    snd);
}

const actById = (id) => content.activities.find((a) => a.id === id);
const packById = (a, id) => a.packs.find((p) => p.id === id);
const doneTimes = (a, p, l) => (log.progress.levels[levelKey(a.id, p.id, l.id)] || {}).done || 0;
const doneCount = (a, p) => p.levels.filter((l) => doneTimes(a, p, l) > 0).length;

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

function screenHome() {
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
  }, `версія ${cfg.appVersion}${content.version ? ` · ${content.version}` : ''}`);

  return [
    bar({ title: content.title, back: false, home: false }),
    h('main', { class: 'screen home' },
      h('p', { class: 'lead' }, 'Що робимо сьогодні?'),
      starsPill(),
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

function firstOpenLevel(a) {
  for (const p of a.packs) {
    const index = p.levels.findIndex((l) => doneTimes(a, p, l) === 0);
    if (index >= 0) return { pack: p, index };
  }
  return null;
}

function nextLevel(a, p, index) {
  if (index + 1 < p.levels.length) return { pack: p, index: index + 1 };
  const at = a.packs.indexOf(p);
  return at >= 0 && at + 1 < a.packs.length ? { pack: a.packs[at + 1], index: 0 } : null;
}

function screenLevels(r) {
  const a = actById(r.activity);
  const many = a.packs.length > 1;
  const open = firstOpenLevel(a);
  const started = a.packs.some((p) => doneCount(a, p) > 0);
  const target = open || { pack: a.packs[0], index: 0 };
  const play = (p, index) => go({ name: 'game', activity: a.id, pack: p.id, index });

  const label = !open ? 'Грати ще раз' : started ? 'Продовжити' : 'Почати';
  const where = open && started ? `${many ? `${target.pack.title} · ` : ''}рівень ${target.index + 1}` : '';

  return [
    bar({ title: a.title }),
    h('main', { class: 'screen' },
      h('button', { class: 'btn primary sticky', 'data-nav': 'continue', onclick: () => play(target.pack, target.index) },
        h('span', { class: 'two' }, h('span', null, label), where ? h('small', null, where) : null),
        icon('next')),
      a.packs.map((p) => h('section', { class: 'group', 'data-group': p.id },
        many
          ? h('div', { class: 'group-head' },
            p.icon ? h('span', { class: 'group-ico' }, p.icon) : null,
            h('span', { class: 'group-title' }, p.title),
            h('span', { class: 'group-sub' }, [p.about, `${doneCount(a, p)} з ${p.levels.length}`].filter(Boolean).join(' · ')))
          : h('p', { class: 'lead small' }, 'Або оберіть рівень'),
        h('div', { class: 'levels' }, p.levels.map((l, i) => {
          const done = doneTimes(a, p, l) > 0;
          const isNext = !!open && open.pack === p && open.index === i;
          return h('button', {
            class: `lvl${done ? ' done' : ''}${isNext ? ' next' : ''}`,
            'data-pack': p.id,
            'data-level': i,
            'aria-label': `${many ? `${p.title}, ` : ''}рівень ${i + 1}${done ? ', пройдено' : ''}`,
            onclick: () => play(p, i),
          }, String(i + 1), done ? icon('check', 'lvl-check') : null);
        })))),
    ),
  ];
}

function screenGame(r) {
  const a = actById(r.activity);
  const p = packById(a, r.pack);
  const level = p.levels[r.index];
  if (!level) throw new Error('level not found');

  const ids = { activity: a.id, pack: p.id, level: level.id };
  const saved = log.progress.levels[levelKey(a.id, p.id, level.id)];
  const snapshot = saved ? { found: saved.found.slice(), hint: JSON.parse(JSON.stringify(saved.hint)) } : null;
  const startedAt = Date.now();
  let finished = false;

  const root = h('main', { class: 'game' });
  logEvent('level_start', { ...ids, index: r.index, resumed: !!(snapshot && snapshot.found.length) });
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
      logEvent('level_complete', { ...ids, index: r.index, duration_ms: Date.now() - startedAt, ...stats });
      push();
      setTimeout(() => { if (top() === r) finishDialog(r, a, p, message, stats); }, 800);
    },
  });

  cleanup = () => {
    fx.keepAwake(false);
    if (inst && inst.destroy) inst.destroy();
    if (!finished) logEvent('level_exit', { ...ids, index: r.index, duration_ms: Date.now() - startedAt });
  };

  return [bar({ title: a.packs.length > 1 ? `${p.title} ${r.index + 1}` : `Рівень ${r.index + 1}` }), root];
}

function finishDialog(r, a, p, message, stats = {}) {
  const ico = content.bonus.icon;
  const next = nextLevel(a, p, r.index);
  const groupDone = r.index + 1 === p.levels.length && next && next.pack !== p;
  const title = !next ? 'Усе пройдено!' : PRAISE[Math.floor(Math.random() * PRAISE.length)];
  app.append(h('div', { class: 'overlay' },
    h('div', { class: 'dialog', role: 'dialog', 'aria-label': title },
      icon('star', 'bigstar'),
      h('h2', null, title),
      message ? h('p', null, message) : null,
      stats.bonus > 0 ? h('p', { class: 'bonus-won' }, `${ico} +${stats.bonus} за бонусні слова`) : null,
      groupDone ? h('p', { class: 'muted' }, `Далі — «${next.pack.title}»`) : null,
      next ? h('button', { class: 'btn primary', 'data-nav': 'next', onclick: () => replace({ ...r, pack: next.pack.id, index: next.index }) }, h('span', null, 'Далі'), icon('next')) : null,
      h('button', { class: 'btn', 'data-nav': 'levels', onclick: goBack }, icon('list'), h('span', null, 'До списку рівнів')))));
}

const SCREENS = {
  home: screenHome,
  mode: screenMode,
  levels: screenLevels,
  game: screenGame,
  admin: () => screenAdmin({
    bar, cfg, log, logEvent, syncState, pendingCount, push, restore, fx, db,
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
}

let errorCount = 0;
function reportError(msg, extra = {}) {
  if (errorCount++ >= 20 || !log.deviceId) return;
  logEvent('error', { message: String(msg).slice(0, 300), ...extra });
}

const applySettings = () => fx.setSound(log.progress.settings.sound !== false);

async function boot() {
  await initLog();
  applySettings();
  document.addEventListener('visibilitychange', onVisibility);
  await initSync();

  window.addEventListener('error', (ev) => reportError(ev.message, { src: String(ev.filename || '').split('/').pop(), line: ev.lineno }));
  window.addEventListener('unhandledrejection', (ev) => reportError((ev.reason && ev.reason.message) || ev.reason));

  if (syncState.enabled && !log.events.length && !syncState.restored) {
    const job = restore().catch((err) => { syncState.lastError = String(err.message || err); return 0; });
    const added = await Promise.race([job, new Promise((r) => setTimeout(() => r(-1), 5000))]);
    if (added === -1) {
      job.then((n) => {
        if (n <= 0) return;
        applySettings();
        if (top().name !== 'game') render();
      });
    }
    applySettings();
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

  try {
    history.replaceState({ d: 0 }, '');
    history.pushState({ d: 1 }, '');
  } catch {
    historyOk = false;
  }
  window.addEventListener('popstate', onPop);

  render();
  scheduleSync(1500);
  fx.persistStorage();
  registerServiceWorker();
}

boot().catch((err) => {
  console.error(err);
  screenNoContent();
});
