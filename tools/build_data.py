"""Build data/lists.json (every default list, in menu order) and data/gazetteer.json.

The Canmore list comes from OSM peaks + summits.csv. Every other list is a CSV in tools/lists/ with its positions already in it.
The same mountain in two lists has the same id, and so the same portrait.
"""
import csv, json, re, unicodedata
from pathlib import Path
R = Path(__file__).resolve().parent.parent
CHECKED = "2026-12-18"
RENAME = {"Bald Eagle Peak": "Anû Kathâ Îpa (Bald Eagle Peak)", "Pigeon Peak": "Pigeon Mountain",
          "Buller Mountain": "Mount Buller", "Lougheed 1": "Mount Lougheed, Peak 1", "Lougheed 3": "Mount Lougheed, Peak 3",
          "Big Sister (Faith Peak)": "Big Sister", "Middle Sister (Hope Peak)": "Middle Sister",
          "Little Sister (Charity Peak)": "Little Sister", "East End of Rundle": "East End of Rundle (EEOR)",
          "The Rimwall": "Rimwall"}
ALIAS = {"East End of Rundle": ["EEOR"], "Bald Eagle Peak": ["Anu Katha Ipa"], "Smutwood Peak": ["Mount Smutwood"],
         "Tent Ridge": ["Tent Ridge Horseshoe"], "Ship's Prow Mountain": ["Ship's Prow"], "Mount Lady Macdonald": ["Lady Mac"],
         "Mount Charles Stewart South": ["Charles Stewart South"], "The Rimwall": ["Rimwall Summit", "The Rimwall"],
         "Windtower": ["Windtower Summit"], "Ha Ling Peak": ["Ha Ling"]}

# OSM is wrong or clearly low here. Ha Ling: Wikipedia. The other two: highest cell in the open elevation grid.
ELE = {"Ha Ling Peak": 2407, "Fortress Southern Outlier": 2789, "Hero's Knob": 2457}

def slug(s):
    s = unicodedata.normalize("NFKD", s).encode("ascii", "ignore").decode().lower().replace("'", "")
    return re.sub(r"[^a-z0-9]+", "-", s).strip("-")
def rows(f): return csv.DictReader((R / "tools" / f).open(encoding="utf8"))
def ele(t):
    m = re.match(r"[\d.]+", t.get("ele", "")); return round(float(m[0])) if m else None

osm = json.loads((R / "tools/osm-peaks.json").read_text("utf8"))["elements"]
def canmore():
    for r in rows("summits.csv"):
        name, _, want = r["osm_name"].partition("@")
        hit = [e for e in osm if e["tags"]["name"] == name and (not want or e["tags"].get("ele") == want)]
        assert len(hit) == 1, (name, len(hit))
        e = hit[0]; shown = RENAME.get(name, name)
        yield {"id": slug(shown), "name": shown, "lat": round(e["lat"], 5), "lon": round(e["lon"], 5), "ele": ELE.get(name) or ele(e["tags"]), "area": r["area"],
               "url": "https://www.alltrails.com/trail/canada/alberta/" + r["slug"] if r["slug"] and not r["slug"].startswith("http") else r["slug"],
               "km": r["km"], "gain": r["gain"], "note": r["note"], "aliases": [a for a in ([name] if name != shown else []) + ALIAS.get(name, []) if a != shown]}
def curated(i):
    for r in rows(f"lists/{i}.csv"):
        yield {**r, "lat": float(r["lat"]), "lon": float(r["lon"]), "ele": int(r["ele"]), "aliases": [a for a in r["aliases"].split("; ") if a]}

# country and range, where they differ inside a list. The rest is said once per list in index.json.
PLACES = {r["id"]: {k: r[k] for k in ("country", "range") if r[k]} for r in rows("lists/places.csv")}
index, where = [], {}
for l in json.loads((R / "tools/lists/index.json").read_text("utf8")):
    peaks = []
    for p in canmore() if l["id"] == "spray-lakes" else curated(l["id"]):
        assert where.setdefault(p["id"], (p["lat"], p["lon"], p["ele"])) == (p["lat"], p["lon"], p["ele"]), ("one id, two places", l["id"], p["id"])
        q = {k: p[k] for k in ("id", "name", "lat", "lon", "ele", "area")}
        if (R / f"assets/art/{p['id']}.png").exists(): q["art"] = True
        if p["url"]: q["url"] = p["url"]
        if p["km"]: q["km"] = float(p["km"])
        if p["gain"]: q["gain"] = int(p["gain"])
        for k in ("note", "aliases"):
            if p[k]: q[k] = p[k]
        q |= PLACES.get(p["id"], {})
        peaks.append(q)
    assert len({p["id"] for p in peaks}) == len(peaks), l["id"]
    index.append({**l, "checked": CHECKED, "peaks": peaks})
    print(f"{l['id']:20s} {len(peaks):4d} summits {sum('alltrails.com' in p.get('url', '') for p in peaks):4d} AllTrails {sum('url' not in p for p in peaks):4d} no link {sum('art' in p for p in peaks):4d} portraits")
# one peak per line, so a change is easy to read in git
dump = lambda o: json.dumps(o, ensure_ascii=False)
(R / "data/lists.json").write_text("[\n" + ",\n".join(dump({k: v for k, v in l.items() if k != "peaks"})[:-1] + ', "peaks": [\n ' + ",\n ".join(map(dump, l["peaks"])) + "\n]}" for l in index) + "\n]\n", "utf8")
gaz = sorted([e["tags"]["name"], round(e["lat"], 5), round(e["lon"], 5), ELE.get(e["tags"]["name"]) or ele(e["tags"])] for e in osm if not e["tags"]["name"].isdigit())
(R / "data/gazetteer.json").write_text(json.dumps(gaz, ensure_ascii=False, separators=(",", ":")), "utf8")
if not (R / "data/progress.json").exists():
    (R / "data/progress.json").write_text('{\n "updated": null,\n "done": {}\n}\n', "utf8")
assert PLACES.keys() <= where.keys(), PLACES.keys() - where.keys()
print(len(where), "different mountains,", len(gaz), "gazetteer names")
