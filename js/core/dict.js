const cache = new Map();

export function loadDict(url) {
  if (!url) return Promise.resolve(new Set());
  if (!cache.has(url)) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 20000);
    const job = fetch(url, { cache: 'no-cache', signal: ctrl.signal })
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.text();
      })
      .then((text) => new Set(text.toUpperCase().split(/\s+/).filter(Boolean)))
      .catch((err) => {
        console.warn('dictionary not loaded', url, err);
        cache.delete(url);
        return new Set();
      })
      .finally(() => clearTimeout(timer));
    cache.set(url, job);
  }
  return cache.get(url);
}
