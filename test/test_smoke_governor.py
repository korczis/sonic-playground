"""The smoke test reads how long the flash governor holds each offered mode (rule
project.viz-flash-safe).

Pocket and starlane were withheld on 2026-12-02 (89f3a346, 5b265305) because the governor held
them under half their gain almost all the time (share 0.98 and 0.99): a mode the governor must
dim that long sits at the flash limit, and the look checks that failed on it (lit, moves with the
music) only showed it by accident. The decision of that day (agreed by sonic-playground-36 and
-44): a mode held below gain 0.5 for more than half the time at 60, 44 or 30 fps is withheld. The
measurement is the 'viz flashes' function governorShares in test/e2e/smoke.cjs; this test keeps it
from being deleted or loosened without a trace.
"""

import re
import unittest
from pathlib import Path

SMOKE = Path(__file__).resolve().parent / "e2e" / "smoke.cjs"

# What the measurement must keep, each with why.
NEEDS = [
    (r"const GOVERNOR_SHARE_BLOCKING = ", "the one switch between reporting and judging"),
    (r"if \(part\('viz flashes'\)\) await governorShares\(\);", "the call, in the 'viz flashes' part"),
    (r"window\.SonicVisualizer\.modes\(\)", "the offered modes"),
    (r"\.safety \|\| \{\}\)\.withheld", "the withheld list read beside them"),
    (r"!withheld\.includes\(m\)", "no withheld mode measured"),
    (r"window\.SonicVisualizer\.map\(\)\.gain", "the governor's gain"),
    (r"performance\.now\(\) - t0", "a window measured by the clock, not in frames"),
    (r"x\.g < 0\.5\)", "the gain line, half"),
    (r"filter\(\(x\) => !x\.blind\)", "a blind meter's cut left out of the share"),
    (r"unread > 0\.5", "a mode blind for most of the window is unread, never a pass"),
    (r"r\.fps >= 30\) check\(false", "unread at a rule rate fails"),
    (r"low <= 0\.5", "the time line, at most half the window"),
    (r"fps over the window", "the rate the stage drew at over the window, in the verdict"),
    (r"check\(low <= 0\.5, said\)", "the blocking path"),
    (r"console\.log\(`REPORT \$\{said\}`\)", "the report path"),
]


def body(text):
    """The text of the governorShares function, or '' when it is missing."""
    m = re.search(r"const governorShares = async \(\) => \{\n(.*?)\n  \};\n", text, re.S)
    return m.group(1) if m else ""


def problems(text):
    """Each requirement the smoke test no longer meets, as 'why (pattern)'."""
    fn = body(text)
    out = [] if fn else ["the function governorShares is missing"]
    for pattern, why in NEEDS:
        where = text if "governorShares\\(\\)" in pattern or "BLOCKING" in pattern else fn
        if not re.search(pattern, where):
            out.append(f"{why} ({pattern})")
    return out


class GovernorShareMeasured(unittest.TestCase):
    def test_the_smoke_test_measures_the_governor_on_every_offered_mode(self):
        found = problems(SMOKE.read_text(encoding="utf-8"))
        self.assertEqual(found, [], "test/e2e/smoke.cjs lost its governor share measurement "
                         "(rule project.viz-flash-safe):\n" + "\n".join(found))

    def test_it_refuses_a_smoke_test_without_the_call(self):
        text = SMOKE.read_text(encoding="utf-8").replace(
            "if (part('viz flashes')) await governorShares();", "")
        self.assertTrue(any("the call" in p for p in problems(text)))

    def test_it_refuses_a_measurement_of_withheld_modes(self):
        text = SMOKE.read_text(encoding="utf-8").replace("!withheld.includes(m) && ", "")
        self.assertTrue(any("no withheld mode" in p for p in problems(text)))

    def test_it_refuses_a_looser_line(self):
        text = SMOKE.read_text(encoding="utf-8").replace("check(low <= 0.5, said)",
                                                         "check(low <= 0.8, said)")
        self.assertTrue(any("blocking path" in p for p in problems(text)))

    def test_it_refuses_counting_blind_reads_as_a_pass(self):
        text = SMOKE.read_text(encoding="utf-8").replace("if (unread > 0.5) {", "if (false) {")
        self.assertTrue(any("unread, never a pass" in p for p in problems(text)))

    def test_it_refuses_a_missing_function(self):
        self.assertIn("the function governorShares is missing", problems("const x = 1;\n"))


if __name__ == "__main__":
    unittest.main()
