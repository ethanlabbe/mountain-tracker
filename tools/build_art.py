# /// script
# dependencies = ["numpy", "pillow", "scipy"]
# ///
"""Pixel-art portraits of every summit, ray-cast from open elevation data.

usage: uv run tools/build_art.py <tile-cache-dir> [peak-id ...]
"""
import io, json, math, sys, urllib.request, zlib
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import numpy as np
from PIL import Image
from scipy.ndimage import uniform_filter, map_coordinates, gaussian_filter, label

R = Path(__file__).resolve().parent.parent
CACHE = Path(sys.argv[1]); CACHE.mkdir(parents=True, exist_ok=True)
ONLY = set(sys.argv[2:])
OUT = R / "assets/art"
Z = 13; N = 256 * 2 ** Z
peaks = json.loads((R / "data/spray-lakes.json").read_text("utf8"))["peaks"]

def wx(lon): return (lon + 180) / 360 * N
def wy(lat): return (1 - math.asinh(math.tan(math.radians(lat))) / math.pi) / 2 * N
M = 40075016.7 * math.cos(math.radians(50.93)) / N            # metres per pixel
PAD = 13000 / M
x0 = int((min(wx(p["lon"]) for p in peaks) - PAD) // 256); x1 = int((max(wx(p["lon"]) for p in peaks) + PAD) // 256)
y0 = int((min(wy(p["lat"]) for p in peaks) - PAD) // 256); y1 = int((max(wy(p["lat"]) for p in peaks) + PAD) // 256)

def tile(a):
    x, y = a; f = CACHE / f"{Z}-{x}-{y}.png"
    if not f.exists():
        f.write_bytes(urllib.request.urlopen(f"https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{Z}/{x}/{y}.png", timeout=60).read())
    t = np.asarray(Image.open(io.BytesIO(f.read_bytes())).convert("RGB"), np.float32)
    return x, y, t[..., 0] * 256 + t[..., 1] + t[..., 2] / 256 - 32768

dem = np.zeros(((y1 - y0 + 1) * 256, (x1 - x0 + 1) * 256), np.float32)
with ThreadPoolExecutor(16) as ex:
    for x, y, t in ex.map(tile, [(x, y) for x in range(x0, x1 + 1) for y in range(y0, y1 + 1)]):
        dem[(y - y0) * 256:(y - y0 + 1) * 256, (x - x0) * 256:(x - x0 + 1) * 256] = t
print("dem", dem.shape, dem.min(), dem.max(), f"{M:.1f} m/px")

# the source grid rounds off summits, so restore some edge to ridges and peaks
raw = dem
dem = raw + 1.5 * (raw - gaussian_filter(raw, 5))

# water: big, almost perfectly flat areas
rough = np.hypot(*np.gradient(gaussian_filter(raw, 1))) / M
lab, n = label(rough < 0.004); size = np.bincount(lab.ravel()); size[0] = 0
water = (size > 900)[lab]
g = np.gradient(gaussian_filter(dem, 0.8)); gy, gx = g[0] / M, g[1] / M
nz = 1 / np.sqrt(1 + gx ** 2 + gy ** 2); nx, ny = -gx * nz, -gy * nz
slope = np.hypot(gx, gy)
rng = np.random.default_rng(7)
noise = gaussian_filter(rng.random(dem.shape).astype(np.float32), 1.2); noise = (noise - noise.mean()) / noise.std()
noise2 = gaussian_filter(rng.random(dem.shape).astype(np.float32), 8); noise2 = (noise2 - noise2.mean()) / noise2.std()

def hx(s): return [tuple(int(c[i:i + 2], 16) for i in (0, 2, 4)) for c in s.split()]
# ramps run dark -> light. sky runs horizon -> zenith.
PAL = {
 "day":   dict(sky=hx("f6ead0 dfe3cf b5d3cf 86b6c1 5f93ab"), sun="fff6dc", rock=hx("2f3542 4f5563 7d7f86 aca89f d8cfba"), snow=hx("8fa6bd c4d3dc fbf6e6"), tree=hx("17302e 24473d 3b6449 648750"), larch=hx("5d6b2f 8d8a3a b59f45"), lake=hx("2b6a80 3f8a9a 7dbcbc"), haze="b9cfcc"),
 "larch": dict(sky=hx("fbe8c2 f3d3a4 c9c7b0 93b0b4 688ea3"), sun="fff3cf", rock=hx("33303f 57505d 877a7c b9a592 e6d0a9"), snow=hx("9aa5b8 d0d3d3 fff4da"), tree=hx("1d2f2d 2f463a 4b6143 77824c"), larch=hx("9a5a1e d08a26 f3bd45"), lake=hx("2c6177 45848f 8fbcb0"), haze="dcc9a8"),
 "alpen": dict(sky=hx("ffd2a1 f9a27f d9788a 8f5f93 4c4a80"), sun="fff0c4", rock=hx("2a2147 57335f a04d63 e57f5c ffc07e"), snow=hx("8573a3 e8a49c ffe6bb"), tree=hx("1a1a3b 2b2850 44365f 644767"), larch=hx("6b3a53 9c4f50 cf7448"), lake=hx("4a4a86 8f6496 eb9a8d"), haze="c67c8c"),
 "dawn":  dict(sky=hx("fde9c8 f7c9b4 cfb2c4 94a1c6 6280b0"), sun="fffbe6", rock=hx("2b3052 4b5077 7f7c9a bfa4a7 f5cfae"), snow=hx("8b9ac4 cbcbe0 fff1de"), tree=hx("152841 213d52 385a60 5f7c6b"), larch=hx("6b6a4c 998551 c7a35d"), lake=hx("4b74a3 7f9dbb e3c5c0"), haze="c3b9cc"),
 "dusk":  dict(sky=hx("ff9a3d e9632b a53a2c 5a2436 251a33"), sun="ffd98a", rock=hx("150d17 33182a 682a2c b5472a ff8f3a"), snow=hx("6b3a52 cf6a43 ffcf8c"), tree=hx("0d0912 1a1019 2b1620 452029"), larch=hx("4a1f20 7b3021 b04c22"), lake=hx("331c33 8a3430 f07c34"), haze="8c3730"),
}
ORDER = ["day", "larch", "alpen", "dawn", "dusk"]
BAYER = np.array([[0, 8, 2, 10], [12, 4, 14, 6], [3, 11, 1, 9], [15, 7, 13, 5]]) / 16 - 0.47

def samp(a, x, y, order=1): return map_coordinates(a, [y, x], order=order, mode="nearest")

def skyline(px, py, pz, az, dist):
    """how well a peak stands up when seen from azimuth az at dist metres. returns score, camera."""
    cx, cy = px + math.sin(az) * dist / M, py - math.cos(az) * dist / M
    ground = float(samp(dem, [cx], [cy])[0])
    cz = max(ground + 70, pz - dist * 0.17)
    if ground > pz - 120: return -9, None
    look = az + math.pi
    a = look + np.radians(np.linspace(-24, 24, 49)); d = np.arange(250, dist * 2.2, 40)
    X = cx + np.sin(a)[:, None] * d / M; Y = cy - np.cos(a)[:, None] * d / M
    ang = (samp(dem, X.ravel(), Y.ravel()).reshape(X.shape) - cz) / d
    vis = (pz - cz) / dist - ang[24, d < dist - 120].max()
    sk = ang.max(1); near = ang[:, d < dist * .35].max()
    s = (sk[22:27].max() - np.sort(np.r_[sk[:14], sk[-14:]]).mean()) * 4 + min(vis, .03) * 22
    s -= 5 * max(0, sk.max() - sk[21:28].max()) + 2 * max(0, near - (pz - cz) / dist + .12)
    return s, (cx, cy, cz, look)

def render(cam, W, H, fov, horizon, pal, sun_side, seed, exag=1.0, far=15000):
    cx, cy, cz, look = cam; P = PAL[pal]; r = np.random.default_rng(seed)
    f = W / 2 / math.tan(math.radians(fov) / 2)
    col = (np.arange(W) - W / 2 + .5) / f; a = look + np.arctan(col)
    bay = np.tile(BAYER, (H // 4 + 1, W // 4 + 1))[:H, :W]
    img = np.zeros((H, W, 3), np.uint8); rows = np.arange(H)[:, None]
    # sky
    sky = np.array(P["sky"]); t = np.clip((horizon - rows) / horizon, 0, 1) ** .8 * (len(sky) - 1)
    img[:] = sky[np.clip(np.round(t + bay * .9), 0, len(sky) - 1).astype(int)]
    sx, sy, sr = W * (.2 if sun_side < 0 else .8), horizon * .42, max(6, H // 13)
    disc = (np.arange(W) - sx) ** 2 + (rows - sy) ** 2
    img[disc < (sr * 1.75) ** 2] = np.where((bay[disc < (sr * 1.75) ** 2] > .1)[:, None], hx(P["sun"])[0], img[disc < (sr * 1.75) ** 2])
    img[disc < sr ** 2] = hx(P["sun"])[0]
    for _ in range(W // 55 + 1):                                   # flat little pixel clouds
        x, y, w = r.integers(0, W), int(r.uniform(.12, .62) * horizon), int(r.integers(14, 36))
        for k, (o, ww) in enumerate([(5, .4), (2, .75), (0, 1), (4, .8)]):
            xs = int(x + o + r.integers(-2, 3)); c = hx(P["sun"])[0] if k < 3 else tuple(sky[0])
            img[max(0, y + k), max(0, xs):max(0, min(W, xs + int(w * ww)))] = c
    # terrain, front to back
    buf = np.full(W, H, int); dep = np.full((H, W), np.inf); ux = np.zeros((H, W)); uy = np.zeros((H, W)); d = 120.0
    while d < far:
        X, Y = cx + np.sin(a) * d / M / np.cos(np.arctan(col)), cy - np.cos(a) * d / M / np.cos(np.arctan(col))
        h = samp(dem, X, Y); y = np.clip(horizon - (h - cz) * exag * f / d, 0, H).astype(int)
        m = (rows >= y) & (rows < buf); dep[m] = d
        ux[m] = np.broadcast_to(X, m.shape)[m]; uy[m] = np.broadcast_to(Y, m.shape)[m]
        buf = np.minimum(buf, y); d += max(9, d * .0045)
    m = np.isfinite(dep); X, Y = ux[m], uy[m]; b = bay[m]; D = dep[m]
    az = look + sun_side * math.radians(68); L = np.array([math.sin(az) * .8, -math.cos(az) * .8, .6])
    lit = samp(nx, X, Y) * L[0] + samp(ny, X, Y) * L[1] + samp(nz, X, Y) * L[2]
    h = samp(dem, X, Y); s = samp(slope, X, Y); n1 = samp(noise, X, Y); n2 = samp(noise2, X, Y)
    def ramp(name, v):
        c = np.array(P[name]); return c[np.clip(np.round(np.clip(v, 0, 1) * (len(c) - 1) + b * .85), 0, len(c) - 1).astype(int)]
    v = (lit - .12) * 1.15
    out = ramp("rock", v + n1 * .05)
    line = 2180 + n2 * 70
    tree = (h + n1 * 22 < line) & (s < 1.15 + n1 * .12); out[tree] = ramp("tree", v * .9 + n1 * .13)[tree]
    la = tree & (h > line - 170 + n1 * 35) & (n2 > -.6); out[la] = ramp("larch", v + n1 * .16)[la]
    sn = (h + n2 * 90 + n1 * 45 > 2640 + s * 260) & (s < 1.5); out[sn] = ramp("snow", v * 1.05 + .08)[sn]
    wt = samp(water.astype(np.float32), X, Y) > .5; glint = np.nonzero(m)[0] % 5 == 0
    out[wt] = ramp('lake', .45 + n1 * .05 + glint * .35)[wt]
    hz = np.clip((D - 5200) / 9500, 0, .8); q = np.round((hz + b * .16) * 4) / 4; q = np.clip(q, 0, .75)[:, None]
    img[m] = (out * (1 - q) + np.array(hx(P["haze"])[0]) * q).astype(np.uint8)
    # ink where depth jumps: skyline and ridges in front of ridges
    up = np.vstack([np.full((1, W), np.inf), dep[:-1]]); ink = m & (up > dep * 1.22 + 160)
    img[ink] = P["rock"][0]
    return img

def save(img, path, colors=40):
    Image.fromarray(img).quantize(colors, dither=Image.Dither.NONE).save(path, optimize=True)

W, H = 176, 112
for i, p in enumerate(peaks):
    if ONLY and p["id"] not in ONLY: continue
    px, py = wx(p["lon"]) - x0 * 256, wy(p["lat"]) - y0 * 256
    ix, iy = int(px), int(py); w = 8; win = dem[iy - w:iy + w + 1, ix - w:ix + w + 1]
    j = np.unravel_index(win.argmax(), win.shape); qx, qy = ix - w + j[1], iy - w + j[0]; pz = float(win.max())
    best = max(((s, c, d) for d in (2600, 3400, 4400) for k in range(36) for s, c in [skyline(qx, qy, pz, math.radians(k * 10), d)] if c), key=lambda t: t[0])
    s, cam, dist = best; seed = zlib.crc32(p["id"].encode())
    f = W / 2 / math.tan(math.radians(48) / 2); top = 27
    horizon = int(top + (pz - cam[2]) * 1.15 * f / dist)
    img = render(cam, W, H, 48, horizon, ORDER[(i * 2 + seed % 2) % 5], 1 if seed & 4 else -1, seed, 1.15)
    save(img, OUT / f"{p['id']}.png")
    print(f"{p['id']:34s} {raw[iy - w:iy + w + 1, ix - w:ix + w + 1].max():6.0f}m dem / {p['ele']}m osm  score {s:.2f}  d={dist}")

if not ONLY or "hero" in ONLY:
    cx, cy = wx(-115.318) - x0 * 256, wy(50.862) - y0 * 256
    for name, pal in (("hero-day", "larch"), ("hero-night", "dusk")):
        save(render((cx, cy, 2760, math.radians(-17)), 640, 200, 84, 74, pal, -1 if pal == "dusk" else 1, 5, 1.15, 34000), OUT / f"{name}.png", 48)
