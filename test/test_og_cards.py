"""Every page's social card is its own (rule project.social-preview v2).

  - scripts/og.cjs --plan classifies every page of a small built site (a track in both languages,
    a facet list, a term, a concept, a yearbook, the section pages, the homes and the 404) and
    writes og/plan.json: each card of its own kind, in the page's language, showing the page's
    own track or the tracks the page lists (hrefs resolved against the page); a page of no known
    kind fails the run, and so does a missing interface string; a run of named keys keeps the
    other entries; a credit is cut into its artists, counted and matched by exact name;
  - every still is fetched once through one cache with a timeout and a retry: one that fails, is
    YouTube's 120x90 placeholder or never answers falls back to the record art and is recorded
    (still_ok false), and more failures than data/media.toml [social] still_failures_max fail
    the run; without playwright-core a render is a skip (exit 3);
  - scripts/check-built.py refuses a card that is not the page's own: no manifest entry, another
    page's card, another language, a generic kind, a track page without its track card or with
    another video's still, a listing card showing tracks its page's <main> does not list in that
    order, a card file that is a stub or not the bytes the manifest's digest names, an og:image
    without the cache-buster of data/media.toml [social] version, and a missing manifest.

    python3 -m unittest discover -s test -p 'test_*.py'
"""
import contextlib
import hashlib
import http.server
import importlib.util
import io
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import threading
import time
import tomllib
import unittest
from collections import Counter
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parent.parent
SPEC = importlib.util.spec_from_file_location("check_built", ROOT / "scripts" / "check-built.py")
assert SPEC and SPEC.loader
check_built = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(check_built)

BASE = "https://example.org/sonic-playground/"
SOCIAL = tomllib.loads((ROOT / "data" / "media.toml").read_text(encoding="utf-8"))["social"]
CATALOG = json.loads((ROOT / "static" / "data" / "catalog.json").read_text(encoding="utf-8"))
TRACK = next(t for t in CATALOG["tracks"] if t.get("youtube") and "cs" in (t.get("i18n") or {}))
CS = TRACK["i18n"]["cs"]["path"]
GENRE = CATALOG["facets"]["genre"][0]
GENRE2 = CATALOG["facets"]["genre"][1]
CONCEPT = CATALOG["concepts"][0]
YEAR = CATALOG["yearbooks"][0]
YEAR_TRACK = next(x["source"] for x in YEAR["tracks"] if x.get("source"))
BY_SOURCE = {t["source"]: t for t in CATALOG["tracks"]}
# The names of a credit, cut as the explorer cuts them (independently of og.cjs).
CREDIT = r",\s+|\s+(?:feat\.?|ft\.?|featuring)\s+"


def names(credit: str) -> list[str]:
    return list(dict.fromkeys(n.strip() for n in re.split(CREDIT, credit, flags=re.I) if n.strip()))


def jpeg(width: int, height: int, pad: int = 0) -> bytes:
    """A JPEG's header with its size (what og.cjs reads), padded."""
    return (b"\xff\xd8\xff\xe0\x00\x10JFIF\x00\x01\x01\x00\x00\x01\x00\x01\x00\x00\xff\xc0\x00\x11\x08"
            + height.to_bytes(2, "big") + width.to_bytes(2, "big")
            + b"\x03\x01\x22\x00\x02\x11\x01\x03\x11\x01" + b"\x00" * pad + b"\xff\xd9")


class Stills:
    """A still host: a missing id answers 404 with YouTube's 120x90 placeholder, a placeholder id
    200 with it, a slow id never in time, a garbled id 200 with a body that is no JPEG; any other
    id a 480x360 still. Counts each request."""

    def __init__(self, missing=(), placeholder=(), slow=(), garbled=()):
        self.missing, self.placeholder, self.slow = set(missing), set(placeholder), set(slow)
        self.garbled = set(garbled)
        self.all_missing = False
        # An id here answers 429 with Retry-After: <seconds> on its first request.
        self.throttled: dict[str, int] = {}
        self.hits: Counter = Counter()
        self.times: dict[str, list[float]] = {}
        owner = self

        class Handler(http.server.BaseHTTPRequestHandler):
            def do_GET(self):  # noqa: N802
                vid = self.path.split("/")[2] if self.path.startswith("/vi/") else ""
                owner.hits[self.path] += 1
                owner.times.setdefault(self.path, []).append(time.monotonic())
                if vid in owner.throttled and owner.hits[self.path] == 1:
                    self.send_response(429)
                    self.send_header("Retry-After", str(owner.throttled[vid]))
                    self.send_header("Content-Length", "0")
                    self.end_headers()
                    return
                if vid in owner.slow:
                    time.sleep(1.5)
                status = 404 if vid in owner.missing or owner.all_missing else 200
                body = (jpeg(120, 90) if vid in owner.missing | owner.placeholder or owner.all_missing
                        else jpeg(480, 360, 64))
                if vid in owner.garbled:
                    body = b"<html>not a still</html>"
                try:
                    self.send_response(status)
                    self.send_header("Content-Type", "image/jpeg")
                    self.send_header("Content-Length", str(len(body)))
                    self.end_headers()
                    self.wfile.write(body)
                except (BrokenPipeError, ConnectionResetError):
                    pass

            def log_message(self, format, *args):  # noqa: A002
                pass

        self.server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self.server.daemon_threads = True
        threading.Thread(target=self.server.serve_forever, daemon=True).start()
        self.host = f"http://127.0.0.1:{self.server.server_address[1]}"

    def close(self):
        self.server.shutdown()
        self.server.server_close()


def page(lang: str, title: str, links: tuple[str, ...] | list[str] = (), raw: str = "") -> str:
    anchors = "".join(f'<a href="{BASE}{p}">x</a>' for p in links)
    return (f'<!doctype html><html lang="{lang}"><head><meta property="og:title" content="{title}">'
            f'<meta property="og:description" content="About {title}."></head>'
            f'<body><main id="main">{anchors}{raw}</main></body></html>')


# What every built page embeds for the visualiser (templates/partials/visualizer.html).
VIZ_EMBEDS = "".join(
    f'<script type="application/json" id="{id_}">'
    + (ROOT / "data" / name).read_text(encoding="utf-8").replace("<", "\\u003c") + "</script>"
    for id_, name in (("viz-conf", "visualizer.json"), ("viz-sets", "visualizer-sets.json")))


def site(dir_: Path, extra: dict[str, str] | None = None) -> Path:
    """A built site of one page of every kind: path -> its HTML (and the data og.cjs reads)."""
    for name in ("catalog.json", "i18n.json", "images.json"):
        (dir_ / "data").mkdir(parents=True, exist_ok=True)
        shutil.copy(ROOT / "static" / "data" / name, dir_ / "data" / name)
    shutil.copy(ROOT / "static" / "favicon.svg", dir_ / "favicon.svg")
    year_path = BY_SOURCE[YEAR_TRACK]["path"]
    pages = {
        "": page("en", "Sonic Playground", [TRACK["path"]]),
        "cs/": page("cs", "Sonic Playground"),
        TRACK["path"]: page("en", TRACK["title"]),
        CS: page("cs", TRACK["title"]),
        "genre/": page("en", "Genres"),
        f"cs/genre/{GENRE['slug']}/": page("cs", GENRE["term"], [CS]),
        # A relative link resolves against the page, not against the site's root.
        f"cs/genre/{GENRE2['slug']}/": page("cs", GENRE2["term"], raw=f'<a href="../../../{CS}">x</a>'),
        f"genre/{GENRE['slug']}/page/2/": page("en", GENRE["term"], [TRACK["path"]]),
        f"concept/{CONCEPT['slug']}/": page("en", CONCEPT["term"]),
        f"yearbook/{YEAR['year']}/": page("en", str(YEAR["year"]), [year_path]),
        "cs/yearbook/": page("cs", "Ročenky"),
        "archive/": page("en", "Archive", [TRACK["path"]]),
        "cs/insights/": page("cs", "Přehledy"),
        "welcome/": page("en", "Welcome"),
        "cs/author/": page("cs", "Autor"),
        "visualizations/": page("en", "Music driven visualizers"),
        "cs/visualizations/liquid/": page("cs", "Tekutina – vizualizace"),
        # The visualiser's docs page: its card reads the registry and the sets the page embeds.
        "cs/visualizer/": page("cs", "Vizualizace", raw=VIZ_EMBEDS),
        **(extra or {}),
    }
    for rel, text in pages.items():
        (dir_ / rel).mkdir(parents=True, exist_ok=True)
        (dir_ / rel / "index.html").write_text(text, encoding="utf-8")
    # A listing's first page is a redirect stub: in the sitemap, but no page and no card.
    (dir_ / "genre" / "page" / "1").mkdir(parents=True)
    (dir_ / "genre" / "page" / "1" / "index.html").write_text('<!doctype html><title>Redirect</title>')
    (dir_ / "404.html").write_text(page("en", "This track skipped"), encoding="utf-8")
    locs = "".join(f"<url><loc>{BASE}{p}</loc></url>" for p in [*pages, "genre/page/1/"])
    (dir_ / "sitemap.xml").write_text(f"<urlset>{locs}</urlset>", encoding="utf-8")
    return dir_


def social(dir_: Path, **kw) -> None:
    """Change the fixture's [social] settings (static/data/images.json)."""
    file = dir_ / "data" / "images.json"
    data = json.loads(file.read_text())
    data["social"].update(kw)
    file.write_text(json.dumps(data))


class Plan(unittest.TestCase):
    def setUp(self):
        self.dir = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, self.dir)
        self.stills = Stills()
        self.addCleanup(self.stills.close)

    def plan(self, *keys: str, pre: list[str] | None = None) -> subprocess.CompletedProcess:
        args = ["node", *(pre or []), str(ROOT / "scripts" / "og.cjs"), str(self.dir), *keys]
        env = {**os.environ, "OG_STILL_HOST": self.stills.host}
        return subprocess.run(args, capture_output=True, text=True, check=False, env=env)

    def cards(self) -> dict:
        return json.loads((self.dir / "og" / "plan.json").read_text())

    def test_a_render_writes_every_planned_card_and_its_digest(self):
        """The render itself (the pre-push gate has no site build, so this is where og.cjs's drawing
        path runs under the tests): every planned card is written as a JPEG of its recorded size and
        digest, its fitted title sizes recorded, the stills served from the run's own cache."""
        site(self.dir)
        run = self.plan()
        self.assertEqual(run.returncode, 0, run.stderr + run.stdout)
        manifest = json.loads((self.dir / "og" / "manifest.json").read_text())
        planned = json.loads((self.dir / "og" / "plan.json").read_text())["cards"] if (self.dir / "og" / "plan.json").exists() else manifest["cards"]
        self.assertEqual(set(manifest["cards"]), set(planned))
        for key, entry in manifest["cards"].items():
            card = self.dir / "og" / f"{key}.jpg"
            data = card.read_bytes()
            self.assertEqual(data[:3], b"\xff\xd8\xff", key)
            self.assertEqual(entry["bytes"], len(data), key)
            self.assertEqual(entry["sha256"], hashlib.sha256(data).hexdigest(), key)
            self.assertIn("fit", entry, key)
        self.assertEqual(manifest.get("still_failures", []), [])

    def test_every_page_gets_the_card_of_its_kind_and_language(self):
        site(self.dir)
        run = self.plan("--plan")
        self.assertEqual(run.returncode, 0, run.stderr)
        self.assertFalse((self.dir / "og" / "manifest.json").exists(), "a plan is not a manifest")
        cards = self.cards()["cards"]
        kinds = {k: (v["kind"], v["lang"]) for k, v in cards.items()}
        slug = TRACK["path"].strip("/")
        self.assertEqual(kinds[slug], ("track", "en"))
        cs = cards[CS.strip("/").replace("/", "-")]
        self.assertEqual((cs["kind"], cs["lang"], cs["track"], cs["path"]), ("track", "cs", TRACK["source"], CS))
        self.assertTrue(cs["still"].endswith(f"/vi/{TRACK['youtube']}/hqdefault.jpg"))
        self.assertTrue(cs["still_ok"])
        self.assertEqual(kinds["home"], ("home", "en"))
        self.assertEqual(kinds["cs"], ("home", "cs"))
        self.assertEqual(kinds["genre"], ("taxonomy", "en"))
        term = cards[f"cs-genre-{GENRE['slug']}"]
        self.assertEqual((term["kind"], term["lang"], term["tracks"]), ("term", "cs", [TRACK["source"]]))
        self.assertEqual(cards[f"cs-genre-{GENRE2['slug']}"]["tracks"], [TRACK["source"]], "relative href")
        self.assertEqual(cards[f"genre-{GENRE['slug']}-page-2"]["page"], 2)
        self.assertEqual(cards[f"concept-{CONCEPT['slug']}"]["kind"], "concept")
        self.assertEqual(cards[f"concept-{CONCEPT['slug']}"]["tracks"], [])
        year = cards[f"yearbook-{YEAR['year']}"]
        self.assertEqual((year["kind"], year["year"]), ("yearbook", YEAR["year"]))
        self.assertEqual(year["tracks"], [YEAR_TRACK] if BY_SOURCE[YEAR_TRACK].get("youtube") else [])
        for key, kind in [("cs-yearbook", "yearbooks"), ("archive", "archive"), ("cs-insights", "insights"),
                          ("welcome", "welcome"), ("cs-author", "author"), ("cs-visualizer", "visualizer"),
                          ("404", "404"), ("visualizations", "visualizations"),
                          ("cs-visualizations-liquid", "visualizations")]:
            self.assertEqual(cards[key]["kind"], kind, key)
        self.assertGreaterEqual(len(cards["welcome"]["tracks"]), 6)
        guide = cards["cs-visualizations-liquid"]
        self.assertEqual((guide["lang"], guide["mode"], guide["tracks"]), ("cs", "liquid", []))
        self.assertNotIn("genre-page-1", cards)
        # One fetch per still per run, however many cards show it.
        self.assertTrue(self.stills.hits and max(self.stills.hits.values()) == 1, self.stills.hits.most_common(2))
        # Named keys plan only those and keep the rest of the plan.
        run = self.plan("--plan", "home")
        self.assertEqual(run.returncode, 0, run.stderr)
        self.assertEqual(self.cards()["cards"], cards)

    def test_a_credit_is_cut_into_its_artists_counted_and_matched_by_name(self):
        site(self.dir)
        run = self.plan("--plan")
        self.assertEqual(run.returncode, 0, run.stderr)
        cards = self.cards()["cards"]
        counts: Counter = Counter()
        for item in YEAR["tracks"]:
            counts.update(names(item.get("artist", "")))
        year = cards[f"yearbook-{YEAR['year']}"]
        top = sorted(counts.items(), key=lambda kv: (-kv[1], kv[0]))[:2]
        self.assertEqual([tuple(a) for a in year["artists"]], top)
        every: Counter = Counter()
        for t in CATALOG["tracks"]:
            every.update(names(t["artist"]))
        author = cards["cs-author"]
        self.assertTrue(all(", " not in a for a, _ in author["artists"]), author["artists"])
        self.assertEqual([tuple(a) for a in author["artists"]][:3],
                         sorted(every.items(), key=lambda kv: (-kv[1], kv[0]))[:3])
        for name, source in author["picks"]:
            self.assertIn(name, names(BY_SOURCE[source]["artist"]), "an exact name, never a substring")

    def test_a_failed_still_falls_back_to_the_record_and_is_recorded(self):
        site(self.dir)
        social(self.dir, still_timeout_ms=300)
        # The welcome card's first still: the song back in the most yearbooks.
        welcome = sorted((t for t in CATALOG["tracks"] if t["source"] in CATALOG["recurring"] and t.get("youtube")),
                         key=lambda t: (-len(t["yearbooks"]), t["source"]))[0]
        self.stills.missing = {TRACK["youtube"]}
        self.stills.placeholder = {BY_SOURCE[YEAR_TRACK]["youtube"]}
        self.stills.slow = {welcome["youtube"]}
        # The home card's newest stills: one of them answers with a body that is no JPEG.
        newest = next(t for t in CATALOG["tracks"] if t.get("youtube") and not t.get("video_gone")
                      and t["youtube"] not in {TRACK["youtube"], welcome["youtube"], BY_SOURCE[YEAR_TRACK]["youtube"]})
        self.stills.garbled = {newest["youtube"]}
        run = self.plan("--plan")
        self.assertEqual(run.returncode, 0, run.stderr)
        plan = self.cards()
        cards = plan["cards"]
        for key in (TRACK["path"].strip("/"), CS.strip("/").replace("/", "-")):
            self.assertEqual((cards[key]["still"], cards[key]["still_ok"]), ("", False), key)
        self.assertNotIn(TRACK["source"], cards["archive"]["tracks"])
        self.assertEqual(cards[f"yearbook-{YEAR['year']}"]["tracks"], [])
        self.assertNotIn(welcome["source"], cards["welcome"]["tracks"])
        self.assertEqual(sorted(plan["still_failures"]), sorted([TRACK["youtube"], BY_SOURCE[YEAR_TRACK]["youtube"],
                                                                welcome["youtube"], newest["youtube"]]))
        self.assertNotIn(newest["source"], cards["home"]["tracks"])
        slow = [n for p, n in self.stills.hits.items() if f"/vi/{welcome['youtube']}/" in p]
        self.assertTrue(slow and max(slow) == 2, "a timed-out still is retried once")

    def test_more_failed_stills_than_allowed_fail_the_run(self):
        site(self.dir)
        social(self.dir, still_failures_max=0)
        self.stills.missing = {TRACK["youtube"]}
        run = self.plan("--plan")
        self.assertEqual(run.returncode, 1)
        self.assertIn("still(s) failed", run.stderr)

    def test_an_outage_aborts_as_soon_as_too_many_stills_failed(self):
        site(self.dir)
        social(self.dir, still_failures_max=1)
        self.stills.all_missing = True
        run = self.plan("--plan")
        self.assertEqual(run.returncode, 1)
        self.assertIn("still(s) failed", run.stderr)
        wanted = len(re.findall(r"/vi/[^/]+/[a-z]+\.jpg", "".join(self.stills.hits)))
        self.assertLessEqual(sum(self.stills.hits.values()), 2 + 16, f"stopped after the cap, not after all {wanted}")

    def test_the_stills_have_a_deadline_for_the_whole_run(self):
        site(self.dir)
        social(self.dir, still_deadline_s=1, still_timeout_ms=5000)
        self.stills.slow = {t["youtube"] for t in CATALOG["tracks"] if t.get("youtube")}
        started = time.monotonic()
        run = self.plan("--plan")
        self.assertEqual(run.returncode, 1)
        self.assertIn("deadline", run.stderr)
        self.assertLess(time.monotonic() - started, 6, "the run stops at its deadline")

    def test_a_throttled_still_waits_as_long_as_retry_after_says(self):
        site(self.dir)
        self.stills.throttled = {TRACK["youtube"]: 2}
        run = self.plan("--plan")
        self.assertEqual(run.returncode, 0, run.stderr)
        cs = self.cards()["cards"][CS.strip("/").replace("/", "-")]
        self.assertTrue(cs["still_ok"])
        times = next(v for k, v in self.stills.times.items() if f"/vi/{TRACK['youtube']}/hqdefault" in k)
        self.assertEqual(len(times), 2)
        self.assertGreaterEqual(times[1] - times[0], 1.9, "the retry honours Retry-After")

    def test_without_playwright_a_render_is_a_skip(self):
        site(self.dir)
        shim = self.dir / "no-playwright.cjs"
        shim.write_text("const M = require('module'); const r = M._resolveFilename;"
                        "M._resolveFilename = function (req, ...a) {"
                        " if (req === 'playwright-core') throw new Error('absent'); return r.call(this, req, ...a); };")
        run = self.plan("home", pre=["-r", str(shim)])
        self.assertEqual(run.returncode, 3, run.stderr)
        self.assertIn("skipped", run.stdout)

    def test_a_page_of_no_kind_fails_the_run(self):
        site(self.dir, {"mystery/": page("en", "Mystery")})
        run = self.plan("--plan")
        self.assertEqual(run.returncode, 1)
        self.assertIn("/mystery", run.stderr)
        self.assertIn("no card kind", run.stderr)

    def test_a_missing_interface_string_fails_the_run(self):
        site(self.dir)
        bundle = json.loads((self.dir / "data" / "i18n.json").read_text())
        for loc in bundle["locales"].values():
            loc["strings"].pop("tax.one.genre", None)
        (self.dir / "data" / "i18n.json").write_text(json.dumps(bundle))
        run = self.plan("--plan")
        self.assertEqual(run.returncode, 1)
        self.assertIn("no interface string tax.one.genre", run.stderr)


def entry(**kw):
    out = {"kind": "track", "lang": "cs", "path": CS, "track": TRACK["source"],
           "still": f"https://i.ytimg.com/vi/{TRACK['youtube']}/hqdefault.jpg", "still_ok": True,
           "tracks": [TRACK["source"]]}
    out.update(kw)
    return out


class CardProblems(unittest.TestCase):
    def test_the_track_card_of_the_page_passes(self):
        self.assertEqual(check_built.card_problems(CS, "cs", [], entry(), TRACK), [])

    def test_a_missing_entry_is_refused(self):
        self.assertIn("not in og/manifest.json", check_built.card_problems(CS, "cs", [], None, TRACK)[0])

    def test_the_generic_card_on_a_czech_track_page_is_refused(self):
        found = check_built.card_problems(CS, "cs", [], entry(kind="page", track=None), TRACK)
        self.assertTrue(any("not one of the designed kinds" in f for f in found), found)
        self.assertTrue(any("not the track card of" in f for f in found), found)

    def test_another_track_or_page_or_language_is_refused(self):
        found = check_built.card_problems(CS, "cs", [], entry(track="other.md", path="x/", lang="en"), TRACK)
        self.assertEqual(len(found), 3, found)

    def test_a_track_with_a_video_needs_its_own_still(self):
        found = check_built.card_problems(CS, "cs", [], entry(still=""), TRACK)
        self.assertIn("has no still", found[0])
        found = check_built.card_problems(CS, "cs", [], entry(still="https://i.ytimg.com/vi/other/hqdefault.jpg"), TRACK)
        self.assertIn(f"not the still of {TRACK['youtube']}", found[0])
        # A still that failed to load is recorded, the record art shown: counted, not refused, but
        # only when the manifest's still_failures names that very video.
        self.assertEqual(check_built.card_problems(CS, "cs", [], entry(still="", still_ok=False), TRACK,
                                                   failed={TRACK["youtube"]}), [])
        found = check_built.card_problems(CS, "cs", [], entry(still="", still_ok=False), TRACK, failed={"other"})
        self.assertIn("not in og/manifest.json still_failures", found[0])

    def test_a_track_card_on_another_page_is_refused(self):
        found = check_built.card_problems("archive/", "cs", [], entry(path="archive/"), None)
        self.assertIn("the page is no track", found[0])

    def test_a_listing_card_shows_the_tracks_its_main_lists_in_that_order(self):
        card = {"kind": "term", "lang": "en", "path": "genre/house/", "tracks": ["a.md", "c.md"]}
        self.assertEqual(check_built.card_problems("genre/house/", "en", ["a.md", "b.md", "c.md"], card, None), [])
        found = check_built.card_problems("genre/house/", "en", ["a.md"], card, None)
        self.assertIn("does not list: c.md", found[0])
        found = check_built.card_problems("genre/house/", "en", ["c.md", "a.md"], card, None)
        self.assertIn("not in the order", found[0])

    def test_only_links_inside_main_are_listed(self):
        parser = check_built.Refs()
        parser.feed('<nav><a href="/n">n</a></nav><main><a href="/a">a</a><div><a href="/b">b</a></div></main>'
                    '<footer><a href="/f">f</a></footer>')
        parser.close()
        self.assertEqual(parser.main_links, ["/a", "/b"])


class Built(unittest.TestCase):
    """check-built itself over a small site with cards: the manifest decides."""

    def setUp(self):
        self.dir = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, self.dir)
        (self.dir / "data").mkdir()
        (self.dir / "data" / "catalog.json").write_text(json.dumps({"tracks": [TRACK]}))
        (self.dir / "og").mkdir()
        self.version = f"?v={SOCIAL['version']}"
        self.page()
        self.digests = {}
        for key in self.keys():
            body = jpeg(1200, 630, 20000)
            (self.dir / "og" / f"{key}.jpg").write_bytes(body)
            self.digests[key] = {"sha256": hashlib.sha256(body).hexdigest(), "bytes": len(body)}

    def keys(self):
        return [TRACK["path"].strip("/"), CS.strip("/").replace("/", "-")]

    def page(self, version: str | None = None):
        for rel, lang in [(TRACK["path"], "en"), (CS, "cs")]:
            (self.dir / rel).mkdir(parents=True, exist_ok=True)
            key = rel.strip("/").replace("/", "-")
            url = f"{BASE}og/{key}.jpg{self.version if version is None else version}"
            (self.dir / rel / "index.html").write_text(
                f'<!doctype html><html lang="{lang}"><meta property="og:image" content="{url}">'
                f'<meta name="twitter:image" content="{url}"><h1>x</h1>'
                f'<main><a href="{BASE}{TRACK["path"]}">x</a></main></html>')

    def cards(self, **cs):
        en, cz = self.keys()
        return {en: entry(lang="en", path=TRACK["path"], **self.digests[en]),
                cz: {**entry(**self.digests[cz]), **cs}}

    def problems(self, cards: dict | None) -> str:
        if cards is not None:
            (self.dir / "og" / "manifest.json").write_text(json.dumps({"cards": cards}))
        err = io.StringIO()
        with mock.patch.object(sys, "argv", ["check-built.py", str(self.dir), BASE]), \
                contextlib.redirect_stderr(err), contextlib.redirect_stdout(io.StringIO()):
            check_built.main()
        return err.getvalue()

    def test_track_cards_in_both_languages_pass_the_card_checks(self):
        out = self.problems(self.cards())
        self.assertNotIn("social card", out)
        self.assertNotIn("og:image http", out)

    def test_the_generic_czech_card_is_refused(self):
        out = self.problems(self.cards(kind="page", track=None, still=""))
        self.assertIn(f"{CS}index.html: its social card is a 'page' card", out)

    def test_a_stub_card_is_refused_though_its_digest_matches(self):
        stub = b"\xff\xd8\xff\xd9"
        (self.dir / "og" / f"{self.keys()[1]}.jpg").write_bytes(stub)
        out = self.problems(self.cards(sha256=hashlib.sha256(stub).hexdigest(), bytes=len(stub)))
        self.assertIn("is a stub", out)

    def test_a_card_that_is_not_the_bytes_the_manifest_names_is_refused(self):
        (self.dir / "og" / f"{self.keys()[1]}.jpg").write_bytes(jpeg(1200, 630, 20001))
        self.assertIn("not the card og.cjs rendered", self.problems(self.cards()))
        self.assertIn("no digest", self.problems(self.cards(sha256=None)))

    def test_an_image_url_without_the_cache_buster_is_refused(self):
        self.page(version="")
        self.assertIn(f"without {self.version}", self.problems(self.cards()))

    def test_more_failed_stills_than_allowed_are_refused(self):
        cards = self.cards()
        (self.dir / "og" / "manifest.json").write_text(json.dumps(
            {"cards": cards, "still_failures": [f"v{i}" for i in range(SOCIAL["still_failures_max"] + 1)]}))
        self.assertIn("stills failed to load, over still_failures_max", self.problems(None))

    def test_a_missing_manifest_is_refused(self):
        self.assertIn("og/manifest.json: missing", self.problems(None))


if __name__ == "__main__":
    unittest.main()
