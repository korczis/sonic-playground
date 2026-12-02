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
