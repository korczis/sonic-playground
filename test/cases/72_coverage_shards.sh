#!/usr/bin/env bash
# Every smoke shard's browser coverage reaches CI's new-code gate (rule project.new-code-tested).
# The feature parts of PART_SHARD (test/e2e/smoke.cjs) run in the sweep shards 2..n, not in the
# site job's shard 1; a line only they run is covered only when their reading is judged. So the
# map, the workflow (.github/workflows/ci.yml) and the CI model (.ai/repo/ci/gates.yaml) must
# agree: the site job runs shard 1/n and defers its browser verdict; the sweep matrix is shards
# 2..n, each recording SMOKE_COVERAGE and uploading it as coverage-<k>; the job new-code-tested
# downloads every coverage-<k> and judges coverage/site plus every coverage/shard-<k> reading;
# every PART_SHARD shard is one of 1..n. A shard added to the map or the matrix and not to the
# gate (the gap of main 7c5b94b8, where only shard 1's reading was judged) is refused here.
set -euo pipefail
cd "$(dirname "$0")/../.."

check() {
  python3 - "$1" "$2" "$3" <<'EOF'
import re, sys
from pathlib import Path

smoke, workflow, model = (Path(p).read_text() for p in sys.argv[1:4])
problems = []
block = re.search(r"^const PART_SHARD = \{(.*?)\};", smoke, re.S | re.M)
part_shards = sorted({int(k) for k in re.findall(r":\s*(\d+)", block.group(1))}) if block else []
if not part_shards:
    problems.append("test/e2e/smoke.cjs has no PART_SHARD map")
parts = re.split(r"^  ([a-z][\w-]*):$", workflow.split("\njobs:\n", 1)[1], flags=re.M)
jobs = dict(zip(parts[1::2], parts[2::2]))
site, sweep, gate = jobs.get("site", ""), jobs.get("sweep", ""), jobs.get("new-code-tested", "")
n = re.search(r"SMOKE_SHARD: 1/(\d+)", site)
n = int(n.group(1)) if n else 0
if not n:
    problems.append("the site job runs no SMOKE_SHARD 1/<n>")
if "COVERAGE_DEFER_BROWSER: '1'" not in site or "name: coverage-site" not in site:
    problems.append("the site job neither defers its browser verdict nor uploads coverage-site")
matrix = re.search(r"shard: \[([\d, ]+)\]", sweep)
matrix = sorted(int(k) for k in matrix.group(1).split(",")) if matrix else []
if matrix != list(range(2, n + 1)):
    problems.append(f"the sweep matrix {matrix} is not the shards 2..{n}")
if "SMOKE_COVERAGE:" not in sweep or "name: coverage-${{ matrix.shard }}" not in sweep:
    problems.append("the sweep shards neither record SMOKE_COVERAGE nor upload coverage-<k>")
for k in part_shards:
    if not 1 <= k <= n:
        problems.append(f"PART_SHARD names shard {k}, which CI (1..{n}) never runs")
gate_runs = re.search(r"^    runs: (node scripts/coverage\.mjs .+)$", model, re.M)
gate_runs = gate_runs.group(1) if gate_runs else ""
readings = ["coverage/site/browser.json"] + [f"coverage/shard-{k}/browser.json" for k in matrix]
for k in matrix:
    if f"name: coverage-{k}\n" not in gate:
        problems.append(f"the job new-code-tested never downloads coverage-{k}")
for r in readings:
    if f"--browser {r}" not in gate:
        problems.append(f"the job new-code-tested never judges {r}")
    if f"--browser {r}" not in gate_runs:
        problems.append(f"the CI model's gate new-code-tested never judges {r}")
for p in problems:
    print(f"FAIL coverage-shards: {p}", file=sys.stderr)
if problems:
    sys.exit(1)
print(f"ok   coverage-shards: PART_SHARD shards {part_shards} of 1..{n}, each reading judged by the gate")
EOF
}

smoke=test/e2e/smoke.cjs workflow=.github/workflows/ci.yml model=.ai/repo/ci/gates.yaml
check "$smoke" "$workflow" "$model"

tmp=$(mktemp -d "${TMPDIR:-/tmp}/coverage-shards.XXXXXX")
trap 'rm -rf "$tmp"' EXIT
# A part moved to a seventh shard, which CI never runs: refused.
sed "s/'viz flashes': 4,/'viz flashes': 7,/" "$smoke" > "$tmp/smoke.cjs"
grep -q "'viz flashes': 7," "$tmp/smoke.cjs" || { echo "FAIL coverage-shards: fixture edit missed" >&2; exit 1; }
if check "$tmp/smoke.cjs" "$workflow" "$model" 2>/dev/null; then
  echo "FAIL coverage-shards: a part on a shard CI never runs was accepted" >&2; exit 1
fi
echo "ok   coverage-shards: a part on a shard CI never runs is refused"
# The gate judging only shard 1's reading (main 7c5b94b8's gap): refused.
grep -v -- '--browser coverage/shard-3/browser.json' "$workflow" > "$tmp/ci.yml"
if check "$smoke" "$tmp/ci.yml" "$model" 2>/dev/null; then
  echo "FAIL coverage-shards: a gate that skips shard 3's reading was accepted" >&2; exit 1
fi
echo "ok   coverage-shards: a gate that skips a shard's reading is refused"
# A shard added to the matrix and not to the gate (shard 6 of run 47688088890's fix): refused.
grep -v -- '--browser coverage/shard-6/browser.json' "$workflow" > "$tmp/ci.yml"
if check "$smoke" "$tmp/ci.yml" "$model" 2>/dev/null; then
  echo "FAIL coverage-shards: a gate that skips the newest shard's reading was accepted" >&2; exit 1
fi
echo "ok   coverage-shards: a gate that skips the newest shard's reading is refused"
