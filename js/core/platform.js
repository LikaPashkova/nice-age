const hasWindow = typeof window !== 'undefined';

export function uuid() {
  if (hasWindow && crypto.randomUUID) return crypto.randomUUID();
  const b = new Uint8Array(16);
  crypto.getRandomValues(b);
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const x = [...b].map((n) => n.toString(16).padStart(2, '0')).join('');
  return `${x.slice(0, 8)}-${x.slice(8, 12)}-${x.slice(12, 16)}-${x.slice(16, 20)}-${x.slice(20)}`;
}

export function lsGet(key) {
  try { return localStorage.getItem(key); } catch { return null; }
}
export function lsSet(key, value) {
  try { localStorage.setItem(key, value); } catch {  }
}

let soundOn = true;
let actx = null;

export const isSoundOn = () => soundOn;
export function setSound(on) {
  soundOn = !!on;
  if (!soundOn && hasWindow && 'speechSynthesis' in window) {
    try { if (speechSynthesis.speaking || speechSynthesis.pending) speechSynthesis.cancel(); } catch {  }
  }
}

function audio() {
  if (!actx) {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    actx = new AC();
  }
  if (actx.state === 'suspended') actx.resume().catch(() => {});
  return actx;
}

const FX = {
  tap: [[520, 0, 0.06]],
  flip: [[440, 0, 0.06]],
  ok: [[587, 0, 0.14], [784, 0.12, 0.26]],
  bad: [[330, 0, 0.16], [262, 0.14, 0.26]],
  win: [[523, 0, 0.16], [659, 0.13, 0.16], [784, 0.26, 0.16], [1047, 0.39, 0.4]],
};
const FX_PEAK = 0.12;
const FX_LEAD = 0.03;

export function scheduleFx(c, name) {
  for (const [freq, start, dur] of FX[name] || []) {
    const osc = c.createOscillator();
    const gain = c.createGain();
    const t0 = c.currentTime + FX_LEAD + start;
    const attack = Math.min(0.03, dur / 3);
    const decay = dur - attack;
    osc.type = 'sine';
    osc.frequency.value = freq;
    gain.gain.setValueAtTime(0, t0);
    gain.gain.linearRampToValueAtTime(FX_PEAK * Math.min(1, Math.sqrt(600 / freq)), t0 + attack);
    gain.gain.setTargetAtTime(0, t0 + attack, decay / 4);
    osc.connect(gain).connect(c.destination);
    osc.start(t0);
    osc.stop(t0 + attack + decay * 2.5);
  }
}

export function sfx(name) {
  if (!soundOn) return;
  try {
    const c = audio();
    if (c) scheduleFx(c, name);
  } catch {  }
}

export function vibrate(ms = 15) {
  try { navigator.vibrate?.(ms); } catch {  }
}

let voices = [];
function loadVoices() {
  try { voices = speechSynthesis.getVoices() || []; } catch { voices = []; }
}
if (hasWindow && 'speechSynthesis' in window) {
  loadVoices();
  try { speechSynthesis.addEventListener('voiceschanged', loadVoices); } catch {  }
}

const norm = (lang) => String(lang || '').toLowerCase().replace('_', '-');
function voiceFor(lang) {
  if (!voices.length && hasWindow && 'speechSynthesis' in window) loadVoices();
  const want = norm(lang);
  return voices.find((v) => norm(v.lang) === want) || voices.find((v) => norm(v.lang).startsWith(want.slice(0, 2)));
}

export const voiceLangs = () => [...new Set(voices.map((v) => String(v.lang || '').replace('_', '-')).filter(Boolean))].sort();

let nextPart = null;

function utter(text, lang, fresh) {
  if (!soundOn || !hasWindow || !('speechSynthesis' in window)) return false;
  const voice = voiceFor(lang);
  if (!voice) return false;
  try {
    const u = new SpeechSynthesisUtterance(text);
    u.voice = voice;
    u.lang = voice.lang.replace('_', '-');
    u.rate = 0.85;
    if (fresh && (speechSynthesis.speaking || speechSynthesis.pending)) speechSynthesis.cancel();
    speechSynthesis.speak(u);
    return true;
  } catch {
    return false;
  }
}

export function speak(text, lang) {
  clearTimeout(nextPart);
  return utter(text, lang, true);
}

export function speakThen(first, second, lang, gap = 1100) {
  if (!speak(first, lang)) return false;
  nextPart = setTimeout(() => utter(second, lang, false), gap);
  return true;
}

export function hush() {
  clearTimeout(nextPart);
  if (!hasWindow || !('speechSynthesis' in window)) return;
  try { if (speechSynthesis.speaking || speechSynthesis.pending) speechSynthesis.cancel(); } catch {  }
}
export const hasVoice = (lang) => !!voiceFor(lang);

let lock = null;
let wantLock = false;

export async function keepAwake(on) {
  wantLock = on;
  try {
    if (on && !lock && navigator.wakeLock) {
      lock = await navigator.wakeLock.request('screen');
      lock.addEventListener('release', () => { lock = null; });
    } else if (!on && lock) {
      const l = lock;
      lock = null;
      await l.release();
    }
  } catch {  }
}
if (hasWindow) {
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && wantLock) keepAwake(true);
  });
}

export function isStandalone() {
  try {
    return matchMedia('(display-mode: standalone)').matches
      || matchMedia('(display-mode: fullscreen)').matches
      || navigator.standalone === true;
  } catch {
    return false;
  }
}

export async function persistStorage() {
  try { return !!(await navigator.storage?.persist?.()); } catch { return false; }
}
