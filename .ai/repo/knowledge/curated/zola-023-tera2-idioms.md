---
schema: knowledge/v1
id: zola-023-tera2-idioms
kind: knowledge
class: lesson
title: "Zola 0.23 (Tera 2): components take {expressions}, see no page context, and several Tera 1 filters are gone"
description: "When writing or changing anything under templates/, or upgrading Zola."
status: verified
epistemics: observed
date: 2026-11-12
tags:
  - zola
  - templates
  - tera
provenance:
  origin: authored
---

# Zola 0.23 (Tera 2): components take {expressions}, see no page context, and several Tera 1 filters are gone

## What was observed

Building this site on Zola 0.23.4 (measured in a scratch site, 2026-11-12):

- A component is defined in `templates/components.html` with
  `{% component name(arg, opt="default") %}…{% endcomponent name %}` and called as
  `{{ <name arg="literal" other={expression} /> }}`. A bare `{{ x }}` or an integer as a prop is a
  parse error ("Expected \"string\" or {expression}"); spread (`...x`) is not supported.
- A component sees only its props and global functions (`get_url`, `get_taxonomy_url`,
  `load_data`): `config`, `page`, `section` are undefined inside it ("Variable `config` is not
  defined. Available variables: …"). Pass what it needs as props.
- `slice`, `map`, `filter` are unknown filters. Use subscript slicing (`items[:n]`, `items[1:3]`),
  `starting_with(pat=…)` tests, `get(key=…)`, `sort(attribute=…)`, `round | int`.
- A child template may hold only `extends`, `block` and `component` at the top level; Tera 1
  templates with anything else (even an HTML comment) fail.
- Inside `{{ … }}` a map literal ending in `}}` closes the expression early: write `} }`.
- A function call's result cannot be indexed in the same expression: `load_data(path=…).social` is
  a parse error ("Found `.` but expected %}"). Set the result first, then read the field.
- `default(value=…)` replaces only an undefined value; a field present as `none` (an unset page
  `description`) still reaches a component typed as string and fails. Guard with `{% if %}`.
- `get_url(path="dir/")` drops the trailing slash unless `trailing_slash=true`; link pages by
  their source (`get_url(path="@/" ~ source)`) so the link checker validates them.
- `page.content` keeps root-absolute image URLs (`/images/x.png`); on a project Pages site
  (`/sonic-playground/`) they 404. `templates/page.html` rewrites them with
  `replace(from='src="/images/', to=…get_url(path="images", trailing_slash=true))`.

Observed in builds on 2026-11-29 (the social meta of every page class):

- **A capture is escaped and marked safe.** `{% set x %}{{ <tr …/> }}{% endset %}` holds the text
  already HTML-escaped. `~` joins strings and drops the safe mark, so `{{ x ~ " " ~ y }}` escapes
  it a second time (`R&amp;amp;B` in 42 descriptions), and `json_encode` carries the entities
  into JSON-LD (`Rag&#39;n&#39;Bone` in 394 captions). Build texts raw:
  `tr` with `raw={true}` returns the string with `| safe` on its unescaped value.
  Then `"" ~ capture` gives a plain string, which is escaped exactly once where it is printed.
  `scripts/check-built.py` refuses any entity left in a decoded tag value or a JSON-LD string.
- Zola loads a component defined in any template file, and every component is global. The
  repository still keeps them all in `components.html`, because `scripts/check-components.py`
  (rule project.ui-components) reports a call to one defined anywhere else.
- Arrays and maps grow by spread inside an expression: `[...xs, x]`, `{...m, "k": v}`.
  `concat`, `merge`, `push`, `slice`, `trim_end_matches` are unknown filters.
  `trim_end(pat=s)` strips repeated trailing copies of `s`. Strings slice like arrays (`s[:1]`,
  `s[-1:]`), and `range(end=n)` and `{% break %}` work.

## How to apply

Read this before touching `templates/`. A new idiom confirmed in a build belongs here.
