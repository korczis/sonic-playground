"""The smoke test reads how long the flash governor holds each offered mode (rule
project.viz-flash-safe).

Pocket and starlane were withheld on 2026-12-02 (89f3a346, 5b265305) because the governor held
them under half their gain almost all the time (share 0.98 and 0.99): a mode the governor must
dim that long sits at the flash limit, and the look checks that failed on it (lit, moves with the
music) only showed it by accident. The decision of that day (agreed by sonic-playground-36 and
-44): a mode held below gain 0.5 for more than half the time at 60, 44 or 30 fps is withheld. The
measurement is the 'viz flashes' function governorShares in test/e2e/smoke.cjs; this test keeps it
from being deleted or loosened without a trace.

Blocking by default since 2026-12-03 (feature/readmit-governor-blocking), judged through judgeAtRate
at 29 fps or more over the window (a page capped at 30 draws a shade under 30). CI's software GPU
draws most modes slower, so there the gate reports them: the proof is a local run at the rates.

The share is computed by governorShare, beside governorShares. A blind meter's cut is left out of it,
and since 2026-12-15 so is the hold that cut leaves, the governor wary of a blind spell alone
(owner-answers-2026-12-15): no mode is withheld for the eye's blindness, only for its own design. A
window that is mostly that hold is unread, never a pass, and blindHoldShares proves the hold is left
out and that a picture reading at the limit after it is still counted.
"""

import re
import unittest
from pathlib import Path

SMOKE = Path(__file__).resolve().parent / "e2e" / "smoke.cjs"

# What the measurement must keep, each with why.
NEEDS = [
    (r"const GOVERNOR_SHARE_BLOCKING = process\.env\.SMOKE_GOVERNOR_BLOCKING !== '0';",
     "the one switch between reporting and judging, judging unless turned off"),
    (r"const GOVERNOR_MIN_FPS = 29;", "the floor a page capped at 30 fps still reaches"),
    (r"if \(part\('viz flashes'\)\) await governorShares\(\);", "the call, in the 'viz flashes' part"),
    (r"window\.SonicVisualizer\.modes\(\)", "the offered modes"),
    (r"\.safety \|\| \{\}\)\.withheld", "the withheld list read beside them"),
    (r"!withheld\.includes\(m\)", "no withheld mode measured"),
    (r"window\.SonicVisualizer\.map\(\)\.gain", "the governor's gain"),
    (r"performance\.now\(\) - t0", "a window measured by the clock, not in frames"),
    (r"x\.g < 0\.5\)", "the gain line, half"),
    (r"filter\(\(x\) => !x\.blind\)", "a blind meter's cut left out of the share"),
    (r"filter\(\(x\) => !x\.waryBlind\)", "the hold after a blind spell left out of the share"),
    (r"governorShare\(r\.gains\)", "the share of the window computed by governorShare"),
    (r"waryBlind: !!f\.waryBlind", "the governor's hold after a blind spell read with every gain"),
    (r"if \(unread \+ held > 0\.5\) \{", "a window that is mostly the hold after a blind spell is unread"),
    (r"ok: false,\n\s+said: `visualiser \(governor\): \$\{mode\} is read past a blind spell's hold",
     "never a pass when it is"),
    (r"if \(part\('viz flashes'\)\) await blindHoldShares\(\);",
     "the proof that the hold is left out and a picture at the limit after it still counted"),
    (r"unread > 0\.5", "a mode blind for most of the window is unread, never a pass"),
    (r"r\.fps >= GOVERNOR_MIN_FPS\) check\(false", "unread at a rule rate fails"),
    (r"low <= 0\.5", "the time line, at most half the window"),
    (r"fps over the window", "the rate the stage drew at over the window, in the verdict"),
    (r"await judgeAtRate\(page, \{ minFps: GOVERNOR_MIN_FPS, fps: r\.fps, ok: low <= 0\.5, said \}\)",
     "the blocking path, judged at the rule's rates on the window's own rate"),
    (r"SMOKE_GOVERNOR_STROBE\) await page\.addInitScript\(\(\) => \{ window\.__vizStrobe = true; \}\)",
     "the negative control: a strobing picture the gate must fail"),
    (r"console\.log\(`REPORT \$\{said\}`\)", "the report path"),
]


def body(text):
    """The text of the governorShares function, or '' when it is missing."""
    m = re.search(r"const governorShares = async \(\) => \{\n(.*?)\n  \};\n", text, re.S)
    return m.group(1) if m else ""


def share(text):
    """The text of the governorShare function (the share both the gate and its proof read)."""
    m = re.search(r"const governorShare = \(gains\) => \{\n(.*?)\n  \};\n", text, re.S)
    return m.group(1) if m else ""


def problems(text):
    """Each requirement the smoke test no longer meets, as 'why (pattern)'."""
    fn = body(text)
    out = [] if fn else ["the function governorShares is missing"]
    fn = fn + "\n" + share(text)
    for pattern, why in NEEDS:
        whole = "governorShares\\(\\)" in pattern or "blindHoldShares" in pattern
        where = text if whole or pattern.startswith("const GOVERNOR") else fn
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
        text = SMOKE.read_text(encoding="utf-8").replace("ok: low <= 0.5, said",
                                                         "ok: low <= 0.8, said")
        self.assertTrue(any("blocking path" in p for p in problems(text)))

    def test_it_refuses_a_gate_that_only_reports_by_default(self):
        text = SMOKE.read_text(encoding="utf-8").replace(
            "process.env.SMOKE_GOVERNOR_BLOCKING !== '0'", "process.env.SMOKE_GOVERNOR_BLOCKING === '1'")
        self.assertTrue(any("judging unless turned off" in p for p in problems(text)))

    def test_it_refuses_a_floor_a_page_capped_at_30_misses(self):
        text = SMOKE.read_text(encoding="utf-8").replace("GOVERNOR_MIN_FPS = 29", "GOVERNOR_MIN_FPS = 30")
        self.assertTrue(any("capped at 30" in p for p in problems(text)))

    def test_it_refuses_a_lost_negative_control(self):
        text = re.sub(r"if \(process\.env\.SMOKE_GOVERNOR_STROBE\).*\n", "",
                      SMOKE.read_text(encoding="utf-8"))
        self.assertTrue(any("negative control" in p for p in problems(text)))

    def test_it_refuses_counting_blind_reads_as_a_pass(self):
        text = SMOKE.read_text(encoding="utf-8").replace("if (unread > 0.5) {", "if (false) {")
        self.assertTrue(any("unread, never a pass" in p for p in problems(text)))

    def test_it_refuses_counting_the_hold_after_a_blind_spell(self):
        text = SMOKE.read_text(encoding="utf-8").replace(
            "seen.filter((x) => !x.waryBlind)", "seen.filter(() => true)")
        self.assertTrue(any("hold after a blind spell left out" in p for p in problems(text)))

    def test_it_refuses_a_pass_on_a_window_mostly_held(self):
        text = SMOKE.read_text(encoding="utf-8").replace("if (unread + held > 0.5) {", "if (false) {")
        self.assertTrue(any("mostly the hold" in p for p in problems(text)))

    def test_it_refuses_losing_the_proof_of_the_hold(self):
        text = SMOKE.read_text(encoding="utf-8").replace(
            "if (part('viz flashes')) await blindHoldShares();", "")
        self.assertTrue(any("still counted" in p for p in problems(text)))

    def test_it_refuses_a_missing_function(self):
        self.assertIn("the function governorShares is missing", problems("const x = 1;\n"))


if __name__ == "__main__":
    unittest.main()
