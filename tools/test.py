# /// script
# dependencies = ["playwright"]
# ///
"""End-to-end check in real Chrome. usage: uv run tools/test.py <site-url> <screenshot-dir>"""
import json, re, sys, urllib.parse
from playwright.sync_api import sync_playwright
URL, OUT = sys.argv[1], sys.argv[2]
N = 0
def ok(c, what):
    global N; N += 1; print(("ok   " if c else "FAIL ") + what)
    if not c: ok.bad += 1
ok.bad = 0

def gpx(pts, time=True, name="Ha Ling evening"):
    t = lambda i: f"<time>2026-07-19T0{i}:30:00Z</time>" if time else ""
    return f'<?xml version="1.0"?><gpx xmlns="http://www.topografix.com/GPX/1/1"><trk><name>{name}</name><trkseg>' + "".join(f'<trkpt lat="{a}" lon="{b}"><ele>1</ele>{t(i + 1)}</trkpt>' for i, (a, b) in enumerate(pts)) + "</trkseg></trk></gpx>"

with sync_playwright() as p:
    b = p.chromium.launch(channel="chrome", args=["--use-angle=d3d11", "--ignore-gpu-blocklist"])
    errs = []
    def page(at="", **k):
        c = b.new_context(viewport={"width": 1440, "height": 900}, color_scheme="dark", timezone_id="America/Edmonton", **k); g = c.new_page()
        g.on("pageerror", lambda e: errs.append(str(e))); g.on("console", lambda m: errs.append(m.text) if m.type == "error" else None)
        g.goto(URL + at); g.wait_for_selector(".row"); return g
    g = page()
    peaks = {q["id"]: q for q in g.evaluate("fetch('data/spray-lakes.json').then(r=>r.json())")["peaks"]}
    ok("Ethan" not in g.locator("body").inner_text() + g.title() and g.locator("#cart-title").inner_text() == "Canmore and Spray Lakes", "title is right and carries no personal name")
    ok(g.locator(".row").count() == len(peaks) == 75, "75 summits listed")
    g.wait_for_function("window.__map && __map.map.loaded()", timeout=60000); ok(g.locator(".pin").count() == 75, "75 pins on the map")
    missing = g.evaluate("Promise.all([...document.querySelectorAll('.row img')].map(i=>fetch(i.src).then(r=>r.ok?0:i.src))).then(a=>a.filter(Boolean))"); ok(not missing, "every portrait exists")

    # unit checks on the parsers
    r = g.evaluate("""async()=>{const m=await import('./js/parse.js');return [
      m.parseList('[x] Ha Ling Peak\\n- Mt Temple - done (2026-08-01)\\nMount X, to climb\\n2. Big Sister\\n✓ Lady Mac\\nSnow Peak via Burstall Pass Trail, completed, 2025-07-04'),
      m.parseList('Name;Completed;Lat;Lng\\n"A; B";yes;51.2;-115.3\\nC;2026-01-02;;\\nD;no;99;1'),
      m.parseList('[{"name":"J","done":true},"K"]'), m.parseList('Temple\\nVictoria'), m.toCsv([{name:'=cmd,"x"',done:true,date:'2026-01-01',lat:1,lon:2}])]}""")
    ok([(x["name"], x["status"], x["date"]) for x in r[0]] == [("Ha Ling Peak", True, ""), ("Mt Temple", True, "2026-08-01"), ("Mount X", False, ""), ("Big Sister", None, ""), ("Lady Mac", True, ""), ("Snow Peak via Burstall Pass Trail", True, "2025-07-04")], "text list parsing")
    ok([(x["name"], x["status"], x["date"], x["lat"]) for x in r[1]] == [("A; B", True, "", 51.2), ("C", True, "2026-01-02", None), ("D", False, "", None)], "CSV parsing (quotes, semicolons, date-as-status, bad coordinates)")
    ok([(x["name"], x["status"]) for x in r[2]] == [("J", True), ("K", None)] and len(r[3]) == 2, "JSON and plain names"); ok("'=cmd" in r[4], "CSV export neutralises formulas")

    # visitor: first tick makes a private copy
    g.locator(".tick").first.click(); ok("Start your own list" in g.locator("#dlg h2").inner_text() and g.locator("#dlg .acts button").count() == 1, "changing the default list only offers to start your own")
    g.click("[data-a=copy]"); ok(g.locator("#n-done").inner_text() == "1" and g.locator("#lists option:checked").inner_text().startswith("My "), "visitor gets own copy with the tick applied")
    g.reload(); g.wait_for_selector(".row"); ok(g.locator("#n-done").inner_text() == "1", "progress survives a reload")
    g.select_option("#lists", "featured"); ok(g.locator("#n-done").inner_text() == str(len(g.evaluate("fetch('data/progress.json').then(r=>r.json())")["done"])), "the public list is untouched")

    # a copy made before summits were added, and a browser that still holds in-place edits from an older version
    g.evaluate("""()=>{const k='summit-ledger.v1',d=JSON.parse(localStorage[k]);const l=d.lists[0];delete l.copied;l.peaks=l.peaks.filter(p=>p.area!=='Kananaskis Valley');d.active=l.id;localStorage[k]=JSON.stringify(d)}"""); g.reload(); g.wait_for_selector("[data-b=grow]"); g.click("[data-b=grow]")
    ok(g.locator(".row").count() == 75 and g.locator("#n-done").inner_text() == "1", "an older copy can take the new summits and keeps its ticks")
    h = page(); h.evaluate("""localStorage['summit-ledger.v1']=JSON.stringify({lists:[],owner:true,active:'featured',progress:{featured:{done:{'ha-ling-peak':'2026-07-18'},base:null},notes:{'ha-ling-peak':'windy'}}})"""); h.reload(); h.wait_for_selector(".row")
    ok(h.locator("#n-done").inner_text() == "1" and h.locator("#lists option:checked").inner_text().startswith("My ") and "windy" in h.evaluate("localStorage['summit-ledger.v1']"), "old in-place edits move to a personal list"); h.context.close()

    # upload: local names, live OpenStreetMap lookup, coordinates, unknown
    g.click("#open-import"); g.set_input_files("#file", []) if False else None
    with g.expect_file_chooser() as fc: g.click("[data-a=file]")
    fc.value.set_files({"name": "big goals.csv", "mimeType": "text/csv", "buffer": "name,status,date,lat,lon,elevation\nHa Ling,done,2026-07-18,,,\nMount Temple,to climb,,,,\nMount Yamnuska,to climb,,,,\nMy hill,to climb,,51.05,-115.3,1650\nZzqx Nonsense Peak,to climb,,,,\n<img src=x onerror=window.pwn=1>,to climb,,51,-115,\n".encode()})
    g.wait_for_function("document.querySelector('#txt').value.length>50"); g.click("[data-a=go]"); g.wait_for_selector(".found", timeout=60000)
    found = g.locator(".found").inner_text(); ok("Three Sisters" in found or "Canmore South" in found, "matched from the bundled list"); ok("Canadian Rockies" in found, "matched from the bundled Rockies peaks"); ok(found.count("not found") == 1, "unknown name reported as not found")
    g.screenshot(path=f"{OUT}/t-import.png"); g.click("[data-a=add]"); g.wait_for_timeout(2500)
    ok(g.locator("#lists option:checked").inner_text() == "big goals" and g.locator(".row").count() == 6, "new list named after the file")
    t = g.evaluate("JSON.parse(localStorage['summit-ledger.v1']).lists.at(-1).peaks"); tm = next(x for x in t if x["name"] == "Mount Temple"); ok(tm["lat"] and abs(tm["lat"] - 51.351) < .02 and abs(tm["lon"] + 116.206) < .03, f"Mount Temple found at {tm['lat']}, {tm['lon']}, {tm['ele']} m")
    ok(not g.evaluate("window.pwn"), "HTML in an uploaded name is not executed")
    g.locator(".row", has_text="Mount Temple").locator("[data-open]").click(); g.wait_for_function("document.querySelector('#card img').src.length>2000", timeout=60000); g.wait_for_timeout(3500); g.screenshot(path=f"{OUT}/t-temple.png"); ok(True, "portrait painted in the browser for an uploaded peak")

    # share link
    g.click("#open-share"); link = g.input_value("#url"); g.click("#dlg .x"); h = page(); h.goto(link); h.wait_for_selector("#banner:not([hidden])")
    ok(h.locator(".row").count() == 6 and h.locator("#n-done").inner_text() == "1" and not h.evaluate("window.pwn"), "share link opens the same list for someone else"); ok(not h.evaluate("(JSON.parse(localStorage['summit-ledger.v1']||'{}').lists||[]).length"), "shared list is not saved until asked")
    h.click("[data-b=save]"); ok(h.evaluate("JSON.parse(localStorage['summit-ledger.v1']).lists.length") == 1, "shared list can be saved"); h.context.close()

    # owner: tracks, publish
    g = page("#edit"); g.click("#open-sync"); hl = peaks["ha-ling-peak"]; track = gpx([(hl["lat"] - .02, hl["lon"]), (hl["lat"] - .001, hl["lon"] - .0008), (hl["lat"] + .001, hl["lon"] + .0008)])
    g.screenshot(path=f"{OUT}/t-sync.png")
    with g.expect_file_chooser() as fc: g.click("[data-a=tracks]")
    fc.value.set_files([{"name": "a.gpx", "mimeType": "application/gpx+xml", "buffer": track.encode()}, {"name": "plan.gpx", "mimeType": "x", "buffer": gpx([(peaks["big-sister"]["lat"], peaks["big-sister"]["lon"])], False, "Plan").encode()}, {"name": "near.gpx", "mimeType": "x", "buffer": gpx([(peaks["mount-bogart"]["lat"] + .0016, peaks["mount-bogart"]["lon"])], name="Short").encode()}, {"name": "bad.gpx", "mimeType": "x", "buffer": b"nope"}])
    g.wait_for_selector(".found"); rows = g.locator(".found > div"); ok(rows.count() == 3 and "near miss" in rows.nth(2).inner_text() and not rows.nth(2).locator("input").is_checked() and rows.nth(0).locator("input").is_checked() and not rows.nth(1).locator("input").is_checked() and "bad.gpx" in g.locator("#dlg").inner_text(), "recorded hike is ticked, planned route and near miss are not, broken file is reported")
    ok("Jul" in rows.nth(0).inner_text() and "18" in rows.nth(0).inner_text(), "an evening UTC time becomes the right Alberta day")
    g.click("[data-a=ok]"); ok(g.locator("#n-done").inner_text() == "1", "owner's tracker ticked from a track")
    g.evaluate("window.open=(u)=>{window.__u=u}"); g.click("[data-b=publish]"); u = urllib.parse.unquote(g.evaluate("window.__u")); ok("github.com/ethanlabbe/mountain-tracker/issues/new" in u and "ha-ling-peak 2026-07-18" in u, "publish opens a filled-in GitHub issue"); ok("Sent" in g.locator("#banner").inner_text(), "banner says it was sent")

    # linked folder, using the browser's private file system as a stand-in for a real folder
    g.evaluate("""async(x)=>{const d=await navigator.storage.getDirectory();const a=await d.getDirectoryHandle('AllTrails',{create:true});const f=await a.getFileHandle('smuts.gpx',{create:true});const w=await f.createWritable();await w.write(x);await w.close();window.showDirectoryPicker=async()=>a}""", gpx([(peaks["mount-smuts"]["lat"], peaks["mount-smuts"]["lon"])], name="Smuts"))
    g.click("#open-sync"); g.click("[data-a=link]"); g.wait_for_function("document.querySelector('#n-done').textContent=='2'"); ok("Smuts" in g.locator("#toast").inner_text(), "linked folder ticks off a new hike"); g.click("#toast button"); ok(g.locator("#n-done").inner_text() == "1", "and it can be undone")
    g.evaluate("""async(x)=>{const d=await navigator.storage.getDirectory();const a=await d.getDirectoryHandle('AllTrails');const f=await a.getFileHandle('tent.gpx',{create:true});const w=await f.createWritable();await w.write(x);await w.close()}""", gpx([(peaks["tent-ridge"]["lat"], peaks["tent-ridge"]["lon"])], name="Tent"))
    g.reload(); g.wait_for_selector(".row"); g.wait_for_function("document.querySelector('#n-done').textContent=='2'", timeout=20000); ok(True, "next visit picks up a new file with no clicks")

    # looks
    for q in ("the-fortress", "windtower", "mount-nestor", "big-sister", "mount-sparrowhawk"): g.locator(f".row[data-id={q}] .tick").click()
    g.locator(".row[data-id=mount-birdwood] [data-open]").click(); g.wait_for_timeout(5000); g.screenshot(path=f"{OUT}/t-card.png")
    g.click("#view-wall"); g.wait_for_timeout(1200); g.screenshot(path=f"{OUT}/t-wall.png"); g.click("#theme"); g.click("#view-map"); g.wait_for_timeout(4000); g.keyboard.press("Escape"); g.click("#tilt"); g.click("#fit"); g.wait_for_timeout(4000); g.screenshot(path=f"{OUT}/t-flat.png")
    ok(g.evaluate("document.documentElement.dataset.theme") == "day", "theme switch")
    ok(not errs, "no page errors " + str(errs[:4]))
    b.close()
print(f"{N - ok.bad}/{N} passed"); sys.exit(bool(ok.bad))
