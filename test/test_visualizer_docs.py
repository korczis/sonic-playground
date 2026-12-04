"""Registry-to-page contract for every music-driven visualizer."""
import json
import re
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
REGISTRY = json.loads((ROOT / "data/visualizer.json").read_text(encoding="utf-8"))
TECH = json.loads((ROOT / "data/visualizer-tech.json").read_text(encoding="utf-8"))


class VisualizerTechnicalPages(unittest.TestCase):
    def test_every_registered_mode_has_complete_bilingual_technical_data(self):
        ids = {mode["id"] for mode in REGISTRY["modes"]}
        self.assertEqual(set(TECH["by_id"]), ids)
        self.assertEqual({mode["id"] for mode in TECH["modes"]}, ids)
        self.assertEqual(len({mode["pseudocode"] for mode in TECH["modes"]}), len(ids), "each mode has its own algorithm")
        for mode in REGISTRY["modes"]:
            record = TECH["by_id"][mode["id"]]
            self.assertEqual(record["engine"], mode["engine"], mode["id"])
            # A control is a shared parameter's name or a mode's own parameter ({"name": ...}).
            names = [p if isinstance(p, str) else p["name"] for p in mode["params"]]
            self.assertEqual(record["controls"], names, mode["id"])
            for field in ("concept", "concept_cs", "pseudocode", "algorithm", "algorithm_cs", "flow", "flow_cs"):
                self.assertTrue(record[field], f"{mode['id']}: missing {field}")
            for suffix in (".md", ".cs.md"):
                path = ROOT / "content/visualizations" / f"{mode['id']}{suffix}"
                self.assertTrue(path.is_file(), f"missing page: {path}")
                page = path.read_text(encoding="utf-8")
                self.assertIn('template = "visualizer-tech.html"', page)
                self.assertIn(f'visualizer_mode = "{mode["id"]}"', page)

    def test_detail_and_directory_templates_expose_required_contract(self):
        detail = (ROOT / "templates/visualizer-tech.html").read_text(encoding="utf-8")
        landing = (ROOT / "templates/visualizer-directory.html").read_text(encoding="utf-8")
        for marker in ("data-visualizer=", "data-youtube-form", "data-visualizer-open", "data-youtube-status"):
            self.assertIn(marker, detail)
        for marker in ("data-visualizer=", "data-visualizer-open", "techdata.modes", "landing_connect_cta"):
            self.assertIn(marker, landing)
        for marker in ("vt-graph", "vt-flowchart", "mode.pseudocode", "data-tech-meter", "mode.algorithm"):
            self.assertIn(marker, detail)
        self.assertIn("techdata.modes", landing)
        self.assertIn("get_url(path='@/visualizations/_index.md'", detail)

    def test_youtube_input_uses_supported_hosts_and_explicit_capture_api(self):
        source = (ROOT / "static/js/visualizer-tech.js").read_text(encoding="utf-8")
        for marker in ("youtu.be", "youtube.com", "music.youtube.com", "shorts", "SonicPlayer.playNow", "SonicVisualizer.listen(source)"):
            self.assertIn(marker, source)
        self.assertRegex(source, r"\^\[A-Za-z0-9_-\]\{11\}\$")
        self.assertNotIn("getAudioTracks", source)

    def test_withheld_modes_are_documented_but_never_offered(self):
        # rule project.viz-flash-safe: a withheld mode is in no menu. The directory's cards and a
        # guide's peer list take the registry less safety.withheld; a withheld guide has no preview,
        # open button or YouTube form, only its safe mode named.
        detail = (ROOT / "templates/visualizer-tech.html").read_text(encoding="utf-8")
        landing = (ROOT / "templates/visualizer-directory.html").read_text(encoding="utf-8")
        self.assertIn("mode.id not in vz.safety.withheld", landing)
        self.assertIn("other.id not in vz.safety.withheld", detail)
        withheld, offered = detail.split("{%- if withheld %}", 1)[1].split("{%- else %}", 1)
        for marker in ("data-visualizer=", "data-visualizer-open", "data-youtube-form"):
            self.assertNotIn(marker, withheld)
            self.assertIn(marker, offered)
        self.assertIn("data-safe-mode", withheld)
        # A fallback that is withheld is named as the safe mode it draws.
        for template in (detail, landing):
            self.assertIn("{% set fallback = vz.safety.withheld[mode.fallback] %}", template)

    def test_rave_is_withheld_with_an_offered_stand_in(self):
        # rave read 3-3.5 field flashes a second at the ordinary setting (2026-12-02): withheld,
        # its stand-in an offered p5 mode, its guide the marked withheld page (smoke 'viz tech').
        withheld = REGISTRY["safety"]["withheld"]
        self.assertIn("rave", withheld)
        target = {m["id"]: m for m in REGISTRY["modes"]}[withheld["rave"]]
        self.assertEqual(target["engine"], "p5")
        self.assertNotIn(target["id"], withheld)

    def test_no_mode_count_is_typed_by_hand(self):
        # The counts come from the registry ({total}); a number in the copy goes stale with it.
        counts = {str(len(REGISTRY["modes"])), str(len(REGISTRY["modes"]) - len(REGISTRY["safety"]["withheld"])), "25"}
        for locale in ("en", "cs"):
            strings = (ROOT / "data/i18n" / f"{locale}.toml").read_text(encoding="utf-8")
            for line in strings.splitlines():
                if line.startswith('"viztech.landing_') and "research" not in line:
                    self.assertFalse(set(re.findall(r"\d+", line.split("=", 1)[1])) & counts, line)
            self.assertRegex(strings, r'"viztech\.landing_modes" = "[^"]*\{total\}')
        for page in ("_index.md", "_index.cs.md"):
            text = (ROOT / "content/visualizations" / page).read_text(encoding="utf-8")
            self.assertFalse(set(re.findall(r"\b\d+\b", text.split("[extra", 1)[0])) & counts, page)

    def test_directory_has_bilingual_navigation_labels(self):
        config = (ROOT / "config.toml").read_text(encoding="utf-8")
        self.assertIn('path = "@/visualizations/_index.md"', config)
        for locale in ("en", "cs"):
            strings = (ROOT / "data/i18n" / f"{locale}.toml").read_text(encoding="utf-8")
            self.assertRegex(strings, r'"menu\.visualizations"\s*=\s*"[^"]+"')


if __name__ == "__main__":
    unittest.main()
