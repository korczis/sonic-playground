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


def clocks(bpm, speed, fps, seconds=10, jumps="", **env):
    out = subprocess.run(["node", str(HARNESS), str(bpm), str(speed), str(fps), str(seconds), jumps],
                         cwd=ROOT, capture_output=True, text=True, check=True, timeout=60,
                         env={**os.environ, **env})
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

    def test_a_number_that_is_missing_holds_the_patterns_only_while_it_is_missing(self):
        # viz-gl.js adds the analysis's phase to the beats as it comes; viz-map.js guards it. One
        # NaN taken in held every pattern still for good (a review of de803a88); the code before it
        # recovered.
        for bad in ("phase", "level"):
            for fps in (60, 44, 30):
                for spell in ("2:2.02", "2:3.1", "0:0.4"):
                    with self.subTest(bad=bad, fps=fps, spell=spell):
                        got = clocks(124, 1, fps, 8, NAN=f"{spell}:{bad}")
                        self.assertTrue(got["finite"], got)
                        self.assertAlmostEqual(got["off"][-1], 0, delta=0.01, msg=str(got))
                        self.assertGreater(min(got["ends"]), 2, "a pattern stood still")
                        self.assertLessEqual(got["fastest"], 4 * SLACK)

    def test_uneven_and_long_frames_keep_the_beat(self):
        frames = {"uneven": "16,17,33,16,50", "a hitch": "16," * 120 + "250", "slow": "200,250,300",
                  "a stall past the cap": "16," * 200 + "900"}
        for name, lengths in frames.items():
            with self.subTest(name):
                got = clocks(124, 1, 60, 12, "5:-0.45", FRAMES=lengths)
                self.assertGreaterEqual(got["slowest"], -1e-9)
                self.assertLessEqual(got["fastest"], 4 * SLACK, str(got))
                if name != "a stall past the cap":
                    self.assertAlmostEqual(got["off"][-1], 0, delta=0.02, msg=str(got))

    def test_jumps_of_every_size_in_one_run(self):
        sizes = [-0.9, 0.05, 0.49, -0.45, 0.9, -0.09, 1.4, -1.4, 2.3, -3.6, 0.5, -0.5]
        jumps = ",".join(f"{2 + 3 * k}:{v}" for k, v in enumerate(sizes))
        for fps in (60, 44, 30):
            with self.subTest(fps=fps):
                got = clocks(124, 1, fps, 2 + 3 * len(sizes) + 1, jumps)
                # Each is back on the beat before the next: read just before it, and at the end.
                for k, off in enumerate(got["off"]):
                    self.assertAlmostEqual(off, 0, delta=0.01, msg=f"after jump {k}: {got}")

    def test_the_fills_recover_at_other_speeds(self):
        # At speed s a fill steps s times a beat; the first frame sets where in the beat it starts.
        for speed in (0.25, 0.5, 1.5):
            for size in (-0.4, 0.4, 0.8):
                for fps in (60, 30):
                    with self.subTest(speed=speed, jump=size, fps=fps):
                        got = clocks(124, speed, fps, 10, f"3:{size}")
                        self.assertAlmostEqual(got["off"][-1], got["off"][0], delta=0.02, msg=str(got))



def throws(bpm, fps, seconds=20):
    out = subprocess.run(["node", str(HARNESS), str(bpm), "1", str(fps), str(seconds)], cwd=ROOT,
                         capture_output=True, text=True, check=True, timeout=60,
                         env={**os.environ, "VIZ_MODE": "fluid"})
    return json.loads(out.stdout)["throws"]


@unittest.skipUnless(shutil.which("node"), "node is not installed")
class FluidThrowsOnTheBeatAtAnyFrameRate(unittest.TestCase):
    def test_a_frame_longer_than_half_a_beat_still_finds_the_beat(self):
        # With no kick heard, fluid throws dye on the beat, one throw in two beats at most. It
        # found a beat by the phase dropping more than half of one, which a frame of over half a
        # beat never does: at 4 fps and 124 bpm it threw nothing (club-sim read fluid 1-2% lit there,
        # 2026-12-04).
        # At most: the mode's own guard, one throw in 1.6 beats, at every frame rate.
        for bpm in (75, 124, 175):
            fluent, most = throws(bpm, 60), 20 * bpm / 60 / 1.6 + 1
            for fps in (60, 10, 5, 4, 3, 2):
                with self.subTest(bpm=bpm, fps=fps):
                    got = throws(bpm, fps)
                    self.assertLessEqual(got, most, "more than one throw in 1.6 beats")
                    self.assertGreaterEqual(got, fluent * 0.6, f"{got} throws, {fluent} at 60 fps")


if __name__ == "__main__":
    unittest.main()
