"""The mapping mode's pattern clocks are capped in real time at every speed (static/js/viz-sim.js).

An independent review (2026-12-02) found mapping's grid relighting 4.4 times a second and its
bars passing a point as often at speed 3 and 175 bpm, its fills stepping 8.75 beats a second:
light changes that grew with speed x tempo, past the flash limit's reach. Each pattern now has a
clock that follows the beats up to a cap in time (rule project.viz-flash-safe): fills at most 4
beats a second, bars past a point 1.5 times, the grid relit 1.25 times, the scan across a face
once a second. test/viz_sim_clocks.cjs drives the mode's frame() under node with stand-ins for
three.js and reports how fast each clock ran; this suite judges it, so a reverted cap fails here
without a browser (the revert proof the rule asks of a safety cap).
"""

import json
import shutil
import subprocess
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
HARNESS = ROOT / "test" / "viz_sim_clocks.cjs"
# The caps in units a second, and the slack a frame's rounding leaves at 30 fps.
CAPS = {"fills": 4.0, "sweep": 1.5, "relight": 1.25, "scan": 1.0}
SLACK = 1.02


def clocks(bpm, speed, fps):
    out = subprocess.run(["node", str(HARNESS), str(bpm), str(speed), str(fps)], cwd=ROOT,
                         capture_output=True, text=True, check=True, timeout=60)
    return json.loads(out.stdout)


@unittest.skipUnless(shutil.which("node"), "node is not installed")
class MappingClocksAreCappedInTime(unittest.TestCase):
    def test_every_clock_stays_under_its_cap_at_the_top_speed_and_tempo(self):
        for fps in (60, 44, 30):
            got = clocks(175, 3, fps)
            for name, cap in CAPS.items():
                with self.subTest(fps=fps, clock=name):
                    self.assertLessEqual(
                        got[name], cap * SLACK,
                        f"mapping's {name} ran {got[name]:.2f} a second at speed 3, 175 bpm and "
                        f"{fps} fps, over its cap of {cap} (beats given {got['beatsGiven']:.2f})")

    def test_the_clocks_still_follow_the_beat_under_their_caps(self):
        # At speed 1 and 124 bpm (2.07 beats a second) no cap binds: the fills step on the beat.
        got = clocks(124, 1, 60)
        self.assertAlmostEqual(got["fills"], got["beatsGiven"], delta=0.05)
        self.assertAlmostEqual(got["relight"], got["beatsGiven"] / 2, delta=0.05)


if __name__ == "__main__":
    unittest.main()
