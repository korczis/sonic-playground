---
schema: knowledge/v1
id: orchestrating-another-repository
kind: knowledge
class: lesson
title: "A session rooted here that orchestrates another repository carries that repository's rules, server, floors, decisions and clock into every brief itself; nothing of the target's reaches it on its own"
description: "When a session started in this repository briefs agents, allocates ids, plans builds or schedules a resume for work in another repository (/orchestrate, /evolve across repositories)."
status: verified
epistemics: observed
date: 2026-12-02
tags:
  - orchestration
  - agents
  - majordomus
  - machine
provenance:
  origin: authored
---

# Orchestrating another repository from a session rooted here

## What was observed (2026-11-30 to 2026-12-01)

Session sonic-playground-12 ran from this checkout for two days and orchestrated work in the
Majordomus repository. Everything that repository enforces through its own hooks, its own
server and its own records is wired to sessions rooted there. A session rooted here gets this
repository's hooks, this checkout's MCP server and this repository's records instead. Six
failures came from that gap (numbers from the run's /evolve lessons):

| # | What happened | Why nothing stopped it |
|---|---|---|
| 29 | For two days the briefs sent agents to build, test and run cases on a cluster host by hand over ssh. The target's blocking rule `project.a-derive-offload-waits-its-turn` forbids that: a derive goes only through `majordomus offload derive` on a declared host, and tests run on the Mac or in CI. | The target's pre-tool hook guards only sessions whose hook runs in the target. An orchestrator here, dispatching ssh builds, is outside it. |
| 28 | That host's `/` reached 0 bytes (12:30-13:10). One agent's private `CARGO_TARGET_DIR` grew to 65 GB (debug 34 GB, llvm-cov 35 GB). Every session on the host got ENOSPC, and about five red results were tainted. | The brief named a RAM gate but no disk floor for the build host. |
| 7 | Two agents called the MCP allocator of this checkout's server and reserved I0001 and I0002 in this repository instead of the target. | The MCP server attached to a session answers for the checkout it was started in. |
| 32 | A peer reported "the owner's 20 GiB floor". The owner's decision covered two named acts, and it was recorded with `majordomus decision add`. The orchestrator relayed it as a general rule and briefed an agent at 25 GiB. | The paraphrase was adopted without reading the record. |
| 26 | A resume due at 00:50 ran at 10:17. | It was a sentence in a reply, not a scheduled wakeup. |
| 19 | Subagent reports were lost after their handback. | The report was not delivered by SendMessage, so it never reached the orchestrator. |

## What a brief for another repository carries

Do these before the first brief and repeat them in every brief. An agent knows only its brief.

1. **The target's blocking rules.** Read the rules under the target's `.ai/repo/rules/`, at least
   those about machines, builds, offload, derive and push. Put the ones the work touches into
   the brief, quoted with their ids. The target's hooks do not run for this session, and they
   may not run for its agents either.
2. **The target's server or CLI for every allocation.** An id, a claim or a plan record comes
   from the target's own server, or from its CLI with `--repo <target>`. It never comes from the
   MCP tools attached here. To find a misdirected allocation, look in this checkout's mesh
   journal for `claim_acquired` entries with an `id:issue/<n>` scope. This repository keeps no
   plan, so any such entry is a misdirected allocation.
3. **Floors per host: disk and RAM, together.** Name the host and its floors. On the shared Mac
   that is a cargo build at 35 GiB free or more and a cargo test at 45 GiB or more. Name the
   target's declared offload hosts with their own limits. Tell the agent to delete a coverage
   or private target directory once it has read the result.
4. **Owner decisions from the record.** Read the decision record itself, its question, scope and
   named acts (`majordomus decision show "<text>"` in the target), before you adopt or relay a
   relaxed limit. A peer's summary of an owner answer is not the answer.
5. **A scheduled wakeup for a timed resume.** Anything due at a set time is a scheduled wakeup in
   the harness (`/loop`, `/schedule` or the session's wakeup tool). A promise in a reply is not
   enough.
6. **Reports through SendMessage.** Tell every agent to send its final report to the orchestrator
   with SendMessage, so that it does not depend on a handback that can be lost.

## Where enforcement belongs

None of this can be checked from this repository's diff. A brief is not a file here, and a
misdirected allocation leaves only a released claim in `.ai/local/`. The enforced half belongs to
the target. Its pre-tool hook could travel with an agent that was briefed from elsewhere, or the
offload host could refuse a build that does not come through its queue. Until one of those
exists, this note and the six steps above are the guard.
