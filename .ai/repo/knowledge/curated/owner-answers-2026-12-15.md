---
schema: knowledge/v1
id: owner-answers-2026-12-15
kind: knowledge
class: fact
title: "The owner's answer of 2026-12-15: the red-floor fix lands as it is, the hold after a blind cut is left out of the governor share"
description: "Before changing how the governor share counts a hold after a blind or unseen spell, the wary hold after such a spell, or the eye's lag across a change of mode."
status: verified
epistemics: observed
date: 2026-12-15
tags:
  - decisions
  - visualiser
  - flash-safety
provenance:
  origin: authored
---

# The owner's answer of 2026-12-15

Given in Claude Code session `7e64e53d-8683-48a1-bcb1-0f09ed9b0794` on 2026-12-15 at 21:17:40Z
(AskUserQuestion), on PR #19 (`fix/red-floor-slow-eye`, commit 475a02e0): the flash governor is
wary of a picture the meter could not see, so a red strobe cut blind no longer climbs back to
gain 0.5 (Pages runs 49520625465 and 49580270564 read 40.8 and 44.3 of the red flash's 20).

An independent review found the fix safe (in 40 random closed-loop scenarios never worse than
main) and measured its cost; it also found that the rule leaves the blind cut out of the governor
share, but the share counted the hold the cut leaves, so CI could withhold modes for the eye's
blindness.

## Question

"Oprava úniku červené pro Sonic Playground (commit 475a02e0) je podle nezávislé revize bezpečná a
odblokuje produkci. Má ale cenu: když se oko čtení opožďuje o víc než 0,25 s (CI, slabé telefony),
drží governor po každém slepém úseku (start stránky, změna režimu) asi 10 s opatrný režim. Obraz,
který bliká 1–2× za sekundu, je pak ztlumený (zesílení pod 0,5) 58–60 % času místo 8–9 %. Na
rychlém GPU se nic nemění. Pravidlo viz-flash-safe dnes říká, že slepý řez se do podílu ztlumení
(governor share) nepočítá. Prodlevu po něm ale kontrola počítá, takže CI by mohlo vyřadit režimy
jako cathedral, veil nebo kaleido. Jak dál?"

## Answer

"Přijmout, prodleva mimo share (Doporučeno)"

The option's description, as relayed with the answer:

- the fix is merged as it is;
- safety comes first, per the owner's answer of 2026-11-29 ("WCAG always",
  [[owner-answers-2026-11-29]]);
- the cost is recorded in the rule with its figures;
- the share check takes the hold after a blind cut as part of that cut and leaves it out, so no
  mode is withheld for the eye's blindness, only for its own design;
- keeping the learned eye lag across a mode change, which lowers the cost, follows as a separate
  change with its own review.

## What follows

- The governor stays wary of an unseen spell for the full 10 s: the hold is not shortened (a hold
  of 1.5 s past the spell let a 4 Hz red strobe dimmed under the red margin draw 28.4-35.0).
- The cost is accepted and stated in rule `project.viz-flash-safe` with its figures. Measured by
  the review's closed-loop simulation (one blind spell at a picture's start, 30 fps, a window of
  20 s; reads held 0-0.2 s with gaps of 0.1 s read no spell blind and change nothing):

  | Picture | Settle, before | Settle, after | Gain under 0.5, before | Gain under 0.5, after |
  |---|---|---|---|---|
  | static grey | 4.9-5.1 s | 7.3-9.2 s | 8-9% | 15-22% |
  | 1 flash/s white | 4.9-5.1 s | 14.9-15.3 s | 8-9% | 58-60% |
  | 2 flash/s white | 4.9-5.3 s | 15.3-15.5 s | 8-9% | 59-61% |

- The governor share leaves out the hold a blind or unseen spell leaves, as it leaves out the
  cut: the governor exposes it (`waryBlind`, set on the unseen entry into wary, cleared by a read
  at the limit or when wary lapses), and `governorShare` in test/e2e/smoke.cjs drops those reads.
  No safety path reads the flag. A window left with less than half counted is unread, a note,
  never a pass. The smoke function `blindHoldShares` proves the hold is left out and that a
  picture reading at the limit after the blind tail is still counted.
- Keeping the learned eye lag across `restart()` when the eye is unchanged, which shortens the
  hold at a change of mode, is a separate plan issue with its own safety review: an inherited
  allowance delays blind detection on a new eye by up to 1 s.
