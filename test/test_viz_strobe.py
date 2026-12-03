"""A 5 Hz strobe's onset is cut by its third flash at the rates CI and the rule measure at
(static/js/viz-map.js, test/viz_strobe.cjs; rule project.viz-flash-safe).

The smoke test's onset check (part 'viz flashes') read 3.5 flashes in the strobe's first second in
2 of 3 runs at a capped 30 fps (main 1b6cf010, 2026-12-03). The meter reads a frame two to four
frames after it was drawn: eye() reads frames in pairs, a pair's read reaches the meter a frame
or more after its readback, and the gain set from it is drawn on the next frame. The governor cut
the gain when the transitions it had read reached six; at 30 fps those 100-133 ms are a 5 Hz
strobe's half period, so a seventh transition (the next rise at full gain, then the cut's own
fall, an eighth) got through. Replayed on main 98357023 (40 phases each), 4 flashes a second in:

    reads late by    60 fps    44 fps    30 fps    24 fps
    1 frame          0         11        19        30
    2 frames         0         25        40        40

and at 60 the cut came only 2-50 ms before the seventh transition.

The governor now cuts when the transitions read, and those each window's own pace puts after
them, reach six by the read of the frame after the one it draws (meter() ahead()): it cuts with
four or five read, never six, and at most 3 flashes reach the screen in every phase above. Its
margin, the time from the cut to the strobe's edge that would have drawn the seventh transition,
is 100-280 ms (at least a whole transition) at 24, 30, 44 and 60 fps with reads one or two frames
late. Below 20 fps the pairs' latency is three or more of the strobe's transitions and the onset
can still pass three (an even 15 fps with reads two frames late: 8 of 40 phases, at most 4
flashes, against 40 of 40 and at most 5 before); the browser's check is judged from 30 fps.

Only a 5 Hz strobe is judged here. Replayed from 4 to 15 Hz, this governor still passes three at
24 fps from 8 Hz, 30 from 10 and 44 from 13, and it dims 83-85 of 100 made-up pictures that never
reach the limit (main 0-1): not for main as it is (2026-12-04). A replay over ordinary pictures is
still owed here.
"""

import json
import subprocess
import unittest
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

REPLAY = Path(__file__).resolve().parent / "viz_strobe.cjs"
# The rates the rule measures at (60, 44, 30) as SMOKE_FPS caps a 60 Hz display, and 24.
PATTERNS = ["cap:60", "cap:44", "cap:30", "cap:24"]
# Frames from a pair's readback to its read: a GPU that signals its fence by the next frame, and
# one a frame behind.
FENCES = [1, 2]
# The least time (ms) from the cut to the strobe's edge that would have drawn a seventh
# transition: a strobe's half period at 5 Hz is 100 ms, and the replay reads at least 100 at
# every pattern and fence above (2026-12-03); main's governor read 2-50 at 60 fps and none at all
# (a seventh got through) in most phases below.
MARGIN_MS = 90


def replay(pattern: str, fence: int) -> dict:
    run = subprocess.run(
        ["node", str(REPLAY), pattern, "5", str(fence)],
        capture_output=True, text=True, check=True, timeout=300,
    )
    return json.loads(run.stdout)


class StrobeOnset(unittest.TestCase):
    results: dict[tuple[str, int], dict] = {}

    @classmethod
    def setUpClass(cls):
        keys = [(p, f) for p in PATTERNS for f in FENCES]
        with ThreadPoolExecutor(max_workers=4) as pool:
            for key, out in zip(keys, pool.map(lambda k: replay(*k), keys)):
                cls.results[key] = out

    def test_onset_cut_by_the_third_flash(self):
        over = [
            f"{p} (reads {f} frame(s) late), phase {r['phase']} ms: {r['flashes']} flashes, "
            f"transitions at {r['transitions']} ms"
            for (p, f), out in self.results.items() for r in out["runs"] if r["flashes"] > 3
        ]
        self.assertEqual(over, [], "a strobe's onset passed three flashes a second:\n" + "\n".join(over))

    def test_cut_comes_a_transition_early(self):
        short = [
            f"{p} (reads {f} frame(s) late), phase {r['phase']} ms: margin {r['margin']} ms"
            for (p, f), out in self.results.items() for r in out["runs"]
            if r["margin"] is None or r["margin"] < MARGIN_MS
        ]
        self.assertEqual(short, [], f"the cut came less than {MARGIN_MS} ms before a seventh "
                         "transition (or never):\n" + "\n".join(short))

    def test_replay_sees_the_strobe(self):
        # The negative side: before its cut, the strobe is drawn and read (at least four
        # transitions, two flashes: the pace is taken from four on, and at a 44 fps cap the
        # frames' uneven spacing makes a pace that cuts after the fourth in 3 of 40 phases), so
        # a replay that drew nothing cannot pass.
        thin = [
            f"{p} (reads {f} frame(s) late), phase {r['phase']} ms: {len(r['transitions'])} transitions"
            for (p, f), out in self.results.items() for r in out["runs"] if len(r["transitions"]) < 4
        ]
        self.assertEqual(thin, [], "the replay drew no strobe:\n" + "\n".join(thin))


if __name__ == "__main__":
    unittest.main()
