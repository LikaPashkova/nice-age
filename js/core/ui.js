const svg = (body) =>
  `<svg viewBox="0 0 24 24" width="1em" height="1em" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;

const ICONS = {
  back: svg('<path d="M19 12H5"/><path d="M11 5l-7 7 7 7"/>'),
  next: svg('<path d="M5 12h14"/><path d="M13 5l7 7-7 7"/>'),
  play: '<svg viewBox="0 0 24 24" width="1em" height="1em" aria-hidden="true"><path fill="currentColor" d="M8 4.8v14.4a1 1 0 001.5.9l12-7.2a1 1 0 000-1.8l-12-7.2A1 1 0 008 4.8z"/></svg>',
  home: svg('<path d="M3 11.5l9-8 9 8"/><path d="M5.5 10v10H10v-6h4v6h4.5V10"/>'),
  soundOn: svg('<path d="M4 9v6h4l5 4V5L8 9H4z"/><path d="M16.5 9a4.5 4.5 0 010 6"/><path d="M19 6.5a8 8 0 010 11"/>'),
  soundOff: svg('<path d="M4 9v6h4l5 4V5L8 9H4z"/><path d="M17 9.5l5 5"/><path d="M22 9.5l-5 5"/>'),
  hint: svg('<path d="M9 18h6"/><path d="M10 21h4"/><path d="M12 3a6 6 0 00-4 10.5c.7.7 1 1.6 1 2.5h6c0-.9.3-1.8 1-2.5A6 6 0 0012 3z"/>'),
  shuffle: svg('<path d="M3 7h3.5l11 10H21"/><path d="M3 17h3.5l3-2.7"/><path d="M14.5 9.7l3-2.7H21"/><path d="M18.5 4.5L21 7l-2.5 2.5"/><path d="M18.5 14.5L21 17l-2.5 2.5"/>'),
  erase: svg('<path d="M21 5H9l-6 7 6 7h12a1 1 0 001-1V6a1 1 0 00-1-1z"/><path d="M17 9.5l-5 5"/><path d="M12 9.5l5 5"/>'),
  check: svg('<path d="M5 12.5l4.5 4.5L19 7.5"/>'),
  star: '<svg viewBox="0 0 24 24" width="1em" height="1em" aria-hidden="true"><path fill="currentColor" d="M12 2.5l2.9 6 6.6.9-4.8 4.6 1.2 6.5L12 17.4l-5.9 3.1 1.2-6.5L2.5 9.4l6.6-.9z"/></svg>',
};

export function h(tag, props, ...kids) {
  const el = document.createElement(tag);
  if (props) {
    for (const [k, v] of Object.entries(props)) {
      if (v == null || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k === 'html') el.innerHTML = v;
      else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
      else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
      else el.setAttribute(k, v === true ? '' : String(v));
    }
  }
  for (const kid of kids.flat(Infinity)) {
    if (kid == null || kid === false) continue;
    el.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
  }
  return el;
}

export function plural(n, forms) {
  const a = Math.abs(n) % 100;
  const b = a % 10;
  if (a > 10 && a < 20) return forms[2];
  if (b === 1) return forms[0];
  if (b > 1 && b < 5) return forms[1];
  return forms[2];
}

export function icon(name, cls = '') {
  return h('span', { class: `ico ${cls}`.trim(), html: ICONS[name] || '' });
}

let toastTimer = null;
export function toast(text, ms = 2200) {
  document.querySelector('.toast')?.remove();
  clearTimeout(toastTimer);
  const el = h('div', { class: 'toast', role: 'status' }, text);
  document.body.append(el);
  toastTimer = setTimeout(() => el.remove(), ms);
}

let popTimer = null;
export function celebrate(ico, title, sub, ms = 2000) {
  document.querySelector('.pop')?.remove();
  clearTimeout(popTimer);
  const el = h('div', { class: 'pop', role: 'status' },
    h('div', { class: 'pop-ico' }, ico),
    h('div', { class: 'pop-title' }, title),
    sub ? h('div', { class: 'pop-sub' }, sub) : null);
  document.body.append(el);
  popTimer = setTimeout(() => el.remove(), ms);
}

export function actionBtn(ico, label, onTap, cls = '') {
  return h('button', { class: `btn act ${cls}`.trim(), onclick: onTap }, icon(ico), h('span', null, label));
}

const IMAGE_RE = /^(https?:)?\/\/|\.(png|jpe?g|webp|svg|gif|avif)(\?.*)?$/i;

export function picture(value, cls = 'emo') {
  if (!value) return null;
  if (IMAGE_RE.test(value)) return h('img', { class: `${cls} img`, src: value, alt: '', draggable: 'false' });
  return h('span', { class: cls }, value);
}
