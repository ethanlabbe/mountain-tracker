"""Build data/spray-lakes.json and data/gazetteer.json from OSM peaks + summits.csv."""
import csv, json, re, unicodedata
from pathlib import Path
R = Path(__file__).resolve().parent.parent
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

osm = json.loads((R / "tools/osm-peaks.json").read_text("utf8"))["elements"]
def ele(t):
    m = re.match(r"[\d.]+", t.get("ele", "")); return round(float(m[0])) if m else None
peaks = []
for r in csv.DictReader((R / "tools/summits.csv").open(encoding="utf8")):
    name, _, want = r["osm_name"].partition("@")
    hit = [e for e in osm if e["tags"]["name"] == name and (not want or e["tags"].get("ele") == want)]
    assert len(hit) == 1, (name, len(hit))
    e = hit[0]; shown = RENAME.get(name, name)
    p = {"id": slug(shown), "name": shown, "lat": round(e["lat"], 5), "lon": round(e["lon"], 5), "ele": ELE.get(name) or ele(e["tags"]),
         "area": r["area"], "art": True}
    if r["slug"]: p["url"] = r["slug"] if r["slug"].startswith("http") else "https://www.alltrails.com/trail/canada/alberta/" + r["slug"]
    if r["km"]: p["km"] = float(r["km"])
    if r["gain"]: p["gain"] = int(r["gain"])
    if r["note"]: p["note"] = r["note"]
    al = [a for a in ([name] if name != shown else []) + ALIAS.get(name, []) if a != shown]
    if al: p["aliases"] = al
    peaks.append(p)
assert len({p["id"] for p in peaks}) == len(peaks)
(R / "data/spray-lakes.json").write_text(json.dumps({"id": "spray-lakes", "name": "Canmore and Spray Lakes",
    "checked": "2026-12-18", "peaks": peaks}, ensure_ascii=False, indent=1), "utf8")
gaz = sorted([e["tags"]["name"], round(e["lat"], 5), round(e["lon"], 5), ELE.get(e["tags"]["name"]) or ele(e["tags"])] for e in osm if not e["tags"]["name"].isdigit())
(R / "data/gazetteer.json").write_text(json.dumps(gaz, ensure_ascii=False, separators=(",", ":")), "utf8")
if not (R / "data/progress.json").exists():
    (R / "data/progress.json").write_text('{\n "updated": null,\n "done": {}\n}\n', "utf8")
print(len(peaks), "summits,", len(gaz), "gazetteer;", sum("km" in p for p in peaks), "with length")
