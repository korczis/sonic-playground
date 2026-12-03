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
import os
import shutil
import subprocess
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
HARNESS = ROOT / "test" / "viz_sim_clocks.cjs"
# The caps in units a second, and the slack a frame's rounding leaves at 30 fps.
CAPS = {"fills": 4.0, "sweep": 1.5, "relight": 1.25, "scan": 1.0}
SLACK = 1.02


def clocks(bpm, speed, fps, seconds=10, jumps=""):
    out = subprocess.run(["node", str(HARNESS), str(bpm), str(speed), str(fps), str(seconds), jumps],
                         cwd=ROOT, capture_output=True, text=True, check=True, timeout=60)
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

    def test_the_fills_return_to_the_beat_after_the_clock_jumps(self):
        # The beat clock jumps when a kick pulls its phase back (static/js/viz-audio.js onset()),
        # when four kicks off the beat set it to 0, and when a new tempo lock starts it from the
        # last kick. Each jump is followed by 3 s: a beat at 4 a second less the tempo's own rate
        # takes 0.5 s at 124 bpm and 0.9 s at 175. The old code dropped the moves back and clipped
        # the moves forward, and kept the difference for ever.
        jumps = {"a kick's pull back": -0.09, "the phase set to 0": -0.45, "a new lock": 0.3,
                 "a lock nearly a beat on": 0.9, "a lock nearly a beat back": -0.9}
        for bpm in (124, 175):
            for fps in (60, 44, 30):
                for name, size in jumps.items():
                    with self.subTest(bpm=bpm, fps=fps, jump=name):
                        got = clocks(bpm, 1, fps, 6, f"3:{size}")
                        self.assertAlmostEqual(got["off"][-1], 0, delta=0.01, msg=f"{name}: {got}")
                        self.assertGreaterEqual(got["slowest"], -1e-9, "the fills ran backwards")
                        self.assertLessEqual(got["fastest"], 4 * SLACK, "catching up broke the cap")

    def test_many_small_pulls_do_not_add_up(self):
        pulls = ",".join(f"{2 + k * 0.5}:{-0.05 if k % 3 else 0.02}" for k in range(16))
        for fps in (60, 30):
            got = clocks(124, 1, fps, 12, pulls)
            self.assertAlmostEqual(got["off"][-1], 0, delta=0.01, msg=str(got))

    def test_a_fast_run_holds_the_cap_and_leaves_no_backlog(self):
        # At speed 3 and 175 bpm the beats run 8.75 a second and the fills 4: each whole beat they
        # cannot keep is dropped, never stored to be run off later.
        got = clocks(175, 3, 60, 30, "10:0.9,20:-0.45")
        self.assertLessEqual(got["fastest"], 4 * SLACK)
        self.assertGreaterEqual(got["slowest"], -1e-9)

    def test_the_particles_run_no_faster_than_their_caps(self):
        # At speed 3 and 175 bpm the flow ran 4.4 units a second and the turn 0.6 rad/s.
        for fps in (60, 44, 30):
            out = subprocess.run(["node", str(HARNESS), "175", "3", str(fps)], cwd=ROOT, check=True,
                                 env={**os.environ, "VIZ_MODE": "particles"},
                                 capture_output=True, text=True, timeout=60)
            got = json.loads(out.stdout)
            for name, cap in {"flow": 1.0, "turn": 0.3, "tilt": 0.09}.items():
                with self.subTest(fps=fps, clock=name):
                    self.assertGreater(got[name], 0, "the harness read no motion")
                    self.assertLessEqual(got[name], cap * SLACK, str(got))


if __name__ == "__main__":
    unittest.main()
