"""The visualiser checks bound to the frame rate go through one helper (test/e2e/smoke.cjs).

CI draws the visualiser with a software GPU at 4-59 fps a mode, a Mac at 60: checks that judged a
picture's look or the analysis's onsets at any frame rate, or counted in frames, failed CI's runs
at the lower rates while the local verify passed (Pages runs 45510132696, 45530126652,
45641413542). `judgeAtRate` judges a check where the picture drew at least its minimum frame rate
and otherwise reports a note; every comparison of a measured frame rate (vizFps, rafFps, fpsOf)
lies inside it, so no check can gate itself in its own way (rule project.viz-checks-by-time).
"""

import re
import unittest
from pathlib import Path

SMOKE = Path(__file__).resolve().parent / "e2e" / "smoke.cjs"
RATES = r"(?:vizFps|rafFps|fpsOf)"
COMPARE = r"(?:<=?|>=?)"
# A measured rate compared where it is measured: `await vizFps(page) >= 30`, `30 <= fpsOf(h)`.
DIRECT = re.compile(rf"\b{RATES}\([^()]*\)\s*{COMPARE}|{COMPARE}\s*(?:await\s+)?{RATES}\(")
# A measured rate bound to a name or a key: `const fps = await vizFps(page)`, `fps: await vizFps(`.
BOUND = re.compile(rf"(?:(?:const|let|var)\s+(\w+)\s*=|(\w+)\s*:)\s*(?:await\s+)?{RATES}\(")
# How far after its binding a name is followed (a block's length).
REACH = 40


def helper_span(lines):
    """The lines of judgeAtRate's definition, from its signature to its closing brace."""
    start = next((i for i, line in enumerate(lines) if line.startswith("async function judgeAtRate(")), None)
    if start is None:
        return None
    end = next(i for i in range(start, len(lines)) if lines[i].startswith("}"))
    return range(start, end + 1)


def refusals(text):
    """Every comparison of a measured frame rate outside judgeAtRate, as 'line: code'."""
    lines = text.split("\n")
    span = helper_span(lines) or range(0)
    out = []
    for i, line in enumerate(lines):
        if i in span or line.lstrip().startswith("//"):
            continue
        if DIRECT.search(line):
            out.append(f"{i + 1}: {line.strip()}")
            continue
        for m in BOUND.finditer(line):
            name = m.group(1) or m.group(2)
            use = re.compile(rf"(?<![\w$])\.?{name}\s*{COMPARE}\s*[\d.]|[\d.]\s*{COMPARE}\s*\.?{name}\b")
            for j in range(i, min(len(lines), i + REACH)):
                if j not in span and use.search(lines[j]) and not lines[j].lstrip().startswith("//"):
                    out.append(f"{j + 1}: {lines[j].strip()}")
    return sorted(set(out), key=lambda s: int(s.split(":")[0]))


class FrameRateChecks(unittest.TestCase):
    def test_the_helper_exists_and_says_counts_are_in_time(self):
        lines = SMOKE.read_text(encoding="utf-8").split("\n")
        span = helper_span(lines)
        if span is None:
            self.fail("smoke.cjs has no `async function judgeAtRate(`")
        before = "\n".join(lines[max(0, span.start - 12):span.start])
        self.assertIn("in time (ms or s), never in frames", before)

    def test_no_frame_rate_is_compared_outside_the_helper(self):
        found = refusals(SMOKE.read_text(encoding="utf-8"))
        self.assertEqual(found, [], "a frame-rate gate outside judgeAtRate:\n" + "\n".join(found))

    def test_the_scan_refuses_what_it_should(self):
        bad = "\n".join([
            "  if (await vizFps(page) >= 30) check(ok, said);",
            "  const fluent = fpsOf(h) < 30;",
            "  const fps = await vizFps(page);",
            "  if (fps >= 55) check(ok, said);",
            "  rows.push({ fps: await rafFps(page) });",
            "  const fast = rows.filter((r) => r.fps >= 30);",
        ])
        self.assertEqual([int(s.split(":")[0]) for s in refusals(bad)], [1, 2, 4, 6])

    def test_the_scan_allows_the_helper_and_plain_numbers(self):
        good = "\n".join([
            "async function judgeAtRate(page, { minFps = 30, fps, ok, said }) {",
            "  const rate = fps === undefined ? await vizFps(page) : fps;",
            "  if (rate >= minFps) check(ok, said);",
            "}",
            "  await judgeAtRate(page, { fps: Math.min(...rows.map((r) => r.fps)), ok, said });",
            "  const fps = (frames - f0) / 2;",
            "  check(fps < 36, 'the background draws at its own rate');",
        ])
        self.assertEqual(refusals(good), [])


if __name__ == "__main__":
    unittest.main()
