import { store, kv, packList, unpackList } from './store.js';
import { decode, parseList, parseTrack, summitsOn, matcher, toCsv, slug, cleanDate, norm } from './parse.js';
import { portrait } from './terrain.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const CHECK = '<svg viewBox="0 0 9 8" width="22" height="20" shape-rendering="crispEdges" aria-hidden="true"><path fill="currentColor" d="M7 0h2v2H8v1H7v1H6v1H5v1H4v1H2V6H1V5H0V3h2v1h1v1h1V4h1V3h1V2h1z"/></svg>';
const theme = () => document.documentElement.dataset.theme;
const getJson = async (u) => { const r = await fetch(u, { cache: 'no-cache' }); if (!r.ok) throw new Error(`${u}: ${r.status}`); return r.json(); };
const niceDate = (d) => (d ? new Date(d + 'T12:00:00').toLocaleDateString('en-CA', { year: 'numeric', month: 'short', day: 'numeric' }) : '');

const phone = matchMedia('(max-width: 820px), (max-height: 520px) and (pointer: coarse)');   // same test as in style.css

// the default lists are read-only. The repository owner opens the page with #edit to update the progress on the first one.
const editing = location.hash === '#edit';
// lists: every default list. featured: the first of them, the only one with published progress (its id in storage is 'featured').
let cfg, lists, featured, published, gazetteer = [], cur, map, sel = null, view = 'map', cameFrom = null;
const preset = (id) => lists.find((l) => l.id === id);

// ---- which list is open ------------------------------------------------------
const doneMap = (peaks) => Object.fromEntries(peaks.filter((p) => p.done).map((p) => [p.id, p.date || '']).sort((a, b) => a[0].localeCompare(b[0])));
const same = (a, b) => { const k = Object.keys(a); return k.length === Object.keys(b).length && k.every((i) => i in b && a[i] === b[i]); };

function presetList(id) {
  const l = preset(id) ?? featured, edit = editing && l === featured, mine = edit ? store.data.progress.featured : null;
  const done = mine?.done ?? published.done, notes = edit ? store.data.progress.notes ?? {} : {};
  return { id: l.id, name: l.name, from: l.id, preset: true, peaks: l.peaks.map((p) => ({ ...p, done: p.id in done, date: done[p.id] || '', note: notes[p.id] ?? '', tip: p.note })) };
}

// Two lists nobody has to keep: everything climbed and everything left to climb on a person's own lists.
// They are worked out from those lists each time, so they are never out of date. `src` holds the summits behind an entry.
const AUTO = { 'all-climbed': 'My mountains climbed', 'all-todo': 'My mountains to climb' };
/** the same mountain on two lists: the same id on default summits, else the same name in the same place */
const sameHill = (p, q) => (p.art && q.art ? p.id === q.id : norm(p.name) === norm(q.name) && (p.lat == null || q.lat == null ? p.lat == q.lat : Math.hypot(p.lat - q.lat, (p.lon - q.lon) * Math.cos((p.lat * Math.PI) / 180)) < 0.009));   // about 1 km
function autoList(id) {
  const hills = [], at = new Map(), ids = new Set();
  for (const p of store.data.lists.flatMap((l) => l.peaks)) {
    const keys = [norm(p.name), ...(p.art ? [`id ${p.id}`] : [])];
    let h = keys.flatMap((k) => at.get(k) ?? []).find((x) => x.some((q) => sameHill(p, q)));
    if (h) h.push(p); else hills.push(h = [p]);
    for (const k of keys) { if (!at.has(k)) at.set(k, []); if (!at.get(k).includes(h)) at.get(k).push(h); }
    if (p.art) ids.add(p.id);
  }
  const peaks = hills.map((src) => {
    const best = src.find((q) => q.art) ?? src[0], noteOf = src.find((q) => q.note) ?? src[0]; let key = best.id;
    if (!best.art) { for (let n = 2; ids.has(key); n++) key = `${best.id}-${n}`; ids.add(key); }
    return { ...best, id: key, done: src.some((q) => q.done), date: src.find((q) => q.done && q.date)?.date ?? '', note: noteOf.note ?? '', noteOf, src };
  });
  return { id, name: AUTO[id], auto: true, peaks: peaks.filter((p) => p.done === (id === 'all-climbed')) };
}
/** brings an open automatic list up to date. Answers whether summits came or went. */
function regather() {
  if (!cur.auto) return false;
  const ids = () => cur.peaks.map((p) => p.id).join(), was = ids(); cur = autoList(cur.id);
  if (sel && !peak(sel)) { sel = null; map?.select(null); }
  return ids() !== was;
}
const listOf = (id) => (AUTO[id] ? autoList(id) : store.data.lists.find((l) => l.id === id) ?? presetList(id));
/** a list this person made, so one that can be added to, renamed and deleted */
const isOwn = () => !cur.preset && !cur.auto && cur.id !== 'shared';

function openList(id, { fit = true } = {}) {
  cur = listOf(id); sel = cameFrom = null; $('card').hidden = true;
  store.data.active = cur.id; store.save(); if (/^#(s|list)=/.test(location.hash)) history.replaceState(null, '', location.pathname);
  renderAll(fit); $('ledger').scrollTop = $('rows').scrollTop = $('wall').scrollTop = 0;
}

function persist() {
  if (cur.id === 'featured') {
    const p = store.data.progress, was = p.featured;
    p.featured = { done: doneMap(cur.peaks), base: published.updated, sent: was?.sent };
    p.notes = Object.fromEntries(cur.peaks.filter((x) => x.note).map((x) => [x.id, x.note]));
  }
  if (!store.save()) toast('Your browser would not save that. Private mode or full storage is the usual cause.');
}

const uid = () => 'l' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
function newList(name, peaks, from) { const l = { id: uid(), name: name.trim() || 'My peaks', peaks, ...(from && { from }) }; store.data.lists.push(l); openList(l.id); persist(); return l; }

/** Nobody edits a default list: the first change asks you to start your own. */
function canEdit(then) {
  if (cur.id === 'shared') return dialog(`<h2>Save this list first</h2><p>You are looking at a list someone shared. Save a copy to change it.</p><div class="acts"><button type="button" class="hot" data-a="copy">Save a copy</button></div>`, { copy: () => { closeDialog(); newList(cur.name, cur.peaks); then(); } });
  if (!cur.preset || (cur.id === 'featured' && editing)) return then();
  const from = preset(cur.id), mine = store.data.lists.find((l) => source(l) === from), n = from.peaks.map(blankCopy).filter((p) => p.done).length;
  if (mine) return dialog(`<h2>Use your own list</h2><p>This is a default list, and you already have your own copy: "${esc(mine.name)}".</p><div class="acts"><button type="button" class="hot" data-a="open">Open my list</button></div>`, { open: () => { closeDialog(); openList(mine.id); then(); } });
  dialog(`<h2>Start your own list</h2><p>You get your own copy of these ${from.peaks.length} summits. ${n ? `The ${n} you ticked on your other lists ${n === 1 ? 'is' : 'are'} already ticked.` : 'Nothing is ticked yet except what you just changed.'} It is saved in this browser.</p>
    <div class="acts"><button type="button" class="hot" data-a="copy">Start my list</button></div>`, {
    copy: () => { closeDialog(); newList(/^The /.test(from.name) ? from.name.replace(/^The/, 'My') : 'My ' + from.name, from.peaks.map(blankCopy), from.id); then(); },
  });
}

// A climb counts on all the lists a person owns.
const mirror = (p) => {
  if (p.src) for (const q of p.src) { q.done = p.done; q.date = p.date; }
  else if (!cur.preset) for (const l of store.data.lists) for (const q of l === cur ? [] : l.peaks) if (sameHill(p, q)) { q.date = p.date || (p.done ? q.date : ''); q.done = p.done; }
};
const blankCopy = ({ note, ...p }) => { const t = store.data.lists.flatMap((l) => l.peaks).find((q) => q.art && q.id === p.id && q.done); return { ...p, tip: note, done: !!t, date: t?.date || '', note: '' }; };
/** the default list an own list was copied from. Copies made before there were several lists did not write it down. */
const source = (l) => {
  if (l.auto) return undefined;
  if (l.from) return preset(l.from);
  const have = new Set(l.peaks.map((p) => p.id)), n = featured.peaks.filter((p) => have.has(p.id)).length;
  return l.copied || (n >= 50 && n > l.peaks.length * 0.8) ? featured : undefined;
};
/** summits added to a default list after someone made their copy of it */
function newSummits(l) {
  if (l.preset || l.id === 'shared') return [];
  const have = new Set(l.peaks.map((p) => p.id));
  return (source(l)?.peaks ?? []).filter((p) => !have.has(p.id) && !l.skip?.includes(p.id));
}

// `then` runs after the open list may have been swapped for a copy, so always look peaks up by id
const peak = (id) => cur.peaks.find((p) => p.id === id);
const setDone = (id, done) => canEdit(() => {
  const p = peak(id); if (!p) return; const was = p.src?.map((q) => [q, q.done, q.date]); p.done = done; if (!done) p.date = '';
  mirror(p); persist(); refresh();
  if (was) toast(`${p.name} moved to "${AUTO[done ? 'all-climbed' : 'all-todo']}".`, 'Undo', () => { for (const [q, d, t] of was) { q.done = d; q.date = t; } persist(); refresh(); });
  else if (done) toast(`${p.name} climbed. ${cur.peaks.filter((x) => x.done).length} of ${cur.peaks.length}.`);
});

// ---- pictures ------------------------------------------------------------------
const artSrc = (p) => (p.art ? `assets/art/${p.id}.png` : '');
const artTag = (p) => `<img class="art${p.done ? '' : ' sketch'}" alt="" width="176" height="112" loading="lazy" ${p.art ? `src="${artSrc(p)}"` : `src="data:image/gif;base64,R0lGODlhAQABAAAAACwAAAAAAQABAAA=" data-paint="${esc(p.id)}"`}>`;
const painter = new IntersectionObserver((es) => es.forEach(async (e) => {
  if (!e.isIntersecting) return; painter.unobserve(e.target); const p = peak(e.target.dataset.paint);
  if (p?.lat != null) try { e.target.src = await portrait(p); } catch { /* offline: the plain tile stays */ }
}), { rootMargin: '200px' });
const paintIn = (root) => root.querySelectorAll('[data-paint]').forEach((i) => painter.observe(i));

// ---- drawing the page ------------------------------------------------------------
const facts = (p) => [p.ele && `${p.ele.toLocaleString('en-CA')} m`, p.km && `${p.km} km`, p.done && p.date && niceDate(p.date)].filter(Boolean).join(' · ') || (p.lat == null ? 'not on the map yet' : p.done ? 'climbed' : '');

function shown() {
  const q = norm($('q').value), f = $('show').value, s = $('sort').value;
  const out = cur.peaks.filter((p) => (f === 'all' || (f === 'done') === !!p.done) && (!q || [p.name, p.area, ...Object.values(place(p)), ...(p.aliases ?? [])].some((t) => norm(t ?? '').includes(q))));
  if (s === 'area' && worldwide()) return byPlace(out);
  if (s === 'area') { const order = [...new Set(cur.peaks.map((p) => p.area))]; return out.sort((a, b) => order.indexOf(a.area) - order.indexOf(b.area)); }   // one header per area, whatever order summits were added in
  const by = { ele: (a, b) => (b.ele ?? 0) - (a.ele ?? 0), km: (a, b) => (a.km ?? 1e9) - (b.km ?? 1e9), name: (a, b) => a.name.localeCompare(b.name), date: (a, b) => (b.date || '').localeCompare(a.date || '') }[s];
  return by ? out.sort(by) : out;
}

// A list that spans several countries is grouped by country, then mountain range. Any other list is grouped by area.
/** where a summit is. Lists saved or shared before this was stored get it from the default lists. */
const known = new Map();   // id -> summit on a default list, filled at the start
const place = (p) => { const k = p.art ? known.get(p.id) : null; return { country: p.country || k?.country || '', range: p.range || (p.country && p.country !== k?.country ? '' : k?.range) || '' }; };
const countries = (peaks) => new Set(peaks.map((p) => place(p).country).filter(Boolean)).size;
/** default lists that span countries, and copies of them, keep their own areas: one header per summit helps nobody */
function worldwide() {
  const from = cur.preset ? preset(cur.id) : cur.id === 'shared' ? null : source(cur);
  return !(from && countries(from.peaks) > 1) && countries(cur.peaks) > 1;
}
/** most summits first, unknown places last */
function byPlace(list) {
  const n = {}, at = new Map(cur.peaks.map((p) => [p, place(p)])), key = (w) => `${w.country}|${w.range}`;
  for (const w of at.values()) { n[w.country] = (n[w.country] ?? 0) + 1; n[key(w)] = (n[key(w)] ?? 0) + 1; }
  return list.sort((a, b) => { const x = at.get(a), y = at.get(b);
    return !x.country - !y.country || n[y.country] - n[x.country] || x.country.localeCompare(y.country) || !x.range - !y.range || n[key(y)] - n[key(x)] || x.range.localeCompare(y.range); });
}

// The +/- on a header folds its summits away, the name zooms the map to them. Folds are remembered per list in this browser.
/** the folds a summit sits in, outermost first */
const foldsOf = (p, world = worldwide()) => { const w = place(p); return (world ? [w.country, `${w.country}|${w.range}`] : [p.area ?? '']).map((k) => `${cur.id}/${k}`); };
const setFolds = (f) => { store.data.folds = [...f]; store.save(); };

function renderRows() {
  const list = shown(), world = worldwide(), sorted = $('sort').value === 'area', grouped = sorted && !world && cur.peaks.some((p) => p.area); let html = '', area = null, was = {};
  const folds = new Set(store.data.folds), finding = !!norm($('q').value);   // a search looks inside folded groups too
  const head = (key, name, all, cls = '') => `<div class="area${cls}"><button type="button" class="fold" data-fold="${esc(key)}" aria-expanded="${!folds.has(key)}" aria-label="Summits in ${esc(name || 'Other')}"${finding ? ' hidden' : ''}></button>
    <button type="button" class="go" data-zoom="${esc(key)}" title="Zoom to ${esc(name || 'Other')}"><span>${esc(name || 'Other')}</span><span>${all.filter((x) => x.done).length}/${all.length}</span></button></div>`;
  $('sort').options[0].textContent = world ? 'By country' : 'By area';
  for (const p of list) {
    const [outer, inner] = foldsOf(p, world);
    if (grouped && p.area !== area) { area = p.area; html += head(outer, area, cur.peaks.filter((x) => x.area === area)); }
    if (sorted && world) {
      const w = place(p), all = w.country !== was.country || w.range !== was.range ? cur.peaks.filter((x) => place(x).country === w.country) : [];
      if (w.country !== was.country) html += head(outer, w.country, all);
      if (all.length && all.some((x) => place(x).range) && (finding || !folds.has(outer))) html += head(inner, w.range, all.filter((x) => place(x).range === w.range), ' range');
      was = w;
    }
    if (!finding && (grouped || (sorted && world)) && (folds.has(outer) || folds.has(inner))) continue;
    html += `<div class="row${p.id === sel ? ' on' : ''}" data-id="${esc(p.id)}"><button type="button" class="open" data-open>${artTag(p)}<span><b>${esc(p.name)}</b><small>${esc(facts(p))}</small></span></button>
      <button type="button" class="tick" role="checkbox" aria-checked="${!!p.done}" aria-label="${esc(p.name)} climbed">${CHECK}</button></div>`;
  }
  if (!list.length) html = cur.peaks.length ? `<div class="empty"><p>No summits match.</p><button type="button" data-clear>Clear search and filters</button></div>` : `<div class="empty"><p>${!cur.auto ? 'This list is empty.' : cur.id === 'all-climbed' ? 'Nothing climbed yet. Tick off a summit on any of your lists and it shows up here.' : store.data.lists.length ? 'Nothing left to climb on your lists.' : 'Nothing here yet. Summits you have not climbed on any of your lists show up here.'}</p><button type="button" class="hot" data-add>Add summits</button></div>`;
  const top = $('rows').scrollTop; $('rows').innerHTML = html; $('rows').scrollTop = top; paintIn($('rows'));
}

function renderTally() {
  const done = cur.peaks.filter((p) => p.done), m = done.reduce((s, p) => s + (p.ele ?? 0), 0), top = done.reduce((a, p) => ((p.ele ?? 0) > (a?.ele ?? 0) ? p : a), null);
  $('n-done').textContent = done.length; $('n-all').textContent = cur.peaks.length; $('tab-count').textContent = `${done.length}/${cur.peaks.length}`;
  $('n-sub').textContent = top ? `Highest: ${top.name}, ${top.ele.toLocaleString('en-CA')} m` : cur.peaks.length ? 'Tick your first one off' : '';
  // every summit is a little mountain, as tall as its real height
  const n = cur.peaks.length || 1, es = cur.peaks.map((p) => p.ele ?? 0).filter(Boolean), lo = Math.min(...es, 9000) - 350, hi = Math.max(...es, 1), w = 380 / n;
  $('skyline').innerHTML = `<svg viewBox="0 0 380 72" preserveAspectRatio="none" shape-rendering="crispEdges">${cur.peaks.map((p, i) => [p, i]).sort((a, b) => !!a[0].done - !!b[0].done).map(([p, i]) => {
    const h = p.ele ? 14 + 54 * ((p.ele - lo) / (hi - lo || 1)) : 14, x = i * w, c = x + w / 2, o = Math.max(w * 1.15, 6);
    return `<path data-id="${esc(p.id)}" class="${p.done ? 'done' : ''}" d="M${(c - o).toFixed(1)} 72L${c.toFixed(1)} ${(72 - h).toFixed(1)}L${(c + o).toFixed(1)} 72z"><title>${esc(p.name)}</title></path>`;
  }).join('')}</svg>`;
  $('skyline').setAttribute('aria-label', `${done.length} of ${cur.peaks.length} summits climbed, ${m.toLocaleString('en-CA')} metres of summit height in total`);
  $('cart-title').textContent = cur.name; $('cart-sub').textContent = es.length ? `${cur.peaks.length} ${cur.peaks.length === 1 ? 'summit' : 'summits'}, up to ${Math.max(...es).toLocaleString('en-CA')} m` : '';
}

function renderWall() {
  if (view !== 'wall') return;
  const from = cur.id === 'shared' ? featured : source(cur) ?? featured;
  $('wall').innerHTML = `<img class="hero" alt="Pixel art view for the list ${esc(from.name)}" src="assets/art/hero-${from === featured ? '' : from.id + '-'}${theme()}.png">` + shown().map((p) => `<button type="button" class="print" data-id="${esc(p.id)}">${artTag(p)}${p.done ? '<span class="stamp">Climbed</span>' : ''}<b>${esc(p.name)}</b><span>${esc(facts(p))}</span></button>`).join('');
  paintIn($('wall'));
}

function renderCard() {
  const p = peak(sel), el = $('card'); if (!p) { el.hidden = true; return; }
  const safe = /^https?:\/\//i.test(p.url ?? '') ? p.url : '';
  el.hidden = false;
  el.innerHTML = `${artTag(p)}${p.done ? '<span class="stamp">Climbed</span>' : ''}<button type="button" class="x" data-x aria-label="Close">X</button><div class="card-in"><h2>${esc(p.name)}</h2>
    <dl class="facts">${[['Height', p.ele && `${p.ele.toLocaleString('en-CA')} m`], ['Route', p.km && `${p.km} km`], ['Gain', p.gain && `${p.gain.toLocaleString('en-CA')} m`], ['Area', p.area || Object.values(place(p)).reverse().filter(Boolean).join(', ')]].filter(([, v]) => v).map(([k, v]) => `<div><dt>${k}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl>
    ${p.tip ? `<p class="warn">${esc(p.tip)}</p>` : ''}
    <div class="row2"><button type="button" class="${p.done ? '' : 'hot'}" data-done>${p.done ? 'Mark as not climbed' : 'Mark as climbed'}</button>${safe ? `<a class="btn" href="${esc(safe)}" target="_blank" rel="noopener">${/alltrails\.com/.test(safe) ? 'AllTrails route' : 'More info'}</a>` : ''}</div>
    ${p.lat == null ? '<button type="button" data-place>Place it on the map</button>' : ''}
    ${p.done ? `<label>Date climbed<input type="date" data-date value="${esc(p.date)}"></label>` : ''}
    ${cur.id !== 'shared' && (!cur.preset || (cur.id === 'featured' && editing)) ? `<label>Notes (only in this browser)<textarea data-note>${esc(p.note)}</textarea></label>` : ''}
    ${isOwn() ? '<button type="button" data-del>Remove from this list</button>' : ''}</div>`;
  paintIn(el);
}

function renderBanner() {
  const b = $('banner'); b.hidden = true; b.classList.toggle('slim', cur.id === 'shared');
  if (cur.id === 'shared') { b.hidden = !!cur.hush; b.innerHTML = `<p>Shared list, not saved yet.</p><button type="button" class="hot" data-b="save">Save a copy</button><button type="button" data-b="home">Back to ${esc(featured.name)}</button><button type="button" class="x" data-b="hush" aria-label="Close this message">X</button>`; }
  else if (newSummits(cur).length) { const n = newSummits(cur).length; b.hidden = false; b.innerHTML = `<p>${n} ${n === 1 ? 'summit has' : 'summits have'} been added to "${esc(source(cur).name)}" since you copied it.</p><button type="button" class="hot" data-b="grow">Add to my list</button><button type="button" data-b="skip">No thanks</button>`; }
  else if (cur.id === 'featured' && editing) {
    const now = doneMap(cur.peaks), dirty = !same(now, published.done), sent = dirty && store.data.progress.featured?.sent === JSON.stringify(now);
    if (dirty) { b.hidden = false; b.innerHTML = `<p>${sent ? 'Sent to GitHub. The public page updates about a minute after you submit the issue.' : 'You have changes to the public list that only this browser can see.'}</p><button type="button" class="${sent ? '' : 'hot'}" data-b="publish">${sent ? 'Send again' : 'Publish to the public page'}</button><button type="button" data-b="revert">Discard changes</button>`; }
  }
}

function renderLists() {
  const opt = (l) => `<option value="${esc(l.id)}">${esc(l.name)}</option>`, group = (name, ls) => `<optgroup label="${esc(name)}">${ls.map(opt).join('')}</optgroup>`;
  $('lists').innerHTML = (cur.id === 'shared' ? `<option value="shared">${esc(cur.name)} (shared)</option>` : '') + group('Your lists', [...Object.entries(AUTO).map(([id, name]) => ({ id, name })), ...store.data.lists, { id: '+', name: 'Add a new list...' }, ...(store.data.lists.length ? [{ id: '-', name: 'Remove lists...' }] : [])])
    + [...new Set(lists.map((l) => l.group))].map((g) => group(g, lists.filter((l) => l.group === g))).join('');
  $('lists').value = cur.id;
  const l = cur.preset && preset(cur.id), link = (u, t) => `<a href="${esc(u)}" target="_blank" rel="noopener">${esc(t)}</a>`;
  const credit = `Peaks &copy; ${link('https://www.openstreetmap.org/copyright', 'OpenStreetMap contributors')}. Pictures drawn from ${link('https://registry.opendata.aws/terrain-tiles/', 'Terrain Tiles')} and ${link('https://registry.opendata.aws/copernicus-dem/', 'Copernicus DEM')} &copy; DLR, Airbus. Countries: ${link('https://ethanlabbe.github.io/country-tracker/', 'Country Ledger')}.`;
  const routes = l && l.peaks.filter((p) => /alltrails\.com/.test(p.url ?? '')).length;
  $('foot').innerHTML = l
    ? `${esc(l.about)} ${routes ? `${routes} of ${l.peaks.length} have a public AllTrails page, found by web search on ${niceDate(l.checked)}.` : 'No AllTrails pages were found for these, so the links go to Wikipedia.'} ${l.peaks.some((p) => p.km) ? 'Lengths are approximate.' : ''} ${l.check ? `Check ${link(...l.check)} before you go.` : ''} ${credit}`
    : `${cur.auto ? `Every summit you have ${cur.id === 'all-climbed' ? 'climbed' : 'not climbed yet'} on your own lists, kept up to date for you.` : 'Saved only in this browser.'} <a href="#" data-f="csv">Download as CSV</a>${isOwn() ? ' · <a href="#" data-f="rename">Rename</a> · <a href="#" data-f="delete">Remove list</a>' : ''}<br>${credit}`;
}

function refresh() { if (regather()) map?.setPeaks(cur.peaks, { fit: false }); renderTally(); renderRows(); renderWall(); renderCard(); renderBanner(); map?.refresh(cur.peaks); }
function renderAll(fit) { regather(); map?.setPeaks(cur.peaks, { fit }); renderLists(); refresh(); document.title = `${cur.name} | Summit Ledger`; }

function select(id, fly = true) {
  // on a phone the map covers the list: closing the card goes back to where you tapped the summit
  const back = !id && phone.matches && view === 'map' ? cameFrom : null; if (id && view !== 'map') { const was = view; setView('map'); cameFrom = was; }
  sel = id; let on;
  if (id) { const folds = new Set(store.data.folds), n = folds.size; foldsOf(peak(id)).forEach((k) => folds.delete(k)); if (folds.size < n) { setFolds(folds); renderRows(); } }   // picked on the map: open its group
  document.querySelectorAll('.row').forEach((r) => { r.classList.toggle('on', r.dataset.id === id); if (r.dataset.id === id) on = r; });
  if (on && !phone.matches) on.scrollIntoView({ block: 'nearest' });
  renderCard(); map?.select(id, fly && !!id); if (back) setView(back);
}
/** map, list or wall. The list tab only exists on phones: on a wide screen the list is always beside the map or the gallery. */
function setView(v) {
  view = v; cameFrom = null; document.querySelector('.sheet').dataset.view = v; $('wall').hidden = v !== 'wall';
  for (const k of ['map', 'list', 'wall']) $('view-' + k).setAttribute('aria-pressed', v === k);
  renderWall(); if (v === 'map') map?.shown();
}
const menu = (open) => { $('tools').classList.toggle('open', open); $('menu').setAttribute('aria-expanded', open); };

// ---- dialogs and messages ----------------------------------------------------------
function dialog(html, acts = {}, ready) {
  const d = $('dlg'); d.innerHTML = `<div class="dlg"><button type="button" class="x" data-a="x" aria-label="Close">X</button>${html}</div>`;
  d.querySelector('h2').id = 'dlg-title';
  d.onclick = (e) => { const a = e.target.closest('[data-a]')?.dataset.a; if (a === 'x' || e.target === d) closeDialog(); else if (a) acts[a]?.(e); };
  if (!d.open) d.showModal(); ready?.(d);
}
const closeDialog = () => { if ($('dlg').open) $('dlg').close(); };
let toastT; function toast(msg, act, fn) { const t = $('toast'); t.textContent = msg; if (act) { const b = document.createElement('button'); b.type = 'button'; b.textContent = act; b.onclick = () => { t.classList.remove('show'); fn(); }; t.append(b); } t.classList.add('show'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('show'), act ? 12000 : 4200); }
const askFiles = (accept, multiple, then) => { const f = $('file'); f.accept = accept; f.multiple = multiple; f.value = ''; f.onchange = () => f.files.length && then([...f.files]); f.click(); };
function download(name, text, type) { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([type === 'text/csv' ? '\ufeff' : '', text], { type }));   // the mark tells Excel it is UTF-8, or it garbles accents
  a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000); }
function dropzone(el, then) {
  el.ondragover = (e) => { e.preventDefault(); el.classList.add('over'); }; el.ondragleave = () => el.classList.remove('over');
  el.ondrop = (e) => { e.preventDefault(); el.classList.remove('over'); if (e.dataTransfer.files.length) then([...e.dataTransfer.files]); };
}

// ---- removing lists -------------------------------------------------------------------
function removeLists(gone) {
  const at = gone.map((l) => [store.data.lists.indexOf(l), l]).sort((a, b) => a[0] - b[0]), was = cur.id, what = gone.length === 1 ? `"${gone[0].name}"` : `${gone.length} lists`;
  store.data.lists = store.data.lists.filter((l) => !gone.includes(l)); persist();
  if (gone.includes(cur)) openList('featured'); else renderAll(false);
  toast(`${what} removed.`, 'Undo', () => { for (const [i, l] of at) store.data.lists.splice(i, 0, l); persist(); if (gone.some((l) => l.id === was)) openList(was); else renderAll(false); });
}
function removeDialog() {
  const mine = store.data.lists;
  dialog(`<h2>Remove lists</h2><p>Tick the lists you want to remove from this browser. Climbs that are on no other list of yours go with them.</p>
    <div class="found">${mine.map((l, i) => `<div><input type="checkbox" id="rm${i}" data-i="${i}"${l === cur ? ' checked' : ''}><label for="rm${i}">${esc(l.name)}</label><small>${l.peaks.filter((p) => p.done).length} of ${l.peaks.length} climbed</small></div>`).join('')}</div>
    <div class="acts"><button type="button" class="hot" data-a="rm">Remove</button><button type="button" data-a="x">Cancel</button></div>`, {
    rm: () => { const gone = [...$('dlg').querySelectorAll('[data-i]:checked')].map((c) => mine[+c.dataset.i]); if (!gone.length) return toast('Tick at least one list first.'); closeDialog(); removeLists(gone); },
  });
}

// ---- adding a list --------------------------------------------------------------------
function importDialog(prefill = '') {
  const own = isOwn();
  dialog(`<h2>Add a list</h2>
    <div class="box" id="drop"><p>Drop a CSV, TXT or JSON file here, or choose one. In Excel or Google Sheets, save as CSV first.</p><div class="acts"><button type="button" data-a="file">Choose a file</button><button type="button" data-a="sample">Get a sample CSV</button></div></div>
    <label class="field">Or type or paste one summit per line<textarea id="txt" spellcheck="false" placeholder="Mount Temple, done, 2026-08-14&#10;Mount Assiniboine, to climb&#10;[x] Ha Ling Peak">${esc(prefill)}</textarea></label>
    <label class="field">Lines with no status are<select id="assume"><option value="todo">to climb</option><option value="done">climbed</option></select></label>
    <label class="field">Add them to<select id="into"><option value="new">a new list</option>${own ? `<option value="cur">${esc(cur.name)}</option>` : ''}</select></label>
    <div class="acts"><button type="button" class="hot" data-a="go">Find these summits</button></div>`, {
    file: () => askFiles('.csv,.txt,.tsv,.json,.md,text/plain,text/csv,application/json', false, readIn),
    sample: () => download('summits-sample.csv', 'name,status,date,latitude,longitude,elevation,country,range\nHa Ling Peak,done,2026-07-18,,,,,\nMount Temple,to climb,,,,,,\nMy local hill,to climb,,51.05,-115.30,1650,Canada,Canadian Rockies\n', 'text/csv'),
    go: async () => {
      let rows; try { rows = parseList($('txt').value); } catch { return toast('That JSON could not be read. Check it, or use CSV.'); }
      if (!rows.length) return toast('Type or upload at least one summit first.');
      const assume = $('assume').value === 'done', into = $('into').value;
      reviewImport(await locate(rows, $('dlg').querySelector('[data-a=go]')), assume, into);
    },
  }, () => dropzone($('drop'), readIn));
}
async function readIn([f]) {
  if (/\.(xlsx?|numbers)$/i.test(f.name)) return toast('That is a spreadsheet file. Save it as CSV and upload the CSV.');
  if (/\.(gpx|tcx|kml)$/i.test(f.name)) return readTracks([f]);
  if (f.size > 2e6) return toast('That file is over 2 MB, too big for a list of summits.');
  const text = decode(await f.arrayBuffer()); $('txt').value = text; $('txt').dataset.name = f.name.replace(/\.\w+$/, '');
  if (text.includes('\ufffd')) toast('Some accented letters were already lost in this file. Fix the names marked \ufffd below, or save it again as "CSV UTF-8".', 'OK', () => {});
  else toast(`${f.name} loaded. Check it, then find the summits.`);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function lookup(name) {
  const u = `https://nominatim.openstreetmap.org/search?format=jsonv2&limit=10&extratags=1&addressdetails=1&accept-language=en&q=${encodeURIComponent(name)}`;
  const hits = (await (await fetch(u)).json()).filter((h) => h.category === 'natural' && ['peak', 'volcano', 'ridge', 'hill', 'mountain_range', 'arete', 'rock'].includes(h.type));
  const h = hits.find((x) => x.type === 'peak' || x.type === 'volcano') ?? hits[0]; if (!h) return null;
  return { name: h.name || name, lat: +(+h.lat).toFixed(5), lon: +(+h.lon).toFixed(5), ele: Math.round(parseFloat(h.extratags?.ele)) || null, country: h.address?.country ?? '', where: h.display_name.split(', ').slice(1).filter((s) => !/^[A-Z0-9 -]*\d[A-Z0-9 -]*$/.test(s)).slice(-3).join(', ') };
}

/** default lists first, then the bundled Rockies peaks, then OpenStreetMap search at one request a second */
async function locate(rows, btn) {
  // names repeat around the world, so the default list that knows the most of them gets the first say
  const inLists = lists.map((l) => { const find = matcher(l.peaks); return { l, find, n: rows.filter((r) => find(r.name)).length }; }).filter((m) => m.n).sort((a, b) => b.n - a.n);
  const inGaz = matcher(gazetteer.map(([name, lat, lon, ele]) => ({ name, lat, lon, ele }))), out = []; let asked = 0;
  btn.disabled = true;
  for (const [i, r] of rows.entries()) {
    btn.textContent = `Finding ${i + 1} of ${rows.length}...`;
    const m = inLists.find((x) => x.find(r.name)), f = m?.find(r.name), g = f ? null : inGaz(r.name); let hit = null;
    if (r.lat != null) hit = { lat: r.lat, lon: r.lon, ele: r.ele, where: 'from your file' };
    else if (f) { const { note, ...rest } = f; hit = { ...rest, tip: note, where: [...new Set([f.area, m.l.region])].join(', ') }; }
    else if (g) hit = { ...g, country: 'Canada', range: 'Canadian Rockies', where: 'Canadian Rockies' };
    else if (asked < 150) { if (asked++) await sleep(1100); try { hit = await lookup(r.name); } catch { /* offline or busy: leave unplaced */ } }
    if (!$('dlg').open) throw new Error('cancelled');
    out.push({ ...r, hit });
  }
  return out;
}

function reviewImport(found, assume, into) {
  const name = $('txt')?.dataset.name ?? 'My peaks', miss = found.filter((f) => !f.hit).length;
  dialog(`<h2>${found.length} ${found.length === 1 ? 'summit' : 'summits'}</h2><p>${miss ? `${miss} could not be found by name. They still go on the list, and you can place them on the map later.` : 'All of them were found.'} Check the places: some mountains share a name.</p>
    ${into === 'new' ? `<label class="field">List name<input type="text" id="lname" maxlength="60" value="${esc(name)}"></label>` : ''}
    <div class="found">${found.map((f, i) => `<div><input type="checkbox" checked data-i="${i}" aria-label="Add ${esc(f.name)}"><span>${esc(f.name)}<br><small class="${f.hit ? '' : 'bad'}">${f.hit ? esc([f.hit.name && norm(f.hit.name) !== norm(f.name) ? f.hit.name : '', f.hit.where, f.hit.ele ? f.hit.ele + ' m' : ''].filter(Boolean).join(', ')) : 'not found'}</small></span><small>${f.status ?? assume ? 'climbed' : 'to climb'}</small></div>`).join('')}</div>
    <div class="acts"><button type="button" class="hot" data-a="add">Add to ${into === 'new' ? 'a new list' : 'this list'}</button><button type="button" data-a="back">Back</button></div>`, {
    back: () => importDialog(),
    add: () => {
      const keep = [...$('dlg').querySelectorAll('[data-i]:checked')].map((c) => found[+c.dataset.i]), target = into === 'new' ? [] : cur.peaks, ids = new Set(target.map((p) => p.id)), known = matcher(target);
      for (const f of keep) {
        const { where, ...h } = f.hit ?? { lat: null, lon: null }, done = f.status ?? assume, old = known(f.name);
        const spot = f.country || f.range ? { country: f.country ?? '', range: f.range ?? '' } : {};
        if (old) { Object.assign(old, spot); if (done) { old.done = true; old.date = f.date || old.date; } continue; }
        const nm = h.art ? h.name : f.name; let id = h.art ? h.id : slug(nm); const base = id; for (let n = 2; ids.has(id); n++) id = `${base}-${n}`; ids.add(id);
        target.push({ ...h, ...spot, art: !!h.art && id === h.id, id, name: nm, ele: f.ele ?? h.ele ?? null, url: f.url || h.url || '', done: !!done, date: done ? f.date : '', note: f.note });
      }
      const label = $('lname')?.value; closeDialog();
      if (into === 'new') newList(label, target); else { persist(); renderAll(true); }
      toast(`${keep.length} ${keep.length === 1 ? 'summit' : 'summits'} added.`);
    },
  });
}

// ---- AllTrails sync: recorded tracks in, climbed summits out ---------------------------------
const TRACK = /\.(gpx|tcx|kml)$/i;
async function syncDialog() {
  const can = 'showDirectoryPicker' in window, dir = can ? await kv.get('folder') : null;
  dialog(`<h2>AllTrails sync</h2>
    <p>Download a recorded hike from AllTrails as GPX. If the track goes over a summit on your list, it is ticked off with the date. Tracks are read in this browser and never uploaded.</p>
    ${can ? `<div class="box"><h3>Automatic: link a folder</h3><p>${dir ? `Linked to <b>${esc(dir.name)}</b>. New tracks are picked up whenever you open this page.` : 'Make a folder such as Downloads/AllTrails and link it once. New tracks in it are picked up whenever you open this page.'}</p><div class="acts"><button type="button" class="${dir ? '' : 'hot'}" data-a="link">${dir ? 'Link a different folder' : 'Link a folder'}</button>${dir ? '<button type="button" class="hot" data-a="scan">Check now</button><button type="button" data-a="unlink">Unlink</button>' : ''}</div></div>` : ''}
    <div class="box" id="drop"><h3>One-off: add tracks</h3><p>Drop GPX, TCX or KML files here.</p><button type="button" data-a="tracks">Choose track files</button></div>
    <div><h3>Where to find the file</h3><ol><li>Open alltrails.com in a browser and go to your profile, then Activities.</li><li>Open a hike, then the three-dot menu, then Download route.</li><li>Choose GPX track and save it.</li></ol></div>
    <div><h3>Already have a long history?</h3><p>Copy the names from your completed list on AllTrails, paste them, and set lines with no status to climbed.</p><p><button type="button" data-a="paste">Paste names</button></p></div>
    <p class="muted">AllTrails has no public API and its terms forbid automated access, so this page cannot log in and fetch hikes for you.</p>`, {
    link: () => canEdit(async () => {
      let h; try { h = await showDirectoryPicker({ id: 'alltrails', mode: 'read' }); } catch (e) { if (e.name !== 'AbortError') toast('That folder could not be opened. Try a folder inside Downloads.'); return; }
      await kv.set('folder', h); await kv.del('seen'); closeDialog(); await scanFolder(h, true);
    }),
    scan: async () => { if ((await dir.requestPermission({ mode: 'read' })) === 'granted') { closeDialog(); scanFolder(dir, true); } else toast('The browser needs permission to read that folder.'); },
    unlink: async () => { await kv.del('folder'); await kv.del('seen'); syncDialog(); },
    tracks: () => askFiles('.gpx,.tcx,.kml', true, readTracks), paste: () => { importDialog(); $('assume').value = 'done'; if ([...$('into').options].some((o) => o.value === 'cur')) $('into').value = 'cur'; $('txt').focus(); },
  }, () => dropzone($('drop'), readTracks));
}

async function readTracks(files) {
  const hits = [], bad = []; let read = 0;
  for (const f of files) {
    if (!TRACK.test(f.name)) { bad.push(f.name); continue; }
    try { const t = parseTrack(await f.text()); if (!t.points.length) throw 0; read++; summitsOn(t.points, cur.peaks, 250).forEach((h) => hits.push({ ...h, near: h.metres > 120, id: h.peak.id, file: t.name || f.name, recorded: t.recorded })); } catch { bad.push(f.name); }
  }
  const best = new Map(); for (const h of hits) { const o = best.get(h.id); if (!o || (o.near && !h.near) || (o.near === h.near && h.date && (!o.date || h.date < o.date))) best.set(h.id, h); }
  const list = [...best.values()].sort((a, b) => a.near - b.near), reached = list.filter((h) => !h.near).length, skip = bad.length ? `<p class="warn">Could not read: ${esc(bad.join(', '))}. FIT files are not supported.</p>` : '';
  if (!list.length) return dialog(`<h2>No summits found</h2><p>${read} ${read === 1 ? 'track' : 'tracks'} read. None came near a summit on "${esc(cur.name)}".</p>${skip}<div class="acts"><button type="button" data-a="x">Close</button></div>`);
  dialog(`<h2>${reached || 'No'} ${reached === 1 ? 'summit' : 'summits'} reached</h2>${skip}${list.length > reached ? '<p class="warn">Near misses are listed last and start unticked. Tick them only if you stood on top.</p>' : ''}${list.some((h) => !h.recorded) ? '<p class="warn">Files with no times may be planned routes, not hikes you recorded. Those start unticked.</p>' : ''}
    <div class="found">${list.map((h, i) => `<div><input type="checkbox" data-i="${i}" ${h.recorded && !h.near ? 'checked' : ''} aria-label="Tick off ${esc(h.peak.name)}"><span>${esc(h.peak.name)}<br><small>${esc(h.file)}, ${h.near ? `near miss, ${h.metres} m away` : `passed within ${h.metres} m`}</small></span><small>${h.peak.done ? 'already climbed' : esc(niceDate(h.date) || 'no date')}</small></div>`).join('')}</div>
    <div class="acts"><button type="button" class="hot" data-a="ok">Tick these off</button></div>`, {
    ok: () => { const pick = [...$('dlg').querySelectorAll('[data-i]:checked')].map((c) => list[+c.dataset.i]); closeDialog(); if (pick.length) canEdit(() => { applyHits(cur.peaks, pick); pick.map((h) => peak(h.id)).filter(Boolean).forEach(mirror); persist(); refresh(); toast(`${pick.length} ticked off.`); }); },
  });
}
const applyHits = (peaks, hits) => hits.filter((h) => { const p = peaks.find((x) => x.id === h.id); if (!p || (p.done && p.date)) return false; p.done = true; p.date = h.date || p.date; return true; });

async function scanFolder(dir, loud) {
  const seen = new Set((await kv.get('seen')) ?? []), tracks = []; let bad = 0;
  const walk = async (d, depth, at) => { for await (const [n, h] of d.entries()) { if (h.kind === 'directory') { if (depth < 2) await walk(h, depth + 1, at + n + '/'); } else if (TRACK.test(n)) {
    const f = await h.getFile(), key = `${at}${n}|${f.lastModified}`; if (seen.has(key)) continue;
    try { const t = parseTrack(await f.text()); if (t.recorded) tracks.push(t); } catch { bad++; } seen.add(key); } } };
  try { await walk(dir, 0, ''); } catch { return loud && toast('That folder could not be read. Link it again.'); }
  // every list this person owns is kept up to date, not only the open one
  const before = JSON.stringify([store.data.lists, store.data.progress]), feat = editing ? (cur.id === 'featured' ? cur : presetList('featured')) : null, names = new Set();
  for (const l of [...store.data.lists, ...(feat ? [feat] : [])]) {
    const best = new Map(); for (const t of tracks) for (const h of summitsOn(t.points, l.peaks)) { const o = best.get(h.peak.id); if (!o || h.date < o.date) best.set(h.peak.id, { ...h, id: h.peak.id }); }
    applyHits(l.peaks, [...best.values()]).forEach((h) => names.add(h.peak.name));
  }
  if (feat && names.size) store.data.progress.featured = { ...store.data.progress.featured, done: doneMap(feat.peaks), base: published.updated };
  store.save(); await kv.set('seen', [...seen].slice(-5000));
  if (names.size) { refresh(); toast(`AllTrails sync: ${[...names].slice(0, 3).join(', ')}${names.size > 3 ? ` and ${names.size - 3} more` : ''} ticked off.`, 'Undo', () => { [store.data.lists, store.data.progress] = JSON.parse(before); store.save(); openList(cur.id, { fit: false }); }); }
  else if (loud) toast(`Folder linked. ${tracks.length} new ${tracks.length === 1 ? 'track' : 'tracks'} read, no new summits.${bad ? ` ${bad} unreadable.` : ''}`);
}

// ---- share and publish --------------------------------------------------------------------------
async function shareDialog() {
  const base = location.origin + location.pathname, isPublic = cur.preset && (cur.id !== 'featured' || same(doneMap(cur.peaks), published.done));
  const url = isPublic ? base + (cur.id === 'featured' ? '' : `#list=${cur.id}`) :`${base}#s=${await packList(cur.name, cur.peaks)}`;
  dialog(`<h2>Share "${esc(cur.name)}"</h2><p>${isPublic ? 'This link opens the default list.' : 'The link holds a snapshot of the list: names, status and dates. Notes are left out. Send a new link after you climb more.'}</p>
    <label class="field">Link<input type="text" id="url" readonly value="${esc(url)}"></label><div class="acts"><button type="button" class="hot" data-a="copy">Copy link</button><button type="button" data-a="csv">Download as CSV</button></div>`, {
    copy: async () => { try { await navigator.clipboard.writeText(url); toast('Link copied.'); } catch { $('url').select(); toast('Press Ctrl+C to copy.'); } }, csv: saveCsv,
  }, () => $('url').select());
}
const saveCsv = () => download(`${slug(cur.name)}.csv`, toCsv(cur.peaks.map((p) => ({ ...p, ...place(p) }))), 'text/csv');

function publish() {
  const now = doneMap(cur.peaks), lines = Object.entries(now).map(([id, d]) => (d ? `${id} ${d}` : id));
  const body = `Submit this issue to update the public page. Only the repository owner's issues are used.\n\n\`\`\`\n${lines.join('\n') || 'none'}\n\`\`\`\n`;
  window.open(`https://github.com/${cfg.repo}/issues/new?title=${encodeURIComponent('[progress] ' + lines.length + ' climbed')}&body=${encodeURIComponent(body)}`, '_blank', 'noopener');
  store.data.progress.featured = { done: now, base: published.updated, sent: JSON.stringify(now) }; store.save(); renderBanner();
}

// ---- events ----------------------------------------------------------------------------------------
function wire() {
  $('lists').onchange = (e) => { const v = e.target.value; if (v === '+') { e.target.value = cur.id; importDialog(); } else if (v === '-') { e.target.value = cur.id; removeDialog(); } else if (v !== 'shared') openList(v); };
  $('open-import').onclick = () => importDialog(); $('open-sync').onclick = syncDialog; $('open-share').onclick = shareDialog;
  $('view-map').onclick = () => setView('map'); $('view-list').onclick = () => setView('list'); $('view-wall').onclick = () => setView('wall');
  $('menu').onclick = () => menu(!$('tools').classList.contains('open'));
  document.addEventListener('click', (e) => { if (!e.target.closest('#menu')) menu(false); });
  document.querySelector('.skip').onclick = () => phone.matches && setView('list');
  phone.addEventListener('change', () => { if (!phone.matches && view === 'list') setView('map'); else map?.map.resize(); });
  $('fit').onclick = () => map?.fit(cur.peaks); $('tilt').onclick = (e) => { const on = e.currentTarget.getAttribute('aria-pressed') !== 'true'; e.currentTarget.setAttribute('aria-pressed', on); map?.tilt(on); };
  const label = () => { $('theme').textContent = theme() === 'day' ? 'Night' : 'Day'; }; label();
  $('theme').onclick = () => { const t = theme() === 'day' ? 'night' : 'day'; document.documentElement.dataset.theme = t; store.data.theme = t; store.save(); label(); map?.setTheme(t); renderWall(); };
  for (const id of ['q', 'show', 'sort']) $(id).oninput = () => { renderRows(); renderWall(); };
  $('rows').onclick = (e) => {
    if (e.target.closest('[data-clear]')) { $('q').value = ''; $('show').value = 'all'; renderRows(); return renderWall(); }
    if (e.target.closest('[data-add]')) return importDialog();
    const key = e.target.closest('[data-fold]')?.dataset.fold;
    if (key) {
      const folds = new Set(store.data.folds); if (!folds.delete(key)) folds.add(key); setFolds(folds); renderRows();
      const h = [...$('rows').querySelectorAll('[data-fold]')].find((x) => x.dataset.fold === key); h.focus({ preventScroll: true }); return h.parentNode.scrollIntoView({ block: 'nearest' });
    }
    const zoom = e.target.closest('[data-zoom]')?.dataset.zoom;
    if (zoom) {
      const world = worldwide(), there = cur.peaks.filter((p) => p.lat != null && foldsOf(p, world).includes(zoom));
      if (!there.length) return toast('None of these summits are on the map yet.');
      if (sel) select(null); if (view !== 'map') setView('map'); return map?.fit(there, 1300);
    }
    const id = e.target.closest('.row')?.dataset.id; if (!id) return;
    if (e.target.closest('.tick')) setDone(id, !peak(id).done); else if (e.target.closest('[data-open]')) select(id);
  };
  $('skyline').onclick = (e) => { const id = e.target.closest('path')?.dataset.id; if (id) select(id); };
  $('wall').onclick = (e) => { const id = e.target.closest('.print')?.dataset.id; if (id) select(id); };
  $('card').onclick = async (e) => {
    const p = peak(sel); if (!p) return;
    if (e.target.closest('[data-x]')) select(null); else if (e.target.closest('[data-done]')) setDone(p.id, !p.done);
    else if (e.target.closest('[data-del]')) { const i = cur.peaks.indexOf(p); cur.peaks.splice(i, 1); (cur.skip ??= []).push(p.id); persist(); sel = null; renderAll(false); toast(`${p.name} removed.`, 'Undo', () => { cur.peaks.splice(i, 0, p); persist(); renderAll(false); }); }
    else if (e.target.closest('[data-place]')) canEdit(async () => { if (!map) return; $('card').hidden = true; toast(`Click the map where ${p.name} is.`); const at = await map.pick(); for (const q of p.src ?? [p]) Object.assign(q, at); persist(); renderAll(false); select(p.id, false); });
  };
  $('card').onchange = (e) => {
    const p = peak(sel); if (!p) return;
    if (e.target.matches('[data-date]')) { const v = cleanDate(e.target.value); canEdit(() => { const q = peak(p.id); if (!q) return; q.done = true; q.date = v; mirror(q); persist(); refresh(); }); }
    if (e.target.matches('[data-note]')) { p.note = e.target.value.slice(0, 500); if (p.noteOf) p.noteOf.note = p.note; persist(); }
  };
  $('banner').onclick = (e) => {
    const b = e.target.closest('[data-b]')?.dataset.b;
    if (b === 'grow') { const l = source(cur); cur.peaks.push(...newSummits(cur).map(blankCopy)); cur.from = l.id; persist(); renderAll(true); }
    if (b === 'skip') { cur.skip = [...(cur.skip ?? []), ...newSummits(cur).map((p) => p.id)]; persist(); renderBanner(); }
    if (b === 'hush') { cur.hush = true; renderBanner(); $('lists').focus(); }   // until the link is opened again. Ticking a summit still offers to save
    if (b === 'save') newList(cur.name, cur.peaks); if (b === 'home') openList('featured'); if (b === 'publish') publish();
    if (b === 'revert') { const was = store.data.progress.featured; delete store.data.progress.featured; store.save(); openList('featured', { fit: false }); toast('Changes discarded.', 'Undo', () => { store.data.progress.featured = was; store.save(); openList('featured', { fit: false }); }); }
  };
  $('foot').onclick = (e) => {
    const f = e.target.closest('[data-f]')?.dataset.f; if (!f) return; e.preventDefault(); if (f === 'csv') saveCsv();
    if (f === 'rename') dialog(`<h2>Rename list</h2><label class="field">Name<input type="text" id="lname" maxlength="60" value="${esc(cur.name)}"></label><div class="acts"><button type="button" class="hot" data-a="ok">Rename</button></div>`, { ok: () => { cur.name = $('lname').value.trim() || cur.name; closeDialog(); persist(); renderAll(false); } });
    if (f === 'delete') removeLists([cur]);
  };
  document.addEventListener('keydown', (e) => { if (e.key !== 'Escape' || $('dlg').open) return; if ($('tools').classList.contains('open')) { menu(false); $('menu').focus(); } else if (sel) select(null); });
  window.addEventListener('hashchange', openShared);
}

async function openShared() {
  const direct = location.hash.match(/^#list=([a-z0-9-]+)$/)?.[1]; if (direct && preset(direct)) { openList(direct); return true; }
  if (!location.hash.startsWith('#s=')) return false;
  try {
    const { name, peaks } = await unpackList(location.hash.slice(3)), at = new Map(lists.flatMap((l) => l.peaks).map((p) => [`${p.lat},${p.lon}`, p])), ids = new Set();
    const rows = parseList(JSON.stringify(peaks.map((p) => ({ ...p, status: p.status ? 'done' : 'to climb' }))));   // same checks as an upload
    cur = { id: 'shared', name: name.slice(0, 60), peaks: rows.map((r) => { const f = at.get(`${r.lat},${r.lon}`); let id = f?.id ?? slug(r.name); while (ids.has(id)) id += '-b'; ids.add(id); const { note, ...base } = f ?? {}; return { ...base, ...r, art: !!f && id === f.id, tip: note, note: '', id, done: !!r.status }; }) };
    store.data.folds = store.data.folds?.filter((k) => !k.startsWith('shared/'));
    sel = null; $('card').hidden = true; renderAll(true); return true;
  } catch { toast('That share link is damaged. Ask for a new one.'); return false; }
}

async function start() {
  store.load();
  try { [cfg, lists, published, gazetteer] = await Promise.all(['config.json', 'data/lists.json', 'data/progress.json', 'data/gazetteer.json'].map(getJson)); featured = lists[0]; featured.id = 'featured'; for (const l of lists) for (const p of l.peaks) { p.country ??= l.country; p.range ??= l.range ?? (l.country && p.area); if (!known.get(p.id)?.country) known.set(p.id, p); } }
  catch (e) { console.error(e); $('rows').innerHTML = '<div class="empty"><p>The summit list could not be loaded. Check your connection and reload.</p></div>'; return; }
  // earlier versions let a browser edit the default list in place: move that work to a list of its own
  if (store.data.owner !== undefined) {
    const { featured: f, notes = {} } = store.data.progress, was = store.data.owner; delete store.data.owner;
    if (was && ((f && !same(f.done, published.done)) || Object.keys(notes).length)) {
      const done = f?.done ?? published.done, l = { id: uid(), name: 'My ' + featured.name, from: 'featured', peaks: featured.peaks.map((p) => ({ ...blankCopy(p), done: p.id in done, date: done[p.id] || '', note: notes[p.id] ?? '' })) };
      store.data.lists.push(l); store.data.active = l.id; store.data.progress = {};
    }
    store.save();
  }
  const mine = store.data.progress.featured;   // forget local edits once the public page has caught up
  if (mine && (same(mine.done, published.done) || (mine.sent === JSON.stringify(mine.done) && published.updated !== mine.base))) { delete store.data.progress.featured; store.save(); }
  wire(); setView('map');
  cur = editing ? presetList('featured') : listOf(store.data.active);
  if (!(await openShared())) renderAll(false);
  try {
    const { PeakMap } = await import('./map.js'); const fail = () => { $('map-fail').hidden = false; };
    map = new PeakMap($('map'), { theme: theme(), onSelect: (id) => select(id), onFail: fail }); window.__map = map; map.setPeaks(cur.peaks);
  } catch (e) { console.error(e); map = null; $('map-fail').hidden = false; }
  const dir = 'showDirectoryPicker' in window ? await kv.get('folder') : null;
  if (dir) { if ((await dir.queryPermission({ mode: 'read' })) === 'granted') scanFolder(dir, false); else toast('Check your AllTrails folder for new hikes?', 'Check', async () => { if ((await dir.requestPermission({ mode: 'read' })) === 'granted') scanFolder(dir, true); }); }
}
start();
