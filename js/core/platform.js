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
    try { speechSynthesis.cancel(); } catch {  }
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
  tap: [[540, 0, 0.05, 'sine']],
  flip: [[420, 0, 0.05, 'sine']],
  ok: [[660, 0, 0.11, 'sine'], [880, 0.11, 0.18, 'sine']],
  bad: [[220, 0, 0.2, 'triangle']],
  win: [[523, 0, 0.13, 'sine'], [659, 0.13, 0.13, 'sine'], [784, 0.26, 0.13, 'sine'], [1047, 0.39, 0.32, 'sine']],
};

export function sfx(name) {
  if (!soundOn) return;
  try {
    const c = audio();
    if (!c) return;
    for (const [freq, start, dur, type] of FX[name] || []) {
      const osc = c.createOscillator();
      const gain = c.createGain();
      const t0 = c.currentTime + start;
      osc.type = type;
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.0001, t0);
      gain.gain.exponentialRampToValueAtTime(0.16, t0 + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
      osc.connect(gain).connect(c.destination);
      osc.start(t0);
      osc.stop(t0 + dur + 0.03);
    }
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

export function speak(text, lang) {
  if (!soundOn || !hasWindow || !('speechSynthesis' in window)) return false;
  const voice = voiceFor(lang);
  if (!voice) return false;
  try {
    const u = new SpeechSynthesisUtterance(text);
    u.voice = voice;
    u.lang = voice.lang.replace('_', '-');
    u.rate = 0.85;
    if (speechSynthesis.speaking || speechSynthesis.pending) speechSynthesis.cancel();
    speechSynthesis.speak(u);
    return true;
  } catch {
    return false;
  }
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
