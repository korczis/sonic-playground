"""check-built's accessible-name check resolves aria-labelledby (rule project.accessible-names).

It used to count the attribute's value, an id, as the name: <button aria-labelledby="missing">
passed with no name at all (a review of the gates, 2026-11-14).
"""

import contextlib
import importlib.util
import io
import json
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SPEC = importlib.util.spec_from_file_location("check_built", ROOT / "scripts" / "check-built.py")
assert SPEC and SPEC.loader
check_built = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(check_built)


def unnamed(html: str) -> list[str]:
    parser = check_built.Refs()
    parser.feed(html)
    parser.close()
    return parser.unnamed


class LabelledBy(unittest.TestCase):
    def test_a_reference_to_nothing_names_nothing(self):
        self.assertEqual(len(unnamed('<button aria-labelledby="missing"></button>')), 1)

    def test_a_reference_to_an_empty_element_names_nothing(self):
        self.assertEqual(len(unnamed('<span id="e"></span><button aria-labelledby="e"></button>')), 1)

    def test_a_reference_names_the_control_by_its_text(self):
        self.assertEqual(unnamed('<span id="l">Play</span><button aria-labelledby="l"></button>'), [])

    def test_a_reference_may_point_further_down_the_page(self):
        self.assertEqual(unnamed('<a href="/x" aria-labelledby="t"></a><h2 id="t">Title</h2>'), [])

    def test_text_and_aria_label_still_name(self):
        self.assertEqual(unnamed('<button>Play</button><button aria-label="Close"></button>'), [])



# --- The social and search metadata per page class (rule project.social-preview) -------------

SITE = "https://example.org/site/"
LOCALES = {"en": "en_US", "cs": "cs_CZ"}
LD_TRACK = ('{"@graph": [{"@type": "MusicRecording"}, {"@type": ["Article", "LearningResource"]}]}',
            '{"@type": "ItemPage", "primaryImageOfPage": {"@type": "ImageObject"}, '
            '"breadcrumb": {"@type": "BreadcrumbList"}}')
TRACK_META = {
    "page-class": "track", "og:type": "music.song", "robots": "index, follow, max-image-preview:large",
    "og:locale": "cs_CZ", "og:image:type": "image/jpeg", "og:image:secure_url": SITE + "og/x.jpg",
    "twitter:image:alt": "Karta recenze", "twitter:site": "@x", "twitter:label1": "Žánr",
    "twitter:data1": "techno", "music:duration": "165", "twitter:label2": "Vydáno",
    "twitter:data2": "2026", "og:title": "A - B",
    "og:image:alt": "Karta recenze skladby A – B (techno) na webu X",
    "description": "d" * 150, "twitter:description": "d" * 150, "og:description": "d" * 240,
}
NAMED = ("page-class", "robots", "description")


def head(meta: dict, ld=LD_TRACK, alternates=("cs", "en", "x-default"), lang="cs",
         locale_alt=("en_US",)) -> str:
    """A page head as templates/base.html prints it, from its tags."""
    attr = lambda k: "name" if k in NAMED or k.startswith("twitter:") else "property"  # noqa: E731
    tags = "".join(f'<meta {attr(k)}="{k}" content="{v}">' for k, v in meta.items())
    tags += "".join(f'<meta property="og:locale:alternate" content="{v}">' for v in locale_alt)
    tags += "".join(f'<link rel="alternate" hreflang="{h}" href="{SITE}{h}/">' for h in alternates)
    tags += "".join(f'<script type="application/ld+json">{b}</script>' for b in ld)
    return f'<!doctype html><html lang="{lang}"><head>{tags}</head><body><h1>t</h1></body></html>'


def meta_problems(html: str, facts=None) -> list[str]:
    parser = check_built.Refs()
    parser.feed(html)
    parser.close()
    facts = {"cs/a-b/": {"duration", "dated"}} if facts is None else facts
    return check_built.social_meta_problems("cs/a-b/index.html", parser, facts, SITE, LOCALES)


class MetaClassTable(unittest.TestCase):
    """The per-class requirements are a table: a class adds to its kind, which adds to every
    page's."""

    def test_a_class_adds_to_its_kind_and_to_every_page(self):
        need = check_built.meta_requirements("term concept")
        assert need is not None
        self.assertEqual(need["meta"]["og:type"], "=article")
        self.assertIn("robots", need["meta"])
        self.assertTrue({"DefinedTerm", "CollectionPage", "BreadcrumbList"} <= need["ld"])
        self.assertNotIn("ItemList", need["ld"])

    def test_a_kind_alone_and_an_undeclared_key_take_the_kind(self):
        for page_class in ("page", "page insights"):
            need = check_built.meta_requirements(page_class)
            assert need is not None
            self.assertEqual(need["meta"]["og:type"], "=website")

    def test_the_404_has_no_trail_and_no_counterparts(self):
        need = check_built.meta_requirements("404")
        assert need is not None
        self.assertEqual(need["hreflang"], [])
        self.assertNotIn("BreadcrumbList", need["ld"])
        self.assertEqual(need["meta"]["robots"], "~noindex")

    def test_an_undeclared_kind_is_none(self):
        self.assertIsNone(check_built.meta_requirements("gallery"))


class MetaValues(unittest.TestCase):
    def test_each_kind_of_value(self):
        vp = check_built.value_problem
        self.assertEqual(vp("x", "", [" "], SITE), "missing x")
        self.assertIn("needs 'article'", vp("og:type", "=article", ["website"], SITE))
        self.assertIn("lacks", vp("robots", "~noindex", ["index"], SITE))
        self.assertIn("positive integer", vp("music:duration", "#", ["2:45"], SITE))
        self.assertIn("positive integer", vp("music:duration", "#", ["0"], SITE))
        self.assertIn("absolute URL", vp("music:song", "url", [SITE + "a/", "/b/"], SITE))
        self.assertEqual(vp("music:song", "url", [SITE + "a/"], SITE), "")
        self.assertEqual(vp("og:type", "=website", ["website"], SITE), "")

    def test_track_facts_name_every_language_of_a_review(self):
        facts = check_built.track_facts({"tracks": [
            {"path": "a/", "extra": {"video_duration": "2:45"}, "i18n": {"cs": {"path": "cs/a/"}}},
            {"path": "b/", "extra": {"release_year": "1999"}},
            {"path": "c/", "extra": {}}]})
        self.assertEqual(facts["cs/a/"], {"duration", "dated"})
        self.assertEqual(facts["b/"], {"dated"})
        self.assertEqual(facts["c/"], set())

    def test_ld_types_walk_graphs_lists_and_supertypes(self):
        found, broken = check_built.ld_types(list(LD_TRACK) + ["{not json"])
        self.assertTrue({"MusicRecording", "Article", "LearningResource", "ItemPage", "WebPage",
                         "ImageObject", "BreadcrumbList"} <= found)
        self.assertEqual(len(broken), 1)

    def test_locales_come_from_the_interface_strings(self):
        codes = check_built.locale_codes()
        self.assertEqual((codes["en"], codes["cs"]), ("en_US", "cs_CZ"))


class MetaPerClass(unittest.TestCase):
    """A page missing what its class requires is refused; a complete one passes."""

    def test_a_complete_track_head_passes(self):
        self.assertEqual(meta_problems(head(TRACK_META)), [])

    def test_a_known_length_makes_music_duration_due(self):
        meta = {k: v for k, v in TRACK_META.items() if k != "music:duration"}
        self.assertEqual(meta_problems(head(meta)), ["cs/a-b/index.html (track): missing music:duration"])
        self.assertEqual(meta_problems(head(meta), facts={"cs/a-b/": {"dated"}}), [])

    def test_a_wrong_og_type_and_a_missing_label_are_refused(self):
        meta = {**TRACK_META, "og:type": "website"}
        del meta["twitter:label1"]
        got = meta_problems(head(meta))
        self.assertTrue(any("og:type is 'website'" in p for p in got), got)
        self.assertTrue(any("missing twitter:label1" in p for p in got), got)

    def test_no_class_and_an_undeclared_class(self):
        unclassed = {k: v for k, v in TRACK_META.items() if k != "page-class"}
        self.assertIn('no <meta name="page-class">', meta_problems(head(unclassed))[0])
        self.assertIn("not declared", meta_problems(head({**TRACK_META, "page-class": "gallery x"}))[0])

    def test_lengths_alt_and_locales(self):
        meta = {**TRACK_META, "description": "d" * 200, "og:image:alt": TRACK_META["og:title"],
                "og:locale": "en_US"}
        got = meta_problems(head(meta, locale_alt=()))
        self.assertTrue(any("description is 200 characters" in p for p in got), got)
        self.assertTrue(any("only repeats og:title" in p for p in got), got)
        self.assertTrue(any("og:locale 'en_US' is not" in p for p in got), got)
        self.assertTrue(any("og:locale:alternate" in p for p in got), got)

    def test_hreflang_and_structured_data(self):
        got = meta_problems(head(TRACK_META, ld=(LD_TRACK[0], "{broken"), alternates=("cs", "en")))
        self.assertTrue(any("no hreflang x-default" in p for p in got), got)
        self.assertTrue(any("JSON-LD is not JSON" in p for p in got), got)
        self.assertTrue(any("JSON-LD lacks BreadcrumbList, ImageObject, ItemPage, WebPage" in p
                            for p in got), got)

    def test_a_type_the_class_must_not_have(self):
        meta = {**TRACK_META, "page-class": "home", "og:type": "website"}
        ld = ('{"@type": "WebSite", "potentialAction": {"@type": "SearchAction"}}',) + LD_TRACK[1:]
        self.assertEqual(meta_problems(head(meta, ld=ld)),
                         ["cs/a-b/index.html (home): JSON-LD has BreadcrumbList, which its class must not"])


class MetaInTheBuild(unittest.TestCase):
    """main() runs the per-class check on every page of a build, its facts from the build's
    catalogue."""

    def test_main_refuses_a_page_without_its_class_tags(self):
        with tempfile.TemporaryDirectory() as tmp:
            public = Path(tmp)
            (public / "data").mkdir()
            (public / "data" / "catalog.json").write_text(json.dumps({"tracks": [
                {"path": "cs/a-b/", "extra": {"video_duration": "2:45"}}]}))
            (public / "cs" / "a-b").mkdir(parents=True)
            meta = {k: v for k, v in TRACK_META.items() if k != "music:duration"}
            (public / "cs" / "a-b" / "index.html").write_text(head(meta))
            argv, og = sys.argv, getattr(check_built, "OG_FILES")
            sys.argv = ["check-built.py", str(public), SITE]
            setattr(check_built, "OG_FILES", False)
            err = io.StringIO()
            try:
                with contextlib.redirect_stderr(err), contextlib.redirect_stdout(io.StringIO()):
                    self.assertEqual(check_built.main(), 1)
            finally:
                sys.argv = argv
                setattr(check_built, "OG_FILES", og)
            self.assertIn("cs/a-b/index.html (track): missing music:duration", err.getvalue())


if __name__ == "__main__":
    unittest.main()
