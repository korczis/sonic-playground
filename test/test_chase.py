"""The check that a chase steps on the kick, and what it must refuse (test/e2e/chase.cjs).

It replaced a bound read off runs (80 ms, then 0-150 ms of the kick played): that one let a chase a
quarter of a beat late (121 ms at 124 bpm) pass, and two steps for three kicks (an independent
review of e3ac61bd). The new one compares each step with the kick the analysis found in the same
run. Its bound is derived from two constants of static/js/viz-audio.js, held to their source here.
"""

import json
import re
import shutil
import subprocess
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


@unittest.skipUnless(shutil.which("node"), "node is not installed")
class AChaseStepsOnTheKick(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        out = subprocess.run(["node", "test/chase_cases.cjs"], cwd=ROOT, capture_output=True,
                             text=True, check=True, timeout=60)
        cls.cases = json.loads(out.stdout)

    def test_a_chase_on_the_kick_passes_whatever_the_analysis_delay(self):
        for name, got in self.cases.items():
            if re.match(r"on the kick|a slow analysis|the settled error|a kick missed", name):
                with self.subTest(name):
                    self.assertTrue(got["judged"] and got["ok"], got)

    def test_the_negative_controls_are_refused(self):
        refuse = r"a quarter beat|half a beat|every other|one kick skipped|one step too many|one late step|no steps|it missed"
        refused = 0
        for name, got in self.cases.items():
            if re.match(refuse, name):
                with self.subTest(name):
                    self.assertTrue(got["judged"], got)
                    self.assertFalse(got["ok"], got)
                    refused += 1
        self.assertEqual(refused, 36)

    def test_a_run_that_cannot_tell_is_not_judged(self):
        for name in ("too slow to tell", "a deaf analysis"):
            with self.subTest(name):
                self.assertFalse(self.cases[name]["judged"], self.cases[name])

    def test_the_bound_uses_the_analysis_own_constants(self):
        audio = (ROOT / "static/js/viz-audio.js").read_text(encoding="utf-8")
        chase = (ROOT / "test/e2e/chase.cjs").read_text(encoding="utf-8")
        pull = re.search(r"name === 'kick' \? ([\d.]+) : [\d.]+\) \* err", audio)
        agree = re.search(r"Math\.abs\(period - dsp\.median\) < dsp\.median \* ([\d.]+)", audio)
        if not pull or not agree:
            self.fail("viz-audio.js no longer holds the constants the bound uses")
        self.assertIn(f"const PULL = {pull.group(1)};", chase)
        self.assertIn(f"const AGREE = {agree.group(1)};", chase)


if __name__ == "__main__":
    unittest.main()
