// Everything a visitor saves stays in their own browser. The owner's progress is also published in data/progress.json.
const KEY = 'summit-ledger.v1';
const blank = () => ({ lists: [], progress: {}, active: 'featured', theme: null });

export const store = {
  data: blank(),
  load() {
    try { this.data = { ...blank(), ...JSON.parse(localStorage.getItem(KEY) ?? '{}') }; } catch { this.data = blank(); }
    return this.data;
  },
  /** returns false when the browser refuses (private mode, full disk quota) */
  save() { try { localStorage.setItem(KEY, JSON.stringify(this.data)); return true; } catch { return false; } },
};

// small IndexedDB key-value store, for the linked folder handle and generated portraits
let db;
const open = () => (db ??= new Promise((ok, no) => {
  const r = indexedDB.open('summit-ledger', 1);
  r.onupgradeneeded = () => r.result.createObjectStore('kv');
  r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error);
}));
const tx = async (mode, fn) => {
  const d = await open();
  return new Promise((ok, no) => { const r = fn(d.transaction('kv', mode).objectStore('kv')); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
};
export const kv = {
  get: (k) => tx('readonly', (s) => s.get(k)).catch(() => undefined),
  set: (k, v) => tx('readwrite', (s) => s.put(v, k)).catch(() => undefined),
  del: (k) => tx('readwrite', (s) => s.delete(k)).catch(() => undefined),
};

// share links: the whole list, deflated, in the part of the URL after '#', which browsers never send to a server
const b64 = (u8) => btoa(Array.from(u8, (b) => String.fromCharCode(b)).join('')).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64 = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
const pipe = async (u8, stream) => new Uint8Array(await new Response(new Blob([u8]).stream().pipeThrough(stream)).arrayBuffer());

export async function packList(name, peaks) {
  const rows = peaks.map((p) => [p.name, p.lat, p.lon, p.ele ?? 0, p.done ? 1 : 0, p.date || 0, p.url || 0, ...(p.country || p.range ? [p.country || 0, p.range || 0] : [])]);
  return b64(await pipe(new TextEncoder().encode(JSON.stringify([name, rows])), new CompressionStream('deflate-raw')));
}
export async function unpackList(s) {
  const [name, rows] = JSON.parse(new TextDecoder().decode(await pipe(unb64(s), new DecompressionStream('deflate-raw'))));
  return { name: String(name), peaks: rows.map(([n, lat, lon, ele, done, date, url, country, range]) => ({ name: n, lat, lon, ele: ele || null, status: !!done, date: date || '', url: url || '', country: country || '', range: range || '' })) };
}
