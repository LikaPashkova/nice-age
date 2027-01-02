import { h, toast } from '../core/ui.js';
import { foldCourse, courseSummary } from '../core/course.js';

const fmtTime = (ts) => {
  if (!ts) return '—';
  const d = new Date(ts);
  const p = (n) => String(n).padStart(2, '0');
  return `${p(d.getDate())}.${p(d.getMonth() + 1)} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
};

function describe(e) {
  const p = e.payload || {};
  const where = [p.activity, p.pack, p.level].filter(Boolean).join(' / ');
  const sec = p.duration_ms != null ? `${Math.round(p.duration_ms / 1000)} с` : '';
  switch (e.type) {
    case 'app_open': return `${p.resumed ? `повернення через ${p.away_min} хв` : 'запуск'} (${p.standalone ? 'застосунок' : 'браузер'}, ${p.online ? 'онлайн' : 'офлайн'})`;
    case 'app_hidden': return 'згорнуто';
    case 'level_start': return `старт: ${where}${p.resumed ? ' (продовження)' : ''}`;
    case 'level_complete': return `пройдено: ${where} · ${sec} · підказок ${p.hints ?? 0}`
      + (p.wrong != null ? ` · помилок ${p.wrong}` : '')
      + (p.moves != null ? ` · ходів ${p.moves}, промахів ${p.misses}` : '');
    case 'level_exit': return `вихід без завершення: ${where} · ${sec}`;
    case 'word_found': return `слово: ${p.word}`;
    case 'attempt_wrong': return `не те: ${p.entered} (загадано ${p.target})`;
    case 'hint_used': return `підказка: ${p.kind === 'picture' ? 'малюнок' : p.kind === 'letter' ? 'буква' : 'показ карток'}${p.word ? ` · ${p.word}` : ''}`;
    case 'setting_change': return `налаштування: ${p.key} = ${p.value}`;
    case 'bonus_earned': return `бонус +${p.amount}${p.word ? `: слово ${p.word}` : ''}`;
    case 'bonus_spent': return `бонус −${p.amount}`;
    case 'shop_list_sent': return `покупки: список «${p.title || ''}», товарів ${(p.items || []).length}`;
    case 'shop_item_added': return `покупки: додано ${(p.item && p.item.name) || ''}`;
    case 'shop_item_removed': return 'покупки: прибрано товар';
    case 'shop_item_toggled': return `покупки: ${p.on ? 'куплено' : 'знято позначку'}`;
    case 'shop_list_closed': return 'покупки: список закрито';
    case 'card_new': return `нова картка: ${p.card}`;
    case 'quiz_answer': return `відповідь: ${p.show} → ${p.picked} ${p.ok ? '✓' : '✗'}`;
    case 'course_check': return `перевірка темпу: урок ${p.lesson}, вірно ${p.right} із ${p.total}, нових ${p.from} → ${p.to}`;
    case 'progress_reset': return 'прогрес почато заново';
    case 'error': return `ПОМИЛКА: ${p.message}`;
    default: return `${e.type} ${JSON.stringify(p).slice(0, 80)}`;
  }
}

export function screenAdmin(api) {
  const { bar, cfg, log, syncState, pendingCount, push, pull, leave, access, fx, db } = api;
  const PROFILE = { mama: 'мама', family: 'родина', test: 'тест' };
  const profileText = access.key ? PROFILE[access.label] || 'підключено' : 'не підключено';
  const content = api.content();
  const t = log.progress.totals;

  const kv = (rows) => h('table', { class: 'kv' }, rows.map(([k, v]) => h('tr', null, h('th', null, k), h('td', null, String(v)))));

  const syncBox = h('div');
  const drawSync = () => syncBox.replaceChildren(kv([
    ['Синхронізація', syncState.enabled ? 'увімкнено' : 'вимкнено'],
    ['Очікують відправки', pendingCount()],
    ['Останній успіх', fmtTime(syncState.lastOk)],
    ['Остання помилка', syncState.lastError || '—'],
  ]));
  drawSync();

  const days = Object.entries(log.progress.days).sort((a, b) => (a[0] < b[0] ? 1 : -1)).slice(0, 14);
  const grid = (head, rows) => h('table', { class: 'grid' },
    h('tr', null, head.map((x) => h('th', null, x))),
    rows.map((row) => h('tr', null, row.map((x) => h('td', null, String(x))))));
  const share = (right, total) => (total ? `${Math.round((100 * right) / total)} %` : '—');
  const own = log.events.filter((e) => !e.local);
  const courses = content.activities.flatMap((a) => a.packs.filter((p) => p.cards).map((p) => {
    const sum = courseSummary(p, foldCourse(p, own, a.id));
    return h('div', { class: 'course-sum', 'data-course-sum': a.id },
      h('h3', null, a.title),
      kv([
        ['Уроків пройдено', sum.lessons],
        ['Днів із заняттями', sum.days],
        ['Карток вивчено', `${sum.known} із ${sum.cards}`],
        ['Карток у роботі', sum.learning],
        ['Вірно з першої спроби, останні 10 уроків', share(sum.right, sum.total)],
        ['Нових карток за урок', sum.pace],
      ]),
      sum.checks.length ? [h('h3', null, 'Перевірки темпу'), grid(['Урок', 'Вірно', 'Нових за урок'], sum.checks.map((c) => [c.lesson, share(c.right, c.total), c.from === c.to ? 'без змін' : `${c.from} → ${c.to}`]))] : null,
      sum.hard.length ? [h('h3', null, 'Найважчі картки'), grid(['Картка', 'Питань', 'Вірно одразу'], sum.hard.map((c) => [c.show, c.seen, c.right]))] : null);
  }));
  const recent = log.events.slice(-150).reverse();

  let resetArmed = false;
  const resetBtn = h('button', {
    class: 'btn small danger',
    onclick: () => {
      if (!resetArmed) {
        resetArmed = true;
        resetBtn.textContent = 'Натисніть ще раз, щоб підтвердити';
        setTimeout(() => { resetArmed = false; resetBtn.textContent = 'Почати прогрес заново'; }, 4000);
        return;
      }
      api.logEvent('progress_reset', {});
      toast('Прогрес почато заново');
      api.rerender();
    },
  }, 'Почати прогрес заново');

  let leaveArmed = false;
  const leaveBtn = access.key ? h('button', {
    class: 'btn small danger',
    'data-act': 'leave',
    onclick: async () => {
      if (!leaveArmed) {
        leaveArmed = true;
        leaveBtn.textContent = 'Натисніть ще раз';
        setTimeout(() => { leaveArmed = false; leaveBtn.textContent = 'Відключити профіль'; }, 4000);
        return;
      }
      await leave();
      toast('Профіль відключено');
      api.rerender();
    },
  }, 'Відключити профіль') : null;

  async function exportJson() {
    const data = JSON.stringify({ exported_at: new Date().toISOString(), profile: profileText, device_id: log.deviceId, events: log.events }, null, 2);
    const name = `nice-age-${new Date().toISOString().slice(0, 10)}.json`;
    try {
      const file = new File([data], name, { type: 'application/json' });
      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        await navigator.share({ files: [file], title: name });
        return;
      }
    } catch {  }
    const url = URL.createObjectURL(new Blob([data], { type: 'application/json' }));
    const a = h('a', { href: url, download: name });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  }

  return [
    bar({ title: 'Для доньки' }),
    h('main', { class: 'screen admin' },
      h('h3', null, 'Стан'),
      kv([
        ['Версія застосунку', cfg.appVersion],
        ['Версія контенту', content.version || '—'],
        ['Контент отримано', fmtTime(content.fetchedAt)],
        ['Профіль', profileText],
        ['Пристрій', log.deviceId.slice(0, 8)],
        ['Встановлено як застосунок', fx.isStandalone() ? 'так' : 'ні (відкрито в браузері)'],
        ['Локальне сховище', db.isPersistent() ? 'IndexedDB' : 'лише пам\'ять (!)'],
        ['Голос для озвучки', fx.hasVoice(cfg.ttsLang) ? `є (${cfg.ttsLang})` : `немає (${cfg.ttsLang})`],
        ['Усього подій', log.events.length],
      ]),

      h('h3', null, 'Синхронізація'),
      syncBox,
      h('div', { class: 'row-btns' },
        h('button', { class: 'btn small', onclick: async () => { await push(); toast(syncState.lastError ? 'Помилка синхронізації' : 'Готово'); api.rerender(); } }, 'Відправити зараз'),
        h('button', {
          class: 'btn small',
          onclick: async () => {
            const n = await pull();
            toast(syncState.lastError ? 'Не вдалося отримати' : `Отримано з хмари: ${n}`);
            api.rerender();
          },
        }, 'Отримати з хмари'),
        leaveBtn),

      h('h3', null, 'Підсумок'),
      kv([
        ['Запусків', t.sessions],
        ['Рівнів пройдено', t.levels],
        ['Слів знайдено', t.words],
        ['Підказок', t.hints],
        ['Невдалих спроб', t.wrong],
        [`${content.bonus.name}: зароблено`, log.progress.bonus.earned],
        [`${content.bonus.name}: витрачено`, log.progress.bonus.spent],
        [`${content.bonus.name}: баланс`, log.progress.bonus.earned - log.progress.bonus.spent],
      ]),

      courses,

      h('h3', null, 'По днях'),
      h('table', { class: 'grid' },
        h('tr', null, ['День', 'Рівнів', 'Слів', 'Підказок', 'Бонусів'].map((x) => h('th', null, x))),
        days.map(([d, v]) => h('tr', null, [d, v.levels, v.words, v.hints, v.bonus].map((x) => h('td', null, String(x)))))),

      h('h3', null, `Останні події (${recent.length})`),
      h('div', { class: 'events' }, recent.map((e) => h('div', { class: `ev${e.type === 'error' ? ' err' : ''}` },
        h('span', { class: 'ev-t' }, fmtTime(e.ts)),
        h('span', { class: 'ev-d' }, describe(e)),
        h('span', { class: 'ev-s' }, e.synced ? '' : '•')))),

      h('div', { class: 'row-btns' },
        h('button', { class: 'btn small', onclick: exportJson }, 'Експорт JSON'),
        resetBtn)),
  ];
}
