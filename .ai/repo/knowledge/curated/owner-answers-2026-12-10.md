---
schema: knowledge/v1
id: owner-answers-2026-12-10
kind: knowledge
class: fact
title: "The owner's answer of 2026-12-10: the red wary margin stays 0.4 x RED, a relative return follows"
description: "Before changing RED_LOW, the flash governor's wary return for red, or the dim hold after a red flash."
status: verified
epistemics: observed
date: 2026-12-10
tags:
  - decisions
  - visualiser
  - flash-safety
provenance:
  origin: authored
---

# The owner's answer of 2026-12-10

Given in Claude Code session `89c8b139-6033-452e-910b-258348ba2f79` on 2026-12-10 at about
12:14Z, on PR #6 (plan issue I0002, the WCAG 2.3.1 red-flash meter in `static/js/viz-map.js`).

The third independent review of the meter found nothing blocking and one usability note. With
the wary return's red margin at `RED_LOW = 0.4 x RED` (a full search over pairs of states puts the
worst case at 18.3 of 20 at 1.1 times the gain), the governor holds a red flicker that is safe at
full gain dimmed for as long as it lasts: red 255 against 250 at 4 Hz reads 13.8 of 20 at full
gain and is held at gain 0.80, and 255 against 248 at 0.73. At 0.75 x RED it returned to full
within 10 s, but 0.75 let red pairs through (26.5 of 20).

## Question (asked in chat)

"Mám nechat 0,4 a zapsat jako přijatou cenu s relativním návratem jako samostatné issue (a),
nebo udělat relativní návrat hned v tomto PR (b)?" The recommendation was (a): block first
([[owner-answers-2026-11-30]], the flash-safety order), and (b) is another flash-safety change
that would need its own review round.

## Answer

"a"

## What follows

- `RED_LOW` stays `0.4 x RED` in PR #6; the darker hold of safe red flicker is an accepted cost.
- Plan issue I0012 bounds the wary return by the gain at which the largest red swing the meter
  observed would scale under 20, so safe red flicker returns to full gain; it is reviewed as a
  flash-safety change of its own.
