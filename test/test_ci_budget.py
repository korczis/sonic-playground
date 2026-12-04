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

# Minutes a job spends before its smoke test starts, measured on CI (2026-12-01): the site job
# runs the catalogue, unit, case, asset, build and built-site gates of scripts/verify.sh first
# (about 12); a sweep shard checks out, sets up, installs chromium and downloads the artefact
# (about 3); production's verify waits up to 10 for revision.txt, then sets up (about 13).
BEFORE_SMOKE = {
    ("ci.yml", "site"): 12,
    ("ci.yml", "sweep"): 3,
    ("pages.yml", "verify"): 13,
}


def watchdog_default_minutes(text):
    m = re.search(r"const WATCHDOG = Number\(process\.env\.SMOKE_TIMEOUT_MS \|\| ([\d\s*]+)\)", text)
    if not m:
        return None
    ms = 1
    for factor in m.group(1).split("*"):
        ms *= int(factor.strip())
    return ms / 60000


def smoke_jobs():
    """(workflow, job id, timeout-minutes, watchdog override in minutes or None) per smoke job.

    Read by indentation, not by a YAML library, so the unit suite needs nothing installed: a job is
    a two-space key under `jobs:`, and its block runs to the next one.
    """
    out = []
    for wf in sorted(WORKFLOWS.glob("*.yml")):
        jobs, current, inside = {}, None, False
        for line in wf.read_text(encoding="utf-8").split("\n"):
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
        for jid, lines in jobs.items():
            block = "\n".join(lines)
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


# What a sweep shard's smoke run holds besides its share of the sweep: the feature parts PART_SHARD
# gives it (test/e2e/smoke.cjs). Shard 4 is modelled, its figures from CI run 46964584495 (2026-12-02,
# shard 4 of 4): the smoke step ran 12.4 minutes, of which 'viz flashes' 5.1 and the sweep share
# (1866 of 5598 pages) 7.1. A reading in 'viz flashes' waits 2 s and reads 4 s, so it costs about
# the same on CI as locally: the five club readings took 40 s there (8 s each), and each kind of
# reading opens a context, a page and the microphone (about 30 s). Its governor, meter and
# analysis checks took the remaining 3 minutes. 'viz club-sdf' ran 100-127 s locally at 60, 44,
# 15 and 4 fps (feature/club-sdf, 2026-12-02): its windows are fixed in time, so 3 minutes on CI
# is allowed for its slower 1080p readbacks. 'wcag' took 88 s on CI (run 46707842216). 'viz
# club-sim' ran 117-150 s locally at 60, 44, 30, 15, 12, 10, 7 and 4 fps (feature/club-sim
# 9014eada, 25 runs, 2026-12-04): its windows are fixed in time too, so 3 minutes on CI as well.
SWEEP_SHARE_MINUTES = 7.1
FLASH_READING_SECONDS = 8
FLASH_KIND_SECONDS = 30
FLASHES_FIXED_MINUTES = 3.0
PART_MINUTES = {"viz club-sdf": 3.0, "viz club-sim": 3.0, "wcag": 1.5}
MODELLED_SHARDS = {4}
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


def shard_minutes(text, conf):
    """Each modelled sweep shard's minutes: its sweep share and the parts PART_SHARD gives it."""
    readings = flash_readings(text, conf)
    flashes = (FLASHES_FIXED_MINUTES + len(readings) * FLASH_KIND_SECONDS / 60
               + sum(readings.values()) * FLASH_READING_SECONDS / 60)
    present = set(re.findall(r"part\('([^']+)'\)", text))
    out, unmeasured = {}, []
    for shard in sorted(MODELLED_SHARDS):
        total = SWEEP_SHARE_MINUTES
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

    def test_the_sweep_shards_parts_fit_their_watchdog(self):
        text = SMOKE.read_text(encoding="utf-8")
        conf = json.loads(VISUALIZER.read_text(encoding="utf-8"))
        sweep = [j for j in smoke_jobs() if j[:2] == ("ci.yml", "sweep")]
        self.assertTrue(sweep, "ci.yml has no sweep job")
        watchdog = sweep[0][3] or watchdog_default_minutes(text)
        self.assertIsNotNone(watchdog)
        assert watchdog is not None
        minutes, unmeasured, readings = shard_minutes(text, conf)
        self.assertEqual(unmeasured, [], "a part on a modelled sweep shard needs its CI minutes in "
                                         "PART_MINUTES, measured and stated where it is set")
        self.assertTrue(readings.get("club") and readings.get("normal"), readings)
        for shard, total in minutes.items():
            self.assertLessEqual(total, HEADROOM * watchdog,
                                 f"sweep shard {shard} holds {total:.1f} min ({readings} readings in "
                                 f"'viz flashes') against a {watchdog:g} min watchdog: move a part")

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
        # The rejected fix of 2026-12-01: a 45 minute watchdog after 12 minutes of gates.
        jobs = [("ci.yml", "site", 55, None)]
        self.assertEqual(len(overruns(jobs, 45, BEFORE_SMOKE)), 1)
        self.assertEqual(overruns(jobs, 35, BEFORE_SMOKE), [])

    def test_a_job_shorter_than_the_watchdog_is_refused(self):
        self.assertEqual(len(overruns([("ci.yml", "sweep", 30, None)], 35, BEFORE_SMOKE)), 1)
        self.assertEqual(overruns([("ci.yml", "sweep", 30, 25)], 35, BEFORE_SMOKE), [])

    def test_an_unmeasured_smoke_job_is_refused(self):
        self.assertEqual(len(overruns([("new.yml", "smoke", 60, None)], 35, BEFORE_SMOKE)), 1)


if __name__ == "__main__":
    unittest.main()
