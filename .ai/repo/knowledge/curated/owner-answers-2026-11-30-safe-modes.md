---
schema: knowledge/v1
id: owner-answers-2026-11-30-safe-modes
kind: knowledge
class: fact
title: "The owner's answer of 2026-11-30: redesign the five withheld strobing modes to be safe, then re-admit them"
description: "Before changing tower, pocket, flux, tidal or hyperloop, or re-admitting a withheld visualiser mode: the owner chose safety over their strobing character."
status: verified
epistemics: observed
date: 2026-11-30
tags:
  - decisions
  - visualizer
  - accessibility
provenance:
  origin: authored
---

# The owner's answer of 2026-11-30 on the five withheld modes

Given in Claude Code session `cfef4139-22f2-4467-b830-50f71bcc95c9` on 2026-11-30, through a
question dialog. It followed the source analysis on fix/visualizer-r2p3: every over-limit mode reads
0 at react 0 and in silence, so its flashes are its reaction to the music. Ripple and choir have one
dominant cause, the kick envelope. Tower, pocket, flux, tidal and hyperloop flash through motion and
spectrum bars, which their own look checks test. The design notes are in the r2p3 scratchpad
(design-notes.md).

- Question: "Pět vyřazených módů se dá dostat pod limit 3 záblesky za sekundu jen tak, že ztratí
  část svého „strobo“ charakteru. tower a pocket: sloupce spektra by klesaly pomaleji (0,35 s místo
  0,12 s) a své výšky by měnily jen na kick. flux: pulzování zoomu a vlny by se zmírnilo a
  zpomalilo, možná by přišel o své „dýchání“. tidal: krajina by se na úder hýbala viditelně méně.
  hyperloop: tunel by svítil plynule se spektrem místo stroboskopu. Bezpečný limit platí vždy,
  otázka je jen, co s těmito módy udělat."
- Options offered: "Upravit všechny na bezpečné (Recommended)", "Upravit, ale ukázat před
  návratem", "Nechat je vyřazené".
- Answer: "Upravit všechny na bezpečné (Recommended)": apply the redesigns to all five. Each mode
  returns to the offered list only when a measurement shows at most three flashes a second at every
  setting (ordinary, extreme, reduced motion). A look check that collides is re-derived from the safe
  design with its measured numbers stated, not kept at the strobing value.

## Follow-up of 2026-12-01: re-admission waits for a linear meter

The redesigned pocket, tower, flux, choir and chrome read at most 3 flashes a second at every
setting (fix/visualizer-r2p3: pocket 0.5/1.5, tower 0.5/2, flux 2.5/2.5, choir 1.5/0, chrome 2/2 at
124 bpm, react 1). An independent review of 009ea2e2 then found that the page's flash meter and
the smoke test's reference reader both average gamma-encoded bytes and linearise only the
average: sparse bright detail reads far too low (a cell a quarter covered by white reads 0.051
instead of 0.25). Every reading behind those re-admissions underestimates, so by the owner's own
criterion (re-admitted only when measured at most 3) they are not proven. For the landing of
r2p3 the five stay in `safety.withheld`, as do tidal (3/0 at 60 fps, 4.5/1 at a capped 44 fps),
hyperloop, ripple, prism, fold, beams and lasers; re-admission moves to a follow-up branch, once
the meter and the reader average light linearly.

## Follow-up of 2026-12-01: the meter and the reader see in linear light

Branch fix/club-flash-safety makes both readers linear: the page's meter shrinks the frame on the
GPU with every pixel made linear before a cell is averaged (static/js/viz-map.js eye()), and the
smoke test's reader reads the canvas at its own pixels the same way. A negative control holds
both to it: a cell a quarter covered by white reads 0.250, not 0.051, and its flashes. The same
branch fixes beams and lasers at their source (static/js/viz-stage.js). Measured in linear light
(SMOKE_FLASH_ALL, react 1; concurrent/field; ordinary, extreme, reduced motion), at 60 fps and
at a capped 44: every offered mode at most 3 (starlane 3/3 at the extreme at both rates, the
only one at the limit); beams at most 2/1 and lasers at most 0.5/0.5; whirlpool and mercury at
most 2.5; garden at most 2 (peer 51 read 3.5 at the ordinary setting); tidal 4/1 at 60 fps and
5/1 at 44, over the limit. `safety.withheld` is unchanged: re-admissions are decided with
peer 51 on these readings.
