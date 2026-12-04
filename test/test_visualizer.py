"""The visualiser is one list of modes (data/visualizer.json) that everything else agrees with:
at least 25 modes, each drawn by exactly one engine (p5 in static/js/viz-2d.js, three.js in
static/js/viz-gl.js), every WebGL mode with a p5 fallback, every live control from one
vocabulary, a name and an homage credit in each locale, the settings rendered from the same list,
both libraries vendored and loaded on demand only, the fullscreen layer under the player so the
playing video is never covered (cinema included), and the URL carrying the song and the picture.
"""

import copy
import json
import re
import tomllib
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
CONF = json.loads((ROOT / "data/visualizer.json").read_text(encoding="utf-8"))
JS = (ROOT / "static/js/visualizer.js").read_text(encoding="utf-8")
AUDIO = (ROOT / "static/js/viz-audio.js").read_text(encoding="utf-8")
JS_2D = (ROOT / "static/js/viz-2d.js").read_text(encoding="utf-8")
JS_GL = (ROOT / "static/js/viz-gl.js").read_text(encoding="utf-8")
PLAYER = (ROOT / "static/js/player.js").read_text(encoding="utf-8")
SHELL = (ROOT / "templates/partials/visualizer.html").read_text(encoding="utf-8")
BASE = (ROOT / "templates/base.html").read_text(encoding="utf-8")
CSS = (ROOT / "styles/app.css").read_text(encoding="utf-8")
MODES = [m["id"] for m in CONF["modes"]]
PACKS = {p: (ROOT / f"static/js/viz-{p}.js").read_text(encoding="utf-8") for p in CONF["packs"]}
BY = {m["id"]: m for m in CONF["modes"]}


def engine(name):
    return [m["id"] for m in CONF["modes"] if m["engine"] == name]


def dangling(conf):
    """Every entry of the registry that ends on a withheld mode. static/js/visualizer.js takes one
    step through safety.withheld (resolve(), effective()), so a chain of two is never followed:
    a withheld mode's target, an offered mode's WebGL fallback (a missing WebGL, a family that
    fails to load, missing float targets) and an old name's successor after that one step."""
    withheld = conf["safety"]["withheld"]
    found = [f"withheld {m} -> {safe}" for m, safe in withheld.items() if safe in withheld]
    found += [f"fallback {m['id']} -> {m['fallback']}" for m in conf["modes"]
              if m["id"] not in withheld and m.get("fallback") in withheld]
    found += [f"alias {old} -> {new} -> {withheld[new]}" for old, new in conf["aliases"].items()
              if withheld.get(new) in withheld]
    return found


class Visualizer(unittest.TestCase):
    def test_at_least_25_unique_modes_on_two_engines(self):
        self.assertGreaterEqual(len(MODES), 25)
        self.assertEqual(len(MODES), len(set(MODES)))
        self.assertEqual({m["engine"] for m in CONF["modes"]}, {"p5", "gl"})
        for m in CONF["modes"]:
            self.assertRegex(m["id"], r"^[a-z]+$")
            self.assertIn(m["group"], CONF["groups"])
        # Every declared group is used, in the order the settings show them.
        self.assertEqual(set(CONF["groups"]), {m["group"] for m in CONF["modes"]})

    def test_every_p5_mode_draws_in_viz_2d(self):
        found = re.search(r"window\.SonicViz2D = \{(.*)\n  \};", JS_2D, re.S)
        assert found, "viz-2d.js assigns window.SonicViz2D = { ... }"
        drawn = set(re.findall(r"^    ([a-z]+): ", found.group(1), re.M))
        self.assertEqual(drawn, set(engine("p5")))

    def test_every_gl_mode_draws_in_viz_gl(self):
        core = [m for m in engine("gl") if not BY[m].get("pack")]
        ids = re.search(r"var IDS = \[([^\]]*)\];", JS_GL)
        assert ids, "viz-gl.js declares var IDS = [...]"
        self.assertEqual(re.findall(r"'([a-z]+)'", ids.group(1)), core)
        table = JS_GL[JS_GL.index("var MODES = {"):]
        table = table[:table.index("\n  };")]
        built = set(re.findall(r"^    ([a-z]+): ", table, re.M))
        self.assertEqual(built, set(core))

    def test_every_family_file_defines_exactly_its_modes(self):
        # A mode with a "pack" is drawn by static/js/viz-<pack>.js through SonicVizGL.define, and
        # every family file is declared, used and loaded on demand only.
        used = {BY[m]["pack"] for m in engine("gl") if BY[m].get("pack")}
        self.assertEqual(set(CONF["packs"]), used)
        for m in MODES:
            if BY[m].get("pack"):
                self.assertEqual(BY[m]["engine"], "gl", f"{m}: a family file draws with WebGL")
        for pack, code in PACKS.items():
            defined = re.findall(r"\bdefine\('([a-z]+)'", code)
            mine = [m for m in MODES if BY[m].get("pack") == pack]
            self.assertEqual(sorted(defined), sorted(mine), pack)
            self.assertIn("SonicVizGL.kit", code, f"{pack} builds with the shared kit")
            self.assertNotIn(f'"viz-{pack}"', BASE, f"viz-{pack} is not a page-load script")
        self.assertIn('id="viz-packs"', SHELL)

    def test_declared_needs_are_known_and_have_a_fallback(self):
        for m in CONF["modes"]:
            for need in m.get("needs", []):
                self.assertIn(need, ("float",), f"{m['id']}: unknown need {need}")
                self.assertIn(m.get("fallback"), engine("p5"), f"{m['id']} needs {need}: a p5 fallback draws without it")

    def test_every_gl_mode_falls_back_to_a_p5_mode(self):
        for mode in engine("gl"):
            self.assertIn(BY[mode].get("fallback"), engine("p5"), mode)

    def test_live_controls_come_from_one_vocabulary(self):
        # A mode's own parameter ({name, min, max, step, default}) joins the vocabulary under a
        # name no other parameter has.
        params = dict(CONF["params"])
        for m in CONF["modes"]:
            for p in m["params"]:
                if isinstance(p, dict):
                    self.assertNotIn(p["name"], params, f"{m['id']}: own parameter {p['name']} is taken")
                    self.assertEqual(set(p), {"name", "min", "max", "step", "default"}, m["id"])
                    params[p["name"]] = p
        for p in params.values():
            self.assertLessEqual(p["min"], p["default"])
            self.assertLessEqual(p["default"], p["max"])
            self.assertGreater(p["step"], 0)
        for m in CONF["modes"]:
            self.assertTrue(m["params"], m["id"])
            names = [p["name"] if isinstance(p, dict) else p for p in m["params"]]
            self.assertTrue(set(names) <= set(params), m["id"])
            for name, value in m.get("defaults", {}).items():
                self.assertIn(name, names, m["id"])
                self.assertTrue(params[name]["min"] <= value <= params[name]["max"], m["id"])

    def test_the_calm_background_and_old_modes_resolve(self):
        self.assertIn(CONF["calm"], engine("p5"))
        self.assertTrue(set(CONF["background"]) <= set(engine("p5")))
        for old, new in CONF["aliases"].items():
            self.assertNotIn(old, MODES)
            self.assertIn(new, MODES)

    def test_withheld_modes_open_a_safe_mode_under_the_cap(self):
        """Photosensitivity (owner, 2026-11-30): every withheld mode maps to an offered p5 mode, so a
        link, a saved choice or a WebGL fallback naming it lands on a mode under the limit, and
        react's cap lies inside its range."""
        safety = CONF["safety"]
        withheld = safety["withheld"]
        self.assertTrue(withheld)
        for mode, safe in withheld.items():
            self.assertIn(mode, MODES)
            self.assertIn(safe, engine("p5"), mode)
            self.assertNotIn(safe, withheld, mode)
        for m in CONF["modes"]:
            if "fallback" in m and m["id"] not in withheld:
                self.assertNotIn(withheld.get(m["fallback"], m["fallback"]), withheld, m["id"])
        self.assertNotIn(CONF["calm"], withheld)
        self.assertFalse(set(CONF["background"]) & set(withheld))
        for name in ("react", "density"):
            param = CONF["params"][name]
            self.assertTrue(param["min"] < safety[name + "_max"] <= param["max"], name)
            self.assertLessEqual(param["default"], safety[name + "_max"], name)
        self.assertIn("m.id not in vz.safety.withheld", SHELL)

    def test_nothing_ends_on_a_withheld_mode(self):
        self.assertEqual(dangling(CONF), [])
        for old, new in CONF["aliases"].items():
            self.assertNotIn(CONF["safety"]["withheld"].get(new, new), CONF["safety"]["withheld"], old)

    def test_each_entry_that_ends_on_a_withheld_mode_is_named(self):
        """The check's own case: each kind of entry pointed at a withheld mode is refused."""
        def after(change):
            conf = copy.deepcopy(CONF)
            change(conf)
            return dangling(conf)
        withheld = CONF["safety"]["withheld"]
        bad, safe = next(iter(withheld.items()))
        offered = next(m["id"] for m in CONF["modes"] if m["engine"] == "gl" and m["id"] not in withheld)
        other = next(m for m in withheld if m != bad)
        self.assertEqual(after(lambda c: c["safety"]["withheld"].update({other: bad})), [f"withheld {other} -> {bad}"])
        self.assertEqual(after(lambda c: next(m for m in c["modes"] if m["id"] == offered).update(fallback=bad)),
                         [f"fallback {offered} -> {bad}"])
        self.assertIn(f"alias old -> {other} -> {bad}",
                      after(lambda c: (c["aliases"].update(old=other), c["safety"]["withheld"].update({other: bad}))))
        # A mode withheld while entries still point at it: every one of them is named.
        found = after(lambda c: c["safety"]["withheld"].update({safe: "veil"}))
        self.assertIn(f"withheld {bad} -> {safe}", found)

    def test_the_settings_render_the_one_list(self):
        self.assertIn('load_data(path="data/visualizer.json")', SHELL)
        self.assertIn('data-viz-mode="{{ m.id }}"', SHELL)
        self.assertIn('data-viz-param="{{ name }}"', SHELL)
        self.assertIn('id="viz-conf"', SHELL)
        self.assertNotRegex(SHELL, r'data-viz-mode="[a-z]+"', "no hand-written mode buttons")

    def test_every_mode_and_control_has_words_in_each_locale(self):
        for locale in ("en", "cs"):
            strings = tomllib.loads((ROOT / f"data/i18n/{locale}.toml").read_text(encoding="utf-8"))
            for mode in MODES:
                self.assertIn(f"viz.mode.{mode}", strings, f"{locale}: viz.mode.{mode}")
                self.assertIn(f"viz.hint.{mode}", strings, f"{locale}: viz.hint.{mode}")
            for name in CONF["params"]:
                self.assertIn(f"viz.param.{name}", strings, f"{locale}: viz.param.{name}")

    def test_libraries_are_vendored_and_loaded_on_demand(self):
        manifest = json.loads((ROOT / "static/data/vendor.json").read_text(encoding="utf-8"))
        for lib, attr in (("p5", "data-p5="), ("three", "data-three=")):
            self.assertIn(lib, manifest["libs"])
            self.assertTrue((ROOT / "static" / manifest["libs"][lib]["js"]).is_file())
            self.assertIn(attr, BASE)
            self.assertNotIn(f"vendor.libs.{lib}.js) }}}}\" defer", BASE, f"{lib} is never a page-load script")
        scripts = re.search(r'\{%- for script in \[([^\]]*)\] %\}', BASE)
        assert scripts, "base.html loads its page scripts in one list"
        for script in ("viz-2d", "viz-gl"):
            self.assertIn(f"data-{script}=", BASE)
            self.assertNotIn(f'"{script}"', scripts.group(1), f"{script} is not a page-load script")

    def test_the_wormhole_hashes_a_wrapped_row(self):
        # The fly (uTravel) grows without bound: an unwrapped depth row hashed after an hour of
        # play collapsed the hash's fract, and the glints lit whole spokes at once.
        demo = PACKS.get("demo", "")
        if "WORMHOLE" in demo:
            body = demo[demo.index("var WORMHOLE"):demo.index("function wormhole(")]
            self.assertIn("id.y = mod(id.y, 64.0);", body)
            self.assertLess(body.index("id.y = mod(id.y, 64.0);"), body.index("hash(id + 0.5)"))

    def test_three_is_referenced_only_by_name(self):
        # scripts/vendor.mjs builds three.js from the THREE.<Name> it finds; any other access
        # would reach a name the bundle does not carry.
        for src in [JS_GL, *PACKS.values()]:
            code = "\n".join(line for line in src.splitlines() if not line.strip().startswith("//"))
            self.assertNotRegex(code, r"THREE\s*\[")
            self.assertNotRegex(code, r"\{[^}]*\}\s*=\s*THREE\b")

    def test_the_fullscreen_layer_is_under_the_player(self):
        layer = re.search(r'id="visualizer-full"[^>]*class="[^"]*\bz-\[(\d+)\]', SHELL)
        assert layer is not None, "the fullscreen layer has an explicit z-[n]"
        player = (ROOT / "templates/partials/player.html").read_text(encoding="utf-8")
        panel = re.search(r'id="player-panel"[^>]*class="[^"]*\bz-(\d+)', player)
        assert panel is not None, "the video panel has a z-n class"
        self.assertLess(int(layer.group(1)), int(panel.group(1)))

    def test_cinema_moves_the_video_and_never_covers_it(self):
        # Every cinema rule yields to the queue and the track menu, whose own rules move the video
        # beside them (an independent review found the open queue over the cinema video).
        rules = re.findall(r'^\s*(html\[data-viz-video="cinema"\][^{]*)\{', CSS, re.M)
        self.assertTrue(rules)
        for selector in rules:
            if "transition" in CSS[CSS.index(selector):CSS.index(selector) + len(selector) + 40]:
                continue
            self.assertIn(':not([data-player-queue-state="open"])', selector)
            self.assertIn(':not([data-track-menu-state="open"])', selector)
        head = next(r for r in rules if r.rstrip().endswith("#player-panel") and "data-viz-settings=\"open\"]) " in r)
        rule = CSS[CSS.index(head):]
        rule = rule[:rule.index("}")]
        self.assertIn("pointer-events: none", rule, "the full-screen panel lets clicks through")
        self.assertNotRegex(JS, r"(opacity|mix-blend-mode)[^;\n]*player-(panel|video)",
                            "nothing blends or fades the video itself (YouTube's terms)")

    def test_no_source_listens_by_itself(self):
        # getDisplayMedia / getUserMedia run only in SonicAudio's listen() (static/js/viz-audio.js),
        # which nothing in it calls; the visualiser calls it only from the toolbar's click handler
        # (or a caller of the public API): nothing asks on load.
        handler = JS.index("s.addEventListener('click'")
        handler_end = JS.index("s.addEventListener('input'")
        for src in (JS, PLAYER):
            self.assertNotIn("getDisplayMedia(", src)
            self.assertNotIn("getUserMedia(", src)
        self.assertEqual(AUDIO.count("getDisplayMedia("), 1)
        self.assertEqual(AUDIO.count("getUserMedia("), 1)
        # One call of listen() in the module itself: resume(), which starts a remembered device
        # only after the browser reports the inputs already allowed ('granted', so no prompt can
        # appear) and the device is a loopback; a plain microphone never starts by itself.
        inner = [m.start() for m in re.finditer(r"(?<![\w.])(?<!function )listen\(", AUDIO)]
        self.assertEqual(len(inner), 1)
        resume = AUDIO.index("function resume(")
        body = AUDIO[resume:inner[0]]
        self.assertTrue(resume < inner[0] < AUDIO.index("\n  }\n", resume), "listen() is called only in resume()")
        self.assertIn("name: 'microphone'", body)
        self.assertIn("st.state !== 'granted') return false", body)
        self.assertIn("d.loopback", body)
        self.assertIn("listen('device', id)", AUDIO[inner[0]:inner[0] + 30])
        calls = [m.start() for m in re.finditer(r"SA\.listen\(", JS)]
        self.assertTrue(calls)
        for at in calls:
            self.assertTrue(handler < at < handler_end, JS[at - 80:at + 20])
        # The visualiser asks SonicAudio to resume once, on load, with the remembered device.
        self.assertEqual(JS.count("SA.resume("), 1)
        self.assertIn("SA.resume(prefs().device)", JS)

    def test_the_url_carries_the_song_and_the_picture(self):
        for key in ("'play'", "'t'"):
            self.assertIn(f"searchParams.set({key}", PLAYER)
        self.assertIn("searchParams.set('viz'", JS)
        self.assertIn("'viz.' + k", JS)
        self.assertIn("'viz.video'", JS)
        # Song changes never add history entries: Back keeps meaning the previous page.
        self.assertNotIn("pushState", PLAYER)
        self.assertNotIn("pushState", JS)

    def test_the_background_layer_is_behind_everything_and_inert(self):
        layer = re.search(r'<div id="visualizer-bg"[^>]*>', SHELL)
        assert layer is not None, "partials/visualizer.html holds #visualizer-bg"
        self.assertIn('aria-hidden="true"', layer.group(0))
        self.assertIn("pointer-events-none", layer.group(0))
        self.assertIn("-z-10", layer.group(0))
        self.assertIn("html[data-visualizer-bg] #visualizer-bg", CSS)
        self.assertRegex(CSS, r"prefers-reduced-motion: reduce\)\s*\{\s*#visualizer-bg \{ display: none; \}")


VIDEO = CONF["video"]
JS_VIDEO = (ROOT / "static/js/viz-video.js").read_text(encoding="utf-8")


class Video(unittest.TestCase):
    """The reader's own video and the opt-in overlay over the player (data/visualizer.json
    "video", static/js/viz-video.js, the blend pass of static/js/viz-gl.js): declared once,
    documented in each locale, nothing started by itself, the overlay off by default and never
    carried by a link."""

    def test_every_blend_names_an_op_the_blend_pass_implements(self):
        ops = re.search(r"var OPS = \[([^\]]+)\]", JS_GL)
        assert ops is not None, "viz-gl.js declares the blend pass's OPS"
        known = set(re.findall(r"'([a-z]+)'", ops.group(1)))
        for b in VIDEO["blends"]:
            self.assertIn(b["op"], known, b["id"])
        self.assertIn(VIDEO["default"], [b["id"] for b in VIDEO["blends"]])
        self.assertEqual(len({b["id"] for b in VIDEO["blends"]}), len(VIDEO["blends"]))

    def test_inputs_are_the_three_kinds_and_controls_stay_in_range(self):
        self.assertEqual([i["id"] for i in VIDEO["inputs"]], ["file", "camera", "capture"])
        for name, p in VIDEO["params"].items():
            self.assertTrue(p["min"] <= p["default"] <= p["max"], name)
        self.assertTrue(0 < VIDEO["calm"] < VIDEO["slew"] <= 3, "the amount slews, calmer under reduced motion")
        self.assertTrue(0 <= VIDEO["floor"] < 0.2)

    def test_every_string_and_doc_exists_in_each_locale(self):
        for locale in ("en", "cs"):
            strings = tomllib.loads((ROOT / f"data/i18n/{locale}.toml").read_text(encoding="utf-8"))
            keys = [i["doc"] for i in VIDEO["inputs"]] + [b["doc"] for b in VIDEO["blends"]]
            keys += [k["doc"] for k in VIDEO["keys"]] + [p["doc"] for p in VIDEO["params"].values()]
            keys += [VIDEO["overlay"]["doc"]]
            keys += [f"viz.video.input.{i['id']}" for i in VIDEO["inputs"]]
            keys += [f"viz.video.blend.{b['id']}" for b in VIDEO["blends"]]
            for key in keys:
                self.assertIn(key, strings, f"{locale}: {key}")

    def test_keys_do_not_take_the_visualisers_or_the_players(self):
        # The visualiser's key table (data/visualizer.json "keys", the HUD's) and the player's own.
        taken = {"k", "q", " "}
        for action in CONF["keys"].values():
            for key in action["keys"]:
                taken.add(key.split("+")[-1].lower())
        for k in VIDEO["keys"]:
            self.assertNotIn(k["key"], taken, k["action"])
        self.assertEqual(len({k["key"] for k in VIDEO["keys"]}), len(VIDEO["keys"]))

    def test_the_overlay_is_off_by_default_and_never_from_a_link(self):
        self.assertIs(VIDEO["overlay"]["default"], False)
        self.assertIn("overlay: p.overlay === true", JS_VIDEO)
        self.assertIn("var linked = here.has('viz')", JS_VIDEO)
        self.assertNotIn("searchParams.set", JS_VIDEO, "the video module writes nothing into the link")
        self.assertIn('id="viz-player-overlay" hidden', SHELL)
        self.assertIn("pointer-events-none", SHELL.split('id="viz-player-overlay"')[1].split(">")[0])

    def test_no_input_starts_by_itself(self):
        # getUserMedia and getDisplayMedia are reached only from start() (a click or a key) and
        # from a projector's output following its controller: every camera ask is inside camera()
        # (its own fallback to the camera of a name included).
        cam = JS_VIDEO.split("function camera(")[1].split("function capture(")[0]
        self.assertGreaterEqual(JS_VIDEO.count("getUserMedia("), 1)
        self.assertEqual(cam.count("getUserMedia("), JS_VIDEO.count("getUserMedia("))
        self.assertEqual(JS_VIDEO.count("getDisplayMedia("), 1)
        self.assertIn('"viz-video"', BASE)

    def test_the_blend_target_stands_in_for_the_screen(self):
        # Every pass a mode draws to the screen draws into the blend's target while a video
        # blends, the 3D scenes with depth testing among them: it has a depth buffer, as the
        # screen has (a review, 2026-12-02).
        made = JS_GL.split("vid.target = new THREE.WebGLRenderTarget(")[1].split(");")[0]
        self.assertIn("depthBuffer: true", made)


if __name__ == "__main__":
    unittest.main()
