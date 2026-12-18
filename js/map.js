import * as ml from '../vendor/maplibre-gl.mjs';
import { DEM, surfaceTile } from './terrain.js';

const INK = {
  day: { paper: '#e9d9b0', water: '#9fc3c6', shore: '#4f7f8c', road: '#a8553a', casing: '#f7ecd0', path: '#7a5a3c' },
  night: { paper: '#1a1014', water: '#4a2438', shore: '#f0702c', road: '#ffb066', casing: '#2a1418', path: '#c9683a' },
};
ml.addProtocol('surface', async ({ url }) => {
  const [theme, z, x, y] = url.slice('surface://'.length).split('/');
  return { data: await surfaceTile(theme, +z, +x, +y) };
});

const ROAD = ['motorway', 'trunk', 'primary', 'secondary', 'tertiary'];
const style = (theme) => {
  const c = INK[theme], cls = ['get', 'class'], kind = (a) => ['match', cls, a, true, false];
  return {
    version: 8,
    sources: {
      dem: { type: 'raster-dem', tiles: [DEM], encoding: 'terrarium', tileSize: 256, maxzoom: 13, attribution: '<a href="https://registry.opendata.aws/terrain-tiles/">Terrain Tiles</a>' },
      surface: { type: 'raster', tiles: [`surface://${theme}/{z}/{x}/{y}`], tileSize: 256, maxzoom: 13 },
      omt: { type: 'vector', url: 'https://tiles.openfreemap.org/planet' },
    },
    layers: [
      { id: 'paper', type: 'background', paint: { 'background-color': c.paper } },
      { id: 'surface', type: 'raster', source: 'surface', paint: { 'raster-resampling': 'nearest', 'raster-fade-duration': 0 } },
      { id: 'halo', type: 'line', source: 'omt', 'source-layer': 'water', paint: { 'line-color': c.casing, 'line-width': ['interpolate', ['linear'], ['zoom'], 6, 0, 10, 6, 14, 12], 'line-opacity': 0.6 } },
      { id: 'water', type: 'fill', source: 'omt', 'source-layer': 'water', paint: { 'fill-color': c.water, 'fill-antialias': false } },
      { id: 'shore', type: 'line', source: 'omt', 'source-layer': 'water', minzoom: 8, paint: { 'line-color': c.shore, 'line-width': 2.4 } },
      { id: 'river', type: 'line', source: 'omt', 'source-layer': 'waterway', minzoom: 9, paint: { 'line-color': c.shore, 'line-width': ['match', cls, 'river', 3, 2] } },
      { id: 'path', type: 'line', source: 'omt', 'source-layer': 'transportation', minzoom: 12, filter: kind(['path', 'track']), paint: { 'line-color': c.path, 'line-width': 2, 'line-dasharray': [3, 2] } },
      { id: 'casing', type: 'line', source: 'omt', 'source-layer': 'transportation', minzoom: 8, filter: kind(ROAD), paint: { 'line-color': c.casing, 'line-width': ['match', cls, ['motorway', 'trunk'], 9, 7] } },
      { id: 'road', type: 'line', source: 'omt', 'source-layer': 'transportation', minzoom: 7, filter: kind(ROAD), paint: { 'line-color': c.road, 'line-width': ['match', cls, ['motorway', 'trunk'], 4.5, 3] } },
      { id: 'place', type: 'circle', source: 'omt', 'source-layer': 'place', paint: { 'circle-radius': 0, 'circle-opacity': 0 } },
      { id: 'lake', type: 'circle', source: 'omt', 'source-layer': 'water_name', paint: { 'circle-radius': 0, 'circle-opacity': 0 } },
    ],
    terrain: { source: 'dem', exaggeration: 1.35 },
  };
};

const PIN = '<svg viewBox="0 0 13 14" width="26" height="28" shape-rendering="crispEdges" aria-hidden="true">'
  + '<path class="pin-ink" d="M6 4h1v1h1v1h1v2h1v1h1v2h1v1h1v2H0v-2h1v-1h1V9h1V8h1V6h1V5h1z"/><path class="pin-body" d="M6 5h1v1h1v2h1v1h1v2h1v1h1v1H1v-1h1v-1h1V9h1V8h1V6h1z"/>'
  + '<path class="pin-snow" d="M6 5h1v1h1v2H7v1H6V8H5V6h1z"/><g class="pin-flag"><path class="pin-ink" d="M6 0h6v4H7v2H6z"/><path class="pin-cloth" d="M7 1h4v2H7z"/></g></svg>';

// The world has to be seen from straight above and a mountain from the side, so the tilt follows the zoom.
const ramp = (z, from, to) => { const t = Math.max(0, Math.min(1, (z - from) / (to - from))); return t * t * (3 - 2 * t); };
const least = (z) => 48 * ramp(z, 5.5, 9.5), most = (z) => 75 * ramp(z, 2, 6);
/** the tilt after zooming from z0 to z with tilt p. It only ever moves by its share of the zoom, so a tilt someone chose by hand is kept. */
export const lean = (p, z0, z) => (z > z0 ? Math.max(p, Math.min(least(z), p + least(z) - least(z0))) : z < z0 && p > most(z) ? (p * most(z)) / Math.max(most(z0), p) : p);

export class PeakMap {
  constructor(el, { theme, onSelect, onFail }) {
    this.onSelect = onSelect; this.marks = new Map(); this.names = []; this.theme = theme; this.tilted = true;
    const small = matchMedia('(max-width: 820px), (max-height: 520px) and (pointer: coarse)').matches; this.small = small;
    this.map = new ml.Map({
      container: el, style: style(theme), center: [-115.33, 50.92], zoom: small ? 9.2 : 10, pitch: 48, bearing: -14, maxPitch: 75, minZoom: -1,
      // the usual limit fills the height of the window with the world, which on a phone cuts off half the Seven Summits
      transformConstrain: (c, zoom) => ({ center: new ml.LngLat(c.lng, Math.max(-82, Math.min(82, c.lat))), zoom: Math.max(zoom, -0.5) }),
      pixelRatio: small ? 0.75 : 0.5, canvasContextAttributes: { antialias: false }, attributionControl: { compact: true }, fadeDuration: 0,
      transformCameraUpdate: (next) => (this.tilted && !this.driving ? { pitch: lean(next.pitch, this.z0 ?? next.zoom, next.zoom) } : {}),
    });
    // during a move next.pitch stays what it was at the start, so z0 has to be the zoom at the start. movestart comes a frame too late for that.
    this.map.on('moveend', () => { this.driving = false; this.z0 = this.map.getZoom(); });
    this.map.addControl(new ml.NavigationControl({ visualizePitch: true }), 'top-right');
    this.map.once('load', () => el.querySelector('.maplibregl-ctrl-attrib')?.classList.remove('maplibregl-compact-show'));
    this.map.on('moveend', () => this.declutter()); this.map.on('idle', () => { this.placeNames(); requestAnimationFrame(() => this.declutter()); });
    let t = 0; this.map.on('move', () => { const n = performance.now(); if (n - t > 160) { t = n; this.declutter(); } });
    this.map.on('error', (e) => { console.warn('map:', e.error?.message ?? e); });
    this.map.on('webglcontextlost', () => onFail?.());
    this.map.getCanvas().setAttribute('aria-label', 'Map of summits. Every summit is also in the list.');
  }

  /** moves the camera to exactly where the page wants it, without the tilt following along */
  drive(how, cam) { this.map.stop(); this.driving = true; this.map[how](cam); }

  setTheme(theme) {
    if (theme === this.theme) return; this.theme = theme;
    const go = () => this.map.setStyle(style(theme), { diff: false }); go();
    if (!this.tilted) this.map.once('style.load', () => this.map.setTerrain(null));
  }

  setPeaks(peaks, { fit = true } = {}) {
    for (const m of this.marks.values()) m.marker.remove(); this.marks.clear();
    for (const p of peaks) {
      if (p.lat == null) continue;
      const el = document.createElement('button'); el.type = 'button'; el.className = 'pin'; el.tabIndex = -1;
      el.innerHTML = PIN; const tag = document.createElement('span'); tag.className = 'pin-name'; tag.textContent = p.name; el.append(tag);
      el.addEventListener('click', (e) => { e.stopPropagation(); this.onSelect(p.id); });
      const marker = new ml.Marker({ element: el, anchor: 'bottom', opacityWhenCovered: '0.25' }).setLngLat([p.lon, p.lat]).addTo(this.map);
      this.marks.set(p.id, { el, marker, peak: p });
    }
    this.refresh(peaks); if (fit) this.fit(peaks, 0);
  }

  refresh(peaks) {
    for (const p of peaks) { const m = this.marks.get(p.id); if (m) { m.peak = p; m.el.classList.toggle('done', !!p.done); m.el.title = `${p.name}: ${p.done ? 'climbed' : 'to climb'}`; } }
    this.declutter();
  }

  fit(peaks, duration = 900) {
    const pts = peaks.filter((p) => p.lat != null); if (!pts.length) return;
    const b = new ml.LngLatBounds(); pts.forEach((p) => b.extend([p.lon, p.lat]));
    const map = this.map, { clientWidth: W, clientHeight: H } = map.getContainer(); if (!W || !H) { this.unfitted = peaks; return; }   // hidden: do it when shown
    const wide = b.getEast() - b.getWest() > 10 || b.getNorth() - b.getSouth() > 8, tilt = this.tilted && !wide;   // a tilted view of half the world shows nothing
    const pad = this.small ? { top: 50, bottom: 40, left: 26, right: 26 } : { top: 115, bottom: 50, left: 50, right: 70 }, pitch = tilt ? 48 : 0, bearing = tilt ? -14 : 0;
    let cam = map.cameraForBounds(b, { padding: pad, bearing, maxZoom: 12.5 }); if (!cam) return;
    cam = { center: cam.center, zoom: cam.zoom, pitch, bearing };
    if (tilt) {                                                    // cameraForBounds ignores the tilt, so measure where the pins land and correct
      const was = { center: map.getCenter(), zoom: map.getZoom(), pitch: map.getPitch(), bearing: map.getBearing() };
      for (let k = 0; k < 5; k++) {
        this.drive('jumpTo', cam); const q = pts.map((p) => map.project([p.lon, p.lat])), xs = q.map((v) => v.x), ys = q.map((v) => v.y);
        const l = Math.min(...xs), r = Math.max(...xs), t = Math.min(...ys), u = Math.max(...ys);
        const grow = Math.min((W - pad.left - pad.right) / Math.max(r - l, 1), (H - pad.top - pad.bottom) / Math.max(u - t, 1));
        const mid = map.unproject([(l + r) / 2 + (pad.right - pad.left) / 2, (t + u) / 2 + (pad.bottom - pad.top) / 2]);
        cam = { ...cam, center: mid, zoom: Math.min(12.5, map.getZoom() + Math.max(-2, Math.min(1, Math.log2(grow) * 0.9))) };
      }
      if (duration) this.drive('jumpTo', was);
    }
    this.drive('easeTo', { ...cam, duration });
  }

  /** the map was hidden and is on the page again */
  shown() { this.map.resize(); if (this.unfitted) { const p = this.unfitted; this.unfitted = null; if (!this.selected) this.fit(p, 0); } }

  select(id, fly = true) {
    this.selected = id; for (const [k, m] of this.marks) m.el.classList.toggle('on', k === id);
    const m = this.marks.get(id), { clientWidth: W, clientHeight: H } = this.map.getContainer(), off = !this.small ? [0, 0] : W > H ? [-W * 0.22, 0] : [0, -H * 0.22];   // clear of the card
    if (m && fly) this.drive('easeTo', { center: [m.peak.lon, m.peak.lat], zoom: Math.max(this.map.getZoom(), 12), pitch: this.tilted ? 62 : 0, offset: off, duration: matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 1300 });
    this.declutter();
  }

  tilt(on) {
    this.tilted = on; this.map.setTerrain(on ? { source: 'dem', exaggeration: 1.35 } : null);
    this.drive('easeTo', { pitch: on ? Math.min(48, most(this.map.getZoom())) : 0, bearing: on ? -14 : 0, duration: 700 });
  }

  /** one-shot: the next click on the map answers with its position */
  pick() { return new Promise((ok) => { this.map.getCanvas().style.cursor = 'crosshair'; this.map.once('click', (e) => { this.map.getCanvas().style.cursor = ''; ok({ lat: +e.lngLat.lat.toFixed(5), lon: +e.lngLat.lng.toFixed(5) }); }); }); }

  // towns and lakes come from the map data and are written as HTML, so they stay sharp on a low resolution map
  placeNames() {
    if (!this.map.isStyleLoaded()) return;
    this.names.forEach((n) => n.marker.remove()); this.names = [];
    const z = this.map.getZoom(), b = this.map.getBounds(), seen = new Set();
    const want = z < 5 ? ['city'] : z < 8 ? ['city', 'town'] : z < 11 ? ['city', 'town'] : z < 12.5 ? ['city', 'town', 'village'] : ['city', 'town', 'village', 'hamlet'];
    const add = (f, cls) => {
      const name = f.properties['name:latin'] || f.properties.name, g = f.geometry, line = g.type === 'MultiLineString' ? g.coordinates[0] : g.coordinates, at = g.type === 'Point' ? line : line[line.length >> 1];
      if (!name || seen.has(name) || at.length !== 2 || !b.contains(at)) return;
      seen.add(name); const el = document.createElement('span'); el.className = 'place ' + cls; el.textContent = name;
      this.names.push({ el, marker: new ml.Marker({ element: el, opacityWhenCovered: '0' }).setLngLat(at).addTo(this.map) });
    };
    const q = (l) => { try { return this.map.querySourceFeatures('omt', { sourceLayer: l }); } catch { return []; } };
    q('place').filter((f) => want.includes(f.properties.class) && b.contains(f.geometry.coordinates)).sort((p, c) => (p.properties.rank ?? 99) - (c.properties.rank ?? 99)).slice(0, 30).forEach((f) => add(f, f.properties.class));
    if (z > 9) q('water_name').filter((f) => f.properties.class === 'lake').slice(0, 12).forEach((f) => add(f, 'lake'));
  }

  declutter() {
    const taken = [], box = this.map.getContainer().getBoundingClientRect();
    const hit = (r, t) => r.left < t.right && r.right > t.left && r.top < t.bottom && r.bottom > t.top;
    const order = [...this.marks.values()].sort((a, b) => (b.peak.id === this.selected) - (a.peak.id === this.selected) || (b.peak.ele ?? 0) - (a.peak.ele ?? 0));
    const pins = order.map((m) => { const r = m.el.firstChild.getBoundingClientRect(); return { left: r.left + 5, right: r.right - 5, top: r.top + 8, bottom: r.bottom - 1, r }; });
    const fits = (r, own) => r.right < box.right && r.left > box.left && r.bottom < box.bottom && r.top > box.top && !taken.some((t) => hit(r, t)) && (own === undefined || !pins.some((q, i) => i !== own && hit(r, q)));
    const keep = (r) => taken.push({ left: r.left - 3, right: r.right + 3, top: r.top - 1, bottom: r.bottom + 1 });
    for (const n of this.names) { const r = n.el.getBoundingClientRect(), ok = fits(r); n.el.classList.toggle('hide', !ok); if (ok) keep(r); }
    const sizes = order.map((m) => [m.el.lastChild.offsetWidth, m.el.lastChild.offsetHeight]);
    order.forEach((m, i) => {
      const { r } = pins[i], [w, h] = sizes[i], cx = (r.left + r.right) / 2, at = (left, top) => ({ left, top, right: left + w, bottom: top + h });
      const spots = { below: at(cx - w / 2, r.bottom), right: at(r.right + 2, r.bottom - h), left: at(r.left - w - 2, r.bottom - h) };
      const side = Object.keys(spots).find((k) => fits(spots[k], i)); if (side) { keep(spots[side]); m.el.dataset.side = side; }
      m.el.lastChild.classList.toggle('hide', !side);
    });
  }
}
