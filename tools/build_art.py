# /// script
# dependencies = ["numpy", "pillow", "scipy", "rasterio"]
# ///
"""Pixel-art portraits of every summit, ray-cast from open elevation data.

usage: uv run tools/build_art.py <tile-cache-dir> [peak-id | hero | hero-<list-id> ...]
Without ids it draws only what is missing. Run build_data.py before it (positions) and after it (marks which portraits exist).
"""
import io, json, math, os, sys, time, urllib.request, zlib
from concurrent.futures import ProcessPoolExecutor, ThreadPoolExecutor, as_completed
from pathlib import Path
import numpy as np
from PIL import Image
from scipy.ndimage import map_coordinates, median_filter, gaussian_filter, label

R = Path(__file__).resolve().parent.parent
OUT = R / "assets/art"
CACHE = Path(sys.argv[1]); CACHE.mkdir(parents=True, exist_ok=True)
ONLY = set(sys.argv[2:])

# tree line, snow line in metres: where = (south, north, west, east), first match wins. 0 trees means bare ground.
LINES = [((48.9, 54, -121, -113), 2180, 2640), ((36, 42, -110, -104), 3550, 4230), ((49.3, 51, -124.5, -121), 1800, 2250),
         ((43, 49.3, -123, -120), 1950, 2550), ((39, 43, -124, -120), 2450, 3250), ((44, 47, 5, 11), 2150, 3050),
         ((41, 46, 139, 146), 1450, 1950), ((30, 41, 129, 142), 2500, 2950), ((-45, -42, 167, 172), 1250, 2150),
         ((32, 37, 70, 78), 3600, 5100), ((26, 32, 80, 90), 4000, 5600), ((36, 43, 68, 82), 2600, 4300),
         ((-2.5, 1, 36, 38), 3100, 4900), ((-4, -2.5, 36, 38), 3000, 5450), ((42, 44, 41, 44), 2300, 3500),
         ((60, 64, -152, -138), 800, 1500), ((-90, -60, -180, 180), -9999, -9999), ((-5, -3, 136, 138), 3500, 4700),
         ((-7, -5, 142, 145), 3400, 9999), ((-38, -35, 147, 150), 1850, 2080), ((18, 20, -98, -96), 4000, 4950),
         ((35, 37, 51, 53), 0, 4500), ((-2, 1, -80, -77), 3700, 4900), ((-15, -8, -78, -70), 3900, 5000),
         ((-17, -15, -69, -67), 0, 5200), ((-19, -15, -73, -68), 0, 5700), ((-26, -19, -70, -67), 0, 6150),
         ((-34, -26, -71, -67), 0, 5300), ((-52, -47, -75, -71), 1100, 1500)]
def lines(lat, lon):
    return next(((t, s) for (a, b, c, d), t, s in LINES if a <= lat <= b and c <= lon <= d))

def tile(a):
    z, x, y = a; f = CACHE / f"{z}-{x}-{y}.png"
    if f.exists(): b = f.read_bytes()
    else:
        for k in range(5):
            try: b = urllib.request.urlopen(f"https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png", timeout=60).read(); break
            except Exception:
                if k == 4: raise
                time.sleep(2 * (k + 1))
        t = f.with_suffix(f".{os.getpid()}"); t.write_bytes(b)
        try: t.replace(f)
        except PermissionError: t.unlink(missing_ok=True)       # another worker just saved the same tile (Windows)
    t = np.asarray(Image.open(io.BytesIO(b)).convert("RGB"), np.float32)
    return x, y, t[..., 0] * 256 + t[..., 1] + t[..., 2] / 256 - 32768

def copernicus(px, py, N, shape, ox, oy):
    """the same grid from the Copernicus 30 m model, which is far better than the tiles in Antarctica, Patagonia and high Asia."""
    import rasterio
    lon = (ox + np.arange(shape[1]) + .5) / N * 360 - 180
    lat = np.degrees(np.arctan(np.sinh(np.pi * (1 - 2 * (oy + np.arange(shape[0]) + .5) / N)))); out = np.zeros(shape, np.float32)
    with rasterio.Env(GDAL_DISABLE_READDIR_ON_OPEN="EMPTY_DIR", AWS_NO_SIGN_REQUEST="YES", GDAL_HTTP_MAX_RETRY=5, GDAL_HTTP_RETRY_DELAY=2):
        for la in range(math.floor(lat.min()), math.floor(lat.max()) + 1):
            for lo in range(math.floor(lon.min()), math.floor(lon.max()) + 1):
                n = f"Copernicus_DSM_COG_10_{'NS'[la < 0]}{abs(la):02d}_00_{'EW'[lo < 0]}{abs(lo):03d}_00_DEM"
                r = np.nonzero((lat >= la) & (lat < la + 1))[0]; c = np.nonzero((lon >= lo) & (lon < lo + 1))[0]
                if not len(r) or not len(c): continue
                try: src = rasterio.open(f"https://copernicus-dem-30m.s3.amazonaws.com/{n}/{n}.tif")
                except rasterio.errors.RasterioIOError as e:
                    if "404" in str(e) or "not recognized" in str(e) or "does not exist" in str(e): continue                       # open sea has no file
                    raise
                with src:
                    t = src.transform; v, u = (lat[r] - t.f) / t.e - .5, (lon[c] - t.c) / t.a - .5
                    v0, v1, u0, u1 = max(0, int(v[0]) - 1), int(v[-1]) + 3, max(0, int(u[0]) - 1), int(u[-1]) + 3
                    a = src.read(1, window=((v0, min(v1, src.height)), (u0, min(u1, src.width))))      # only the part we need
                    out[np.ix_(r, c)] = map_coordinates(a, np.meshgrid(v - v0, u - u0, indexing="ij"), order=1, mode="nearest")
    return out

# the tiles use good national surveys in North America, the Alps and New Zealand
def good_tiles(lat, lon): return lat > 24 and lon < -50 or 43 < lat < 48 and 4 < lon < 15 or lat < -33 and lon > 165

def load(lat, lon, reach):
    """elevation and everything derived from it, for a square of +-reach metres. returns the centre in grid pixels."""
    global M, raw, dem, water, gx, gy, nx, ny, nz, slope, noise, noise2, TREE, SNOW
    TREE, SNOW = lines(lat, lon); c = 40075016.7 * math.cos(math.radians(lat))
    z = min(13, round(math.log2(c / 256 / 14))); N = 256 * 2 ** z; M = c / N            # metres per pixel
    px = (lon + 180) / 360 * N; py = (1 - math.asinh(math.tan(math.radians(lat))) / math.pi) / 2 * N
    x0, x1, y0, y1 = (int(v // 256) for v in (px - reach / M, px + reach / M, py - reach / M, py + reach / M))
    dem = np.zeros(((y1 - y0 + 1) * 256, (x1 - x0 + 1) * 256), np.float32)
    if not good_tiles(lat, lon): dem = copernicus(px, py, N, dem.shape, x0 * 256, y0 * 256)
    else:
      with ThreadPoolExecutor(8) as ex:
        for x, y, t in ex.map(tile, [(z, x, y) for x in range(x0, x1 + 1) for y in range(y0, y1 + 1)]):
            dem[(y - y0) * 256:(y - y0 + 1) * 256, (x - x0) * 256:(x - x0 + 1) * 256] = t
    k = 12 / M
    # the source grid rounds off summits, so restore some edge to ridges and peaks
    raw = np.maximum(dem, 0); med = median_filter(raw, 7); raw = np.where(np.abs(raw - med) > 140, med, raw); dem = raw + 1.5 * (raw - gaussian_filter(raw, 5 * k))
    # water: big, almost perfectly flat areas
    rough = np.hypot(*np.gradient(gaussian_filter(raw, 1))) / M
    lab, n = label((rough < 0.004) & (raw < SNOW)); size = np.bincount(lab.ravel()); size[0] = 0
    water = (size > 900 * k * k)[lab]
    g = np.gradient(gaussian_filter(dem, 0.8 * k)); gy, gx = g[0] / M, g[1] / M
    nz = 1 / np.sqrt(1 + gx ** 2 + gy ** 2); nx, ny = -gx * nz, -gy * nz
    slope = np.hypot(gx, gy)
    rng = np.random.default_rng(7)
    noise = gaussian_filter(rng.random(dem.shape).astype(np.float32), 1.2 * k); noise = (noise - noise.mean()) / noise.std()
    noise2 = gaussian_filter(rng.random(dem.shape).astype(np.float32), 8 * k); noise2 = (noise2 - noise2.mean()) / noise2.std()
    return px - x0 * 256, py - y0 * 256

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
    a = look + np.radians(np.linspace(-24, 24, 49)); d = np.arange(110, dist * 2.2, 35)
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
    line = TREE + n2 * 70
    tree = (h + n1 * 22 < line) & (s < 1.15 + n1 * .12); out[tree] = ramp("tree", v * .9 + n1 * .13)[tree]
    la = tree & (h > line - 170 + n1 * 35) & (n2 > -.6); out[la] = ramp("larch", v + n1 * .16)[la]
    sn = (h + n2 * 90 + n1 * 45 > SNOW + s * 260) & (s < 1.5); out[sn] = ramp("snow", v * 1.05 + .08)[sn]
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
# stand here (tens of degrees from north) where the best scoring view looks wrong. Culebra: the tiles have false towers to its south-east.
VIEW = {"pollux": [24], "culebra-peak": [6]}
def aim(p, dists=None):
    """load the peak's terrain and find the camera that shows it best."""
    global dem
    big = p["ele"] - lines(p["lat"], p["lon"])[1] > 900 or p["ele"] > 5500
    dists = dists or ((4200, 5600, 7500) if big else (2600, 3400, 4400))
    px, py = load(p["lat"], p["lon"], dists[-1] + 10000)
    ix, iy = int(px), int(py); w = max(3, round(100 / M)); win = dem[iy - w:iy + w + 1, ix - w:ix + w + 1]
    j = np.unravel_index(win.argmax(), win.shape); qx, qy = ix - w + j[1], iy - w + j[0]; pz = float(win.max())
    top = float(raw[iy - w:iy + w + 1, ix - w:ix + w + 1].max()); lack = p["ele"] - pz
    if lack > 40:                                              # the grid blunts needles: give back the missing height
        yy, xx = np.mgrid[:dem.shape[0], :dem.shape[1]]; r = max(45, lack * .22) / M
        dem += (lack * np.exp(-((xx - qx) ** 2 + (yy - qy) ** 2) / (2 * r * r))).astype(np.float32); pz = float(p["ele"])
    best = max(((s, c, d) for d in dists for k in VIEW.get(p["id"], range(36)) for s, c in [skyline(qx, qy, pz, math.radians(k * 10), d)] if c), key=lambda t: t[0], default=None)
    return best, pz, top

def portrait(a):
    i, p = a; best, pz, top_raw = aim(p)
    if not best: return f"{p['id']:34s} NO VIEW"
    s, cam, dist = best; seed = zlib.crc32(p["id"].encode())
    f = W / 2 / math.tan(math.radians(48) / 2); top = 27
    horizon = int(top + (pz - cam[2]) * 1.15 * f / dist)
    img = render(cam, W, H, 48, horizon, ORDER[(i * 2 + seed % 2) % 5], 1 if seed & 4 else -1, seed, 1.15, dist + 11000)
    save(img, OUT / f"{p['id']}.png")
    return f"{p['id']:34s} {top_raw:6.0f}m grid / {p['ele']}m listed {top_raw - p['ele']:+5.0f}  score {s:.2f}  d={dist}"

# the wide picture at the top of each gallery looks at one well-known peak of the list
HERO = {"kananaskis": "mount-kidd", "banff": "mount-assiniboine", "waterton-castle": "mount-blakiston", "rockies-11000ers": "mount-robson",
        "eight-thousanders": "mount-everest", "seven-summits": "denali", "volcanic-seven": "kilimanjaro", "second-seven": "k2",
        "snow-leopard": "khan-tengri", "colorado-14ers": "longs-peak", "cascade-volcanoes": "mount-rainier", "alps-4000": "matterhorn",
        "japan-100": "mount-fuji", "nz-3000": "aoraki-mount-cook", "andes": "monte-fitz-roy"}
def hero(a):
    l, p = a
    if l == "spray-lakes":
        cam = (*load(50.862, -115.318, 34000), 2760, math.radians(-17)); hz, fov, far, sd = 74, 84, 34000, 5
    else:
        (_, cam, dist), pz, _ = aim(p, (7000, 9000, 11000)); fov, far, sd = 72, dist + 10000, zlib.crc32(l.encode())
        hz = int(34 + (pz - cam[2]) * 1.15 * 320 / math.tan(math.radians(fov / 2)) / dist)
    n = "hero" if l == "spray-lakes" else f"hero-{l}"
    for t, pal in (("day", "larch"), ("night", "dusk")):
        save(render(cam, 640, 200, fov, hz, pal, -1 if pal == "dusk" else 1, sd, 1.15, far), OUT / f"{n}-{t}.png", 48)
    return n

if __name__ == "__main__":
    todo, heroes = {}, []
    for l, ps in ((l["id"], l["peaks"]) for l in json.loads((R / "data/lists.json").read_text("utf8"))):
        for i, p in enumerate(ps):
            if p["id"] in ONLY or not ONLY and not (OUT / f"{p['id']}.png").exists(): todo.setdefault(p["id"], (i, p))
        n = "hero" if l == "spray-lakes" else f"hero-{l}"
        if n in ONLY or not ONLY and not (OUT / f"{n}-day.png").exists(): heroes.append((l, next((p for p in ps if p["id"] == HERO.get(l)), None)))
    with ProcessPoolExecutor(min(8, os.cpu_count() or 4)) as ex:
        for k, f in enumerate(as_completed([ex.submit(portrait, a) for a in todo.values()] + [ex.submit(hero, a) for a in heroes]), 1):
            print(f"{k}/{len(todo) + len(heroes)}", f.result(), flush=True)
