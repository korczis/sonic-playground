"""What a visualiser check in test/e2e/smoke.cjs judges, and at which rate (session cfef4139).

Two classes of check failed CI on 2026-12-01 while every local run passed:

- A rate read after the window it judges. The riff's 4/3 lock, its let-go and the techno 124 bpm
  check passed `judgeAtRate` on a `rafFps` read once after their window: the page drew at 60 then,
  while the analysis inside the window had run below 50 and read 78 or 83, the beat's 2/3 (fixed in
  9021340f, a4f4ac9b and 9fa649ed by counting animation frames over the window itself). A check
  judged at a rate measures that rate over its own sampling window (rule project.viz-checks-by-time).
- A withheld mode judged. data/visualizer.json safety.withheld changes which modes reach readers,
  but loops that read the whole registry kept judging tidal, ripple, hyperloop and flux, and CI
  failed four times, once per loop (field flashes, the GL loop, the p5 loop, prism's light). The
  offered set is `SonicVisualizer.modes()`; a read of the whole registry sits beside the withheld
  list, or is named here with the reason it judges nothing (rule project.viz-flash-safe).
"""

import re
import unittest
from pathlib import Path

SMOKE = Path(__file__).resolve().parent / "e2e" / "smoke.cjs"
FRESH = re.compile(r"\b(?:rafFps|vizFps)\(")
# How far before a judgeAtRate call the binding of its rate is looked for.
REACH = 40

# judgeAtRate calls on main (b1cf1ca0, 2026-12-02: 21; 20 once the reduced-motion kicks counted
# their own window's frames) whose rate is read after their window: the rate
# argument left out (the helper then reads vizFps at the verdict), a rafFps/vizFps call inside it,
# or a name bound to one. A ratchet: a new check measures its rate over its window, and a fix that
# pays one lowers this number in the same change.
POST_WINDOW_DEBT = 20

# Reads of the whole mode registry with no withheld list beside them, each with why it judges no
# withheld mode. Keyed by the line's text, so a moved line keeps its exemption and a changed one
# is judged again.
WHOLE_REGISTRY_EXEMPT = {
    "await page.waitForFunction((ids) => window.SonicVizGL && ids.every((m) => "
    "window.SonicVizGL.modes().includes(m)), FAMILY, { timeout: 15000 }).catch(() => {});":
        "waits for the stage family's WebGL modes to load; judges no mode by it",
    "const conf = await page.evaluate(() => "
    "JSON.parse(document.getElementById('viz-conf').textContent).modes);":
        "looks up each stage mode's p5 fallback when its script is refused; judges the fallback",
    "check(await packPage.evaluate(() => window.__vizPackLoaded === 1 && "
    "window.SonicVizGL.modes().includes('coverage-fixture')),":
        "asks whether the smoke's own fixture pack registered its one mode; judges no real mode",
    "&& window.SonicVizGL.modes().includes(m), mode, { timeout: 15000 }).catch(() => {});":
        "club-sim waits for one sim mode's WebGL engine to load; a withheld "
        "mode's readings are reported, never judged",
    "fallback: stage.hasAttribute('data-visualizer-fallback'), defined: "
    "window.SonicVizGL.modes().includes(m), h: c.height };":
        "club-sim asks whether the one sim mode it draws is defined; a withheld "
        "mode's readings are reported, never judged",
    "&& !!window.SonicVizGL && window.SonicVizGL.modes().includes(f), FLOAT[0], "
    "{ timeout: 15000 }).catch(() => {});":
        "club-sim waits for the first float-needing sim mode's engine; a withheld "
        "mode's readings are reported, never judged",
}
WHOLE = re.compile(
    r"SonicVizGL\.modes\(\)|getElementById\('viz-conf'\)\.textContent\)\.modes|\bconf\.modes\b")
WITHHELD = re.compile(r"withheld|\bheld\b")
NEAR = 15


def calls(text):
    """Each judgeAtRate call after the helper's definition: (line, argument text)."""
    out = []
    for m in re.finditer(r"\bjudgeAtRate\(", text):
        if text[max(0, m.start() - 15):m.start()].endswith("function "):
            continue
        i = m.end() - 1
        depth = 0
        end = len(text) - 1
        for j in range(i, len(text)):
            if text[j] == "(":
                depth += 1
            elif text[j] == ")":
                depth -= 1
                if depth == 0:
                    end = j
                    break
        out.append((text.count("\n", 0, m.start()) + 1, text[i:end + 1]))
    return out


def rate_of(arg):
    """The expression passed as `fps`, or None when it is left out."""
    m = re.search(r"\bfps\s*:\s*", arg)
    if not m:
        return None
    depth = 0
    for j in range(m.end(), len(arg)):
        c = arg[j]
        if c in "([{":
            depth += 1
        elif c in ")]}":
            if depth == 0:
                return arg[m.end():j].strip()
            depth -= 1
        elif c == "," and depth == 0:
            return arg[m.end():j].strip()
    return arg[m.end():].strip()


def post_window(text):
    """Every judgeAtRate call whose rate is read after the window it judges, as 'line: why'."""
    lines = text.split("\n")
    out = []
    for line, arg in calls(text):
        rate = rate_of(arg)
        if rate is None:
            out.append(f"{line}: no rate given, so vizFps is read at the verdict")
            continue
        if FRESH.search(rate):
            out.append(f"{line}: the rate is read at the verdict ({rate})")
            continue
        name = re.match(r"[A-Za-z_$][\w$]*", rate)
        if not name:
            continue
        bind = re.compile(rf"(?:(?:const|let|var)\s+(?:\{{[^}}]*\b)?{re.escape(name.group(0))}\b"
                          rf"|(?<![\w$.]){re.escape(name.group(0))}\s*=(?!=))")
        for k in range(line - 1, max(-1, line - 1 - REACH), -1):
            if bind.search(lines[k]):
                if FRESH.search(lines[k]):
                    out.append(f"{line}: {rate} is bound to a read after the window (line {k + 1})")
                break
    return out


def unfiltered(text):
    """Each read of the whole mode registry with no withheld list near it and no exemption."""
    lines = text.split("\n")
    out = []
    for i, line in enumerate(lines):
        if line.lstrip().startswith("//") or not WHOLE.search(line):
            continue
        if line.strip() in WHOLE_REGISTRY_EXEMPT:
            continue
        near = "\n".join(lines[max(0, i - NEAR):i + NEAR + 1])
        if not WITHHELD.search(near):
            out.append(f"{i + 1}: {line.strip()}")
    return out



def judged_while_dimmed(text):
    """Lines of club-sim's part (test/e2e/smoke.cjs) where how lit a picture is is judged without the
    governor's gain read with it. A dimmed picture reads dark: at 4 fps the governor held inferno,
    vectorballs and mapping at gain 0.35 as their light was judged (2026-12-04), and the rule
    (project.viz-flash-safe) reports such a look reading, never judges it, under 0.9."""
    start = text.index("if (part('viz club-sim'))")
    end = text.index("if (part(", start + 1)
    lines = text[start:end].split("\n")
    found = []
    for n, line in enumerate(lines):
        if not re.search(r"\b(check|see)\(.*\blit\s*>", line):
            continue
        before = "\n".join(lines[max(0, n - 12):n])
        if not (re.search(r"dimmed\(litGain\)", before) and re.search(r"if \(litWhy\)", before)):
            found.append(f"{n + 1}: {line.strip()}")
    gained = "\n".join(lines)
    if found == [] and not re.search(r"litGain = Math\.min\(gainBefore, await page\.evaluate\(gainNow\)\)", gained):
        found.append("the gain is not read on both sides of the light's reading")
    return found


class RatesOverTheirWindow(unittest.TestCase):
    def test_no_new_check_reads_its_rate_after_its_window(self):
        found = post_window(SMOKE.read_text(encoding="utf-8"))
        self.assertLessEqual(
            len(found), POST_WINDOW_DEBT,
            f"{len(found)} judgeAtRate calls read their rate after their window, the debt is "
            f"{POST_WINDOW_DEBT}: measure the rate over the check's own window (count "
            "requestAnimationFrame or the stage's frames from its start to its end) and pass it as "
            "`fps`:\n" + "\n".join(found))
        if len(found) < POST_WINDOW_DEBT:
            print(f"\nnote: {len(found)} post-window rate reads, below the debt of "
                  f"{POST_WINDOW_DEBT}: lower POST_WINDOW_DEBT to {len(found)}")

    def test_the_scan_refuses_a_rate_read_after_the_window(self):
        bad = "\n".join([
            "async function judgeAtRate(page, { minFps = 30, fps, ok, said }) {",
            "}",
            "  await judgeAtRate(page, { ok, said });",
            "  await judgeAtRate(page, { minFps: EVERY_HIT_FPS, fps: await rafFps(page), ok, said });",
            "  const fps = { picture: await vizFps(page), page: await rafFps(page) };",
            "  await judgeAtRate(page, { minFps: EVERY_HIT_FPS, fps: fps.page, ok, said });",
            "  slowest = Math.min(slowest, await vizFps(page));",
            "  await judgeAtRate(page, { fps: slowest, ok, said });",
        ])
        self.assertEqual([int(s.split(":")[0]) for s in post_window(bad)], [3, 4, 6, 8])

    def test_the_scan_allows_a_rate_measured_over_the_window(self):
        good = "\n".join([
            "  const rate = await page.evaluate(() => new Promise((done) => {",
            "    let n = 0; const t0 = performance.now();",
            "  }));",
            "  await judgeAtRate(page, { minFps: EVERY_HIT_FPS, fps: rate, ok, said });",
            "  await judgeAtRate(page, { fps: fpsOf(halves[h]), ok, said });",
            "  await judgeAtRate(page, { minFps: 15, fps: music.rate, ok: f(a, b), said });",
        ])
        self.assertEqual(post_window(good), [])


class WithheldModesAreNotJudged(unittest.TestCase):
    def test_every_whole_registry_read_sits_beside_the_withheld_list(self):
        found = unfiltered(SMOKE.read_text(encoding="utf-8"))
        self.assertEqual(
            found, [],
            "a read of the whole mode registry with no withheld list beside it: judge the offered "
            "set (SonicVisualizer.modes()), filter by data/visualizer.json safety.withheld, or name "
            "the line in WHOLE_REGISTRY_EXEMPT with why it judges no withheld mode:\n"
            + "\n".join(found))

    def test_club_sim_reports_a_dimmed_picture_light(self):
        self.assertEqual(judged_while_dimmed(SMOKE.read_text(encoding="utf-8")), [])

    def test_the_light_scan_refuses_a_light_judged_without_the_gain(self):
        bad = "\n".join(["  if (part('viz club-sim')) {",
                         "      const lit = await page.evaluate(litShare, sel);",
                         "      see(mode, drawn.defined && lit > 0.02, said);",
                         "  if (part('next')) {"])
        self.assertEqual(len(judged_while_dimmed(bad)), 1)

    def test_every_exemption_still_exists(self):
        text = SMOKE.read_text(encoding="utf-8")
        stale = [k for k in WHOLE_REGISTRY_EXEMPT if k not in {l.strip() for l in text.split("\n")}]
        self.assertEqual(stale, [], "an exemption whose line is gone: remove it")

    def test_the_scan_refuses_a_loop_over_the_whole_registry(self):
        bad = "\n".join(["  const modes = await page.evaluate(() => window.SonicVizGL.modes());",
                         "  for (const mode of modes) check(await looks(page, mode), said);"])
        self.assertEqual([int(s.split(":")[0]) for s in unfiltered(bad)], [1])

    def test_the_scan_allows_the_offered_set_and_a_filtered_registry(self):
        good = "\n".join([
            "  for (const mode of await page.evaluate(() => window.SonicVisualizer.modes())) {}",
            "  const { modes, withheld } = await page.evaluate(() => ({ modes: window.SonicVizGL.modes(),",
            "    withheld: Object.keys(conf.safety.withheld) }));",
        ])
        self.assertEqual(unfiltered(good), [])


if __name__ == "__main__":
    unittest.main()
