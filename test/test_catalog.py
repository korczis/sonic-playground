"""Unit tests of scripts/catalog.py: the inference rules and the content contract.

    python3 -m unittest discover -s test -p 'test_*.py'
"""
import importlib.util
import json
import sys
import tempfile
import unittest
from collections import Counter
from types import SimpleNamespace
from typing import Any
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
spec = importlib.util.spec_from_file_location("catalog", ROOT / "scripts" / "catalog.py")
assert spec is not None and spec.loader is not None
catalog: Any = importlib.util.module_from_spec(spec)
sys.modules["catalog"] = catalog
spec.loader.exec_module(catalog)

GOOD = """+++
title = "{title}"
date = "2024-10-06"
description = "A track with a long enough description to satisfy the contract."

[taxonomies]
genre = ["electronic", "house"]
sentiment = ["uplifting"]

[extra]
youtube = "https://www.youtube.com/embed/rVeMiVU77wo"
{extra}+++

Bakermat built The River on a saxophone hook (Lulu Rouge wrote Lulu's Theme, a fixture of the
artist override). """ + " ".join(f"detail{i}" for i in range(320)) + """
"""


class Inference(unittest.TestCase):
    def test_artist_dash_track(self):
        self.assertEqual(catalog.infer_artist_track("Bakermat - The River", "bakermat-the-river")[:2],
                         ("Bakermat", "The River"))

    def test_track_pipe_artist(self):
        self.assertEqual(catalog.infer_artist_track("Breezeblocks | alt-J (∆)", "alt-j-breezeblocks")[:2],
                         ("alt-J (∆)", "Breezeblocks"))

    def test_pipe_with_several_credits(self):
        self.assertEqual(
            catalog.infer_artist_track("Harder, Better | Daft Punk | Pomplamoose", "pomplamoose-x")[:2],
            ("Daft Punk, Pomplamoose", "Harder, Better"))

    def test_track_dash_artist_decided_by_file_name(self):
        artist, track, rule = catalog.infer_artist_track(
            "Time Has Changed (Remix) - Codec & Flexor", "codec-n-flexor-time-has-changed")
        self.assertEqual((artist, track), ("Codec & Flexor", "Time Has Changed (Remix)"))
        self.assertIn("file name", rule)

    def test_artist_from_file_name_when_title_has_no_separator(self):
        self.assertEqual(
            catalog.infer_artist_track("Soul Intoxication (Dub)", "bassement-freaks-soul-intoxication")[:2],
            ("Bassement Freaks", "Soul Intoxication (Dub)"))

    def test_slug_matches_zola(self):
        self.assertEqual(catalog.slugify("mélissa-laveaux_needle in the Hay"),
                         "melissa-laveaux-needle-in-the-hay")


class Contract(unittest.TestCase):
    def load(self, title="Bakermat - The River", extra="", name="bakermat-the-river.md"):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        content = Path(tmp.name)
        old = catalog.CONTENT
        catalog.CONTENT = content
        self.addCleanup(setattr, catalog, "CONTENT", old)
        path = content / name
        path.write_text(GOOD.format(title=title, extra=extra), encoding="utf-8")
        errors = []
        return catalog.load_track(path, errors), errors

    def test_good_article(self):
        track, errors = self.load()
        self.assertEqual(errors, [])
        self.assertEqual(track.facets["genre"], ["electronic", "house"])
        self.assertEqual(track.youtube_id, "rVeMiVU77wo")
        self.assertTrue(track.thumbnail.startswith("https://i.ytimg.com/vi/rVeMiVU77wo/"))
        self.assertEqual(track.path, "bakermat-the-river/")

    def test_unknown_extra_key(self):
        _, errors = self.load(extra='og_title = "x"\n')
        self.assertTrue(any("unknown key 'og_title'" in e for e in errors))

    def test_placeholder_host(self):
        _, errors = self.load(extra='album = "https://example.com/x"\n')
        self.assertTrue(any("placeholder host" in e for e in errors))

    def test_missing_cover_file(self):
        _, errors = self.load(extra='cover_image = "/images/nope.jpg"\n')
        self.assertTrue(any("cover_image" in e for e in errors))

    def test_uppercase_term_is_refused(self):
        tmp = GOOD.format(title="A - B", extra="").replace('genre = ["electronic", "house"]', 'genre = ["Electronic"]')
        errors = catalog.validate(__import__("tomllib").loads(tmp.split("+++")[1]), catalog.TRACK_SCHEMA)
        self.assertTrue(any("taxonomies.genre[0]" in e for e in errors))

    def test_unfinished_section_is_refused(self):
        _, errors = self.load(extra="")
        self.assertEqual(errors, [])
        track, errors = self.load(title="Bakermat - The River", extra="", name="unfinished.md")
        path = catalog.CONTENT / "unfinished.md"
        path.write_text(path.read_text(encoding="utf-8") + "\nTODO(write): more\n", encoding="utf-8")
        errors = []
        catalog.load_track(path, errors)
        self.assertTrue(any("TODO(write)" in e for e in errors))

    def test_word_split_across_lines_is_refused(self):
        _, errors = self.load()
        path = catalog.CONTENT / "bakermat-the-river.md"
        path.write_text(path.read_text(encoding="utf-8") + "\nThe track draws t\nhe listener in.\n", encoding="utf-8")
        errors = []
        catalog.load_track(path, errors)
        self.assertTrue(any("split across lines" in e for e in errors))

    def _append(self, text):
        _, errors = self.load()
        path = catalog.CONTENT / "bakermat-the-river.md"
        path.write_text(path.read_text(encoding="utf-8") + text, encoding="utf-8")
        errors = []
        catalog.load_track(path, errors)
        return errors

    def test_reproduced_lyrics_are_refused_fenced_or_not(self):
        # 2026-11-12: four reviews carried full lyrics, one inside a code fence
        verse = "\n".join(f"line {i} of a sung verse" for i in range(10))
        self.assertTrue(any("reproduced lyrics" in e for e in self._append("\n## Lyrics\n\n" + verse + "\n")))
        self.assertTrue(any("reproduced lyrics" in e for e in self._append("\n```\n" + verse + "\n```\n")))
        self.assertFalse(any("reproduced lyrics" in e for e in self._append("\n" + "- a short list item\n" * 10)))

    def test_educational_references_are_checked(self):
        errors = self._append('\nSee {{ <track_link source="no-such-review.md" /> }} and '
                              '{{ <concept_link name="sidechain compression" /> }}.\n')
        self.assertTrue(any("names no review" in e for e in errors))
        self.assertTrue(any("not in taxonomies.concept" in e for e in errors))
        self.assertTrue(any("not defined" in e for e in self._append('\n{{ <concept_link name="no such idea" /> }}\n')))

    def test_listen_for_needs_a_part_or_a_time(self):
        _, errors = self.load(extra='\n[extra.learning]\nlevel = "introductory"\nobjectives = ["Hear how a thing works in the song.", "Hear another thing that works there."]\n'
                                    'listen_for = [{ what = "the drums come in hard" }, { part = "intro", what = "a quiet pad" }, { at = "1:00", what = "the drop arrives" }]\n'
                                    'questions = ["What changes in the middle?", "Why does it end abruptly?"]\n')
        self.assertTrue(any("listen_for[0] needs a part" in e for e in errors))

    def test_a_review_file_name_is_ascii(self):
        with tempfile.TemporaryDirectory() as d:
            path = Path(d) / "mélissa-x.md"
            path.write_text(GOOD, encoding="utf-8")
            errors = []
            old = catalog.CONTENT
            catalog.CONTENT = Path(d)
            try:
                catalog.load_track(path, errors)
            finally:
                catalog.CONTENT = old
            self.assertTrue(any("must be ASCII" in e and "melissa-x.md" in e for e in errors), errors)

    def test_a_cliche_is_refused(self):
        self.assertTrue(any("would fit any track" in e for e in self._append("\nA sonic journey.\n")))

    def test_the_owners_listening_is_refused_in_prose_and_front_matter(self):
        # 2026-11-22: 36 reviews and their translations said why the owner listened to them
        said = "never about the owner's listening"
        errors = self._append("\nIt is here because it was among the owner's most played songs of 2022.\n")
        self.assertTrue(any(said in e and "the body" in e for e in errors), errors)
        _, errors = self.load(extra='edu_exempt = "Nothing documents this remix beyond the owner\'s playlist."\n')
        self.assertTrue(any(said in e and "extra.edu_exempt" in e for e in errors), errors)
        self.assertFalse(any(said in e for e in self._append("\nIt is the duo's most played song.\n")))

    def test_the_review_names_its_artist_and_track(self):
        _, errors = self.load(title="Someone Else - Another Song", name="someone-else-another-song.md")
        self.assertTrue(any("never names its artist (Someone Else)" in e for e in errors))
        self.assertTrue(any("never names its track (Another Song)" in e for e in errors))
        # the credit's first name is enough; a version in brackets is not required
        _, errors = self.load(title="Bakermat & Friends - The River (Extended Mix)")
        self.assertFalse(any("never names" in e for e in errors))

    def test_a_short_review_is_refused_unless_exempt(self):
        short = GOOD.split("+++")
        path_errors = []
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        old = catalog.CONTENT
        catalog.CONTENT = Path(tmp.name)
        self.addCleanup(setattr, catalog, "CONTENT", old)
        for exempt, refused in (("", True), ('edu_exempt = "no source describes it"\n', False)):
            path = catalog.CONTENT / "bakermat-the-river.md"
            path.write_text("+++" + short[1].format(title="Bakermat - The River", extra=exempt)
                            + "+++\n\nBakermat made The River.\n", encoding="utf-8")
            path_errors = []
            catalog.load_track(path, path_errors)
            self.assertEqual(any("a review has at least" in e for e in path_errors), refused, exempt)

    def test_one_song_one_review(self):
        a, _ = self.load()
        b, _ = self.load(name="bakermat-the-river-2.md")
        problems = catalog.uniqueness([a, b])
        self.assertTrue(any("the same artist and song" in p for p in problems))
        self.assertTrue(any("the same video" in p for p in problems))
        self.assertTrue(any("a paragraph is copied" in p for p in problems))
        self.assertEqual(catalog.uniqueness([a]), [])

    def test_a_version_is_the_same_song_a_remix_is_not(self):
        same = {"Sugar (feat. Francesco Yates) - Extended Mix": "Sugar",
                "Time - 2011 Remastered Version": "Time", "Battery - Remastered": "Battery",
                "Song (2009 Digital Remaster)": "Song", "Makeba - Radio Edit": "Makeba",
                "Hello - Single Version": "Hello",
                "Seven Nation Army - Remasterisée": "Seven Nation Army",
                "The beat goes on - Original": "The beat goes on",
                "Eastern City Lights (Bonus Track)": "Eastern City Lights",
                "Crazy (Noze Remix) - Mixed": "Crazy (Noze Remix)",
                "Giant (with Rag'n'Bone Man)": "Giant", "Dancing with Myself": "Dancing with Myself"}
        for title, expected in same.items():
            self.assertEqual(catalog.song(title), expected, title)
        self.assertEqual(catalog.song("Around (Solomun Vox) [Moodymann Edit] - Mixed"),
                         "Around (Solomun Vox) [Moodymann Edit]")
        for title in ("Kids with Guns - Hot Chip Remix", "Odessa (Junior Boys Mix)",
                      "Around - Moodymann Edit"):
            self.assertEqual(catalog.song(title), title)

    def test_a_credit_matches_in_any_order(self):
        index = catalog.identity_index([{"source": "alok-hear-me-now.md", "track": "Hear Me Now",
                                         "artist": "Alok, Zeeba, Bruno Martini"}])
        item = {"title": "Hear Me Now", "artists": ["Alok", "Bruno Martini", "Zeeba"]}
        self.assertEqual(catalog.resolve_item(item, index)["source"], "alok-hear-me-now.md")

    def test_the_lead_artist_is_a_last_resort(self):
        index = catalog.identity_index([{"source": "stimming.md", "track": "November Morning",
                                         "artist": "Stimming, David Christensen, Bernd Ruf"}])
        item = {"title": "November Morning", "artists": ["Stimming"]}
        self.assertEqual(catalog.resolve_item(item, index)["by"], "lead artist and song")
        index = catalog.identity_index([
            {"source": "a.md", "track": "Song", "artist": "Lead, One"},
            {"source": "b.md", "track": "Song", "artist": "Lead, Two"}])
        self.assertEqual(catalog.resolve_item({"title": "Song", "artists": ["Lead"]}, index)["status"],
                         "missing")

    def test_another_title_of_the_recording_matches(self):
        track, errors = self.load(extra='titles = ["The Stream"]\n', name="x.md")
        self.assertEqual(errors, [])
        index = catalog.identity_index([track])
        item = {"title": "The Stream", "artists": [track.artist]}
        self.assertEqual(catalog.resolve_item(item, index)["status"], "present")

    def test_artist_override(self):
        track, errors = self.load(title="Lulu's Theme", extra='artist = "Lulu Rouge"\n', name="x.md")
        self.assertEqual(errors, [])
        self.assertEqual(track.artist, "Lulu Rouge")


class OwnerListening(unittest.TestCase):
    """catalog.owner_listening: the owner named outright next to a listening word, nothing else."""
    REFUSED = [
        "It is here because it was among the owner's most played songs of 2022.",
        "It is here as one of the owner's songs of 2018.",
        "a vinyl repress seven years later, and a place in the owner's yearbook.",
        "It is here because it stayed in the owner's yearbook.",
        "beyond the owner's playlist, so nothing about its sound could be sourced.",
        "It is on this playground because it is among the owner's top songs of 2017.",
        "It is on this playground because it is in the owner's listening.",
        "It is here because the owner played it often enough for it to make a yearbook.",
        "This page keeps the credit as the owner's Spotify yearbook gives it.",
        "The site owner’s favourite track of the summer.",
        "Je tady proto, že patřila k nejposlouchanějším skladbám majitele v roce 2021.",
        "Je tu proto, že patřila k písním, které majitel v roce 2022 poslouchal nejčastěji.",
        "Je tu jako jedna z majitelových písní roku 2019.",
        "Je tu jako jedna z písní majitele z roku 2018.",
        "Je tu proto, že zůstal v ročence majitele.",
        "Na tomto webu je proto, že patří k tomu, co majitel poslouchá.",
        "Je tu proto, že ji majitel pouštěl tak často, až se dostala do ročenky.",
        "Spotify ročenka majitele tohoto webu ji uvádí jako Manila (Radio Edit).",
        "Patří do playlistu vlastníka stránek.",
    ]
    ACCEPTED = [
        "Soundcharts singles out Rafale as the track that stood out; it is the duo's most played song.",
        "The hook is light enough for a summer playlist and moving enough to stick.",
        "BBC Radio 1 put the single on its A-list playlist for six weeks.",
        "Henneberg works in Berlin as a producer, label owner, mastering engineer and DJ.",
        "Knight, the owner of her label Juana, recorded her debut album.",
        "Robin Schulz shared his remix as a free download, which upset the song's copyright owner.",
        "The Owner plays its hook twice; play The Owner and wait for the chorus.",
        "Do You Like That Song? still named The Owner among the pair's excellent songs.",
        "Soundcharts lists it among her top songs.",
        "Je to nejposlouchanější píseň dua.",
        "Hook je dost lehký pro letní playlist a dost dojemný, aby utkvěl.",
        "Rádio ji zařadilo do svého playlistu na šest týdnů.",
        "Henneberg tam působí jako producent, majitel labelu a DJ.",
        "Coververze ukazuje, co přežije, když píseň změní majitele.",
        "Paape je jedním z majitelů labelu Kompakt.",
    ]

    def test_the_owners_listening_is_found(self):
        for text in self.REFUSED:
            self.assertTrue(catalog.owner_listening(text), text)

    def test_other_owners_and_other_playlists_are_not(self):
        for text in self.ACCEPTED:
            self.assertEqual(catalog.owner_listening(text), [], text)


class Related(unittest.TestCase):
    def test_shared_terms_rank_and_explain(self):
        def t(source, genre, sentiment, when="2024-10-01"):
            return catalog.Track(source=source, path=source, title=source, artist="a", track=source,
                                 inferred="", date=when, description="", youtube_id=None,
                                 thumbnail="", thumbnail_local=False, words=1,
                                 facets={"genre": genre, "sentiment": sentiment, "mood": [], "tags": []})
        a = t("a", ["techno", "industrial"], ["intense"])
        b = t("b", ["techno", "industrial"], ["calm"])
        c = t("c", ["techno"], ["intense"])
        d = t("d", ["jazz"], ["calm"])
        rel = catalog.related([a, b, c, d])["a"]
        self.assertEqual([r["source"] for r in rel], ["b", "c"])
        self.assertEqual(rel[0]["shared"], ["genre:industrial", "genre:techno"])


class GenreFamilies(unittest.TestCase):
    """data/genres.toml groups the genre terms; the catalogue derives each family's tracks."""

    @staticmethod
    def t(source, genre):
        return catalog.Track(source=source, path=source, title=source, artist="a", track=source,
                             inferred="", date="2024-10-01", description="", youtube_id=None,
                             thumbnail="", thumbnail_local=False, words=1,
                             facets={"genre": genre, "sentiment": [], "mood": [], "tags": []})

    FAMILIES = [
        {"id": "techno", "en": "Techno", "cs": "Techno", "terms": ["techno", "minimal"]},
        {"id": "bass", "en": "Bass", "cs": "Bass", "terms": ["drum and bass", "jungle"]},
        {"id": "electronic", "en": "Electronic", "cs": "Elektronika", "umbrella": True,
         "terms": ["electronic"]},
    ]

    def test_a_track_counts_once_and_umbrella_families_come_last(self):
        tracks = [self.t("a", ["electronic", "techno", "minimal"]), self.t("b", ["electronic", "jungle"]),
                  self.t("c", ["electronic", "drum and bass", "jungle"]), self.t("d", ["electronic"])]
        notes: list[str] = []
        fams = catalog.genre_families(tracks, self.FAMILIES, notes)
        self.assertEqual([(f["id"], f["count"]) for f in fams], [("bass", 2), ("techno", 1), ("electronic", 4)])
        self.assertEqual([x["term"] for x in fams[0]["terms"]], ["jungle", "drum and bass"])
        self.assertEqual(notes, [])

    def test_an_unlisted_term_is_placed_by_inference_and_reported(self):
        tracks = [self.t("a", ["jungle", "ragga jungle"]), self.t("b", ["techno"])]
        notes: list[str] = []
        fams = {f["id"]: f for f in catalog.genre_families(tracks, self.FAMILIES, notes)}
        placed = {x["term"]: x for x in fams["bass"]["terms"]}
        self.assertTrue(placed["ragga jungle"]["inferred"])
        self.assertEqual(len(notes), 1)
        self.assertIn("ragga jungle", notes[0])

    def test_every_term_in_use_is_written_in_a_family(self):
        # The repository's own corpus: no genre is left to inference (add it to data/genres.toml).
        errors: list[str] = []
        families = catalog.load_genre_families(errors)
        self.assertEqual(errors, [])
        data = catalog.build([])
        inferred = [x["term"] for f in data["genre_families"] for x in f["terms"] if x.get("inferred")]
        self.assertEqual(inferred, [], "add these genres to data/genres.toml")
        self.assertEqual({f["id"] for f in data["genre_families"]} - {f["id"] for f in families}, set())


class FacetStats(unittest.TestCase):
    """static/data/facets.json: the groups and the per-term statistics of the facet list pages."""

    @staticmethod
    def t(source, artist, date, genre, thumbnail="still", gone=False, concept=()):
        return catalog.Track(source=source, path=source, title=source, artist=artist, track=source,
                             inferred="", date=date, description="", youtube_id=None,
                             thumbnail=thumbnail, thumbnail_local=False, words=1, video_gone=gone,
                             facets={"genre": genre, "sentiment": [], "mood": [], "concept": list(concept),
                                     "instrument": []})

    def test_term_statistics(self):
        # Newest first, as the catalogue orders its tracks.
        tracks = [self.t("d", "B feat. Céline", "2026-03-01", ["house"], gone=True),
                  self.t("c", "A, B", "2025-06-01", ["house", "techno"]),
                  self.t("b", "celine", "2025-01-01", ["house"], thumbnail=""),
                  self.t("a", "A", "2024-10-01", ["house"])]
        groups = {"genre": [{"id": "house", "terms": ["house"]}]}
        terms = catalog.facet_stats(tracks, groups)["genre"]["terms"]
        self.assertEqual([x["term"] for x in terms], ["house", "techno"])  # most used first
        house = terms[0]
        self.assertEqual((house["n"], house["share"], house["first"], house["newest"], house["latest"]),
                         (4, 1.0, "2024-10-01", "2026-03-01", 0))
        # Credits are cut into names ("A, B", "B feat. Céline"), compared as the explorer does
        # ("Céline" is "celine"): A, B and Céline have two tracks each; the one reviewed most
        # recently wins the tie, spelled as it first appears.
        self.assertEqual((house["artists"], house["top"], house["top_n"]), (3, "B", 2))
        # Stills: newest first, without a gone video or a track with no picture.
        self.assertEqual(house["stills"], [1, 3])
        self.assertEqual(house["family"], "house")
        techno = terms[1]
        self.assertEqual((techno["share"], techno["family"], techno["top"], techno["artists"]), (0.25, "", "A", 2))
        self.assertEqual(catalog.facet_stats([], {})["genre"], {"terms": []})

    def test_credit_names(self):
        self.assertEqual(catalog.artist_names("Oliver Koletzki, Fran"), ["Oliver Koletzki", "Fran"])
        self.assertEqual(catalog.artist_names("Bakermat Feat. Alex Clare, Bakermat"), ["Bakermat", "Alex Clare"])
        self.assertEqual(catalog.artist_names("Simon & Garfunkel"), ["Simon & Garfunkel"])
        self.assertEqual(catalog.name_key("Céline Dion"), catalog.name_key("celine dion"))

    def test_an_unused_concept_is_listed_with_no_tracks(self):
        tracks = [self.t("a", "A", "2024-10-01", [], concept=["swing"])]
        concepts = [{"term": "swing", "slug": "swing", "category": "rhythm", "tracks": ["a"]},
                    {"term": "zz unused", "slug": "zz-unused", "category": "culture", "tracks": []}]
        terms = catalog.facet_stats(tracks, {}, concepts)["concept"]["terms"]
        self.assertEqual([(x["term"], x["n"], x["family"]) for x in terms], [("swing", 1, ""), ("zz unused", 0, "culture")])
        self.assertNotIn("labels", terms[1])

    def test_groups_are_the_genre_families_and_the_concept_categories(self):
        families = [{"id": "house", "count": 3, "umbrella": False, "names": ["house", "deep house"]}]
        concepts = [{"term": "swing", "category": "rhythm", "tracks": ["a", "b"]},
                    {"term": "groove", "category": "rhythm", "tracks": ["b", "c"]},
                    {"term": "unused", "category": "culture", "tracks": []},
                    {"term": "chord", "category": "harmony", "tracks": ["a"]}]
        groups = catalog.facet_families(families, concepts)
        self.assertEqual(groups["genre"], [{"id": "house", "key": "genre.family.house", "count": 3,
                                            "umbrella": False, "terms": ["house", "deep house"]}])
        # Most used first (equal counts by name), a concept no review uses last.
        self.assertEqual([(g["id"], g["count"], g["terms"], g["cards"]) for g in groups["concept"]],
                         [("rhythm", 3, ["groove", "swing"], [1, 0]), ("harmony", 1, ["chord"], [3]),
                          ("culture", 0, [], [2])])
        self.assertEqual(catalog.facet_families([], []), {})

    def test_the_published_file_is_the_catalogue_s(self):
        data = catalog.build([])
        out = json.loads(catalog.render_facets(data))
        self.assertEqual(out["schema"], "sonic-facets/v1")
        used = {f: [t for t in v["terms"] if t["n"]] for f, v in out["facets"].items()}
        self.assertEqual({f: len(v) for f, v in used.items()}, {f: len(data["facets"][f]) for f in data["facets"]})
        self.assertEqual(len(out["facets"]["concept"]["terms"]), len(data["concepts"]))
        house = next(t for t in out["facets"]["genre"]["terms"] if t["term"] == "house")
        self.assertEqual(house["n"], next(x["count"] for x in data["facets"]["genre"] if x["term"] == "house"))
        self.assertEqual(out["tracks"][str(house["latest"])]["path"], data["tracks"][house["latest"]]["path"])
        self.assertEqual(data["tracks"][house["latest"]]["date"], house["newest"])
        self.assertTrue(all(str(i) in out["tracks"] for t in out["facets"]["genre"]["terms"] for i in t["stills"]))
        self.assertEqual([s["file"] for s in out["stills"]], ["mqdefault", "hqdefault"])
        # A Czech label of a term, as scripts/i18n.py bundles it.
        self.assertTrue(any(t.get("labels", {}).get("cs") for t in out["facets"]["genre"]["terms"]))


class PublicationOrder(unittest.TestCase):
    LOG = "\x00300\n\ncontent/b.md\ncontent/b.cs.md\n\x00200\n\ncontent/a.md\ncontent/sub/x.md\n" \
          "\x00100\n\ncontent/a.md\nstatic/y.md\n"

    def test_first_added_keeps_the_oldest_add_of_a_review(self):
        self.assertEqual(catalog.first_added(self.LOG), {"b.md": 300, "b.cs.md": 300, "a.md": 100})

    def test_same_day_reviews_order_by_when_they_were_added_uncommitted_first(self):
        def track(source, title, day="2026-11-22"):
            return SimpleNamespace(source=source, title=title, date=day)
        tracks = [track("a.md", "Zed"), track("b.md", "Abba"), track("new.md", "Mid"),
                  track("old.md", "Zz", "2026-11-21")]
        catalog.publication_order(tracks, {"a.md": 100, "b.md": 300, "old.md": 50})
        self.assertEqual([t.source for t in tracks], ["new.md", "b.md", "a.md", "old.md"])

    def test_git_added_reads_this_checkout(self):
        added = catalog.git_added()
        self.assertIn("amy-winehouse-rehab.md", added)

    def test_git_added_outside_a_work_tree_is_empty(self):
        import os
        from unittest import mock
        clean = {k: v for k, v in os.environ.items() if not k.startswith("GIT_")}
        with tempfile.TemporaryDirectory() as d, mock.patch.dict(os.environ, clean, clear=True):
            saved = catalog.ROOT
            try:
                catalog.ROOT = Path(d)  # a directory git knows nothing of
                self.assertEqual(catalog.git_added(), {})
            finally:
                catalog.ROOT = saved

    def test_published_times_take_the_record_then_git_then_now(self):
        times, missing = catalog.published_times(["c.md", "a.md", "b.md"], {"a.md": 10},
                                                 {"a.md": 1, "b.md": 20}, 99)
        self.assertEqual(times, {"a.md": 10, "b.md": 20, "c.md": 99})
        self.assertEqual(missing, ["b.md", "c.md"])

    def test_the_record_round_trips_one_review_per_line(self):
        with tempfile.TemporaryDirectory() as d:
            path = Path(d) / "published.json"
            text = catalog.render_published({"b.md": 2, "a.md": 1})
            self.assertEqual([ln.strip() for ln in text.splitlines() if ln.strip().startswith('"')
                              and ln.strip()[1:2] in "ab" and ".md" in ln], ['"a.md": 1,', '"b.md": 2'])
            path.write_text(text, encoding="utf-8")
            saved = catalog.PUBLISHED
            try:
                catalog.PUBLISHED = path
                self.assertEqual(catalog.load_published(), {"a.md": 1, "b.md": 2})
                catalog.PUBLISHED = Path(d) / "absent.json"
                self.assertEqual(catalog.load_published(), {})
            finally:
                catalog.PUBLISHED = saved

    def test_check_refuses_a_review_the_record_lacks(self):
        import contextlib
        import io
        import json
        record = json.loads(catalog.PUBLISHED.read_text(encoding="utf-8"))
        gone = sorted(record["reviews"])[0]
        del record["reviews"][gone]
        with tempfile.TemporaryDirectory(dir=catalog.ROOT) as d:  # main names it relative to ROOT
            path = Path(d) / "published.json"
            path.write_text(json.dumps(record), encoding="utf-8")
            saved, argv = catalog.PUBLISHED, sys.argv
            err = io.StringIO()
            try:
                catalog.PUBLISHED, sys.argv = path, ["catalog.py", "--check"]
                with contextlib.redirect_stderr(err):
                    self.assertEqual(catalog.main(), 1)
            finally:
                catalog.PUBLISHED, sys.argv = saved, argv
        self.assertIn(f"{gone} has no time in data/published.json", err.getvalue())


class Search(unittest.TestCase):
    """The search index's tokens (sonic-search/v2), which static/js/explorer.js cuts alike."""

    def test_every_token_in_order(self):
        self.assertEqual(catalog.search_tokens("The TB-303, four-on-the-floor: a DJ's 1990s."),
                         ["the", "tb", "303", "four", "on", "the", "floor", "a", "dj", "1990"])
        self.assertEqual(catalog.search_tokens("Daft Punk’s 80's"), catalog.search_tokens("daft punk 80s"))

    def test_folding(self):
        self.assertEqual(catalog.search_tokens("Tomas Høffding, Crécy, Straße"),
                         ["toma", "hoffding", "crecie", "strasse"])
        lower = {k: v for k, v in catalog.TRANSLIT_MAP.items() if k == k.lower()}
        self.assertEqual(catalog.SEARCH_FOLD, lower)

    def test_english_forms(self):
        same = [("synthesizers", "synthesizer"), ("melodies", "melody"), ("basses", "bass"),
                ("switches", "switch"), ("boxes", "box"), ("crashes", "crash"), ("plays", "play"),
                ("drums", "drum"), ("movies", "movie"), ("djs", "dj")]
        for a, b in same:
            self.assertEqual(catalog.search_tokens(a), catalog.search_tokens(b), (a, b))
        for kept in ("bass", "chorus", "analysis", "as", "key", "boy"):
            self.assertEqual(catalog.search_tokens(kept), [kept])

    def test_czech_forms(self):
        def forms(*ws):
            return {" ".join(catalog.search_tokens(w, "cs")) for w in ws}
        self.assertEqual(forms("syntezátory", "syntezátor", "syntezátorem", "syntezátorům",
                               "syntezátorech", "syntezátorami"), {"syntezator"})
        self.assertEqual(forms("basová linka", "basovou linkou", "basové linky",
                               "basových linkách"), {"basov link"})
        # stems too short to cut, and a language without rules
        self.assertEqual(catalog.search_tokens("ten jsou", "cs"), ["ten", "jsou"])
        self.assertEqual(catalog.word_form("syntezator", {}), "syntezator")

    def test_review_text(self):
        body = 'A {{ figure(src="x.png") }} <b>bass</b> [line](https://example.com/lines) **303s**'
        self.assertEqual(catalog.search_text(body), "a bass line 303")

    def test_index_file(self):
        cat = {"_search": {"a.md": "bass line"}, "_search_i18n": {"cs": {"a.md": "basov link"}}}
        for lang, words in (("", "bass line"), ("cs", "basov link")):
            data = json.loads(catalog.render_search(cat, lang))
            self.assertEqual((data["schema"], data["tracks"]), ("sonic-search/v2", {"a.md": words}))


OWN = ('{ kind = "official-video", title = "Bakermat - The River", by = "Bakermat", '
       'youtube = "rVeMiVU77wo", format = "video", duration = "3:10", date = "2016-01-29" }')
REMIX = ('{ kind = "remix", title = "The River (Someone Remix)", by = "Someone", '
         'youtube = "AAAAAAAAAAA", format = "audio", duration = "1:02:45" }')


class Versions(unittest.TestCase):
    """extra.versions: the schema, the contract (version_problems, version_reviews) and the
    catalogue's and the player's views of them (versions_of, play_track, stats.versions)."""
    def load(self, versions: str, body: str = "", name: str = "bakermat-the-river.md"):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        old = catalog.CONTENT
        catalog.CONTENT = Path(tmp.name)
        self.addCleanup(setattr, catalog, "CONTENT", old)
        path = catalog.CONTENT / name
        extra = f"versions = [\n  {versions},\n]\n" if versions else ""
        path.write_text(GOOD.format(title="Bakermat - The River", extra=extra) + body, encoding="utf-8")
        errors: list[str] = []
        return catalog.load_track(path, errors), errors

    def test_a_review_with_its_versions_is_accepted(self):
        track, errors = self.load(f"{OWN},\n  {REMIX}")
        self.assertEqual(errors, [])
        self.assertEqual([v["youtube"] for v in track.full_extra["versions"]],
                         ["rVeMiVU77wo", "AAAAAAAAAAA"])

    def test_the_schema_refuses_a_kind_an_id_or_a_length_it_does_not_know(self):
        for broken, where in ((OWN.replace('"official-video"', '"bootleg"'), "extra.versions[0].kind"),
                              (OWN.replace('"rVeMiVU77wo"', '"rVeMiVU77"'), "extra.versions[0].youtube"),
                              (OWN.replace('"3:10"', '"3m10"'), "extra.versions[0].duration"),
                              (OWN.replace('"3:10"', '"2:99"'), "extra.versions[0].duration"),
                              (OWN.replace('"2016-01-29"', '"29.1.2016"'), "extra.versions[0].date"),
                              (OWN.replace('format = "video"', 'format = "vinyl"'), "extra.versions[0].format"),
                              (OWN.replace(', by = "Bakermat"', ""), "extra.versions[0]"),
                              (OWN.replace(" }", ', label = "x" }'), "label")):
            _, errors = self.load(broken)
            self.assertTrue(any(where in e for e in errors), (broken, errors))

    def test_each_version_has_a_key_and_is_listed_once(self):
        problems = catalog.version_problems([{"kind": "remix", "title": "No Link", "by": "X"}], None, "")
        self.assertTrue(any("needs a youtube id or a url" in p for p in problems), problems)
        twice = [{"youtube": "AAAAAAAAAAA"}, {"url": "https://example.org/a"},
                 {"youtube": "AAAAAAAAAAA"}]
        problems = catalog.version_problems(twice, None, "")
        self.assertEqual([p for p in problems if "a second time" in p],
                         ["extra.versions[2] lists AAAAAAAAAAA a second time"])
        self.assertEqual(catalog.version_problems(["not a table"], None, ""), [])

    def test_a_broken_version_is_reported_not_crashed_on(self):
        _, errors = self.load(OWN.replace('kind = "official-video", ', "").replace('"3:10"', '"3:4x"'))
        self.assertTrue(any("kind" in e for e in errors), errors)
        t = catalog.Track.__new__(catalog.Track)
        t.full_extra = {"versions": [{"title": "T", "by": "B", "youtube": "AAAAAAAAAAA", "duration": "3:4x"},
                                     "not a table"]}
        t.youtube_id = None
        t.artist = "B"
        self.assertEqual(catalog.versions_of(t)[0]["group"], "artist")
        t.artist = ""
        view = catalog.versions_of(t)
        self.assertEqual(len(view), 1)
        self.assertEqual(view[0]["group"], "others")
        self.assertNotIn("seconds", view[0])
        played = catalog.play_track({"versions": [{"youtube": "AAAAAAAAAAA"}]})
        self.assertEqual(played["versions"], [{"youtube": "AAAAAAAAAAA", "track": "", "artist": ""}])

    def test_a_version_date_is_a_calendar_date(self):
        problems = catalog.version_problems([{"youtube": "AAAAAAAAAAA", "date": "2026-02-31"}], None, "")
        self.assertEqual(problems, ["extra.versions[0] date 2026-02-31 is not a calendar date"])
        self.assertEqual(catalog.version_problems([{"youtube": "AAAAAAAAAAA", "date": "2026-02-28"}], None, ""), [])

    def test_the_pages_own_video_is_among_its_versions(self):
        problems = catalog.version_problems([{"youtube": "AAAAAAAAAAA"}], "rVeMiVU77wo", "")
        self.assertTrue(any("not the page's own video rVeMiVU77wo" in p for p in problems), problems)
        self.assertEqual(catalog.version_problems([], "rVeMiVU77wo", ""), [])
        _, errors = self.load(REMIX)
        self.assertTrue(any("not the page's own video rVeMiVU77wo" in e for e in errors), errors)

    def test_a_versions_review_must_exist(self):
        problems = catalog.version_problems([{"youtube": "AAAAAAAAAAA", "review": "no-such-review.md"}], None, "")
        self.assertTrue(any("no-such-review.md, which does not exist" in p for p in problems), problems)
        self.assertEqual(catalog.version_problems(
            [{"youtube": "AAAAAAAAAAA", "review": "mainvibe-lauter.md"}], None, ""), [])

    def test_the_prose_never_links_a_listed_version(self):
        for link in ("https://www.youtube.com/watch?v=AAAAAAAAAAA", "https://youtube.com/shorts/AAAAAAAAAAA",
                     "https://youtu.be/AAAAAAAAAAA"):
            problems = catalog.version_problems([{"youtube": "AAAAAAAAAAA"}], None, f"A [remix]({link}).")
            self.assertTrue(any("the prose links versions" in p and "AAAAAAAAAAA" in p for p in problems), link)
        # a video the list does not hold may still be linked
        self.assertEqual(catalog.version_problems([{"youtube": "AAAAAAAAAAA"}], None,
                                                  "[other](https://www.youtube.com/watch?v=BBBBBBBBBBB)"), [])
        _, errors = self.load(f"{OWN},\n  {REMIX}", body="\nHear [the remix](https://youtu.be/AAAAAAAAAAA).\n")
        self.assertTrue(any("the prose links versions" in e for e in errors), errors)

    def test_artists_are_credited_names_as_the_explorer_filters_them(self):
        # "A, B" and "A feat. C" credit A twice; a name is compared as the explorer compares it.
        tracks = [SimpleNamespace(artist=a) for a in ("Gorillaz, De La Soul", "gorillaz feat. Bootie Brown", "Daft Punk")]
        self.assertEqual(catalog.artist_counts(tracks),
                         Counter({"Gorillaz": 2, "De La Soul": 1, "Bootie Brown": 1, "Daft Punk": 1}))

    def test_the_own_video_is_the_one_the_front_matter_embeds(self):
        # The body's other checks (a split word, a figure) match after extra.youtube is read;
        # neither may stand in for the page's own video.
        _, errors = self.load(f"{OWN},\n  {REMIX}", body="\nThe track draws t\nhe listener in.\n")
        self.assertTrue(any("split across lines" in e for e in errors), errors)
        self.assertFalse(any("own video" in e for e in errors), errors)
        _, errors = self.load(f"{OWN},\n  {REMIX}", body='\n{{ <figure src="images/colors_1.png" /> }}\n')
        self.assertFalse(any("own video" in e for e in errors), errors)

    def test_another_reviews_video_names_that_review(self):
        def t(source, video, versions):
            return SimpleNamespace(source=source, full_extra={
                "youtube": f"https://www.youtube.com/embed/{video}", "versions": versions})
        mine = t("a.md", "AAAAAAAAAAA", [{"youtube": "AAAAAAAAAAA"}, {"youtube": "BBBBBBBBBBB"}])
        theirs = t("b.md", "BBBBBBBBBBB", [])
        self.assertEqual(catalog.version_reviews([mine, theirs]),
                         ['a.md: extra.versions lists BBBBBBBBBBB, the video of b.md; '
                          'add review = "b.md" to that version'])
        mine.full_extra["versions"][1]["review"] = "b.md"
        self.assertEqual(catalog.version_reviews([mine, theirs]), [])
        self.assertEqual(catalog.version_reviews([t("c.md", "", ["not a table"])]), [])

    def test_a_duration_in_seconds(self):
        self.assertEqual(catalog.seconds("2:45"), 165)
        self.assertEqual(catalog.seconds("1:02:45"), 3765)
        self.assertEqual(catalog.seconds("0:07"), 7)

    def test_the_catalogue_view_of_the_versions(self):
        old = catalog.GONE_VIDEOS
        catalog.GONE_VIDEOS = {"CCCCCCCCCCC": "2026-11-01"}
        self.addCleanup(setattr, catalog, "GONE_VIDEOS", old)
        t = SimpleNamespace(youtube_id="AAAAAAAAAAA", artist="Artist", full_extra={"versions": [
            {"kind": "official-video", "title": "Own", "by": "Artist", "youtube": "AAAAAAAAAAA",
             "duration": "2:45", "note": "The official video, as posted."},
            {"kind": "remix", "title": "Gone Remix", "by": "Other", "youtube": "CCCCCCCCCCC"},
            {"kind": "cover", "title": "A Cover", "by": "Band", "url": "https://example.org/cover",
             "unknown": "dropped"},
            {"kind": "licensed-release", "title": "Topic", "by": "Label", "youtube": "DDDDDDDDDDD"}]})
        own, gone, cover, topic = catalog.versions_of(t)
        self.assertEqual(own, {"kind": "official-video", "title": "Own", "by": "Artist",
                               "youtube": "AAAAAAAAAAA", "duration": "2:45",
                               "note": "The official video, as posted.", "group": "artist",
                               "watch": "https://www.youtube.com/watch?v=AAAAAAAAAAA",
                               "seconds": 165, "this_page": True})
        self.assertEqual((gone["group"], gone.get("gone"), "seconds" in gone, "this_page" in gone),
                         ("others", True, False, False))
        self.assertEqual((cover["group"], cover["watch"], "unknown" in cover, "gone" in cover),
                         ("others", "https://example.org/cover", False, False))
        self.assertEqual((topic["group"], "gone" in topic, "this_page" in topic), ("artist", False, False))
        self.assertEqual(catalog.versions_of(SimpleNamespace(youtube_id=None, artist="", full_extra={})), [])

    def test_the_player_queues_only_playable_other_versions(self):
        base = {"source": "a.md", "path": "a/", "artist": "Artist", "track": "Song",
                "youtube": "AAAAAAAAAAA", "related": [], "i18n": {}}
        self.assertNotIn("versions", catalog.play_track(base))
        versions = [{"youtube": "AAAAAAAAAAA", "title": "Own", "by": "Artist", "this_page": True},
                    {"youtube": "CCCCCCCCCCC", "title": "Gone", "by": "Other", "gone": True},
                    {"url": "https://example.org/x", "title": "Elsewhere", "by": "Other"},
                    {"youtube": "DDDDDDDDDDD", "title": "Remix", "by": "Remixer"}]
        self.assertNotIn("versions", catalog.play_track({**base, "versions": versions[:3]}))
        self.assertEqual(catalog.play_track({**base, "versions": versions})["versions"],
                         [{"youtube": "DDDDDDDDDDD", "track": "Remix", "artist": "Remixer"}])

    def test_the_derived_catalogue_carries_the_versions(self):
        # static/data/catalog.json is current: Repository.test_catalogue_is_current proves it
        data = json.loads(catalog.OUTPUT.read_text(encoding="utf-8"))
        with_versions = [t for t in data["tracks"] if "versions" in t]
        self.assertTrue(with_versions, "no review lists versions; mainvibe-lauter.md does")
        self.assertEqual(data["stats"]["versions"], sum(len(t["versions"]) for t in with_versions))
        self.assertTrue(all(t["versions"] for t in with_versions), "an empty versions list is omitted")
        play = {t["source"]: t for t in json.loads(catalog.render_play(data))["tracks"]}
        for t in with_versions:
            playable = [v["youtube"] for v in t["versions"]
                        if v.get("youtube") and not v.get("gone") and not v.get("this_page")]
            self.assertEqual([v["youtube"] for v in play[t["source"]].get("versions", [])], playable)
            self.assertNotIn(t["youtube"], playable)


class FirstListen(unittest.TestCase):
    """The landing's first listen (catalog.first_listen): a declared rule over data alone."""

    LANGS = ["en", "cs"]

    @staticmethod
    def track(source, **over):
        t = {"source": source, "youtube": "AJWi_q36STw", "video_gone": False,
             "thumbnail": "https://i.ytimg.com/vi/AJWi_q36STw/hqdefault.jpg",
             "description": "One sentence.", "i18n": {"cs": {"description": "Jedna věta."}},
             "edu": ["concept", "learning", "sources"]}
        t.update(over)
        return t

    @staticmethod
    def top(*reviews):
        return [{"range": "month", "rank": i + 1, "read": "2026-11-14", "review": r}
                for i, r in enumerate(reviews)]

    def test_the_owners_most_played_ready_review_wins(self):
        tracks = [self.track("new.md"), self.track("loved.md")]
        pick = catalog.first_listen(tracks, self.top("loved.md", "new.md"), self.LANGS)
        self.assertEqual((pick["source"], pick["rule"]), ("loved.md", "on-repeat"))
        self.assertEqual(pick["inputs"], {"top": "data/spotify/index.json", "range": "month",
                                          "read": "2026-11-14", "rank": 1, "skipped": []})
        self.assertEqual(pick["languages"], self.LANGS)

    def test_changing_the_inputs_changes_the_pick(self):
        tracks = [self.track("a.md"), self.track("b.md")]
        self.assertEqual(catalog.first_listen(tracks, self.top("a.md"), self.LANGS)["source"], "a.md")
        self.assertEqual(catalog.first_listen(tracks, self.top("b.md"), self.LANGS)["source"], "b.md")

    def test_a_review_not_ready_is_passed_over_and_named_with_what_it_lacks(self):
        tracks = [self.track("gone.md", video_gone=True),
                  self.track("untranslated.md", i18n={}),
                  self.track("no-guide.md", edu=["concept"], thumbnail=""),
                  self.track("ready.md")]
        pick = catalog.first_listen(tracks, self.top("gone.md", "untranslated.md", "missing.md",
                                                     "no-guide.md", "ready.md"), self.LANGS)
        self.assertEqual((pick["source"], pick["inputs"]["rank"]), ("ready.md", 5))
        self.assertEqual(pick["inputs"]["skipped"], [
            {"source": "gone.md", "rank": 1, "missing": ["video"]},
            {"source": "untranslated.md", "rank": 2, "missing": ["description:cs"]},
            {"source": "no-guide.md", "rank": 4, "missing": ["still", "learning"]}])

    def test_without_a_ready_top_song_the_newest_ready_review(self):
        tracks = [self.track("newest.md", youtube=""), self.track("next.md", description=" "),
                  self.track("third.md")]
        pick = catalog.first_listen(tracks, self.top("newest.md"), self.LANGS)
        self.assertEqual((pick["source"], pick["rule"]), ("third.md", "newest"))
        self.assertEqual(pick["inputs"]["position"], 3)
        self.assertEqual(pick["inputs"]["top"], 1)
        self.assertEqual([s["missing"] for s in pick["inputs"]["skipped"]],
                         [["video"], ["video"], ["description:en"]])

    def test_nothing_ready_picks_nothing(self):
        self.assertIsNone(catalog.first_listen([self.track("a.md", edu=[])], [], self.LANGS))

    def test_the_top_is_the_months_in_rank_order(self):
        with tempfile.TemporaryDirectory() as d:
            path = Path(d) / "index.json"
            path.write_text(json.dumps({"top": [
                {"range": "month", "rank": 2, "review": "b.md"},
                {"range": "all-time", "rank": 1, "review": "x.md"},
                {"range": "month", "rank": 1, "review": "a.md"}]}), encoding="utf-8")
            self.assertEqual([e["review"] for e in catalog.load_top(path)], ["a.md", "b.md"])
            self.assertEqual(catalog.load_top(Path(d) / "none.json"), [])

    def test_the_catalogue_records_its_pick(self):
        data = json.loads((ROOT / "static" / "data" / "catalog.json").read_text(encoding="utf-8"))
        pick = data["first_listen"]
        self.assertIn(pick["source"], data["lookup"])
        self.assertIn(pick["rule"], ("on-repeat", "newest"))
        t = data["tracks"][data["lookup"][pick["source"]]]
        self.assertEqual(catalog.not_ready(t, data["languages"]), [])


class Repository(unittest.TestCase):
    def test_catalogue_is_current(self):
        errors = []
        text = catalog.render(catalog.build(errors))
        self.assertEqual(errors, [])
        self.assertEqual(text, catalog.OUTPUT.read_text(encoding="utf-8"),
                         "static/data/catalog.json is stale; run npm run derive")



class TrackStructuredData(unittest.TestCase):
    """The review's JSON-LD (data/derived/jsonld.json): the recording's duration where the front
    matter knows the video's length; the Article's image (its page's card), author and publisher (the site's author), and its site by @id."""

    @staticmethod
    def t(source, extra=None):
        return catalog.Track(source=source, path=source.replace(".md", "/"), title="A - B", artist="A",
                             track="B", inferred="", date="2026-11-28", description="d", youtube_id=None,
                             thumbnail="", thumbnail_local=False, words=600,
                             facets={"genre": ["techno"], "sentiment": [], "mood": [], "concept": []},
                             full_extra=extra or {})

    def test_an_iso_8601_duration(self):
        self.assertEqual([catalog.iso_duration(d) for d in ("2:45", "1:02:05", "4:00", "0:00")],
                         ["PT2M45S", "PT1H2M5S", "PT4M", "PT0S"])

    def test_the_author_is_the_person_every_page_names(self):
        self.assertEqual(catalog.author_id("https://x.org/site"), "https://x.org/site/author/#person")

    def test_the_card_is_the_page_path_slugified(self):
        self.assertTrue(catalog.card_url("https://x.org", "cs/a-b/").startswith("https://x.org/og/cs-a-b.jpg"))
        self.assertTrue(catalog.card_url("https://x.org", "").startswith("https://x.org/og/home.jpg"))

    def test_the_recording_and_the_article(self):
        tracks = [self.t("a-b.md", {"video_duration": "2:45"}), self.t("c-d.md")]
        translated = {"cs": {"a-b.md": {"path": "cs/a-b/", "title": "A - B", "description": "d", "words": 600}}}
        ld = catalog.jsonld(tracks, translated)
        recording, article = ld["en"]["a-b.md"]["@graph"]
        self.assertEqual(recording["duration"], "PT2M45S")
        self.assertTrue(article["image"].split("?")[0].endswith("/og/a-b.jpg"))
        self.assertEqual(article["datePublished"], "2026-11-28")
        self.assertNotIn("dateModified", article)
        self.assertEqual(article["publisher"], article["author"])
        self.assertTrue(article["author"]["@id"].endswith("/author/#person"))
        self.assertTrue(article["isPartOf"]["@id"].endswith("/#website"))
        local = ld["cs"]["a-b.md"]["@graph"][1]
        self.assertNotIn("dateModified", local)
        self.assertTrue(local["image"].split("?")[0].endswith("/og/cs-a-b.jpg"))
        other_recording, other = ld["en"]["c-d.md"]["@graph"]
        self.assertNotIn("duration", other_recording)
        self.assertNotIn("dateModified", other)
        self.assertNotIn("dateModified", catalog.jsonld([self.t("e-f.md")])["en"]["e-f.md"]["@graph"][1])

if __name__ == "__main__":
    unittest.main()
