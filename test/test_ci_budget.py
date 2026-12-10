"""The smoke test's watchdog fits inside every CI job that runs it (rule project.ci-time-budget).

The smoke watchdog (test/e2e/smoke.cjs WATCHDOG) ends a stuck run with the last check that passed
and the pages in flight, so the cause is in the log. A job's deadline that comes first cancels the
job with no such line. On 2026-12-01 shard 1's smoke hit the 2100 s watchdog twice after new parts
landed (run 46707842216; 2084 of 2100 s in the last passing run). Raising the watchdog was
rejected: about 12 minutes of gates run before the smoke test in the same job, and 35 + 12 is
already 47 of its 55 minutes. The fix moved work that records no coverage (shard 1's share of the
sweep, wcag, social meta) to the sweep shards (98533df8). This test makes that arithmetic a gate:
for each job that runs the smoke test, the minutes before it plus the watchdog stay inside the
job's timeout-minutes.
"""

import json
import re
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SMOKE = ROOT / "test" / "e2e" / "smoke.cjs"
WORKFLOWS = ROOT / ".github" / "workflows"

# Minutes a job spends before its smoke test starts, measured on CI: the site job runs the
# catalogue, unit, case, asset, build and built-site gates of scripts/verify.sh first (17.4, 12.7,
# 16.6 and 20.8 in runs 47355829511, 47389326329, 47416616612 and 47688088890, 2026-12-04 to 06;
# the last was cancelled by its deadline while this said 12); a sweep shard checks out, sets up, installs chromium and downloads the artefact
# (about 3); production's verify waits up to 10 for revision.txt, then sets up (about 13).
BEFORE_SMOKE = {
    ("ci.yml", "site"): 21,
    ("ci.yml", "sweep"): 3,
    ("pages.yml", "verify"): 13,
}


# The Pages deploy (I0013): the 650 MB site synced in 6.5 minutes on 2026-12-10 at 02:56 (run
# 48445929629) and was still syncing after 9.7 at 13:43 (run 48513299115), when deploy-pages'
# 10-minute timeout cancelled it and the retry queued behind the cancelled sync. The first attempt
# waits at least twice the slowest sync measured; the job holds every attempt plus the artefact
# steps around them (download, two uploads: about 5 minutes).
SLOWEST_SYNC_MINUTES = 9.7
DEPLOY_STEPS_MINUTES = 5


def deploy_budget(block):
    """(timeout-minutes, [each deploy-pages attempt's timeout in minutes]) of a deploy job."""
    t = re.search(r"(?m)^    timeout-minutes:\s*(\d+)", block)
    attempts = [int(ms) / 60000 for ms in re.findall(
        r"uses: actions/deploy-pages@[^\n]*\n(?:\s+[^\n]*\n)*?\s+timeout:\s*(\d+)", block)]
    return (int(t.group(1)) if t else None), attempts


def deploy_problems(block):
    """What keeps a deploy job from waiting out a slow sync inside its own deadline."""
    timeout, attempts = deploy_budget(block)
    out = []
    if not attempts:
        return ["no actions/deploy-pages step with a timeout"]
    if attempts[0] < 2 * SLOWEST_SYNC_MINUTES:
        out.append(f"the first attempt waits {attempts[0]:g} min, under twice the slowest sync "
                   f"({2 * SLOWEST_SYNC_MINUTES:g})")
    need = sum(attempts) + DEPLOY_STEPS_MINUTES
    if timeout is None or need > timeout:
        out.append(f"attempts {' + '.join(f'{a:g}' for a in attempts)} + {DEPLOY_STEPS_MINUTES} "
                   f"min of artefact steps = {need:g} > timeout-minutes {timeout}")
    return out


def watchdog_default_minutes(text):
    m = re.search(r"const WATCHDOG = Number\(process\.env\.SMOKE_TIMEOUT_MS \|\| ([\d\s*]+)\)", text)
    if not m:
        return None
    ms = 1
    for factor in m.group(1).split("*"):
        ms *= int(factor.strip())
    return ms / 60000


def job_blocks(text):
    """{job id: its block} of one workflow.

    Read by indentation, not by a YAML library, so the unit suite needs nothing installed: a job is
    a two-space key under `jobs:`, and its block runs to the next one.
    """
    jobs, current, inside = {}, None, False
    for line in text.split("\n"):
        if re.match(r"\S", line):
            inside = line.startswith("jobs:")
            current = None
            continue
        m = re.match(r"  ([\w-]+):\s*$", line)
        if inside and m:
            current = m.group(1)
            jobs[current] = []
        elif inside and current:
            jobs[current].append(line)
    return {jid: "\n".join(lines) for jid, lines in jobs.items()}


def sweep_shards(text):
    """The shards of ci.yml's sweep matrix, each a sweep shard to model."""
    m = re.search(r"shard: \[([\d, ]+)\]", job_blocks(text).get("sweep", ""))
    return sorted(int(k) for k in m.group(1).split(",")) if m else []


def smoke_jobs():
    """(workflow, job id, timeout-minutes, watchdog override in minutes or None) per smoke job."""
    out = []
    for wf in sorted(WORKFLOWS.glob("*.yml")):
        for jid, block in job_blocks(wf.read_text(encoding="utf-8")).items():
            if "test/e2e/smoke.cjs" not in block and "scripts/verify.sh" not in block:
                continue
            t = re.search(r"(?m)^    timeout-minutes:\s*(\d+)", block)
            o = re.search(r"SMOKE_TIMEOUT_MS:\s*'?(\d+)'?", block)
            out.append((wf.name, jid, int(t.group(1)) if t else None,
                        int(o.group(1)) / 60000 if o else None))
    return out


def overruns(jobs, default, before):
    """Each smoke job whose minutes before the smoke test plus its watchdog pass its deadline."""
    out = []
    for wf, jid, timeout, override in jobs:
        watchdog = default if override is None else override
        if timeout is None:
            out.append(f"{wf} {jid}: no timeout-minutes")
            continue
        if (wf, jid) not in before:
            out.append(f"{wf} {jid}: runs the smoke test with no measured BEFORE_SMOKE")
            continue
        need = before[(wf, jid)] + watchdog
        if need > timeout:
            out.append(f"{wf} {jid}: {before[(wf, jid)]} min before the smoke test + a "
                       f"{watchdog:g} min watchdog = {need:g} > timeout-minutes {timeout}")
    return out


# What a sweep shard's smoke run holds: its share of the sweep and the feature parts PART_SHARD
# gives it (test/e2e/smoke.cjs). Every shard of ci.yml's sweep matrix is modelled.
# The sweep: in CI run 46964584495 (2026-12-02, shard 4 of 4) a share of 1866 of 5598 pages took
# 7.1 minutes, and in run 47416616612 (2026-12-04, shard 2 of 4) 1876 of 5628 took 7.05: the
# whole sitemap is 3 x 7.1 sweep minutes, split evenly by the shards of the matrix.
# 'viz flashes': a reading waits 2 s and reads 4 s, so it costs about the same on CI as locally:
# the five club readings took 40 s there (8 s each), and each kind of reading opens a context, a
# page and the microphone (about 30 s). Its governor, meter and analysis checks are the fixed
# rest: 3.0 minutes in run 46964584495, 3.8 in run 47416616612 (the part ran 12.6 minutes, 21:34:50
# to 21:47:25 on shard 4, with 47 readings of 5 kinds; the governor's shares alone 147 s).
# Every other part, timed in run 47416616612 from the first check of a part to the first of the
# next (shard 2: 'viz analysis' 21:51:37-21:53:09, 'viz projector' to 21:54:03, 'viz club-stage'
# "ran 186 s", 'viz club-sdf' to 21:59:22, 'viz club-sim' "ran in 255 s", 'social meta' to
# 22:04:46; shard 3: 'viz video' 21:46:28-21:52:04, 'viz club-demo' to 21:54:57, 'viz hud' to
# 21:57:47, 'viz club-data' to 22:01:41, 'viz gl-music' its 15 WebGL modes to 22:08:20), rounded
# up to a tenth. 'wcag' took 88 s in run 46707842216 (78 s in run 47416616612).
# 'viz club-sim' then waits, in each of its five modes' music and silence, for the section that
# passage opens to settle (I0008, 2026-12-10): locally the part went from 123-150 s to 178-199 s
# (SMOKE_FPS 60 and 30, ten runs each), about 55 s more; 255 s on CI plus 75 s: 5.5 minutes.
SWEEP_MINUTES = 3 * 7.1
FLASH_READING_SECONDS = 8
FLASH_KIND_SECONDS = 30
FLASHES_FIXED_MINUTES = 3.8
PART_MINUTES = {
    "viz analysis": 1.6, "viz projector": 0.9, "viz club-stage": 3.1, "viz club-sdf": 2.2,
    "viz club-sim": 5.5, "social meta": 1.2,
    "viz video": 5.6, "viz club-demo": 2.9, "viz hud": 2.8, "viz club-data": 3.9,
    "viz gl-music": 6.7,
    "wcag": 1.5,
    "facets": 4.1, "first listen": 3.8, "pages welcome-author": 1.2,
}
# Shard 1's smoke with the three parts of the last line still on it: run 47688088890 (2026-12-06,
# the slowest runner of four) had run 1896 s when 'facets' began its last check, and the rest took
# 205 s in run 47416616612: 35.0 minutes. 'facets' took 242 s and 'pages welcome-author' 64 s in
# run 47416616612, 'first listen' 222 s in run 47688088890. 'viz harmony' (shard 1) then played a
# I-IV-V-I cadence in C instead of a lone 5 s triad (I0014, 2026-12-10): 4 s more of music on the
# audio clock (locally the part went from 21.0-25.7 s to 25.1-28.9 s, ten runs each), 0.1 minutes.
SITE_SMOKE_MINUTES = 35.1
LEFT_SITE = ("facets", "first listen", "pages welcome-author")
# A shard is within budget at nine tenths of its watchdog (rule project.ci-time-budget: within 10%
# of the watchdog, rebalance in the same change).
HEADROOM = 0.9
VISUALIZER = ROOT / "data" / "visualizer.json"


def part_shards(text):
    """PART_SHARD of smoke.cjs as {label: shard}."""
    m = re.search(r"const PART_SHARD = \{(.*?)\};", text, re.S)
    return {k.strip(): int(v) for k, v in re.findall(r"'?([\w -]+?)'?:\s*(\d+)", m.group(1))} if m else {}


def flash_readings(text, conf):
    """The readings 'viz flashes' takes on CI (no SMOKE_FLASH_ALL), as {kind: count}.

    The fixed lists are read from its plan (a kind listed twice counts both); 'club' is every mode
    of the club and demo groups and 'sdf' every offered mode of the sdf family, both from
    data/visualizer.json, so a family that grows grows this count.
    """
    out = {}
    for kind, body in re.findall(
            r"\['(normal|reduced|ordinary|controls)', (?:every \|\| )?\[([^\]]*)\]", text):
        out[kind] = out.get(kind, 0) + len(re.findall(r"'[\w-]+'", body))
    withheld = conf.get("safety", {}).get("withheld", {})
    if "['club', 'club', capped]" in text:
        out["club"] = sum(1 for m in conf["modes"] if m["group"] in ("club", "demo"))
    if re.search(r"\['controls', (?:every \|\| )?'sdf', controls\]", text):
        out["controls"] = out.get("controls", 0) + sum(
            1 for m in conf["modes"] if m.get("pack") == "sdf" and m["id"] not in withheld)
    return out


def shard_minutes(text, conf, shards):
    """Each sweep shard's minutes: its share of the sweep and the parts PART_SHARD gives it."""
    readings = flash_readings(text, conf)
    flashes = (FLASHES_FIXED_MINUTES + len(readings) * FLASH_KIND_SECONDS / 60
               + sum(readings.values()) * FLASH_READING_SECONDS / 60)
    present = set(re.findall(r"part\('([^']+)'\)", text))
    out, unmeasured = {}, []
    for shard in shards:
        total = SWEEP_MINUTES / len(shards)
        for label, k in part_shards(text).items():
            if k != shard or label not in present:
                continue
            if label == "viz flashes":
                total += flashes
            elif label in PART_MINUTES:
                total += PART_MINUTES[label]
            else:
                unmeasured.append(f"shard {shard}: '{label}' has no measured minutes")
        out[shard] = total
    return out, unmeasured, readings


class SmokeWatchdogFits(unittest.TestCase):
    def test_every_smoke_job_ends_by_its_watchdog_not_its_deadline(self):
        default = watchdog_default_minutes(SMOKE.read_text(encoding="utf-8"))
        self.assertIsNotNone(default, "smoke.cjs has no `const WATCHDOG = Number(process.env."
                                      "SMOKE_TIMEOUT_MS || <ms>)`")
        jobs = smoke_jobs()
        self.assertGreaterEqual(len(jobs), 3, f"expected the site, sweep and verify jobs: {jobs}")
        found = overruns(jobs, default, BEFORE_SMOKE)
        self.assertEqual(found, [], "a job's deadline comes before the smoke watchdog: move work "
                                    "that records no coverage to the sweep shards, or give the "
                                    "job's smoke step a SMOKE_TIMEOUT_MS that fits:\n"
                         + "\n".join(found))

    def sweep_setup(self):
        text = SMOKE.read_text(encoding="utf-8")
        conf = json.loads(VISUALIZER.read_text(encoding="utf-8"))
        sweep = [j for j in smoke_jobs() if j[:2] == ("ci.yml", "sweep")]
        self.assertTrue(sweep, "ci.yml has no sweep job")
        watchdog = sweep[0][3] or watchdog_default_minutes(text) or 0.0
        self.assertGreater(watchdog, 0, "no smoke watchdog in ci.yml's sweep job or smoke.cjs")
        shards = sweep_shards((WORKFLOWS / "ci.yml").read_text(encoding="utf-8"))
        self.assertTrue(shards, "ci.yml's sweep job has no `shard: [...]` matrix")
        return text, conf, watchdog, shards

    def test_the_sweep_shards_parts_fit_their_watchdog(self):
        text, conf, watchdog, shards = self.sweep_setup()
        minutes, unmeasured, readings = shard_minutes(text, conf, shards)
        self.assertEqual(sorted(minutes), shards, "every sweep shard is modelled")
        self.assertEqual(unmeasured, [], "a part on a modelled sweep shard needs its CI minutes in "
                                         "PART_MINUTES, measured and stated where it is set")
        self.assertTrue(readings.get("club") and readings.get("normal"), readings)
        for shard, total in minutes.items():
            self.assertLessEqual(total, HEADROOM * watchdog,
                                 f"sweep shard {shard} holds {total:.1f} min ({readings} readings in "
                                 f"'viz flashes') against a {watchdog:g} min watchdog: move a part")

    def site_minutes(self, text):
        """Shard 1's modelled smoke minutes: the measured whole less the parts that left it."""
        shards = part_shards(text)
        return SITE_SMOKE_MINUTES - sum(PART_MINUTES[p] for p in LEFT_SITE if shards.get(p, 1) != 1)

    def test_the_site_jobs_smoke_fits_its_watchdog(self):
        text = SMOKE.read_text(encoding="utf-8")
        site = [j for j in smoke_jobs() if j[:2] == ("ci.yml", "site")]
        watchdog = site[0][3] or watchdog_default_minutes(text) or 0.0
        self.assertLessEqual(self.site_minutes(text), HEADROOM * watchdog,
                             "shard 1 is within 10% of its watchdog: move a part to a sweep shard")
        # The map of run 47688088890, every part of LEFT_SITE on shard 1, is refused.
        old = text.replace("  facets: 6, 'first listen': 6, 'pages welcome-author': 6,\n", "")
        self.assertNotEqual(old, text, "the fixture moved no part back to shard 1")
        self.assertGreater(self.site_minutes(old), HEADROOM * watchdog)

    def test_the_map_of_run_47416616612_is_refused(self):
        # Shard 3 of 4 held 'viz gl-music' and 'viz hud' beside its other parts and a third of the
        # sweep, and hit its 25 minute watchdog (2026-12-04): the model refuses that map.
        text, conf, watchdog, _ = self.sweep_setup()
        old = re.sub(r"'viz (gl-music|hud)': 5", r"'viz \1': 3", text)
        self.assertNotEqual(old, text, "the fixture moved no part back to shard 3")
        minutes, _, _ = shard_minutes(old, conf, [2, 3, 4])
        self.assertGreater(minutes[3], watchdog, minutes)

    def test_the_sweep_matrix_is_read_from_its_job(self):
        wf = "jobs:\n  site:\n    steps: []\n  sweep:\n    strategy:\n      matrix:\n" \
             "        shard: [2, 3, 4, 5]\n"
        self.assertEqual(sweep_shards(wf), [2, 3, 4, 5])
        self.assertEqual(sweep_shards("jobs:\n  sweep:\n    steps: []\n"), [])

    def test_the_flash_readings_follow_the_registry(self):
        text = "['normal', every || ['a', 'b'], extreme],\n['club', 'club', capped]\n" \
               "['controls', every || 'sdf', controls],"
        both = "['ordinary', ['f'], ordinary], ['controls', 'sdf', controls],\n" \
               "['controls', ['f', 'p'], controls], ['club', 'club', capped]"
        conf = {"safety": {"withheld": {"x": "k"}}, "modes": [
            {"id": "s", "group": "club", "pack": "sdf"}, {"id": "x", "group": "demo", "pack": "sdf"},
            {"id": "p", "group": "preset"}]}
        self.assertEqual(flash_readings(text, conf), {"normal": 2, "club": 2, "controls": 1})
        # The plan of the merged families: a listed 'controls' and the sdf 'controls' add up.
        self.assertEqual(flash_readings(both, conf), {"ordinary": 1, "controls": 3, "club": 2})

    def test_a_raised_watchdog_is_refused(self):
        # The rejected fix of 2026-12-01 (45 minutes), and the 35 that outlasted the job's deadline
        # in run 47688088890.
        jobs = [("ci.yml", "site", 55, None)]
        self.assertEqual(len(overruns(jobs, 45, BEFORE_SMOKE)), 1)
        self.assertEqual(len(overruns(jobs, 35, BEFORE_SMOKE)), 1)
        self.assertEqual(overruns(jobs, 34, BEFORE_SMOKE), [])

    def test_a_job_shorter_than_the_watchdog_is_refused(self):
        self.assertEqual(len(overruns([("ci.yml", "sweep", 30, None)], 35, BEFORE_SMOKE)), 1)
        self.assertEqual(overruns([("ci.yml", "sweep", 30, 25)], 35, BEFORE_SMOKE), [])

    def test_an_unmeasured_smoke_job_is_refused(self):
        self.assertEqual(len(overruns([("new.yml", "smoke", 60, None)], 35, BEFORE_SMOKE)), 1)


class PagesDeployWaitsForTheSync(unittest.TestCase):
    """The Pages deploy waits out a slow sync inside its own deadline (I0013)."""

    OLD = """    timeout-minutes: 30
    steps:
      - name: Deploy
        uses: actions/deploy-pages@v5
        with:
          artifact_name: a
          timeout: 600000
          error_count: 30
      - name: Deploy (second attempt)
        uses: actions/deploy-pages@v5
        with:
          artifact_name: b
          timeout: 600000
"""

    def test_the_deploy_job_waits_for_the_sync(self):
        block = job_blocks((WORKFLOWS / "pages.yml").read_text(encoding="utf-8"))["deploy"]
        self.assertEqual(len(deploy_budget(block)[1]), 2, "both deploy attempts are read")
        self.assertEqual(deploy_problems(block), [])

    def test_the_ten_minute_deploy_of_run_48513299115_is_refused(self):
        problems = deploy_problems(self.OLD)
        self.assertEqual(len(problems), 1, problems)
        self.assertIn("under twice the slowest sync", problems[0])

    def test_a_deadline_shorter_than_the_attempts_is_refused(self):
        first = "timeout: 600000\n          error_count"
        block = self.OLD.replace(first, first.replace("600000", "1500000"))
        self.assertEqual(deploy_budget(block), (30, [25, 10]))
        problems = deploy_problems(block)
        self.assertEqual(len(problems), 1, problems)
        self.assertIn("> timeout-minutes 30", problems[0])

    def test_a_deploy_job_with_no_timeout_is_refused(self):
        self.assertEqual(deploy_problems("    timeout-minutes: 50\n"),
                         ["no actions/deploy-pages step with a timeout"])
        self.assertEqual(len(deploy_problems(self.OLD.replace("    timeout-minutes: 30\n", "")
                                             .replace("600000", "1500000", 1))), 1)


if __name__ == "__main__":
    unittest.main()
