"""Every page's social card is its own (rule project.social-preview v2).

  - scripts/og.cjs --plan classifies every page of a small built site (a track in both languages,
    a facet list, a term, a concept, a yearbook, the section pages, the homes and the 404) and
    writes og/manifest.json: each card of its own kind, in the page's language, showing the
    page's own track or the tracks the page lists; a page of no known kind fails the run, and so
    does a missing interface string; a run of named keys keeps the other entries;
  - scripts/check-built.py refuses a card that is not the page's own: no manifest entry, another
    page's card, another language, a generic kind, a track page without its track card or its
    still, a listing card showing tracks the page does not list, and a missing manifest.

    python3 -m unittest discover -s test -p 'test_*.py'
"""
import contextlib
import importlib.util
import io
import json
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parent.parent
SPEC = importlib.util.spec_from_file_location("check_built", ROOT / "scripts" / "check-built.py")
assert SPEC and SPEC.loader
check_built = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(check_built)

BASE = "https://example.org/sonic-playground/"
CATALOG = json.loads((ROOT / "static" / "data" / "catalog.json").read_text(encoding="utf-8"))
TRACK = next(t for t in CATALOG["tracks"] if t.get("youtube") and "cs" in (t.get("i18n") or {}))
CS = TRACK["i18n"]["cs"]["path"]
GENRE = CATALOG["facets"]["genre"][0]
CONCEPT = CATALOG["concepts"][0]
YEAR = CATALOG["yearbooks"][0]
YEAR_TRACK = next(x["source"] for x in YEAR["tracks"] if x.get("source"))
BY_SOURCE = {t["source"]: t for t in CATALOG["tracks"]}


def page(lang: str, title: str, links: tuple[str, ...] | list[str] = ()) -> str:
    anchors = "".join(f'<a href="{BASE}{p}">x</a>' for p in links)
    return (f'<!doctype html><html lang="{lang}"><head><meta property="og:title" content="{title}">'
            f'<meta property="og:description" content="About {title}."></head>'
            f'<body><main id="main">{anchors}</main></body></html>')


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
        f"genre/{GENRE['slug']}/page/2/": page("en", GENRE["term"], [TRACK["path"]]),
        f"concept/{CONCEPT['slug']}/": page("en", CONCEPT["term"]),
        f"yearbook/{YEAR['year']}/": page("en", str(YEAR["year"]), [year_path]),
        "cs/yearbook/": page("cs", "Ročenky"),
        "archive/": page("en", "Archive", [TRACK["path"]]),
        "cs/insights/": page("cs", "Přehledy"),
        "welcome/": page("en", "Welcome"),
        "cs/author/": page("cs", "Autor"),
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


def plan(dir_: Path, *keys: str) -> subprocess.CompletedProcess:
    return subprocess.run(["node", str(ROOT / "scripts" / "og.cjs"), str(dir_), "--plan", *keys],
                          capture_output=True, text=True, check=False)


class Plan(unittest.TestCase):
    def setUp(self):
        self.dir = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, self.dir)

    def test_every_page_gets_the_card_of_its_kind_and_language(self):
        run = plan(site(self.dir))
        self.assertEqual(run.returncode, 0, run.stderr)
        cards = json.loads((self.dir / "og" / "manifest.json").read_text())["cards"]
        kinds = {k: (v["kind"], v["lang"]) for k, v in cards.items()}
        slug = TRACK["path"].strip("/")
        self.assertEqual(kinds[slug], ("track", "en"))
        cs = cards[CS.strip("/").replace("/", "-")]
        self.assertEqual((cs["kind"], cs["lang"], cs["track"], cs["path"]), ("track", "cs", TRACK["source"], CS))
        self.assertTrue(cs["still"].endswith(f"/vi/{TRACK['youtube']}/hqdefault.jpg"))
        self.assertEqual(kinds["home"], ("home", "en"))
        self.assertEqual(kinds["cs"], ("home", "cs"))
        self.assertEqual(kinds["genre"], ("taxonomy", "en"))
        term = cards[f"cs-genre-{GENRE['slug']}"]
        self.assertEqual((term["kind"], term["lang"], term["tracks"]), ("term", "cs", [TRACK["source"]]))
        self.assertEqual(cards[f"genre-{GENRE['slug']}-page-2"]["page"], 2)
        self.assertEqual(cards[f"concept-{CONCEPT['slug']}"]["kind"], "concept")
        self.assertEqual(cards[f"concept-{CONCEPT['slug']}"]["tracks"], [])
        year = cards[f"yearbook-{YEAR['year']}"]
        self.assertEqual((year["kind"], year["year"]), ("yearbook", YEAR["year"]))
        self.assertEqual(year["tracks"], [YEAR_TRACK] if BY_SOURCE[YEAR_TRACK].get("youtube") else [])
        for key, kind in [("cs-yearbook", "yearbooks"), ("archive", "archive"), ("cs-insights", "insights"),
                          ("welcome", "welcome"), ("cs-author", "author"), ("404", "404")]:
            self.assertEqual(cards[key]["kind"], kind, key)
        self.assertGreaterEqual(len(cards["welcome"]["tracks"]), 6)
        self.assertNotIn("genre-page-1", cards)
        # Named keys render only those and keep the rest of the manifest.
        run = plan(self.dir, "home")
        self.assertEqual(run.returncode, 0, run.stderr)
        self.assertEqual(json.loads((self.dir / "og" / "manifest.json").read_text())["cards"], cards)

    def test_a_page_of_no_kind_fails_the_run(self):
        run = plan(site(self.dir, {"mystery/": page("en", "Mystery")}))
        self.assertEqual(run.returncode, 1)
        self.assertIn("/mystery", run.stderr)
        self.assertIn("no card kind", run.stderr)

    def test_a_missing_interface_string_fails_the_run(self):
        site(self.dir)
        bundle = json.loads((self.dir / "data" / "i18n.json").read_text())
        for loc in bundle["locales"].values():
            loc["strings"].pop("tax.one.genre", None)
        (self.dir / "data" / "i18n.json").write_text(json.dumps(bundle))
        run = plan(self.dir)
        self.assertEqual(run.returncode, 1)
        self.assertIn("no interface string tax.one.genre", run.stderr)


def entry(**kw):
    out = {"kind": "track", "lang": "cs", "path": CS, "track": TRACK["source"], "still": "s", "tracks": [TRACK["source"]]}
    out.update(kw)
    return out


class CardProblems(unittest.TestCase):
    def test_the_track_card_of_the_page_passes(self):
        self.assertEqual(check_built.card_problems(CS, "cs", set(), entry(), TRACK), [])

    def test_a_missing_entry_is_refused(self):
        self.assertIn("not in og/manifest.json", check_built.card_problems(CS, "cs", set(), None, TRACK)[0])

    def test_the_generic_card_on_a_czech_track_page_is_refused(self):
        found = check_built.card_problems(CS, "cs", set(), entry(kind="page", track=None), TRACK)
        self.assertTrue(any("not one of the designed kinds" in f for f in found), found)
        self.assertTrue(any("not the track card of" in f for f in found), found)

    def test_another_track_or_page_or_language_is_refused(self):
        found = check_built.card_problems(CS, "cs", set(), entry(track="other.md", path="x/", lang="en"), TRACK)
        self.assertEqual(len(found), 3, found)

    def test_a_track_with_a_video_needs_its_still(self):
        found = check_built.card_problems(CS, "cs", set(), entry(still=""), TRACK)
        self.assertIn("has no still", found[0])

    def test_a_track_card_on_another_page_is_refused(self):
        found = check_built.card_problems("archive/", "cs", set(), entry(path="archive/"), None)
        self.assertIn("the page is no track", found[0])

    def test_a_listing_card_shows_only_the_tracks_its_page_lists(self):
        card = {"kind": "term", "lang": "en", "path": "genre/house/", "tracks": ["a.md", "b.md"]}
        self.assertEqual(check_built.card_problems("genre/house/", "en", {"a.md", "b.md"}, card, None), [])
        found = check_built.card_problems("genre/house/", "en", {"a.md"}, card, None)
        self.assertIn("does not list: b.md", found[0])


class Built(unittest.TestCase):
    """check-built itself over a small site with cards: the manifest decides."""

    def setUp(self):
        self.dir = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, self.dir)
        (self.dir / "data").mkdir()
        (self.dir / "data" / "catalog.json").write_text(json.dumps({"tracks": [TRACK]}))
        (self.dir / "og").mkdir()
        for rel, lang in [(TRACK["path"], "en"), (CS, "cs")]:
            (self.dir / rel).mkdir(parents=True)
            key = rel.strip("/").replace("/", "-")
            (self.dir / rel / "index.html").write_text(
                f'<!doctype html><html lang="{lang}"><meta property="og:image" content="{BASE}og/{key}.jpg">'
                f'<meta name="twitter:image" content="{BASE}og/{key}.jpg"><h1>x</h1>'
                f'<a href="{BASE}{TRACK["path"]}">x</a></html>')
            (self.dir / "og" / f"{key}.jpg").write_bytes(b"\xff\xd8\xff" + b"0" * 100)

    def problems(self, cards: dict | None) -> str:
        if cards is not None:
            (self.dir / "og" / "manifest.json").write_text(json.dumps({"cards": cards}))
        err = io.StringIO()
        with mock.patch.object(sys, "argv", ["check-built.py", str(self.dir), BASE]), \
                contextlib.redirect_stderr(err), contextlib.redirect_stdout(io.StringIO()):
            check_built.main()
        return err.getvalue()

    def test_track_cards_in_both_languages_pass_the_card_checks(self):
        slug = TRACK["path"].strip("/")
        out = self.problems({slug: entry(lang="en", path=TRACK["path"]), CS.strip("/").replace("/", "-"): entry()})
        self.assertNotIn("social card", out)

    def test_the_generic_czech_card_is_refused(self):
        slug = TRACK["path"].strip("/")
        out = self.problems({slug: entry(lang="en", path=TRACK["path"]),
                             CS.strip("/").replace("/", "-"): entry(kind="page", track=None, still="")})
        self.assertIn(f"{CS}index.html: its social card is a 'page' card", out)

    def test_a_missing_manifest_is_refused(self):
        self.assertIn("og/manifest.json: missing", self.problems(None))


if __name__ == "__main__":
    unittest.main()
