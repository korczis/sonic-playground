"""The visualiser's data checks and generated documentation (scripts/viz-docs.py): the real data
is valid and docs/visualizer.md is current; every kind of bad entry is refused and named; the
page renders every section of the registry, one it does not know as its data.
"""

import copy
import importlib.util
import io
import json
import runpy
import sys
import tempfile
import unittest
from unittest import mock
from contextlib import redirect_stderr, redirect_stdout
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SPEC = importlib.util.spec_from_file_location("viz_docs", ROOT / "scripts" / "viz-docs.py")
assert SPEC and SPEC.loader
D = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(D)

CONF = D.load(D.REGISTRY)
SETS = D.load(D.SETS)
SCHEMA = D.load(D.SETS_SCHEMA)
SHELL = (ROOT / "templates/partials/visualizer.html").read_text(encoding="utf-8")


def quiet(fn, *args):
    out, err = io.StringIO(), io.StringIO()
    with redirect_stdout(out), redirect_stderr(err):
        code = fn(*args)
    return code, out.getvalue() + err.getvalue()


class VizDocs(unittest.TestCase):
    def test_the_data_is_valid_and_the_page_current(self):
        code, said = quiet(D.main, [])
        self.assertEqual(code, 0, said)
        self.assertIn("docs current", said)

    def test_the_command_line_checks(self):
        with mock.patch.object(sys, "argv", ["viz-docs.py", "--check"]), self.assertRaises(SystemExit) as done:
            quiet(runpy.run_path, str(ROOT / "scripts" / "viz-docs.py"), None, "__main__")
        self.assertEqual(done.exception.code, 0)

    def test_the_sets_are_embedded_for_the_page(self):
        self.assertIn('load_data(path="data/visualizer-sets.json")', SHELL)
        self.assertIn('id="viz-sets"', SHELL)

    def test_a_stale_page_is_refused_and_written_again(self):
        with tempfile.TemporaryDirectory() as tmp, \
                mock.patch.object(D, "OUT", Path(tmp) / "docs" / "visualizer.md"), mock.patch.object(D, "ROOT", Path(tmp)):
            code, said = quiet(D.main, ["--check"])
            self.assertEqual(code, 1)
            self.assertIn("is stale", said)
            self.assertEqual(quiet(D.main, ["--write"])[0], 0)
            self.assertEqual(quiet(D.main, ["--check"])[0], 0)

    def test_bad_data_fails_the_run(self):
        with tempfile.TemporaryDirectory() as tmp:
            bad = Path(tmp) / "sets.json"
            bad.write_text(json.dumps({"sets": []}), encoding="utf-8")
            with mock.patch.object(D, "SETS", bad):
                code, said = quiet(D.main, ["--check"])
        self.assertEqual(code, 1)
        self.assertIn("fewer than 1 item(s)", said)

    def test_the_schema_names_every_bad_entry(self):
        def errs(mutate):
            s = copy.deepcopy(SETS)
            mutate(s)
            return "\n".join(D.check_sets(CONF, s, SCHEMA))
        self.assertIn("sets.json.sets[0].id: 'Warm Up' does not match", errs(lambda s: s["sets"][0].update(id="Warm Up")))
        self.assertIn("sets.json.sets[0].loop: is str", errs(lambda s: s["sets"][0].update(loop="yes")))
        self.assertIn("sets.json.sets[0].cues[0].length.bars: 0 is under 1", errs(lambda s: s["sets"][0]["cues"][0].update(length={"bars": 0})))
        self.assertIn("is over 3600", errs(lambda s: s["sets"][0]["cues"][0].update(length={"seconds": 4000})))
        self.assertIn("'swipe' is none of", errs(lambda s: s["sets"][0]["cues"][0].update(transition={"kind": "swipe"})))
        self.assertIn("cues[0]: mode is missing", errs(lambda s: s["sets"][0]["cues"][0].pop("mode")))
        self.assertIn("colour is not a property", errs(lambda s: s["sets"][0]["cues"][0].update(colour=1)))
        self.assertIn("params.speed: is str", errs(lambda s: s["sets"][0]["cues"][0].update(params={"speed": "fast"})))
        self.assertIn("matches 0 of the 3 alternatives", errs(lambda s: s["sets"][0]["cues"][0].update(length={})))
        self.assertIn("matches 0 of the 3 alternatives", errs(lambda s: s["sets"][0]["cues"][0].update(length={"bars": 2, "seconds": 3})))
        self.assertIn("is list, the schema asks for object", errs(lambda s: s["sets"][0].update(cues=[[]])))
        self.assertTrue(D.is_type(3, "integer") and not D.is_type(True, "integer") and not D.is_type(1.5, "integer"))

    def test_a_schema_alternative_none_or_not_is_named(self):
        self.assertIn("matches none of its alternatives", "\n".join(D.validate({"anyOf": [{"type": "string"}]}, 1, "x")))
        self.assertIn("matches what the schema forbids", "\n".join(D.validate({"not": {"type": "number"}}, 1, "x")))

    def test_the_cross_references_name_every_bad_cue(self):
        def errs(mutate):
            s = copy.deepcopy(SETS)
            mutate(s)
            return "\n".join(D.check_sets(CONF, s, SCHEMA))
        self.assertIn("sets[0] (warmup).cues[0].mode: 'tunnel' is no mode", errs(lambda s: s["sets"][0]["cues"][0].update(mode="tunnel")))
        self.assertIn("cues[0].params.zoom: veil has no such parameter", errs(lambda s: s["sets"][0]["cues"][0].update(params={"zoom": 1})))
        self.assertIn("cues[0].params.speed: 9 lies outside", errs(lambda s: s["sets"][0]["cues"][0].update(params={"speed": 9})))
        self.assertIn("sets: an id is used twice", errs(lambda s: s["sets"].append(copy.deepcopy(s["sets"][0]))))
        conf = copy.deepcopy(CONF)
        del conf["show"]["transitions"]["crossfade"]
        self.assertIn("'crossfade' is no transition", "\n".join(D.check_sets(conf, SETS, SCHEMA)))

    def test_a_set_keeps_to_the_readers_safety(self):
        conf = copy.deepcopy(CONF)
        conf["safety"] = {"react_max": 1, "density_max": 1, "withheld": {"hyperloop": "starlane"}}
        sets = copy.deepcopy(SETS)
        sets["sets"][0]["cues"][0]["params"] = {"react": 3}
        sets["sets"][0]["cues"][1]["mode"] = "hyperloop"
        sets["sets"][0]["cues"][1].pop("params")
        found = "\n".join(D.check_sets(conf, sets, SCHEMA))
        self.assertIn("cues[0].params.react: 3 is over the reader's cap 1 (safety.react_max)", found)
        self.assertIn("cues[1].mode: 'hyperloop' is withheld for photosensitivity (safety.withheld; it would play starlane)", found)
        page = D.render(conf, SETS, D.strings())
        self.assertIn("| Hyperloop | `hyperloop` | Plugins | WebGL (three.js) | Withheld (it flashes): plays Starlane |", page)
        self.assertIn("0 - 3 / 0.05 (capped at 1 for the reader)", page)

    def test_a_withheld_fallback_names_the_mode_that_plays(self):
        # A fixture mode whose fallback is withheld: the page names the picture effective() draws
        # (static/js/visualizer.js), never the withheld fallback; a chain is followed to its end
        # and a loop stops.
        conf = copy.deepcopy(CONF)
        conf["modes"].append({"id": "fixture", "engine": "gl", "group": "preset", "fallback": "ripple",
                              "params": ["speed"]})
        words = dict(D.strings(), **{"viz.mode.fixture": "Fixture", "viz.hint.fixture": "A fixture"})

        def fallback_of(withheld):
            conf["safety"] = {"withheld": withheld}
            row = next(r for r in D.render(conf, SETS, words).splitlines() if "| `fixture` |" in r)
            return row.split(" | ")[4]
        self.assertEqual(fallback_of({"ripple": "moire"}), words["viz.mode.moire"])
        self.assertEqual(fallback_of({"ripple": "tidal", "tidal": "moire"}), words["viz.mode.moire"])
        self.assertEqual(fallback_of({}), words["viz.mode.ripple"])
        self.assertEqual(D.plays("ripple", {"ripple": "tidal", "tidal": "ripple"}), "tidal")
        self.assertEqual(D.plays("hyperloop", {"hyperloop": "starlane", "starlane": "kaleido"}), "kaleido")

    def test_the_registry_names_every_bad_entry(self):
        def errs(mutate):
            c = copy.deepcopy(CONF)
            mutate(c)
            return "\n".join(D.check_registry(c))
        hyper = next(i for i, m in enumerate(CONF["modes"]) if m["id"] == "hyperloop")
        self.assertEqual(D.check_registry(CONF), [])
        self.assertIn("an own parameter is {name, min, max, step, default}", errs(lambda c: c["modes"][hyper]["params"].append({"name": "x"})))
        self.assertIn("params.spin: the default lies outside", errs(lambda c: c["modes"][hyper]["params"].append({"name": "spin", "min": 0, "max": 1, "step": 0.1, "default": 2})))
        self.assertIn("params.speed: the name is taken", errs(lambda c: c["modes"][hyper]["params"].append({"name": "speed", "min": 0, "max": 1, "step": 0.1, "default": 0})))
        self.assertIn("'spin' is no parameter of the vocabulary", errs(lambda c: c["modes"][0]["params"].append("spin")))
        self.assertIn("keys.hud.when: 'always' is none of", errs(lambda c: c["keys"]["hud"].update(when="always")))
        self.assertIn("keys.hud: no binding", errs(lambda c: c["keys"]["hud"].update(keys=[])))
        self.assertIn("'Ctrl+Alt+h' is no binding", errs(lambda c: c["keys"]["hud"].update(keys=["Ctrl+Alt+h"])))
        self.assertIn("'f' is bound to fullscreen already", errs(lambda c: c["keys"]["hud"].update(keys=["f"])))
        self.assertIn("overlays[0] (tempo).at: 'middle' is none of", errs(lambda c: c["overlays"][0].update(at="middle")))
        self.assertIn("overlays[0] (tempo).draw: 'radar' is no drawing", errs(lambda c: c["overlays"][0].update(draw="radar")))
        self.assertIn("overlays: an id is used twice", errs(lambda c: c["overlays"].append(dict(c["overlays"][0], key="Shift+#Digit9"))))
        self.assertIn("show.transitions.fade.via: 'smoke' is none of", errs(lambda c: c["show"]["transitions"]["fade"].update(via="smoke")))

    def test_keycaps_read_as_the_page_reads_them(self):
        caps = CONF["keycaps"]
        self.assertEqual(D.keycap("Shift+#Digit1", caps), "⇧ 1")
        self.assertEqual(D.keycap("#KeyA", caps), "A")
        self.assertEqual(D.keycap("h", caps), "H")
        self.assertEqual(D.keycap("PageDown", caps), "PgDn")
        self.assertEqual(D.keycap("Tab", caps), "Tab")

    def test_the_page_renders_every_section_and_an_unknown_one_as_data(self):
        conf = copy.deepcopy(CONF)
        conf["video"] = {"inputs": ["file", "camera"]}
        sets = copy.deepcopy(SETS)
        sets["sets"].append({"id": "once", "cues": [{"mode": "veil", "length": {"until": "drop"}}]})
        words = dict(D.strings(), **{"viz.set.once": "Once"})
        page = D.render(conf, sets, words)
        for heading in ("## Modes", "## Parameters", "## Keys", "## Overlays", "## Address bar", "## Sets",
                        "## Transitions", "## Projector", "## Blending", "## Hack it", "## Other sections", "### `video`"):
            self.assertIn(heading, page)
        self.assertIn('"camera"', page)
        self.assertIn("Stops on its last cue.", page)
        self.assertIn("| 1 | Northern Veil |  | Until: a drop | Fade |", page)
        self.assertIn("`rays`", page)
        self.assertIn("`overlay.tempo`", page)


if __name__ == "__main__":
    unittest.main()
