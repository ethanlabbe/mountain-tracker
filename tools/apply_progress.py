"""Turns a "[progress]" issue body into data/progress.json. Run by .github/workflows/progress.yml."""
import datetime, json, os, re, sys
from pathlib import Path
R = Path(__file__).resolve().parent.parent
known = {p["id"] for p in json.loads((R / "data/spray-lakes.json").read_text("utf8"))["peaks"]}
block = re.search(r"```\s*\n(.*?)\n```", os.environ["BODY"].replace("\r", ""), re.S)
if not block: sys.exit("no progress block in the issue")
done = {}
for line in filter(None, map(str.strip, block[1].split("\n"))):
    if line == "none": continue
    m = re.fullmatch(r"([a-z0-9-]+)(?: (\d{4}-\d\d-\d\d))?", line)
    if not m or m[1] not in known: sys.exit(f"not a known summit: {line[:80]!r}")
    if m[2]: datetime.date.fromisoformat(m[2])
    done[m[1]] = m[2] or ""
now = datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
(R / "data/progress.json").write_text(json.dumps({"updated": now, "done": dict(sorted(done.items()))}, indent=1) + "\n", "utf8")
print(len(done), "climbed")
