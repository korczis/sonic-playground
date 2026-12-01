#!/usr/bin/env bash
# test/e2e/live.cjs --all-cards against a served build (rule project.social-preview): a small
# built site of two tracks in two languages and a home, its cards and og/manifest.json, served
# under config.toml's base path by scripts/serve.mjs. The sound build passes; it fails when a
# Czech track page has the generic card (version 1 of the rule), when the manifest widens its
# kinds to let a generic card through, and when a card file is not the bytes og.cjs recorded (a
# stub or a stale file). Served by Python's http.server, which answers HEAD with the file's
# Content-Length as GitHub Pages does (scripts/serve.mjs streams without one). No browser.
set -euo pipefail
root=$(cd "$(dirname "$0")/../.." && pwd)
work=$(cd "$(mktemp -d "${TMPDIR:-/tmp}/all-cards.XXXXXX")" && pwd -P)
pid=""
cleanup() {
  [ -n "$pid" ] && kill "$pid" 2>/dev/null || true
  wait 2>/dev/null || true
  rm -rf "$work"
}
trap cleanup EXIT
node=$(node -p process.execPath)
fail() { echo "FAIL all-cards: $1" >&2; exit 1; }

prefix=$(python3 -c "import tomllib, urllib.parse; print(urllib.parse.urlsplit(tomllib.load(open('$root/config.toml', 'rb'))['base_url']).path.strip('/'))")
site="$work/srv/$prefix"
ROOT="$root" SITE="$site" python3 - <<'EOF'
import hashlib, json, os, shutil, tomllib
from pathlib import Path
root, site = Path(os.environ["ROOT"]), Path(os.environ["SITE"])
base = tomllib.load(open(root / "config.toml", "rb"))["base_url"].rstrip("/") + "/"
catalog = json.loads((root / "static/data/catalog.json").read_text())
two = [t for t in catalog["tracks"] if t.get("youtube") and "cs" in (t.get("i18n") or {})][:2]
(site / "data").mkdir(parents=True)
(site / "data/catalog.json").write_text(json.dumps({"languages": catalog["languages"], "tracks": two}))
shutil.copy(root / "static/data/images.json", site / "data/images.json")
social = json.loads((root / "static/data/images.json").read_text())["social"]
pages = [("", "en", "home", None)]
for t in two:
    pages += [(t["path"], "en", "track", t), (t["i18n"]["cs"]["path"], "cs", "track", t)]
cards = {}
(site / "og").mkdir()
for i, (path, lang, kind, t) in enumerate(pages):
    key = path.strip("/").replace("/", "-") or "home"
    body = b"\xff\xd8\xff" + bytes([i]) * (20000 + i) + b"\xff\xd9"
    (site / "og" / f"{key}.jpg").write_bytes(body)
    entry = {"kind": kind, "lang": lang, "path": path, "tracks": [], "bytes": len(body),
             "sha256": hashlib.sha256(body).hexdigest()}
    if t:
        entry.update(track=t["source"], still=f"https://i.ytimg.com/vi/{t['youtube']}/hqdefault.jpg", still_ok=True,
                     tracks=[t["source"]])
    cards[key] = entry
    (site / path).mkdir(parents=True, exist_ok=True)
    (site / path / "index.html").write_text(f'<!doctype html><html lang="{lang}"><title>x</title></html>')
manifest = {"schema": "sonic-og/v1", "ext": "jpg", "version": social["version"], "still_failures": [],
            "kinds": ["home", "track"], "cards": cards}
(site / "og/manifest.json").write_text(json.dumps(manifest))
(site / "manifest.good.json").write_text(json.dumps(manifest))
(site / "sitemap.xml").write_text("<urlset>" + "".join(f"<url><loc>{base}{p}</loc></url>" for p, *_ in pages) + "</urlset>")
EOF

port=$("$node" -e "const s=require('net').createServer().listen(0,'127.0.0.1',()=>{console.log(s.address().port);s.close()})")
python3 -m http.server "$port" --bind 127.0.0.1 --directory "$work/srv" > "$work/serve.log" 2>&1 &
pid=$!
url="http://127.0.0.1:$port/$prefix/"
for _ in $(seq 1 150); do
  curl -s --noproxy '*' -o /dev/null "$url/og/manifest.json" && break
  sleep 0.1
done
all() { "$node" "$root/test/e2e/live.cjs" --all-cards --base "${url%/}" --sample 10 > "$work/out" 2>&1; }

all || fail "a sound build fails: $(cat "$work/out")"
grep -q "^PASS 5 page(s), every one its own card" "$work/out" || fail "not every page judged: $(cat "$work/out")"
grep -q "^PASS 5 card image(s) answer HEAD 200" "$work/out" || fail "not every card fetched: $(cat "$work/out")"
echo "ok   all-cards: a served build of tracks in two languages passes, every page and card image judged"

edit() { # <python on m (the manifest)>
  SITE="$site" python3 -c "import json, os; f = os.environ['SITE'] + '/og/manifest.json'; m = json.load(open(f)); $1; json.dump(m, open(f, 'w'))"
}
restore() { cp "$site/manifest.good.json" "$site/og/manifest.json"; }

edit "[m['cards'][k].update(kind='page', track=None) for k, v in m['cards'].items() if v['lang'] == 'cs']"
! all || fail "the generic Czech track cards of version 1 pass: $(cat "$work/out")"
grep -q "a page card of" "$work/out" || fail "the generic card is not named: $(cat "$work/out")"
restore
echo "ok   all-cards: a Czech track page with the generic card (version 1) fails"

edit "m['kinds'].append('page'); k = next(k for k in m['cards'] if k != 'home' and m['cards'][k]['lang'] == 'en'); m['cards']['home'].update(kind='page')"
! all || fail "a manifest that widens its kinds lets a generic card through: $(cat "$work/out")"
restore
echo "ok   all-cards: a manifest cannot widen the designed kinds"

edit "m['cards']['home']['bytes'] += 1"
! all || fail "a card file that is not the bytes og.cjs recorded passes: $(cat "$work/out")"
grep -q "the manifest: " "$work/out" || fail "the size mismatch is not named: $(cat "$work/out")"
restore
echo "ok   all-cards: a card file that is not the size og.cjs recorded (a stub, a stale file) fails"
