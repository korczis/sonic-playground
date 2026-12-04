"""The kick detector at the frame rates CI draws at (static/js/viz-audio.js, test/viz_kicks.cjs).

The smoke test's reduced-motion check plays a kick on every beat at 175 bpm and asks for every
one. CI failed it at 52 fps (run 47087938637: 5 of 11 found, frames of 17 and 33 ms) while a Mac
found every kick at any capped rate, so no browser run could tell a cause from a slow runner. The
replay runs the detector's own code on a virtual clock, its spectrum computed from the kick
itself, at exact frame patterns and at a dozen offsets of the kicks against the frames.

Each onset's attack was counted twice in the threshold's statistics wherever a frame's rise
reached back over two frames (frames under 25 ms) and the two lasted longer than 33 ms: from 44
to 58 fps, with frames of 17 and 33 ms or evenly at 44-52. The threshold then rose past the
24 dB a rise is capped at, and no kick could pass it: 8 of 264 lost at a 52 fps cap, 16 at 44,
82 at an even 44, none at 60 or 30. The attack now counts once.
"""

import json
import subprocess
import unittest
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

REPLAY = Path(__file__).resolve().parent / "viz_kicks.cjs"
# The rates CI's pages run at, capped as SMOKE_FPS caps a 60 Hz display and drawn evenly, and the
# rates the detector already held (60, 30).
PATTERNS = ["even:60", "cap:58", "cap:55", "cap:52", "cap:48", "cap:44",
            "even:52", "even:48", "even:44", "even:30"]
# Offsets (ms) of the kicks against the frames: a kick lost only when its attack falls just so.
PHASES = [0, 6, 12, 18, 24, 30]


def replay(pattern: str, phase: int) -> dict:
    run = subprocess.run(
        ["node", str(REPLAY), pattern, "175", "12", "", str(phase)],
        capture_output=True, text=True, check=True, timeout=120,
    )
    return json.loads(run.stdout)


class KickDetector(unittest.TestCase):
    results: dict[tuple[str, int], dict] = {}

    @classmethod
    def setUpClass(cls):
        runs = [(p, ph) for p in PATTERNS for ph in PHASES]
        with ThreadPoolExecutor(max_workers=6) as pool:
            cls.results = dict(zip(runs, pool.map(lambda r: replay(*r), runs)))

    def test_every_kick_is_heard_at_every_rate(self):
        for (pattern, phase), r in self.results.items():
            with self.subTest(pattern=pattern, phase=phase):
                self.assertGreaterEqual(r["played"], 20, r)
                self.assertEqual(r["found"], r["played"], r)

    def test_nothing_but_the_kicks_is_heard(self):
        for (pattern, phase), r in self.results.items():
            with self.subTest(pattern=pattern, phase=phase):
                self.assertEqual(r["extra"], 0, r)

    def test_the_patterns_are_the_rates_named(self):
        # A capped pattern mixes frames of 1/60 s and 1/30 s, as CI's 52 fps did (its longest
        # frame 33 ms); an even one has frames of one length.
        for (pattern, phase), r in self.results.items():
            kind, fps = pattern.split(":")
            with self.subTest(pattern=pattern, phase=phase):
                self.assertAlmostEqual(r["fps"], int(fps), delta=1)
                if kind == "cap" and int(fps) < 60:
                    self.assertAlmostEqual(r["longest"], 33.3, delta=0.2)
                else:
                    self.assertAlmostEqual(r["longest"], 1000 / int(fps), delta=0.2)


if __name__ == "__main__":
    unittest.main()
