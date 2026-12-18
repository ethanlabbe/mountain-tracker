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
    lists = g.evaluate("fetch('data/lists.json').then(r=>r.json())"); peaks = {q["id"]: q for q in lists[0]["peaks"]}
    ok("Ethan" not in g.locator("body").inner_text() + g.title() and g.locator("#cart-title").inner_text() == "Canmore and Spray Lakes", "title is right and carries no personal name")
    ok(g.locator(".row").count() == len(peaks) == 75, "75 summits listed")
    g.wait_for_function("window.__map && __map.map.loaded()", timeout=60000); ok(g.locator(".pin").count() == 75, "75 pins on the map")
    files = [f"assets/art/{i}.png" for i in {q["id"] for l in lists for q in l["peaks"]}] + [f"assets/art/hero{'' if i == 0 else '-' + l['id']}-{t}.png" for i, l in enumerate(lists) for t in ("day", "night")]
    missing = g.evaluate("async(a)=>{const bad=[];for(let i=0;i<a.length;i+=40)await Promise.all(a.slice(i,i+40).map(u=>fetch(u).then(r=>{if(!r.ok)bad.push(u)})));return bad}", files); ok(not missing, f"all {len(files)} pictures exist {missing[:3]}")

    # the other default lists
    ok(len(lists) == 16 and all(q.get("art") and q["ele"] and q["area"] for l in lists for q in l["peaks"]), "16 default lists, every summit with a picture, a height and an area")
    ok(g.locator("#lists optgroup").count() == 4 and g.locator("#lists optgroup option").count() == 19 and g.locator("#lists optgroup").first.locator("option").all_inner_texts() == ["My mountains climbed", "My mountains to climb", "Add a new list..."], "list menu is in four groups, with the automatic lists on top and adding a list below them")
    def inside(g): return g.evaluate("()=>{const b=document.querySelector('#map').getBoundingClientRect();return [...document.querySelectorAll('.pin')].every(e=>{const r=e.getBoundingClientRect();return r.left>b.left-6&&r.right<b.right+6&&r.top>b.top-6&&r.bottom<b.bottom+6})}")
    bad = []
    for l in lists[1:]:
        g.select_option("#lists", l["id"]); g.wait_for_timeout(1500)
        if g.locator(".row").count() != len(l["peaks"]) or g.locator(".pin").count() != len(l["peaks"]) or g.locator("#cart-title").inner_text() != l["name"] or not inside(g): bad.append(l["id"])
    ok(not bad, "every list shows all its rows, with all its pins in view " + str(bad))
    h = page("#list=alps-4000"); ok(h.locator(".row").count() == 82, "a link can open a default list")
    h.click("#open-share"); ok(h.input_value("#url").endswith("#list=alps-4000"), "and Share gives that link"); h.click("#dlg .x")
    h.locator(".row[data-id=mont-blanc] .tick").click(); h.click("[data-a=copy]"); ok(h.locator("#lists option:checked").inner_text() == "My Alps 4,000 m Peaks" and h.locator("#n-done").inner_text() == "1", "other lists also become your own on the first tick")
    h.select_option("#lists", "seven-summits"); ok(h.locator("#n-done").inner_text() == "0", "the default list itself does not change")
    h.locator(".row[data-id=kilimanjaro] .tick").click(); said = h.locator("#dlg").inner_text(); h.click("[data-a=copy]"); ok("already ticked" in said and h.locator("#n-done").inner_text() == "2", "a climb already ticked elsewhere comes along")
    h.locator(".row[data-id=mont-blanc] .tick").click(); h.select_option("#lists", label="My Alps 4,000 m Peaks"); ok(h.locator("#n-done").inner_text() == "0", "the same mountain stays in step on all your lists")
    h.reload(); h.wait_for_selector(".row"); ok(h.locator("#banner").is_hidden(), "a fresh copy is not told about new summits"); h.context.close()

    # phone
    c = b.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=2, is_mobile=True, has_touch=True, color_scheme="light"); m = c.new_page(); m.on("pageerror", lambda e: errs.append(str(e)))
    m.goto(URL); m.wait_for_selector(".pin", state="attached"); m.wait_for_timeout(1500); seen = lambda s: m.locator(s).is_visible()
    ok(seen("#map") and not seen("#ledger") and not seen("#open-sync") and inside(m), "phone opens on the map, with the tools tucked away"); m.screenshot(path=f"{OUT}/m-map.png")
    ok(m.evaluate("document.documentElement.scrollWidth<=innerWidth&&document.documentElement.scrollHeight<=innerHeight"), "the page itself does not scroll")
    m.click("#menu"); ok(all(seen("#" + i) for i in ("open-import", "open-sync", "open-share", "theme")), "the menu holds the tools"); m.click("#open-share"); ok(not seen("#open-sync") and seen("#dlg"), "and closes when one is picked"); m.click("#dlg .x")
    m.click("#view-list"); ok(seen("#ledger") and not seen("#map"), "list tab"); m.evaluate("document.querySelector('#ledger').scrollTop=700"); m.wait_for_timeout(300); m.screenshot(path=f"{OUT}/m-list.png")
    at = m.evaluate("document.querySelector('#ledger').scrollTop"); m.locator(".row[data-id=mount-kidd] [data-open]").click(); m.wait_for_timeout(2500); ok(seen("#card") and seen("#map"), "tapping a summit shows it on the map"); m.screenshot(path=f"{OUT}/m-card.png")
    m.click("#card .x"); ok(seen("#ledger") and m.evaluate("document.querySelector('#ledger').scrollTop") > 0 and at > 0, "closing it goes back to the same place in the list")
    small = m.evaluate("[...document.querySelectorAll('.seg button,#menu,.filters select,.filters input,.tick')].filter(e=>{const r=e.getBoundingClientRect();return r.height&&r.height<40}).length"); ok(small == 0, "touch targets are at least 40 px tall")
    m.select_option("#lists", "seven-summits"); m.click("#view-map"); m.wait_for_timeout(1500); ok(inside(m), "a list chosen on another tab fits the map when you get there"); m.click("#view-wall"); m.wait_for_timeout(1200); m.screenshot(path=f"{OUT}/m-wall.png"); c.close()
    g.select_option("#lists", "featured")

    # unit checks on the parsers
    r = g.evaluate("""async()=>{const m=await import('./js/parse.js');return [
      m.parseList('[x] Ha Ling Peak\\n- Mt Temple - done (2026-08-01)\\nMount X, to climb\\n2. Big Sister\\n✓ Lady Mac\\nSnow Peak via Burstall Pass Trail, completed, 2025-07-04'),
      m.parseList('Name;Completed;Lat;Lng\\n"A; B";yes;51.2;-115.3\\nC;2026-01-02;;\\nD;no;99;1'),
      m.parseList('[{"name":"J","done":true},"K"]'), m.parseList('Temple\\nVictoria'), m.toCsv([{name:'=cmd,"x"',done:true,date:'2026-01-01',lat:1,lon:2}])]}""")
    ok([(x["name"], x["status"], x["date"]) for x in r[0]] == [("Ha Ling Peak", True, ""), ("Mt Temple", True, "2026-08-01"), ("Mount X", False, ""), ("Big Sister", None, ""), ("Lady Mac", True, ""), ("Snow Peak via Burstall Pass Trail", True, "2025-07-04")], "text list parsing")
    ok([(x["name"], x["status"], x["date"], x["lat"]) for x in r[1]] == [("A; B", True, "", 51.2), ("C", True, "2026-01-02", None), ("D", False, "", None)], "CSV parsing (quotes, semicolons, date-as-status, bad coordinates)")
    ok([(x["name"], x["status"]) for x in r[2]] == [("J", True), ("K", None)] and len(r[3]) == 2, "JSON and plain names"); ok("'=cmd" in r[4], "CSV export neutralises formulas")

    # the tilt follows the zoom
    h = page("#list=seven-summits"); h.wait_for_function("window.__map && __map.map.loaded()", timeout=60000)
    cam = lambda: h.evaluate("[__map.map.getZoom(), __map.map.getPitch()]")
    def wheel(to):
        for _ in range(80):
            z = cam()[0]
            if abs(z - to) < .5: break
            h.mouse.move(450, 450); h.mouse.wheel(0, -240 if z < to else 240); h.wait_for_timeout(220)
        h.wait_for_timeout(500); return cam()[1]
    flat = cam()[1]; near = wheel(11); ok(flat == 0 and 46 < near < 50, f"scrolling in from the world tilts the map ({flat:.0f} to {near:.0f} degrees)")
    h.evaluate("__map.map.jumpTo({zoom:5,pitch:0})")
    for _ in range(16): h.mouse.move(450, 450); h.mouse.wheel(0, -240); h.wait_for_timeout(600)
    slow = cam(); ok(slow[0] > 9.6 and 46 < slow[1] < 50, f"one slow scroll at a time does too ({slow[1]:.0f} at zoom {slow[0]:.1f})")
    far = wheel(1.5); ok(far < 3, f"and scrolling out lays it flat again ({far:.0f})")
    h.click("#tilt"); h.wait_for_timeout(1000); ok(wheel(11) == 0, "with 3D off it stays flat"); h.click("#tilt"); h.wait_for_timeout(1000); ok(round(cam()[1]) == 48, "and 3D tilts it at once")
    h.evaluate("__map.map.jumpTo({pitch:20})"); ok(abs(wheel(12.4) - 20) < 1, "a tilt set by hand is kept"); h.context.close()

    # accents, whatever program saved the file
    def load(h, data):
        h.click("#open-import")
        with h.expect_file_chooser() as fc: h.click("[data-a=file]")
        fc.value.set_files({"name": "a.csv", "mimeType": "text/csv", "buffer": data}); h.wait_for_function("document.querySelector('#txt').value.length>3"); return h.input_value("#txt")
    h = page(); lines = "name,status,lat,lon\nKriški rob,done,46.4,13.8\nMonte Café,done,46.5,13.8\n"
    got = []
    for enc in ("utf-8", "utf-8-sig", "cp1252", "utf-16"): got.append(load(h, lines.encode(enc)) == lines); h.click("#dlg .x")
    ok(all(got), f"accents survive UTF-8, Windows-1252 and UTF-16 files {got}")
    load(h, "name,status\nKri\ufffdki,done\n".encode()); ok("already lost" in h.locator("#toast").inner_text(), "a file with lost letters gets a warning")
    h.fill("#txt", lines); h.click("[data-a=go]"); h.click("[data-a=add]"); h.wait_for_timeout(300)
    with h.expect_download() as d: h.click("#foot [data-f=csv]")
    raw = open(d.value.path(), "rb").read(); ok(raw.startswith(b"\xef\xbb\xbf") and "Kriški rob" in raw.decode("utf-8-sig"), "downloaded CSV opens with its accents in Excel"); h.context.close()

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
    fc.value.set_files({"name": "big goals.csv", "mimeType": "text/csv", "buffer": "name,status,date,lat,lon,elevation\nHa Ling,done,2026-07-18,,,\nMount Temple,to climb,,,,\nMount Allenby,to climb,,,,\nMy hill,to climb,,51.05,-115.3,1650\nZzqx Nonsense Peak,to climb,,,,\n<img src=x onerror=window.pwn=1>,to climb,,51,-115,\n".encode()})
    g.wait_for_function("document.querySelector('#txt').value.length>50"); g.click("[data-a=go]"); g.wait_for_selector(".found", timeout=60000)
    found = g.locator(".found").inner_text(); ok("Three Sisters" in found or "Canmore South" in found, "matched from the bundled list"); ok("Canadian Rockies" in found, "matched from the bundled Rockies peaks"); ok(found.count("not found") == 1, "unknown name reported as not found")
    g.screenshot(path=f"{OUT}/t-import.png"); g.click("[data-a=add]"); g.wait_for_timeout(2500)
    ok(g.locator("#lists option:checked").inner_text() == "big goals" and g.locator(".row").count() == 6, "new list named after the file")
    t = g.evaluate("JSON.parse(localStorage['summit-ledger.v1']).lists.at(-1).peaks"); tm = next(x for x in t if x["name"] == "Mount Temple"); ok(tm["lat"] and abs(tm["lat"] - 51.351) < .02 and abs(tm["lon"] + 116.206) < .03, f"Mount Temple found at {tm['lat']}, {tm['lon']}, {tm['ele']} m")
    ok(not g.evaluate("window.pwn"), "HTML in an uploaded name is not executed")
    ok(tm["art"], "an uploaded name picks up the ready-made portrait of a default list")
    g.locator(".row", has_text="My hill").locator("[data-open]").click(); g.wait_for_function("document.querySelector('#card img').src.length>2000", timeout=60000); g.wait_for_timeout(3500); g.screenshot(path=f"{OUT}/t-temple.png"); ok(True, "portrait painted in the browser for an uploaded peak")

    # share link
    g.click("#open-share"); link = g.input_value("#url"); g.click("#dlg .x"); h = page(); h.goto(link); h.wait_for_selector("#banner:not([hidden])")
    ok(h.locator(".row").count() == 6 and h.locator("#n-done").inner_text() == "1" and not h.evaluate("window.pwn"), "share link opens the same list for someone else"); ok(not h.evaluate("(JSON.parse(localStorage['summit-ledger.v1']||'{}').lists||[]).length"), "shared list is not saved until asked")
    h.click("[data-b=hush]"); ok(h.locator("#banner").is_hidden(), "shared list message can be closed"); h.locator(".row .tick").first.click(); ok(h.locator("#dlg [data-a=copy]").is_visible() and h.locator("#banner").is_hidden(), "ticking after closing it still offers to save"); h.click("#dlg .x")
    h.set_viewport_size({"width": 360, "height": 740}); h.reload(); h.wait_for_selector("#banner:not([hidden])"); ok(h.locator("#banner").bounding_box()["height"] <= 56 and h.evaluate("document.documentElement.scrollWidth") <= 360, "shared list message is one slim line on a phone"); h.wait_for_timeout(2500); h.screenshot(path=f"{OUT}/t-shared-phone.png")
    h.click("[data-b=save]"); ok(h.evaluate("JSON.parse(localStorage['summit-ledger.v1']).lists.length") == 1, "shared list can be saved"); h.context.close()

    # a list that spans countries
    heads = lambda h: [[x.locator(".go").inner_text().replace("\n", " "), "range" in x.get_attribute("class")] for x in h.locator("#rows .area").all()]
    want = [["Canada 2/3", False], ["Canadian Rockies 1/2", True], ["Coast Mountains 1/1", True], ["Poland 1/1", False], ["Tatra Mountains 1/1", True], ["Tanzania 0/1", False], ["Other 0/1", False]]
    h = page(); h.click("#open-import"); h.fill("#txt", "name,status,lat,lon,elevation,country,range\nRysy,done,49.1795,20.0881,2499,Poland,Tatra Mountains\nHa Ling Peak,done,,,,,\nKilimanjaro,,,,,,\nWest Lion,done,49.45785,-123.18622,1654,Canada,Coast Mountains\nSomewhere,,10,10,900,,\nMount Temple,,,,,,")
    h.click("[data-a=go]"); h.click("[data-a=add]"); h.wait_for_timeout(500); ok(heads(h) == want, f"grouped by country, then range {heads(h)}")
    ok(h.locator("#sort option").first.inner_text() == "By country", "and the sort menu says so")
    h.select_option("#sort", "ele"); ok(h.locator("#rows .area").count() == 0, "other sorts have no headers"); h.select_option("#sort", "area")
    fold = lambda n: h.locator("#rows .area", has_text=n).first.locator(".fold"); count = lambda: h.locator(".row").count()
    def zoomed(n, *ids):
        h.locator("#rows .area", has_text=n).first.locator(".go").click(); h.wait_for_timeout(2500)
        return h.evaluate("()=>{const b=document.querySelector('#map').getBoundingClientRect();return [...__map.marks].filter(([,m])=>{const r=m.el.getBoundingClientRect(),x=r.x+r.width/2,y=r.bottom;return x>b.left&&x<b.right&&y>b.top&&y<b.bottom}).map(([k])=>k).sort()}") == sorted(ids)
    h.wait_for_function("window.__map && __map.map.loaded()", timeout=60000)
    ok(zoomed("Canada", "ha-ling-peak", "mount-temple", "west-lion"), "a country name zooms the map to it"); ok(zoomed("Coast Mountains", "west-lion") and h.locator(".row").count() == 6, "a range name too, without folding anything")
    h.click("#view-wall"); ok(zoomed("Poland", "rysy") and h.locator("#wall").is_hidden(), "from the gallery it goes to the map first")
    fold("Coast Mountains").click(); ok(count() == 5 and heads(h) == want and fold("Coast Mountains").get_attribute("aria-expanded") == "false", "a range folds away")
    fold("Canada").click(); ok(count() == 3 and h.locator("#rows .range").count() == 1 and h.evaluate("document.activeElement.ariaLabel") == "Summits in Canada", "a country folds away with its ranges, and keeps the focus")
    h.reload(); h.wait_for_selector(".row"); ok(count() == 3, "folds survive a reload")
    h.fill("#q", "west lion"); ok(count() == 1, "search finds a summit in a folded group"); h.fill("#q", ""); ok(count() == 3, "and the folds come back")
    h.locator("#skyline path[data-id=west-lion]").dispatch_event("click"); ok(count() == 6 and h.locator(".row.on").count() == 1, "picking a folded summit opens its group"); h.keyboard.press("Escape")
    h.click("#open-share"); link = h.input_value("#url"); h.click("#dlg .x"); h.goto(URL + "#x"); h.goto(link); h.wait_for_selector("#banner:not([hidden])"); ok(heads(h) == want, "a share link keeps the groups")
    h.select_option("#lists", "seven-summits"); ok(heads(h)[0] == ["Asia 0/1", False] and not any(r for _, r in heads(h)), "default world lists keep their continents")
    h.select_option("#lists", "featured"); ok(heads(h)[0] == ["Canmore North 0/6", False] and h.locator("#sort option").first.inner_text() == "By area", "one-country lists keep their areas"); h.context.close()

    # all climbed and all to climb, gathered from a person's own lists
    h = page(); names = lambda: sorted(h.locator(".row b").all_inner_texts()); go = lambda n: h.select_option("#lists", label=n); tick = lambda n: h.locator(".row", has_text=n).locator(".tick").click()
    def add(name, text):
        h.click("#open-import"); h.fill("#txt", "name,status,date,lat,lon\n" + text); h.click("[data-a=go]"); h.fill("#lname", name); h.click("[data-a=add]"); h.wait_for_timeout(300)
    go("My mountains climbed"); ok(names() == [] and "Nothing climbed yet" in h.locator("#rows").inner_text(), "a new visitor finds it empty, with a hint")
    add("One", "Ha Ling Peak,done,2026-07-18,,\nMy hill,,,51.05,-115.3\nBlack Mountain,,,49.394,-123.219"); add("Two", "Ha Ling Peak,done,2026-07-18,,\nMy hill,,,51.051,-115.3\nBlack Mountain,done,,35.1,-83.2\nMount Temple,,,,")
    go("My mountains climbed"); ok(names() == ["Black Mountain", "Ha Ling Peak"], f"all climbed, each mountain once {names()}")
    go("My mountains to climb"); ok(names() == ["Black Mountain", "Mount Temple", "My hill"], f"all to climb, and a namesake elsewhere stays apart {names()}")
    ok(h.locator("#foot [data-f=delete]").count() == 0 and h.locator("#foot [data-f=csv]").count() == 1, "it cannot be renamed or deleted")
    h.wait_for_function("window.__map && __map.map.loaded()", timeout=60000)
    tick("My hill"); ok(names() == ["Black Mountain", "Mount Temple"] and h.locator(".pin").count() == 2, "a tick moves a summit off the to climb list and its map")
    state = lambda: h.evaluate("JSON.parse(localStorage['summit-ledger.v1']).lists.map(l=>l.peaks.filter(p=>p.done).map(p=>p.name).sort())")
    ok(state() == [["Ha Ling Peak", "My hill"], ["Black Mountain", "Ha Ling Peak", "My hill"]], "and ticks it on every list that has it")
    h.click("#toast button"); ok(len(names()) == 3 and state()[0] == ["Ha Ling Peak"], "with an undo"); tick("My hill")
    h.reload(); h.wait_for_selector(".row"); ok(h.locator("#cart-title").inner_text() == "My mountains to climb" and len(names()) == 2, "it opens again after a reload")
    go("One"); tick("My hill"); go("Two"); ok(h.locator(".row", has_text="My hill").locator(".tick").get_attribute("aria-checked") == "false", "own summits stay in step between lists"); go("My mountains to climb"); ok("My hill" in names(), "and go back to the to climb list")
    h.locator(".row", has_text="Mount Temple").locator("[data-open]").click(); h.fill("#card [data-note]", "bring rope"); h.locator("#card [data-note]").blur(); ok("bring rope" in h.evaluate("localStorage['summit-ledger.v1']") and h.locator("#card [data-del]").count() == 0, "notes are kept on the list behind it")
    h.click("#card [data-done]"); ok(h.locator("#card").is_hidden(), "the card closes when its summit moves on"); go("My mountains climbed"); h.locator(".row", has_text="Mount Temple").locator("[data-open]").click(); ok(h.input_value("#card [data-note]") == "bring rope", "the note comes along")
    h.fill("#card [data-date]", "2026-08-14"); ok(h.evaluate("JSON.parse(localStorage['summit-ledger.v1']).lists[1].peaks.find(p=>p.name=='Mount Temple').date") == "2026-08-14", "and so does a date")
    go("Two"); h.click("#foot [data-f=delete]"); go("My mountains climbed"); ok(names() == ["Ha Ling Peak"], f"a deleted list takes its summits with it {names()}")

    # removing lists from the menu
    mine = lambda: h.evaluate("JSON.parse(localStorage['summit-ledger.v1']).lists.map(l=>l.name)"); title = lambda: h.locator("#cart-title").inner_text(); pick = lambda: h.select_option("#lists", "-")
    add("Three", "Mount Temple,done,,,"); add("Four", "Mount Rundle,,,,")
    ok(h.locator("#lists optgroup").first.locator("option").all_inner_texts()[2:] == ["One", "Three", "Four", "Add a new list...", "Remove lists..."], "adding and removing sit below your own lists"); pick()
    ok(h.locator(".found input").count() == 3 and h.locator(".found input:checked").count() == 1 and "Four" == h.locator(".found div:has(input:checked) label").inner_text() and title() == "Four", "the open list starts ticked")
    h.click("[data-a=x] >> nth=-1"); ok(mine() == ["One", "Three", "Four"], "cancel removes nothing")
    pick(); h.locator(".found label", has_text="One").click(); h.screenshot(path=f"{OUT}/t-remove.png"); h.click("[data-a=rm]"); ok(mine() == ["Three"] and title() == "Canmore and Spray Lakes", "several lists go at once")
    h.click("#toast button"); ok(mine() == ["One", "Three", "Four"] and title() == "Four", "and undo puts them back in order")
    go("My mountains climbed"); pick(); ok(h.locator(".found input:checked").count() == 0, "nothing starts ticked on an automatic list"); h.click("[data-a=rm]"); ok(h.locator("#dlg").is_visible() and len(mine()) == 3, "nothing ticked, nothing removed")
    h.locator(".found label", has_text="Three").click(); h.click("[data-a=rm]"); ok(names() == ["Ha Ling Peak"] and title() == "My mountains climbed", "the automatic lists follow at once")
    pick(); [x.click() for x in h.locator(".found label").all()]; h.click("[data-a=rm]"); ok(mine() == [] and h.locator("#lists option[value='-']").count() == 0, "with no lists left the option goes away"); h.reload(); h.wait_for_selector("#rows .empty"); ok(mine() == [], "and they stay gone"); h.context.close()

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
