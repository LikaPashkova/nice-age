import { h, icon, plural, toast } from '../core/ui.js';
import * as fx from '../core/platform.js';
import { log, logEvent } from '../core/log.js';
import { editing } from '../core/access.js';
import { scheduleSync, checkNow } from '../core/sync.js';
import { foldShop, doneCount, suggest, productFor } from '../core/shop.js';

const DRAFT = 'nice-age.shop-draft';
const ITEM_FORMS = ['товар', 'товари', 'товарів'];
const SURE_MS = 4000;

export const shopList = () => foldShop(log.events, { local: !editing() });
export const shopLabel = (list) => `${list.title ? `${list.title} · ` : ''}${list.items.length} ${plural(list.items.length, ITEM_FORMS)}`;

let live = null;
export function refreshShop() {
  if (live) live();
}
export function leaveShop() {
  live = null;
}

function loadDraft() {
  try {
    const d = JSON.parse(fx.lsGet(DRAFT) || 'null');
    if (d && Array.isArray(d.items)) return { store: String(d.store || ''), items: d.items };
  } catch {  }
  return { store: '', items: [] };
}
const saveDraft = (d) => fx.lsSet(DRAFT, JSON.stringify(d));

function clock(iso) {
  const d = new Date(iso);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

function send(type, payload) {
  logEvent(type, payload);
  scheduleSync(300);
}

const head = (list) => h('div', { class: 'shop-head' },
  h('span', { class: 'shop-store' }, list.title || 'Покупки'),
  h('span', { class: 'shop-count', 'data-shop': 'count' }, `куплено ${doneCount(list)} із ${list.items.length}`));

function viewer(box, goHome) {
  const fetchBtn = () => h('button', {
    class: 'btn',
    'data-shop': 'fetch',
    onclick: async () => {
      fx.sfx('tap');
      const before = JSON.stringify(shopList());
      const ok = await checkNow();
      draw();
      toast(!ok ? 'Немає зв’язку' : JSON.stringify(shopList()) === before ? 'Нового немає' : 'Список отримано');
    },
  }, 'Отримати список');

  function draw() {
    const list = shopList();
    if (!list) {
      box.replaceChildren(
        h('div', { class: 'shop-empty', 'data-shop': 'empty' }, h('div', { class: 'shop-empty-pic' }, '🛒'), h('p', { class: 'lead' }, 'Списку поки немає')),
        fetchBtn(),
        h('button', { class: 'btn', 'data-nav': 'main', onclick: goHome }, icon('home'), h('span', null, 'Головний екран')));
      return;
    }
    box.replaceChildren(head(list), ...list.items.map((it) => h('button', {
      class: `btn shop-row${it.done ? ' done' : ''}`,
      'data-item': it.id,
      onclick: () => {
        send('shop_item_toggled', { list: list.id, item: it.id, on: !it.done });
        fx.sfx(it.done ? 'tap' : 'ok');
        fx.vibrate(20);
        draw();
      },
    },
    h('span', { class: 'shop-pic' }, it.pic || '🛒'),
    h('span', { class: 'shop-text' },
      h('span', { class: 'shop-name' }, it.name),
      it.it ? h('span', { class: 'shop-it' }, `${it.it} · ${it.read}`) : null),
    h('span', { class: 'shop-mark' }, icon('check')))), fetchBtn());
  }
  draw();
  return draw;
}

function editor(box, content) {
  const products = (content.shop && content.shop.products) || [];
  const stores = (content.shop && content.shop.stores) || [];
  if (!stores.length) {
    box.replaceChildren(h('p', { class: 'lead', 'data-shop': 'no-dict' }, 'Словник ще не завантажився. Відкрийте застосунок ще раз з інтернетом.'));
    return null;
  }
  const draft = loadDraft();
  let sureAt = 0;
  let sureTimer = null;

  const input = h('input', { class: 'shop-input', type: 'text', enterkeyhint: 'done', autocomplete: 'off', 'data-shop': 'input' });
  const hints = h('div', { class: 'shop-hints' });
  const above = h('div', { class: 'shop-part' });
  const below = h('div', { class: 'shop-part' });
  const entry = h('div', { class: 'shop-part' },
    h('div', { class: 'shop-entry' }, input, h('button', { class: 'btn small', 'data-shop': 'add', onclick: () => add(productFor(products, input.value)) }, 'Додати')),
    hints);

  const names = () => {
    const list = shopList();
    return (list ? list.items : draft.items).map((it) => it.name);
  };

  function drawHints() {
    hints.replaceChildren(...suggest(products, input.value, names()).map((p) => h('button', {
      class: 'btn small shop-hint',
      'data-hint': p.name,
      onclick: () => add({ ...p }),
    }, `${p.pic} ${p.name}`.trim())));
  }

  function add(product) {
    if (!product) return;
    const list = shopList();
    if (!names().some((n) => n.toLowerCase() === product.name.toLowerCase())) {
      const it = { id: fx.uuid().slice(0, 8), ...product };
      if (list) {
        send('shop_item_added', { list: list.id, item: it });
      } else {
        draft.items.push(it);
        saveDraft(draft);
      }
    }
    input.value = '';
    drawHints();
    draw();
    input.focus();
  }

  input.addEventListener('input', drawHints);
  input.addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter') add(productFor(products, input.value));
  });

  const label = (text) => h('p', { class: 'lead left shop-label' }, text);
  const line = (it, main, tail) => h('div', { class: `shop-line${it.done ? ' done' : ''}`, 'data-item': it.id },
    h(main ? 'button' : 'div', { class: 'shop-line-main', onclick: main },
      h('span', { class: 'shop-line-pic' }, it.pic || '🛒'),
      h('span', { class: 'shop-line-name' }, it.name)),
    tail);
  const cross = (onTap) => h('button', { class: 'shop-x', 'aria-label': 'Прибрати', onclick: onTap }, '×');

  function sendList() {
    const store = stores.find((s) => s.id === draft.store);
    send('shop_list_sent', { list: fx.uuid(), store: draft.store, title: store ? store.title : '', items: draft.items });
    draft.items = [];
    saveDraft(draft);
    toast('Список надіслано');
    draw();
  }

  function closeList(list) {
    clearTimeout(sureTimer);
    if (Date.now() - sureAt > SURE_MS) {
      sureAt = Date.now();
      sureTimer = setTimeout(draw, SURE_MS + 50);
      draw();
      return;
    }
    sureAt = 0;
    send('shop_list_closed', { list: list.id });
    toast('Список прибрано');
    draw();
  }

  function draw() {
    const list = shopList();
    if (!list) {
      input.placeholder = 'Наприклад: молоко';
      above.replaceChildren(
        label('Куди'),
        h('div', { class: 'shop-stores' }, stores.map((s) => h('button', {
          class: `btn small${draft.store === s.id ? ' on' : ''}`,
          'data-store': s.id,
          onclick: () => {
            draft.store = s.id;
            saveDraft(draft);
            draw();
          },
        }, s.title))),
        label('Що купити'));
      below.replaceChildren(...[
        draft.items.length ? label(`У списку: ${draft.items.length}`) : null,
        ...draft.items.map((it) => line(it, null, cross(() => {
          draft.items = draft.items.filter((x) => x.id !== it.id);
          saveDraft(draft);
          drawHints();
          draw();
        }))),
        h('button', { class: 'btn primary', 'data-shop': 'send', disabled: !draft.items.length || !draft.store, onclick: sendList }, 'Надіслати мамі'),
      ].filter(Boolean));
      return;
    }
    input.placeholder = 'Додати ще…';
    above.replaceChildren(head(list), ...list.items.map((it) => line(it,
      () => {
        send('shop_item_toggled', { list: list.id, item: it.id, on: !it.done });
        draw();
      },
      it.done
        ? h('span', { class: 'shop-when' }, `✓ ${clock(it.doneAt)}`)
        : cross(() => {
          send('shop_item_removed', { list: list.id, item: it.id });
          draw();
        }))));
    const sure = Date.now() - sureAt <= SURE_MS;
    below.replaceChildren(h('button', { class: `btn primary${sure ? ' sure' : ''}`, 'data-shop': 'close', onclick: () => closeList(list) }, sure ? 'Точно? Список зникне у мами' : 'Усе куплено'));
  }

  box.replaceChildren(above, entry, below);
  draw();
  return draw;
}

export function screenShop({ bar, content, goHome, modeSwitch }) {
  const edit = editing();
  const box = h('div', { class: 'shop-body' });
  live = edit ? editor(box, content) : viewer(box, goHome);
  return [
    bar({ title: 'Покупки' }),
    h('main', { class: `screen shop${edit ? ' edit' : ''}`, 'data-shop-mode': edit ? 'edit' : 'view' }, modeSwitch(), box),
  ];
}
