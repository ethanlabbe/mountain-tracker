// Open elevation tiles (Terrarium format, AWS Open Data) and the two things drawn from them:
// the pixel-art map surface and portraits for peaks that did not ship with one.
import { kv } from './store.js';

export const DEM = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png';
const hex = (s) => s.split(' ').map((c) => [0, 2, 4].map((i) => parseInt(c.slice(i, i + 2), 16)));
const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5].map((v) => v / 16 - 0.47);

const cache = new Map();
export function demTile(z, x, y) {
  const n = 2 ** z, k = `${z}/${((x % n) + n) % n}/${y}`;
  if (cache.has(k)) return cache.get(k);
  const p = (async () => {
    if (y < 0 || y >= n) return new Float32Array(65536);
    const r = await fetch(`https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${k}.png`);
    if (!r.ok) throw new Error('elevation tile ' + r.status);
    const bmp = await createImageBitmap(await r.blob(), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
    const c = new OffscreenCanvas(256, 256).getContext('2d', { willReadFrequently: true }); c.drawImage(bmp, 0, 0);
    const d = c.getImageData(0, 0, 256, 256).data, h = new Float32Array(65536);
    for (let i = 0; i < 65536; i++) h[i] = d[i * 4] * 256 + d[i * 4 + 1] + d[i * 4 + 2] / 256 - 32768;
    return h;
  })();
  cache.set(k, p); p.catch(() => cache.delete(k));
  if (cache.size > 160) cache.delete(cache.keys().next().value);
  return p;
}

// rough tree line by latitude, in metres. Colours and forests follow it, so the Himalaya is not one white sheet.
const TREES = [[-90, -3000], [-62, -300], [-50, 1000], [-43, 1300], [-34, 2900], [-20, 4200], [0, 3900], [28, 4000], [36, 3300], [40, 3100], [44, 2400], [48, 2120], [52, 2120], [56, 1700], [62, 900], [70, 200], [90, -800]];
const treeLine = (lat) => { const i = Math.max(1, TREES.findIndex(([a]) => a >= lat)), [a, p] = TREES[i - 1], [b, q] = TREES[i]; return p + ((q - p) * (lat - a)) / (b - a); };

// ---- map surface ----------------------------------------------------------
// Each band: from this height (m) where the tree line is 2,120 m, as in the Rockies. Shadow -> light.
const SKIN = {
  day: {
    sea: hex('9fc3c6'), ink: hex('8a6f4d')[0],
    bands: [[-1e9, hex('97a67a b4bd8c cfd2a2 dfdfb4')], [1560, hex('7f9670 9db082 bfc795 d7d7a8')], [2120, hex('a08a62 c5ae7e e2cf9f f0e2b8')], [2420, hex('9a7f62 c9b08a ead9b2 f8edcf')], [2850, hex('9aa5ad c9d0cc efe9d8 fffaea')]],
    tree: hex('5f7f60')[0], forest: [1250, 2080],
  },
  night: {
    sea: hex('4a2438'), ink: hex('1a0d10')[0],
    bands: [[-1e9, hex('1b1014 24141a 301a1f 3f2123')], [1560, hex('20121a 321a20 4a2324 5f2c26')], [2120, hex('2c161c 54261f 863a22 b04d25')], [2420, hex('351a1f 70301f b04d22 e06a28')], [2850, hex('5a2a2a b5552b f08a3c ffd08a')]],
    tree: hex('160c12')[0], forest: [1250, 2080],
  },
};

export async function surfaceTile(theme, z, x, y) {
  const h = await demTile(z, x, y), S = SKIN[theme], img = new ImageData(256, 256), o = img.data;
  const m = (40075016.7 / 2 ** z / 256) * (1 / Math.cosh(Math.PI * (1 - (2 * (y + 0.5)) / 2 ** z)));
  const ex = z < 12 ? 1 + (12 - z) * 0.28 : 1, step = z >= 13 ? 100 : z >= 11 ? 200 : z >= 9 ? 500 : 0;
  const lat = (j) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * (y + j / 256)) / 2 ** z))) * 180) / Math.PI;
  for (let j = 0; j < 256; j++) for (let t = treeLine(lat(j)), spread = Math.max(0.6, Math.min(2, 1 + (t - 2120) / 1900)), i = 0; i < 256; i++) {
    const k = j * 256 + i, e = h[k], w = 2120 + (h[k] - t) / spread, l = h[i ? k - 1 : k], r = h[i < 255 ? k + 1 : k], u = h[j ? k - 256 : k], d = h[j < 255 ? k + 256 : k];
    const gx = ((r - l) / ((i && i < 255 ? 2 : 1) * m)) * ex, gy = ((d - u) / ((j && j < 255 ? 2 : 1) * m)) * ex;
    const n = 1 / Math.sqrt(1 + gx * gx + gy * gy), lit = (gx * 0.56 + gy * 0.5) * n + 0.66 * n;   // light from the north-west
    const b = BAYER[(j & 3) * 4 + (i & 3)];
    let c;
    if (e <= 0 && z < 12) c = S.sea[0];
    else {
      let q = 0; while (q < S.bands.length - 1 && w + b * 70 >= S.bands[q + 1][0]) q++;
      const ramp = S.bands[q][1]; c = ramp[Math.max(0, Math.min(3, Math.round(lit * 3.5 - 0.35 + b * 0.9)))];
      if (z >= 10 && w > S.forest[0] && w < S.forest[1] + b * 160 && n > 0.72) {           // little tree stamps
        const a = i & 7, s = (j + (((i >> 3) & 1) << 2)) & 7;
        if ((s === 2 && a === 3) || (s === 3 && a > 1 && a < 5) || (s === 4 && a > 0 && a < 6)) c = S.tree;
      }
      if (step && i < 255 && j < 255) {
        const s = Math.floor(e / step);
        if ((s !== Math.floor(r / step) || s !== Math.floor(d / step)) && (i + j) % 3) c = c.map((v, q) => (v * 2 + S.ink[q] * 1.3) / 3.3);
      }
    }
    o[k * 4] = c[0]; o[k * 4 + 1] = c[1]; o[k * 4 + 2] = c[2]; o[k * 4 + 3] = 255;
  }
  return createImageBitmap(img);
}

// ---- portraits --------------------------------------------------------------
const PAL = [
  ['f6ead0 dfe3cf b5d3cf 86b6c1 5f93ab', 'fff6dc', '2f3542 4f5563 7d7f86 aca89f d8cfba', '8fa6bd c4d3dc fbf6e6', '17302e 24473d 3b6449 648750', 'b9cfcc'],
  ['fbe8c2 f3d3a4 c9c7b0 93b0b4 688ea3', 'fff3cf', '33303f 57505d 877a7c b9a592 e6d0a9', '9aa5b8 d0d3d3 fff4da', '1d2f2d 2f463a 4b6143 77824c', 'dcc9a8'],
  ['ffd2a1 f9a27f d9788a 8f5f93 4c4a80', 'fff0c4', '2a2147 57335f a04d63 e57f5c ffc07e', '8573a3 e8a49c ffe6bb', '1a1a3b 2b2850 44365f 644767', 'c67c8c'],
  ['fde9c8 f7c9b4 cfb2c4 94a1c6 6280b0', 'fffbe6', '2b3052 4b5077 7f7c9a bfa4a7 f5cfae', '8b9ac4 cbcbe0 fff1de', '152841 213d52 385a60 5f7c6b', 'c3b9cc'],
  ['ff9a3d e9632b a53a2c 5a2436 251a33', 'ffd98a', '150d17 33182a 682a2c b5472a ff8f3a', '6b3a52 cf6a43 ffcf8c', '0d0912 1a1019 2b1620 452029', '8c3730'],
].map(([sky, sun, rock, snow, tree, haze]) => ({ sky: hex(sky), sun: hex(sun)[0], rock: hex(rock), snow: hex(snow), tree: hex(tree), haze: hex(haze)[0] }));

const hash = (s) => { let h = 2166136261; for (const c of s) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return h >>> 0; };
let queue = Promise.resolve();

/** data URL of a 176x112 portrait. Rendered one at a time and remembered. */
export function portrait(peak) {
  const key = `art3:${peak.lat.toFixed(4)},${peak.lon.toFixed(4)}`;
  const job = queue.then(async () => (await kv.get(key)) ?? paint(peak, key));
  queue = job.catch(() => {});
  return job;
}

async function paint(peak, key) {
  const Z = 12, N = 256 * 2 ** Z, wx = ((peak.lon + 180) / 360) * N, wy = ((1 - Math.asinh(Math.tan((peak.lat * Math.PI) / 180)) / Math.PI) / 2) * N;
  const M = (40075016.7 * Math.cos((peak.lat * Math.PI) / 180)) / N, tx = Math.floor(wx / 256) - 1, ty = Math.floor(wy / 256) - 1, S = 768;
  const g = new Float32Array(S * S);
  await Promise.all([...Array(9).keys()].map(async (i) => {
    const t = await demTile(Z, tx + (i % 3), ty + Math.floor(i / 3));
    for (let r = 0; r < 256; r++) g.set(t.subarray(r * 256, r * 256 + 256), (Math.floor(i / 3) * 256 + r) * S + (i % 3) * 256);
  }));
  // the source grid rounds off summits: subtract a blurred copy to bring ridges and peaks back
  const blur = (src, step, R = 4) => { const out = new Float32Array(src.length); for (let a = 0; a < S; a++) { const o = step === 1 ? a * S : a; let sum = 0; for (let i = -R; i <= R; i++) sum += src[o + Math.max(0, i) * step]; for (let i = 0; i < S; i++) { out[o + i * step] = sum / (2 * R + 1); sum += src[o + Math.min(S - 1, i + R + 1) * step] - src[o + Math.max(0, i - R) * step]; } } return out; };
  const soft = blur(blur(g, 1), S); for (let i = 0; i < g.length; i++) g[i] += 1.4 * (g[i] - soft[i]);
  const at = (x, y) => {
    x = Math.max(0, Math.min(S - 2, x)); y = Math.max(0, Math.min(S - 2, y));
    const i = x | 0, j = y | 0, u = x - i, v = y - j, k = j * S + i;
    return (g[k] * (1 - u) + g[k + 1] * u) * (1 - v) + (g[k + S] * (1 - u) + g[k + S + 1] * u) * v;
  };
  let px = wx - tx * 256, py = wy - ty * 256, pz = -1e9;
  { const cx = Math.round(px), cy = Math.round(py); for (let j = -5; j <= 5; j++) for (let i = -5; i <= 5; i++) { const e = at(cx + i, cy + j); if (e > pz) { pz = e; px = cx + i; py = cy + j; } } }
  // walk around the peak and stand where it looks best
  let best = -1e9, cam;
  for (const dist of [2600, 4200]) for (let a = 0; a < 360; a += 15) {
    const az = (a * Math.PI) / 180, cx = px + (Math.sin(az) * dist) / M, cy = py - (Math.cos(az) * dist) / M, ground = at(cx, cy);
    if (ground > pz - 90) continue;
    const cz = Math.max(ground + 70, pz - dist * 0.17), look = az + Math.PI, sky = [];
    for (let k = -8; k <= 8; k++) {
      const th = look + (k * 3 * Math.PI) / 180; let top = -9;
      for (let d = 250; d < dist * 1.8; d += 70) top = Math.max(top, (at(cx + (Math.sin(th) * d) / M, cy - (Math.cos(th) * d) / M) - cz) / d);
      sky.push(top);
    }
    const mid = Math.max(...sky.slice(7, 10)), side = [...sky.slice(0, 5), ...sky.slice(-5)], s = (mid - side.reduce((p, c) => p + c) / 10) * 4 - 5 * (Math.max(...sky) - mid) - 8 * Math.max(0, mid - (pz - cz) / dist);
    if (s > best) { best = s; cam = { cx, cy, cz, look, dist }; }
  }
  if (!cam) cam = { cx: px, cy: py + 3000 / M, cz: pz + 120, look: 0, dist: 3000 };

  const W = 176, H = 112, seed = hash(peak.name), P = PAL[seed % 5], side = seed & 64 ? 1 : -1, img = new ImageData(W, H), o = img.data;
  const f = W / 2 / Math.tan((24 * Math.PI) / 180), hor = Math.max(38, Math.min(96, Math.round(27 + ((pz - cam.cz) * 1.15 * f) / cam.dist)));
  const put = (x, y, c) => { if (x < 0 || y < 0 || x >= W || y >= H) return; const k = (y * W + x) * 4; o[k] = c[0]; o[k + 1] = c[1]; o[k + 2] = c[2]; o[k + 3] = 255; };
  const bay = (x, y) => BAYER[(y & 3) * 4 + (x & 3)];
  const pick = (r, v, b) => r[Math.max(0, Math.min(r.length - 1, Math.round(v * (r.length - 1) + b)))];
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    put(x, y, pick(P.sky, Math.max(0, (hor - y) / hor) ** 0.8, bay(x, y) * 0.9));
    const d = Math.hypot(x - W * (side < 0 ? 0.2 : 0.8), y - hor * 0.42); if (d < 8 || (d < 14 && bay(x, y) > 0.1)) put(x, y, P.sun);
  }
  for (let c = 0, r = seed; c < 4; c++) { r = Math.imul(r, 1103515245) + 12345; const x0 = (r >>> 16) % W, y0 = 4 + ((r >>> 8) % Math.round(hor * 0.5)), w = 14 + ((r >>> 4) % 18); [[5, 0.4], [2, 0.75], [0, 1]].forEach(([s, q], k) => { for (let x = 0; x < w * q; x++) put(x0 + s + x, y0 + k, P.sun); }); }
  const la = cam.look + side * 1.19, L = [Math.sin(la) * 0.8, -Math.cos(la) * 0.8, 0.6], tl = treeLine(peak.lat), line = pz > tl + 180 ? tl + 60 : pz - 250, snow = tl + 520 * Math.max(0.6, Math.min(2, 1 + (tl - 2120) / 1900));
  for (let x = 0; x < W; x++) {
    const t = (x - W / 2 + 0.5) / f, th = cam.look + Math.atan(t), sec = Math.hypot(1, t), sx = (Math.sin(th) * sec) / M, sy = (-Math.cos(th) * sec) / M;
    let top = H, last = 0;
    for (let d = 120; d < 9500 && top > 0; d += Math.max(10, d * 0.005)) {
      const X = cam.cx + sx * d, Y = cam.cy + sy * d; if (X < 1 || Y < 1 || X > S - 2 || Y > S - 2) break;
      const e = at(X, Y), y = Math.max(0, Math.round(hor - ((e - cam.cz) * 1.15 * f) / d)); if (y >= top) continue;
      const gx = (at(X + 1, Y) - at(X - 1, Y)) / (2 * M), gy = (at(X, Y + 1) - at(X, Y - 1)) / (2 * M), n = 1 / Math.hypot(1, gx, gy);
      const grain = (Math.imul((X * 3) | 0, 73856093) ^ Math.imul((Y * 3) | 0, 19349663)) >>> 0, j = ((grain % 97) / 97 - 0.5) * 2;
      const lit = ((-gx * L[0] - gy * L[1] + L[2]) * n - 0.12) * 1.15, sl = Math.hypot(gx, gy);
      const ramp = e > snow + sl * 260 && sl < 1.5 ? P.snow : e + j * 30 < line && sl < 1.15 ? P.tree : P.rock;
      for (let yy = y; yy < top; yy++) {
        const b = bay(x, yy); let c = pick(ramp, lit + j * 0.06, b * 0.85);
        const q = Math.max(0, Math.min(0.75, Math.round((Math.max(0, (d - 4600) / 7500) + b * 0.16) * 4) / 4)); if (q) c = c.map((v, i) => v * (1 - q) + P.haze[i] * q);
        put(x, yy, c);
      }
      if (last && d > last * 1.22 + 160) put(x, top, P.rock[0]);
      top = y; last = d;
    }
    put(x, top, P.rock[0]);
  }
  const cv = new OffscreenCanvas(W, H); cv.getContext('2d').putImageData(img, 0, 0);
  const url = await new Promise(async (ok) => { const r = new FileReader(); r.onload = () => ok(r.result); r.readAsDataURL(await cv.convertToBlob()); });
  kv.set(key, url); return url;
}
