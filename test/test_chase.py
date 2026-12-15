"""The check that a chase steps on the kick, and what it must refuse (test/e2e/chase.cjs).

It replaced a bound read off runs, which let a chase a quarter of a beat late pass (an independent
review of e3ac61bd), and then one that took the window's longest frame and a tempo error of 4% nothing
bounds: 60 ms early or late passed, 117 ms with one long frame, a deaf or late analysis was never a
failure, and removing a count check broke no case (a review of de803a88).
"""

import json
import os
import re
import shutil
import subprocess
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
CHASE = ROOT / "test/e2e/chase.cjs"

# Each part of the judge, and what taking it out leaves.
MUTANTS = {
    "a step count for each kick": ("once === kicks.length && late.length === 0", "late.length === 0"),
    "the lags": ("&& late.length === 0", ""),
    "at least four kicks": ("ok: kicks.length >= 4 && ", "ok: "),
    "a hitch left out": ("d > 2 * frame ?", "false ?"),
    "the median frame": ("const frame = median(lengths);", "const frame = Math.max(...lengths);"),
    "the jitter of the kicks found": ("+ frame + jitter", "+ frame"),
    "the pull of a late kick": ("jitter += PULL *", "jitter += 1 *"),
    "the tempo's error": ("bound: (wrongTempo / PULL) * beat + frame", "bound: frame"),
    "a deaf analysis fails": ("ok: !deaf && ", "ok: "),
    "a late analysis fails": ("delay <= LATE && ", ""),
    "a wrong tempo fails": (" && !vague,", ","),
    "a deaf run is not judged": ("if (deaf) return", "if (false) return"),
    "a vague run is not judged": ("if (vague) {", "if (false) {"),
    "hitches at most kicks": ("held.length < kicks.length / 2", "false"),
}


def cases(chase=CHASE):
    out = subprocess.run(["node", "test/chase_cases.cjs"], cwd=ROOT, capture_output=True, text=True,
                         check=True, timeout=60, env={**os.environ, "CHASE": str(chase)})
    return json.loads(out.stdout)


def wrong(got):
    """The cases whose verdict is not the one their name says."""
    def right(name, one):
        heard = one["analysis"]["ok"]
        return {"pass": one["judged"] and one.get("ok") and heard,
                "refuse": one["judged"] and not one.get("ok") and heard,
                "analysis": not heard,
                "deaf": not heard and not one["judged"],
                "unjudged": not one["judged"]}[name.split(":")[0]]
    return [f"{name}: {one}" for name, one in got.items() if not right(name, one)]


@unittest.skipUnless(shutil.which("node"), "node is not installed")
class AChaseStepsOnTheKick(unittest.TestCase):
    def test_every_case_gets_the_verdict_its_name_says(self):
        got = cases()
        self.assertEqual(wrong(got), [])
        for kind in ("pass", "refuse", "analysis", "deaf", "unjudged"):
            self.assertTrue(any(name.startswith(kind) for name in got), kind)

    def test_taking_out_any_part_of_the_judge_breaks_a_case(self):
        source = CHASE.read_text(encoding="utf-8")
        for name, (part, without) in MUTANTS.items():
            with self.subTest(name), tempfile.TemporaryDirectory() as folder:
                self.assertEqual(source.count(part), 1, part)
                mutant = Path(folder) / "chase.cjs"
                mutant.write_text(source.replace(part, without), encoding="utf-8")
                self.assertNotEqual(wrong(cases(mutant)), [], "no case notices")

    def test_a_refusal_says_what_each_late_step_bound_was_made_of(self):
        got = cases()
        said = got["refuse: one late step at 44"]["said"]
        self.assertRegex(said, r"1 of 17 past it: lag \d+ over \d+ \(frames \d+ before, \d+ after; "
                               r"its kick found -?\d+\)$")
        self.assertRegex(got["refuse: a kick missed, its step late"]["said"], r"its kick missed\)$")
        self.assertRegex(got["refuse: missed, and no step at 60"]["said"], r"past it$")
        self.assertNotIn(":", got["pass: on the kick at 60"]["said"].split("past it")[1])

    def test_the_pull_is_the_analysis_own(self):
        audio = (ROOT / "static/js/viz-audio.js").read_text(encoding="utf-8")
        pull = re.search(r"name === 'kick' \? ([\d.]+) : [\d.]+\) \* err", audio)
        if not pull:
            self.fail("viz-audio.js no longer holds the constant the bound uses")
        self.assertIn(f"const PULL = {pull.group(1)};", CHASE.read_text(encoding="utf-8"))


if __name__ == "__main__":
    unittest.main()
