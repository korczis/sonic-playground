"""Unit tests of the typed graph (sonic-graph/v1, ADR 0008) that scripts/catalog.py derives into
data/derived/graph.json, and of the gates that keep it honest.

    python3 -m unittest discover -s test -p test_graph.py
"""
import importlib.util
import json
import re
import sys
import tempfile
import tomllib
import unittest
from pathlib import Path
from types import SimpleNamespace
from typing import Any

ROOT = Path(__file__).resolve().parent.parent
if "catalog" in sys.modules:
    catalog: Any = sys.modules["catalog"]
else:
    spec = importlib.util.spec_from_file_location("catalog", ROOT / "scripts" / "catalog.py")
    assert spec is not None and spec.loader is not None
    catalog = importlib.util.module_from_spec(spec)
    sys.modules["catalog"] = catalog
    spec.loader.exec_module(catalog)

ARTICLE = """+++
title = "Bakermat - The River"
date = "2024-10-06"
description = "A track with a long enough description to satisfy the contract."

[taxonomies]
genre = ["electronic", "house"]
sentiment = ["uplifting"]

[extra]
youtube = "https://www.youtube.com/embed/rVeMiVU77wo"
{extra}+++

Bakermat built The River on a saxophone hook. {body} """ + " ".join(f"detail{i}" for i in range(320)) + "\n"


def track(source: str, connections=(), mentions=(), youtube: str | None = "x"):
    """A loaded review as graph() reads it."""
    name = source[:-3]
    return SimpleNamespace(source=source, artist=f"Artist {name}", track=f"Track {name}", youtube_id=youtube,
                           full_extra={"connections": [{"source": s, "why": w} for s, w in connections]},
                           mentions=list(mentions))


def fixture():
    """a -> b and b -> a (both ways), c -> a, a mentions c and d in its prose, d mentions a; a's
    most alike: b then d; e lists a among its most alike (e's relation, never on a's page)."""
    tracks = [
        track("a.md", [("b.md", "A says why it points to B, in one sentence.")], mentions=["c.md", "d.md", "b.md"]),
        track("b.md", [("a.md", "B says why it points back to A, in a sentence.")], youtube=None),
        track("c.md", [("a.md", "C says why it points to A, in one sentence.")]),
        track("d.md", mentions=["a.md"]),
        track("e.md"),
    ]
    rel = {"a.md": [{"source": "b.md", "score": 0.5, "shared": ["genre:house"]},
                    {"source": "d.md", "score": 0.25, "shared": ["sentiment:dark"]}],
           "e.md": [{"source": "a.md", "score": 0.4, "shared": ["genre:house"]}]}
    translated = {"cs": {"a.md": {"connections": {"b.md": "A vysvětluje, proč odkazuje na B, jednou větou."}},
                         "c.md": {"connections": {}}}}
    return tracks, rel, translated


class Validator(unittest.TestCase):
    def test_a_number_is_an_int_or_a_float_never_a_bool(self):
        schema = {"type": "number"}
        self.assertEqual(catalog.validate(1.5, schema), [])
        self.assertEqual(catalog.validate(2, schema), [])
        self.assertTrue(catalog.validate(True, schema))
        self.assertTrue(catalog.validate("2", schema))

    def test_additional_properties_as_a_schema_checks_every_other_value(self):
        schema = {"type": "object", "properties": {"n": {"type": "integer"}},
                  "additionalProperties": {"type": "string", "minLength": 2}}
        self.assertEqual(catalog.validate({"n": 1, "x": "ok"}, schema), [])
        self.assertEqual(len(catalog.validate({"n": 1, "x": "o", "y": 3}, schema)), 2)

    def test_an_unknown_keyword_inside_additional_properties_is_refused(self):
        found = catalog.unsupported({"type": "object", "additionalProperties": {"maximum": 3}})
        self.assertEqual(found, ["#/additionalProperties/maximum"])

    def test_the_graph_contract_uses_only_what_the_validator_implements(self):
        self.assertEqual(catalog.unsupported(catalog.GRAPH_SCHEMA), [])
        self.assertEqual(catalog.contract_problems(), [])

    def test_a_contract_keyword_the_validator_lacks_is_refused(self):
        old = catalog.GRAPH_SCHEMA
        catalog.GRAPH_SCHEMA = {**old, "maximum": 3}
        self.addCleanup(setattr, catalog, "GRAPH_SCHEMA", old)
        self.assertEqual(catalog.contract_problems(),
                         ["data/graph.schema.json: #/maximum is not implemented by the validator"])


class Gates(unittest.TestCase):
    def load(self, extra="", body="", name="bakermat-the-river.md", others=()):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        content = Path(tmp.name)
        old = catalog.CONTENT
        catalog.CONTENT = content
        self.addCleanup(setattr, catalog, "CONTENT", old)
        for other, text in others:
            (content / other).write_text(text, encoding="utf-8")
        path = content / name
        path.write_text(ARTICLE.format(extra=extra, body=body), encoding="utf-8")
        errors: list[str] = []
        return catalog.load_track(path, errors), errors

    CONN = '''[[extra.connections]]
source = "zz-other.md"
why = "The first reason names the other review once."
'''

    def test_one_connection_to_a_target_is_accepted(self):
        _, errors = self.load(self.CONN, others=[("zz-other.md", "x")])
        self.assertFalse([e for e in errors if "connections" in e], errors)

    def test_the_same_target_twice_is_refused(self):
        twice = self.CONN + self.CONN.replace("The first reason", "Another reason")
        _, errors = self.load(twice, others=[("zz-other.md", "x")])
        self.assertTrue(any("names zz-other.md twice" in e for e in errors), errors)

    def test_a_track_link_to_the_review_itself_is_refused(self):
        body = '{{ <track_link source="bakermat-the-river.md" /> }}'
        loaded, errors = self.load(body=body)
        self.assertTrue(any("names the review itself" in e for e in errors), errors)
        self.assertEqual(loaded.mentions, ["bakermat-the-river.md"])

    def test_track_links_are_kept_once_in_order(self):
        body = ('{{ <track_link source="zz-b.md" /> }} {{ <track_link source="zz-a.md" /> }} '
                '{{ <track_link source="zz-b.md" /> }}')
        loaded, _ = self.load(body=body, others=[("zz-a.md", "x"), ("zz-b.md", "x")])
        self.assertEqual(loaded.mentions, ["zz-b.md", "zz-a.md"])

    def test_a_link_to_a_draft_is_refused_and_a_published_one_is_not(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        old = catalog.CONTENT
        catalog.CONTENT = Path(tmp.name)
        self.addCleanup(setattr, catalog, "CONTENT", old)
        (catalog.CONTENT / "zz-draft.md").write_text("+++\ndraft = true\n+++\n", encoding="utf-8")
        tracks = [track("zz-a.md", [("zz-draft.md", "A reason that names a draft review.")]),
                  track("zz-b.md", mentions=["zz-draft.md", "zz-a.md"])]
        problems = catalog.link_problems(tracks)
        self.assertEqual(problems, [
            "zz-a.md: extra.connections names zz-draft.md, which is a draft; publish it or remove the link",
            "zz-b.md: track_link names zz-draft.md, which is a draft; publish it or remove the link"])
        tracks.append(track("zz-draft.md"))  # published: nothing to refuse
        self.assertEqual(catalog.link_problems(tracks), [])


class Graph(unittest.TestCase):
    def setUp(self):
        self.tracks, self.rel, self.translated = fixture()
        self.g = catalog.graph(self.tracks, self.rel, self.translated)

    def test_edges_are_typed_with_provenance_and_deterministic_ids(self):
        edges = {e["id"]: e for e in self.g["edges"]}
        a_b = edges["connection~a~b"]
        self.assertEqual(a_b["prov"], {"class": "explicit", "at": "content/a.md#extra.connections[0]"})
        self.assertEqual(a_b["attrs"], {"position": 1, "reciprocal": True})
        self.assertFalse(edges["connection~c~a"]["attrs"]["reciprocal"])
        self.assertEqual(edges["related~a~d"]["prov"], {"class": "derived", "rule": "related_to"})
        self.assertEqual(edges["related~a~d"]["attrs"], {"score": 0.25, "rank": 2, "shared": ["sentiment:dark"]})
        self.assertEqual(self.g["counts"], {"connection": 3, "mention": 3, "related": 3})
        self.assertEqual([e["id"] for e in self.g["edges"]], sorted(edges, key=lambda k: (edges[k]["type"], edges[k]["from"], edges[k]["to"])))
        self.assertEqual(self.g["nodes"][0], {"id": "a", "type": "recording", "ref": "a.md"})

    def test_a_mention_a_connection_already_states_is_that_connection(self):
        ids = {e["id"] for e in self.g["edges"]}
        self.assertNotIn("mention~a~b", ids)  # a's own connection names b
        self.assertIn("mention~a~c", ids)  # c's connection to a is c's statement, not a's
        self.assertEqual(next(e for e in self.g["edges"] if e["id"] == "mention~a~d")["prov"]["at"], "content/a.md#track_link[1]")

    def test_reasons_in_every_language_matched_by_target(self):
        self.assertEqual(self.g["reasons"]["en"]["connection~c~a"], "C says why it points to A, in one sentence.")
        self.assertEqual(self.g["reasons"]["cs"], {"connection~a~b": "A vysvětluje, proč odkazuje na B, jednou větou."})

    def test_the_island_is_the_ledger_in_order_one_relation_type_per_row(self):
        isl = self.g["islands"]["a"]
        self.assertEqual([(r["group"], r["peer"], r["edges"]) for r in isl["rows"]], [
            ("mutual", "b", ["connection~a~b", "connection~b~a"]),
            ("in", "c", ["connection~c~a"]),
            ("mention", "c", ["mention~a~c"]),
            ("mention", "d", ["mention~a~d", "mention~d~a"]),
            ("related", "b", ["related~a~b"]),
            ("related", "d", ["related~a~d"]),
        ])
        self.assertEqual(isl["groups"], {"mutual": 1, "out": 0, "in": 1, "mention": 2, "related": 2})
        # e lists a among its most alike: e's relation, so e is no neighbour on a's page
        self.assertEqual(sorted(isl["nodes"]), ["a", "b", "c", "d"])
        self.assertEqual(isl["nodes"]["b"], {"source": "b.md", "artist": "Artist b", "track": "Track b", "playable": False})
        self.assertEqual(isl["edges"]["related~a~b"], {"type": "related", "from": "a", "to": "b", "class": "derived",
                                                         "score": 0.5, "rank": 1, "shared": ["genre:house"]})
        self.assertEqual(set(isl["edges"]), {e for r in isl["rows"] for e in r["edges"]})

    def test_outgoing_rows_keep_the_authored_order(self):
        tracks = [track("a.md", [("c.md", "The first reason the author wrote down."), ("b.md", "The second reason the author wrote.")]),
                  track("b.md"), track("c.md")]
        rows = catalog.graph(tracks, {}, {})["islands"]["a"]["rows"]
        self.assertEqual([(r["group"], r["peer"]) for r in rows], [("out", "c"), ("out", "b")])
        self.assertEqual(catalog.graph(tracks, {}, {})["islands"]["b"]["rows"], [{"group": "in", "peer": "a", "edges": ["connection~a~b"]}])

    def test_a_target_outside_the_catalogue_is_no_edge(self):
        tracks = [track("a.md", [("gone.md", "A reason that names a review that is gone.")], mentions=["gone.md"])]
        self.assertEqual(catalog.graph(tracks, {}, {})["edges"], [])

    def test_two_derivations_are_byte_identical_whatever_the_order_of_the_files(self):
        again = catalog.graph(list(reversed(self.tracks)), self.rel, self.translated)
        self.assertEqual(catalog.render_graph(self.g), catalog.render_graph(again))

    def test_it_meets_its_contract_and_an_edge_without_provenance_is_refused(self):
        self.assertEqual(catalog.graph_problems(self.g), [])
        broken = json.loads(catalog.render_graph(self.g))
        del broken["edges"][0]["prov"]
        problems = catalog.graph_problems(broken)
        self.assertTrue(problems and "'prov' is required" in problems[0], problems)

    def test_the_rule_is_read_from_the_contract_heaviest_first(self):
        rule = self.g["rules"]["related_to"]
        self.assertEqual(rule["facet_weights"], catalog.FACET_WEIGHTS)
        self.assertEqual(rule["related_limit"], catalog.RELATED_LIMIT)
        weights = [w for _, w in rule["weights"]]
        self.assertEqual(weights, sorted(weights, reverse=True))
        self.assertEqual({f for f, _ in rule["weights"]}, set(catalog.FACET_WEIGHTS))
        self.assertTrue(all(isinstance(w, int) for w in weights if float(w).is_integer()))


class Corpus(unittest.TestCase):
    """The committed graph against the content itself (catalog.py --check keeps it current)."""

    @classmethod
    def setUpClass(cls):
        cls.g = json.loads((ROOT / "data" / "derived" / "graph.json").read_text(encoding="utf-8"))
        cls.front = {}
        for p in sorted((ROOT / "content").glob("*.md")):
            if p.name.startswith("_") or p.name.endswith(".cs.md"):
                continue
            raw, body = catalog.split_front_matter(p.read_text(encoding="utf-8"), p.name)
            meta = tomllib.loads(raw)
            if meta.get("draft") is not True:
                cls.front[p.name] = (meta, body)

    def test_connection_count_equals_the_content(self):
        authored = sum(len((m.get("extra") or {}).get("connections") or []) for m, _ in self.front.values())
        self.assertGreater(authored, 2000)
        self.assertEqual(self.g["counts"]["connection"], authored)
        self.assertEqual(len(self.g["reasons"]["en"]), authored)
        self.assertEqual(len(self.g["reasons"]["cs"]), authored)

    def test_mention_count_equals_the_prose_links_no_connection_states(self):
        n = 0
        for source, (meta, body) in self.front.items():
            named = {c["source"] for c in (meta.get("extra") or {}).get("connections") or []}
            targets = dict.fromkeys(re.findall(r'<track_link\s+source="([^"]+)"', body))
            n += sum(1 for x in targets if x not in named and x in self.front)
        self.assertEqual(self.g["counts"]["mention"], n)

    def test_every_review_sees_who_links_to_it(self):
        incoming: dict[str, int] = {}
        for source, (meta, _) in self.front.items():
            for c in (meta.get("extra") or {}).get("connections") or []:
                incoming[c["source"]] = incoming.get(c["source"], 0) + 1
        for target, n in incoming.items():
            isl = self.g["islands"][target[:-3]]
            seen = sum(1 for r in isl["rows"] for e in r["edges"] if e.startswith("connection~") and e.endswith("~" + target[:-3]))
            self.assertEqual(seen, n, target)
        kittin = self.g["islands"]["miss-kittin-frank-sinatra"]["groups"]
        self.assertEqual(kittin["in"] + kittin["mutual"], incoming["miss-kittin-frank-sinatra.md"])

    def test_the_largest_island_stays_within_its_budget(self):
        sizes = {k: len(json.dumps(v, ensure_ascii=False, separators=(",", ":")).encode()) for k, v in self.g["islands"].items()}
        self.assertLessEqual(max(sizes.values()), 24 * 1024, max(sizes, key=lambda k: sizes[k]))


if __name__ == "__main__":
    unittest.main()
