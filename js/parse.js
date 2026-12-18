// Reading things people upload: peak lists (CSV, text, JSON) and recorded tracks (GPX, TCX, KML).
// Nothing in this file touches the network or the page, so it can be tested on its own.

export const norm = (s) => String(s).normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
  .replace(/\[(closed|open)\]/g, ' ').replace(/['’`]/g, '').replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, ' ').trim();

// "Mt. Chester Trail" and "Mount Chester" should land on the same peak.
export const loose = (s) => norm(String(s).replace(/\s+(via|from)\s.*$/i, '').replace(/\(.*?\)/g, ' '))
  .replace(/\b(mount|mt|mtn|mountain|peak|the|trail|route|summit|hike|scramble)\b/g, ' ').replace(/\s+/g, ' ').trim();

export const slug = (s) => norm(s).replace(/ /g, '-') || 'peak';

const YES = /^(x|y|yes|true|1|done|climbed|complete|completed|summited|summitted|bagged|finished|✓|✔|✔️|☑|☑️|✅)$/i;
const NO = /^(|n|no|false|0|todo|to do|to climb|not done|not yet|planned|planning|plan|pending|wishlist|want to go|open|-|☐|❌)$/i;
export const isDone = (v) => YES.test(String(v ?? '').trim());
const isStatus = (v) => YES.test(v) || (v !== '' && NO.test(v));

export function cleanDate(v) {
  const s = String(v ?? '').trim();
  let m = s.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
  if (m) {
    const iso = `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
    const d = new Date(iso + 'T00:00:00Z');
    return !isNaN(d) && d.toISOString().startsWith(iso) ? iso : '';
  }
  if (/[a-z]{3}/i.test(s) && /\d{4}/.test(s)) {
    const d = new Date(s);
    if (!isNaN(d)) return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }
  return '';
}

export function csvRows(text) {
  const first = text.split(/\r?\n/, 1)[0];
  const sep = ['\t', ';', ','].find((c) => first.includes(c)) ?? ',';
  const rows = []; let row = [], cell = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c; }
    else if (c === '"' && cell.trim() === '') { q = true; cell = ''; }
    else if (c === sep) { row.push(cell.trim()); cell = ''; }
    else if (c === '\n') { row.push(cell.trim()); rows.push(row); row = []; cell = ''; }
    else if (c !== '\r') cell += c;
  }
  row.push(cell.trim()); rows.push(row);
  return rows.filter((r) => r.some(Boolean));
}

/** Bytes of a text file -> text. Excel's plain "CSV" is Windows-1252 and its "Unicode text" is UTF-16, not UTF-8. */
export function decode(buffer) {
  const [a, b] = new Uint8Array(buffer);
  if (a === 0xff && b === 0xfe) return new TextDecoder('utf-16le').decode(buffer);
  try { return new TextDecoder('utf-8', { fatal: true }).decode(buffer); } catch { return new TextDecoder('windows-1252').decode(buffer); }
}

const HEAD = {
  name: /^(name|mountain|mountains|peak|peaks|summit|trail|trail name|title|hike)$/,
  status: /^(status|done|climbed|complete|completed|summited|state)$/,
  date: /^(date|date climbed|climbed on|completed on|date completed|when)$/,
  lat: /^(lat|latitude)$/, lon: /^(lon|lng|long|longitude)$/,
  ele: /^(ele|elevation|elevation m|height|altitude)$/, url: /^(url|link|alltrails|alltrails url)$/, note: /^(note|notes|comment|comments)$/,
  country: /^country$/, range: /^(range|mountain range)$/,
};

const num = (v) => { const n = parseFloat(String(v ?? '').replace(/,(?=\d{3})/g, '')); return Number.isFinite(n) ? n : null; };
const safeUrl = (u) => (/^https?:\/\//i.test(u ?? '') ? String(u) : '');

function entry(o) {
  const lat = num(o.lat), lon = num(o.lon), date = cleanDate(o.date);
  const placed = lat !== null && lon !== null && Math.abs(lat) <= 85 && Math.abs(lon) <= 180;
  const given = o.status !== undefined && String(o.status).trim() !== '';
  const asDate = given ? cleanDate(o.status) : '';        // a "completed" column that holds the date
  return {
    name: String(o.name ?? '').trim().slice(0, 120), status: given ? (isDone(o.status) || !!asDate) : date ? true : null,
    date: date || asDate, lat: placed ? lat : null, lon: placed ? lon : null, ele: num(o.ele), url: safeUrl(o.url), note: String(o.note ?? '').slice(0, 500),
    ...Object.fromEntries(['country', 'range'].map((k) => [k, String(o[k] ?? '').trim().slice(0, 60)]).filter(([, v]) => v)),
  };
}

function textLine(raw) {
  let s = raw.trim().replace(/^[-*•]\s+(?=\S)/, '').replace(/^\d+[.)]\s+/, ''), status, date = '';
  let m = s.match(/^\[( |x|X|✓|✔)?\]\s*(.*)$/);
  if (m) { status = m[1] && m[1] !== ' ' ? 'done' : 'todo'; s = m[2]; }
  m = s.match(/^(✓|✔️?|☑️?|✅|☐|❌)\s*(.*)$/);
  if (m) { status = isDone(m[1]) ? 'done' : 'todo'; s = m[2]; }
  m = s.match(/[,(\s–—-]*\(?(\d{4}-\d{1,2}-\d{1,2})\)?\s*$/);
  if (m) { date = m[1]; s = s.slice(0, m.index).trim(); }
  m = s.match(/^(.*?)(?:\s*[,:|\t]\s*|\s+[-–—]\s+|\s+\()([^,:|()]+)\)?$/);
  if (m && isStatus(m[2].trim())) { status ??= m[2].trim(); s = m[1]; }
  return entry({ name: s.replace(/[,;:\s–—-]+$/, ''), status, date });
}

/** Text of an uploaded or pasted list -> [{name, status: true|false|null, date, lat, lon, ele, url, note, country?, range?}] */
export function parseList(text) {
  text = text.replace(/^\uFEFF/, '').trim();
  if (!text) return [];
  let out;
  if (/^[[{]/.test(text) && !/^\[[ xX✓✔]?\]/.test(text)) {
    const j = JSON.parse(text);
    const arr = Array.isArray(j) ? j : j.peaks ?? j.mountains ?? j.list ?? [];
    out = arr.map((p) => (typeof p === 'string' ? entry({ name: p }) : entry({ ...p, status: p.status ?? p.done, lon: p.lon ?? p.lng, ele: p.ele ?? p.elevation })));
  } else {
    const rows = csvRows(text), head = rows[0].map((h) => norm(h));
    const col = Object.fromEntries(Object.entries(HEAD).map(([k, re]) => [k, head.findIndex((h) => re.test(h))]));
    const known = head.filter((h) => Object.values(HEAD).some((re) => re.test(h))).length;
    if (col.name >= 0 && (known > 1 || rows[0].length === 1)) {
      out = rows.slice(1).map((r) => entry(Object.fromEntries(Object.entries(col).filter(([, i]) => i >= 0).map(([k, i]) => [k, r[i]]))));
    } else out = text.split(/\r?\n/).filter((l) => l.trim() && !/^#/.test(l.trim())).map(textLine);
  }
  const seen = new Set();
  return out.filter((e) => e.name && !seen.has(norm(e.name)) && seen.add(norm(e.name))).slice(0, 1000);
}

export function toCsv(peaks) {
  const q = (v) => { let s = String(v ?? ''); if (/^[=+@]/.test(s)) s = "'" + s; return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  return ['name,status,date,latitude,longitude,elevation,country,range,url,note',
    ...peaks.map((p) => [p.name, p.done ? 'done' : 'to climb', p.date, p.lat, p.lon, p.ele, p.country, p.range, p.url, p.note].map(q).join(','))].join('\n') + '\n';
}

/** Finds the peak an uploaded name refers to. candidates: [{name, aliases?}] */
export function matcher(candidates) {
  const exact = new Map(), fuzzy = new Map();
  for (const c of candidates) for (const n of [c.name, ...(c.aliases ?? [])]) {
    if (!exact.has(norm(n))) exact.set(norm(n), c);
    const l = loose(n); if (!l) continue;
    if (!fuzzy.has(l)) fuzzy.set(l, new Set()); fuzzy.get(l).add(c);
  }
  return (name) => {
    const e = exact.get(norm(name)); if (e) return e;
    const f = fuzzy.get(loose(name)); return f?.size === 1 ? [...f][0] : null;
  };
}

/** GPX / TCX / KML text -> {name, points: [[lat, lon, time|'']], recorded} */
export function parseTrack(text) {
  const doc = new DOMParser().parseFromString(text, 'application/xml');
  if (doc.getElementsByTagName('parsererror').length) throw new Error('not a readable track file');
  const all = (n, root = doc) => [...root.getElementsByTagNameNS('*', n)];
  const val = (root, n) => all(n, root)[0]?.textContent.trim() ?? '';
  let points = all('trkpt').map((p) => [+p.getAttribute('lat'), +p.getAttribute('lon'), val(p, 'time')]);
  if (!points.length) points = all('rtept').map((p) => [+p.getAttribute('lat'), +p.getAttribute('lon'), '']);
  if (!points.length) points = all('Trackpoint').map((p) => [parseFloat(val(p, 'LatitudeDegrees')), parseFloat(val(p, 'LongitudeDegrees')), val(p, 'Time')]);
  if (!points.length) {
    const when = all('when').map((w) => w.textContent.trim());
    points = all('coord').map((c, i) => { const [lon, lat] = c.textContent.trim().split(/\s+/).map(Number); return [lat, lon, when[i] ?? '']; });
  }
  if (!points.length) points = all('LineString').flatMap((l) => val(l, 'coordinates').split(/\s+/).map((c) => { const [lon, lat] = c.split(',').map(Number); return [lat, lon, '']; }));
  points = points.filter(([a, b]) => Number.isFinite(a) && Number.isFinite(b));
  const name = [...(all('trk')[0]?.children ?? [])].find((c) => c.localName === 'name')?.textContent.trim() || val(doc, 'name');
  return { name, points, recorded: points.some((p) => p[2]) };
}

/** Which peaks does a track go over? Distance is from the peak to the line between fixes, not just to the fixes. */
export function summitsOn(points, peaks, radius = 120) {
  const hits = [];
  for (const p of peaks) {
    if (p.lat == null) continue;
    const ky = 111195, kx = ky * Math.cos((p.lat * Math.PI) / 180);
    let best = Infinity, at = '', px, py;
    for (const [lat, lon, t] of points) {
      const x = (lon - p.lon) * kx, y = (lat - p.lat) * ky; let d = Math.hypot(x, y);
      if (px !== undefined) {
        const dx = x - px, dy = y - py, L = dx * dx + dy * dy;
        if (L > 0 && L < 500 * 500) { const u = Math.max(0, Math.min(1, -(px * dx + py * dy) / L)); d = Math.min(d, Math.hypot(px + u * dx, py + u * dy)); }
      }
      if (d < best) { best = d; at = t; }
      px = x; py = y;
    }
    if (best <= radius) hits.push({ peak: p, metres: Math.round(best), date: localDay(at) });
  }
  return hits;
}

// GPX times are UTC. An evening summit in Alberta is already "tomorrow" in UTC, so use the local day.
function localDay(iso) {
  const d = new Date(iso); if (!iso || isNaN(d)) return '';
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
