"""check-built's accessible-name check resolves aria-labelledby (rule project.accessible-names).

It used to count the attribute's value, an id, as the name: <button aria-labelledby="missing">
passed with no name at all (a review of the gates, 2026-11-14).
"""

import contextlib
import html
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
PAGE = SITE + "cs/a-b/"
LD_TRACK = ('{"@graph": [{"@type": "MusicRecording", "@id": "' + SITE + 'a-b/#recording"}, '
            '{"@type": ["Article", "LearningResource"], "url": "' + PAGE + '"}]}',
            '{"@type": "ItemPage", "@id": "' + PAGE + '#page", "url": "' + PAGE + '", "inLanguage": "cs", '
            '"primaryImageOfPage": {"@type": "ImageObject", "url": "' + SITE + 'og/x.jpg"}, '
            '"breadcrumb": {"@type": "BreadcrumbList", "itemListElement": [{"item": "' + PAGE + '"}]}}')
TRACK_META = {
    "page-class": "track", "og:type": "music.song", "robots": "index, follow, max-image-preview:large",
    "og:locale": "cs_CZ", "og:image:type": "image/jpeg", "og:image:secure_url": SITE + "og/x.jpg",
    "og:url": PAGE, "twitter:image:alt": "Karta recenze", "twitter:site": "@x", "twitter:label1": "Žánr",
    "twitter:data1": "techno", "music:duration": "165", "twitter:label2": "Vydáno",
    "twitter:data2": "2026", "og:title": "A - B",
    "og:image:alt": "Karta recenze skladby A – B (techno) na webu X",
    "description": "d" * 150, "twitter:description": "d" * 150, "og:description": "d" * 240,
}
NAMED = ("page-class", "robots", "description")
ENV = {"locales": {"en": "en_US", "cs": "cs_CZ"}, "stopwords": {"cs": {"a", "na"}, "en": {"the"}},
       "abbreviations": {"cs": {"tzv", "vol"}, "en": {"vol"}},
       "quotes": {"cs": "„“", "en": "“”"}, "artists": {"cs": "Mezi interprety: {artists}."},
       "taxonomies": {"genre", "concept"}, "exists": lambda url: url.startswith(SITE) and "/gone/" not in url}


def head(meta: dict, ld=LD_TRACK, alternates=("cs", "en", "x-default"), lang="cs",
         locale_alt=("en_US",), canonical=PAGE) -> str:
    """A page head as templates/base.html prints it, from its tags (values escaped once)."""
    attr = lambda k: "name" if k in NAMED or k.startswith("twitter:") else "property"  # noqa: E731
    tags = "".join(f'<meta {attr(k)}="{k}" content="{html.escape(v)}">' for k, v in meta.items())
    tags += "".join(f'<meta property="og:locale:alternate" content="{v}">' for v in locale_alt)
    tags += f'<link rel="canonical" href="{canonical}">'
    tags += "".join(f'<link rel="alternate" hreflang="{h}" href="{SITE}{h}/">' for h in alternates)
    tags += "".join(f'<script type="application/ld+json">{b}</script>' for b in ld)
    return f'<!doctype html><html lang="{lang}"><head>{tags}</head><body><h1>t</h1></body></html>'


def meta_problems(page: str, facts=None) -> list[str]:
    parser = check_built.Refs()
    parser.feed(page)
    parser.close()
    facts = {"cs/a-b/": {"duration", "dated"}} if facts is None else facts
    return check_built.social_meta_problems("cs/a-b/index.html", parser, facts, SITE, ENV)


def concept_head(meta: dict) -> str:
    ld = ('{"@type": "CollectionPage", "@id": "' + PAGE + '#page", "url": "' + PAGE + '", "inLanguage": "cs", '
          '"primaryImageOfPage": {"@type": "ImageObject"}, "breadcrumb": {"@type": "BreadcrumbList"}, '
          '"mainEntity": {"@type": "DefinedTerm", "inDefinedTermSet": {"@type": "DefinedTermSet"}}}',)
    base = {k: v for k, v in TRACK_META.items() if not k.startswith(("music:", "twitter:label", "twitter:data"))}
    return head({**base, "twitter:label1": "Skladby", "twitter:data1": "3", "twitter:label2": "Pojem",
                 "twitter:data2": "remix", "og:type": "article", "article:author": SITE + "author/", **meta}, ld=ld)


class MetaClassTable(unittest.TestCase):
    """The per-class requirements are a table: a class adds to its kind, which adds to every
    page's; a page or section class is declared by name, a term by its taxonomy."""

    def test_a_concept_needs_its_section(self):
        concept = {"page-class": "term concept", "article:section": "Produkce"}
        self.assertEqual(meta_problems(concept_head(concept)), [])
        no_section = {"page-class": "term concept"}
        self.assertEqual(meta_problems(concept_head(no_section)),
                         ["cs/a-b/index.html (term concept): missing article:section"])

    def test_a_page_class_is_declared_by_name_a_term_by_its_taxonomy(self):
        self.assertIsNotNone(check_built.meta_requirements("page insights"))
        self.assertIsNone(check_built.meta_requirements("page gallery"))
        self.assertIsNone(check_built.meta_requirements("section gallery"))
        self.assertIsNotNone(check_built.meta_requirements("term genre", {"genre"}))
        self.assertIsNone(check_built.meta_requirements("term colour", {"genre"}))
        self.assertIsNone(check_built.meta_requirements("gallery"))
        got = meta_problems(head({**TRACK_META, "page-class": "page gallery"}))
        self.assertEqual(got, ["cs/a-b/index.html: page class 'page gallery' is not declared in check-built.py META_CLASSES"])

    def test_the_404_is_noindex(self):
        need = check_built.meta_requirements("404")
        assert need is not None
        self.assertEqual((need["hreflang"], need["meta"]["robots"]), ([], "~noindex"))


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

    def test_ld_walk_reads_types_strings_urls_ids_and_the_first_node(self):
        ld = check_built.ld_walk(list(LD_TRACK) + ["{not json"])
        self.assertTrue({"MusicRecording", "Article", "LearningResource", "ItemPage", "WebPage",
                         "ImageObject", "BreadcrumbList"} <= ld["types"])
        self.assertEqual(ld["first"], "MusicRecording")
        self.assertIn(PAGE, ld["urls"])
        self.assertIn(PAGE + "#page", ld["ids"])
        self.assertIn("cs", ld["strings"])
        self.assertEqual(len(ld["broken"]), 1)
        self.assertEqual(check_built.ld_walk(['["a"]'])["first"], "")

    def test_a_cut_must_not_end_on_a_stopword_a_mark_or_inside_a_quote(self):
        cut = check_built.cut_problem
        stop, quotes = {"a", "the"}, "„“"
        self.assertEqual(cut("d", "Whole text.", stop, quotes), "")
        self.assertEqual(cut("d", "A text cut at a word…", stop, quotes), "")
        self.assertIn("stopword 'a'", cut("d", "recenze a…", stop, quotes))
        self.assertIn("after '.'", cut("d", "with Amo Jr.…", stop, quotes))
        self.assertIn("after ','", cut("d", "one, two,…", stop, quotes))
        self.assertIn("inside a quote", cut("d", "znovu vydaný jako „We…", stop, quotes))
        self.assertIn("inside a quote", cut("d", "hit Sonnentanz (Sun…", stop, quotes))
        self.assertIn("inside a quote", cut("d", 'the line "Ich will…', stop, quotes))

    def test_a_sentence_ends_after_a_word_before_a_capital(self):
        end = check_built.sentence_end
        abbr = {"vol", "vs", "mr"}
        self.assertTrue(end("It sold well.", "Then it", abbr))
        self.assertTrue(end("he would say so.", "A credited", abbr))
        self.assertTrue(end("a reworking.", "„Remix“ is", abbr))
        for before, after in (("Kumharas Vol.", "Two"), ("Dreadzone vs.", "Bad"), ("Doug E.", "Fresh"),
                              ("on R.E.A.L.", "Records"), ("dosáhl 15.", "Místa"), ("Please Mr.", "Postman"),
                              ("a song.", "and then"), ("na CD.", "Skryté"), ("no stop", "Here")):
            self.assertFalse(end(before, after, abbr), before)

    def test_a_shortened_text_ends_with_an_ellipsis_or_a_sentence(self):
        stop = check_built.stop_problem
        source = "First sentence here. Second one by Dreadzone vs. Bad Company follows. Third."
        self.assertEqual(stop("d", "First sentence here.", source, {"vs"}), "")
        self.assertEqual(stop("d", "First sentence here. Second one…", source, {"vs"}), "")
        self.assertEqual(stop("d", source, source, {"vs"}), "")
        self.assertEqual(stop("d", "First sentence here. · page 2", source, {"vs"}), "")
        self.assertEqual(stop("d", "Something else entirely.", source, {"vs"}), "")
        self.assertEqual(stop("d", "anything", "", {"vs"}), "")
        self.assertIn("stops inside a sentence", stop("d", "First sentence here. Second one by Dreadzone vs.", source, {"vs"}))

    def test_the_sources_of_reviews_and_concepts(self):
        sources = check_built.page_sources({"languages": ["en", "cs"], "tracks": [
            {"path": "a/", "description": "A.", "i18n": {"cs": {"path": "cs/a/", "description": "Á."}}}],
            "concepts": [{"slug": "remix", "definition": {"en": "R.", "cs": "Ř."}}]})
        self.assertEqual(sources, {"a/": "A.", "cs/a/": "Á.", "concept/remix/": "R.", "cs/concept/remix/": "Ř."})

    def test_a_term_lists_at_most_three_distinct_names(self):
        names = check_built.names_problem
        tpl = "Artists include {artists}."
        self.assertEqual(names("x. Artists include A, B, C.", tpl), "")
        self.assertIn("4 names", names("x. Artists include A, B, C, D.", tpl))
        self.assertIn("2 distinct", names("x. Artists include A, B, A.", tpl))
        self.assertIn("4 names", names("x. Artists include A, B, C, D…", tpl))
        self.assertEqual(names("no list here", tpl), "")
        self.assertEqual(names("x", ""), "")

    def test_a_later_page_has_a_description_of_its_own(self):
        got = check_built.paginated_problems({SITE + "g/": "d", SITE + "g/page/2/": "d", SITE + "g/page/3/": "d · 3"})
        self.assertEqual(got, [f"{SITE}g/page/2/: its description is its first page's ({SITE}g/)"])

    def test_the_language_data_come_from_the_strings_and_the_config(self):
        env = check_built.locale_env()
        self.assertEqual((env["locales"]["en"], env["locales"]["cs"]), ("en_US", "cs_CZ"))
        self.assertIn("the", env["stopwords"]["en"])
        self.assertEqual(env["quotes"]["cs"], "„“")
        self.assertIn("{artists}", env["artists"]["en"])
        self.assertIn("concept", env["taxonomies"])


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

    def test_no_class(self):
        unclassed = {k: v for k, v in TRACK_META.items() if k != "page-class"}
        self.assertIn('no <meta name="page-class">', meta_problems(head(unclassed))[0])

    def test_lengths_cuts_alt_and_locales(self):
        meta = {**TRACK_META, "description": "d" * 200, "twitter:description": "d" * 100 + " the…",
                "og:image:alt": TRACK_META["og:title"], "og:locale": "en_US"}
        got = meta_problems(head(meta, locale_alt=()))
        self.assertTrue(any("description is 200 characters" in p for p in got), got)
        self.assertTrue(any("twitter:description is cut after the stopword" not in p for p in got), got)
        self.assertTrue(any("only repeats og:title" in p for p in got), got)
        self.assertTrue(any("og:locale 'en_US' is not" in p for p in got), got)
        self.assertTrue(any("og:locale:alternate" in p for p in got), got)
        cs_stop = meta_problems(head({**TRACK_META, "description": "d" * 100 + " na…"}))
        self.assertEqual(cs_stop, ["cs/a-b/index.html (track): description is cut after the stopword 'na': …"
                                   + "d" * 26 + " na…"])

    def test_a_value_escaped_twice_in_a_tag_or_in_json_ld(self):
        meta = {**TRACK_META, "og:description": "Macklemore &amp; Ryan Lewis " + "d" * 60}
        ld = (LD_TRACK[0], LD_TRACK[1].replace('"inLanguage"', '"caption": "R&amp;B", "inLanguage"'))
        got = meta_problems(head(meta, ld=ld))
        self.assertTrue(any("og:description is escaped twice" in p for p in got), got)
        self.assertTrue(any("JSON-LD holds an HTML entity: R&amp;B" in p for p in got), got)
        self.assertEqual(meta_problems(head({**TRACK_META, "og:description": "R&B and Rag'n'Bone " + "d" * 60})), [])

    def test_the_page_node_names_the_canonical_url_and_the_language(self):
        got = meta_problems(head(TRACK_META, canonical=SITE + "cs/other/"))
        self.assertTrue(any("no JSON-LD page node " + SITE + "cs/other/#page" in p for p in got), got)
        wrong = (LD_TRACK[0], LD_TRACK[1].replace('"inLanguage": "cs"', '"inLanguage": "en"'))
        got = meta_problems(head(TRACK_META, ld=wrong))
        self.assertTrue(any("the JSON-LD page node names" in p for p in got), got)

    def test_a_description_cut_inside_a_sentence_is_refused(self):
        parser = check_built.Refs()
        parser.feed(head({**TRACK_META, "description": "d" * 60 + " Kumharas Vol."}))
        parser.close()
        source = "d" * 60 + " Kumharas Vol. Two, a compilation."
        got = check_built.social_meta_problems("cs/a-b/index.html", parser, {"cs/a-b/": {"duration", "dated"}},
                                               SITE, ENV, source)
        self.assertEqual(got, ["cs/a-b/index.html (track): description stops inside a sentence without an "
                               "ellipsis: …" + ("d" * 60 + " Kumharas Vol.")[-40:]])

    def test_the_track_graph_comes_first(self):
        got = meta_problems(head(TRACK_META, ld=(LD_TRACK[1], LD_TRACK[0])))
        self.assertIn("cs/a-b/index.html (track): the first JSON-LD node is 'ItemPage', its class needs "
                      "'MusicRecording'", got)

    def test_every_url_it_names_is_a_page_of_the_build(self):
        ld = (LD_TRACK[0].replace("a-b/#recording", "gone/#recording"), LD_TRACK[1])
        got = meta_problems(head(TRACK_META, ld=ld))
        self.assertEqual(got, [f"cs/a-b/index.html (track): names {SITE}gone/#recording, which is not a page of the build"])
        got = meta_problems(head({**TRACK_META, "og:url": SITE + "gone/"}))
        self.assertEqual(got, [f"cs/a-b/index.html (track): names {SITE}gone/, which is not a page of the build"])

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

    def test_a_term_lists_three_names_at_most(self):
        listed = {"page-class": "term genre", "og:type": "website",
                  "og:description": "d" * 60 + ". Mezi interprety: A, B, A, C."}
        got = meta_problems(concept_head(listed))
        self.assertTrue(any("og:description lists 4 names (3 distinct)" in p for p in got), got)


class MetaInTheBuild(unittest.TestCase):
    """main() runs the per-class check on every page of a build, its facts from the build's
    catalogue, and compares a listing's pages."""

    def test_main_refuses_a_page_without_its_class_tags(self):
        with tempfile.TemporaryDirectory() as tmp:
            public = Path(tmp)
            (public / "data").mkdir()
            (public / "data" / "catalog.json").write_text(json.dumps({"tracks": [
                {"path": "cs/a-b/", "extra": {"video_duration": "2:45"}}]}))
            (public / "cs" / "a-b").mkdir(parents=True)
            meta = {k: v for k, v in TRACK_META.items() if k != "music:duration"}
            (public / "cs" / "a-b" / "index.html").write_text(head(meta))
            for rel in ("g/", "g/page/2/"):
                (public / rel).mkdir(parents=True)
                (public / rel / "index.html").write_text(head({**TRACK_META, "description": "same " * 12},
                                                            canonical=SITE + rel))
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
            self.assertIn(f"{SITE}g/page/2/: its description is its first page's", err.getvalue())

if __name__ == "__main__":
    unittest.main()
