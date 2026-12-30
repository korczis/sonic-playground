#!/usr/bin/env bash
# The weekly link probe (scripts/probe-links.mjs) against a local host with every behaviour it
# has met: a connection closed without a response is reported and hides no 404 or 410 (run
# 50832212242 ended in a traceback), a bot wall fails nothing, one host is asked one at a time.
set -euo pipefail
cd "$(dirname "$0")/../.."
[ -d node_modules/smol-toml ] || { echo "73: node_modules has no smol-toml; run npm ci" >&2; exit 1; }
node --test test/probe-links.test.mjs
echo "73_probe_links: ok"
