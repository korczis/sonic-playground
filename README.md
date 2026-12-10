# Sonic Playground

A hand-picked music journal: one review per track, explored by genre, feeling and mood, played in
a bottom-bar player that keeps going while you browse.
Live at **https://korczis.github.io/sonic-playground/**.

The site is static and serverless (ADR 0001): Zola builds every page, GitHub Pages serves it, and
everything dynamic runs in the browser over a catalogue the build derives from the articles
(ADR 0002). A router swaps pages under a persistent player, and every page has a social card
rendered from its own data (ADR 0003). The UI is the owner's Flowbite Pro admin shell on
Tailwind 4. The whole site is bilingual (ADR 0006): every page, review, description and term in
English at the root and in Czech under `/cs/`; the language switch opens a page's counterpart.

## What derives what

| Source (written) | Derived by | Result |
| --- | --- | --- |
| `content/<artist>-<track>.md` front matter | `scripts/catalog.py` | `static/data/catalog.json` (inferred artist/track, URL, thumbnail, facets, related tracks, review outline, statistics), `search.json`, and `play.json`: the catalogue projected onto what the player, track menu and random button read (`PLAY_FIELDS`, ~22 kB gzip against ~160 kB) |
| `data/track.schema.json` | `scripts/catalog.py` (validator) | the content contract every article must meet |
| a YouTube link or "Artist - Track" | `scripts/track.py new` | a new article from `archetypes/track.md` with the derived outline and `data/review.toml` guidance |
| `data/backlog/*.toml` (the owner's playlists and yearbooks) | `scripts/catalog.py`, `scripts/backlog.py` | yearbook pages, counts and each song's years; the songs not reviewed yet, in batches for `/add-song` |
| the owner's Spotify playlists or data export | `scripts/spotify.py` | `data/backlog/yearbook-<year>.toml` (ADR 0005) |
| the owner's Spotify web player or data export, kept in `data/spotify/private/` | `scripts/spotify_history.py` | one record per song and playlist in `data/spotify/`, `index.json`, the yearbooks (ADR 0007) |
| `data/concepts/<slug>.toml` | `scripts/catalog.py`, templates | the glossary, one page per concept with the tracks that demonstrate it (ADR 0004) |
| the educational front matter of a review | templates, `scripts/catalog.py` | the learning guide (seeking the player), references, connections, credits; `data/derived/jsonld.json` (Article + LearningResource + MusicRecording) |
| `extra.connections` (with their reasons, in every language), `track_link`s in prose, the related tracks | `scripts/catalog.py` | `data/derived/graph.json` (`sonic-graph/v1`, contract `data/graph.schema.json`, build-only): typed edges with provenance (curated and mentioned: explicit; most alike: derived, with its rule) and each review's 1-hop island, which its page renders as the Connections card and draws as its map without loading the catalogue (ADR 0008) |
| MusicBrainz | `scripts/track.py enrich` | recording, artist and release ids, ISRC, country, missing years in `[extra]` |
| `data/videos.json` (written by `scripts/probe-videos.py`) | `scripts/catalog.py` | videos gone from YouTube: no still, no player, the derived artwork |
| `data/i18n/<locale>.toml`, `data/i18n/terms/<locale>.toml` | `scripts/i18n.py` | `static/data/i18n.json`: every interface key in every locale and every use, and `term.<facet>.<term>`, every term in use labelled; a count string is a table of the locale's CLDR plural forms (`locale.plural`), filled by one formatter (`tr`, `Sonic.t`) |
| `content/<name>.cs.md` (the Czech translation beside each page) | `scripts/catalog.py` through `scripts/translation.py` | each review's `langs` and Czech `i18n` layer in the catalogue, `search.cs.json`, Czech JSON-LD; a translation stale, structurally different or not Czech is refused |
| every local image the content shows (`figure`, `extra.cover_image`) and `data/media.toml` | `scripts/images.py` | `static/images/derived/` AVIF and WebP at each width, `static/data/images.json`; figures render a sized `<picture>`, cards the smallest variant; YouTube stills are one `srcset` of `[youtube] stills` through the `still` component (rule `project.media-budget`) |
| every built page, in every language | `scripts/og.cjs` (Playwright) | `og/<slug>.jpg`, the 1200x630 card of the page's own kind its Open Graph / X tags name; `og/manifest.json`, what each card shows |
| `package.json` pins, `data/echarts.json` | `scripts/vendor.mjs`, `npm run css` | self-hosted Flowbite JS and p5; ECharts built (esbuild) from only the declared chart types, components and renderer, checked against what `static/js/charts.js` uses; three.js built from exactly the `THREE.<Name>`s `static/js/viz-gl.js` uses; `static/css/app.css` |
| `data/visualizer.json` | `templates/partials/visualizer.html`, `static/js/visualizer.js`, `scripts/i18n.py` | the visualiser's modes (engine, fallback, live controls), the settings' mode cards and sliders, the interface keys each one needs |
| `templates/components.html` | Zola 0.23 (Tera 2) | every page: explorer, track, archive, insights, taxonomies, 404 |

## Add a song

In Claude Code: `/add-song <YouTube link | Artist - Track>`. The procedure is the repository skill
`.ai/repo/skills/add-song/SKILL.md`; by hand:

```sh
python3 scripts/track.py resolve "https://youtu.be/<id>"       # infer artist, track, file; exit 3 = exists
python3 scripts/track.py vocab --limit 40                       # existing genres and feelings
python3 scripts/track.py new "https://youtu.be/<id>" --genre ... --sentiment ... --description "..."
# replace every TODO(write) in the new file, then:
python3 scripts/track.py versions content/<file>.md --json      # the song's versions on YouTube
python3 scripts/track.py versions content/<file>.md --write --pick <id>[:<kind>] ...
python3 scripts/track.py versions content/<file>.md --verify   # 0 diffs against YouTube
python3 scripts/track.py check content/<file>.md
npm run derive && bash scripts/verify.sh
# after the push, the page is done when production passes in a real browser:
npm run live -- <slug> --expect <sha>                           # en and cs, desktop and phone
```

A song's versions (official uploads, releases, remixes, covers, dances) are data,
`[[extra.versions]]` in the front matter, rendered as the page's versions list and playable in
the player; never a list of links in the prose. Before the commit an independent fact-check
(`.claude/agents/fact-checker.md`, prompt `.ai/repo/prompts/fact-check.md`) checks every claim
against its source.

Many songs at once: `python3 scripts/backlog.py` lists what the owner's playlists hold and the
journal does not; `--source spotify` ranks the owner's Spotify picks without a review (top
tracks, liked songs, own playlists); `--limit N` takes one wave and `--batches N` splits it for N
`song-writer` agents (`.claude/agents/`), each running the same skill. `--screen` (`scripts/screen.py`)
orders a wave by how much MusicBrainz, Wikidata and Wikipedia know about each song (`writable`,
`ambiguous`, `thin`, with the evidence URLs for the writer); it orders, it never skips a song.

## Every review teaches

A review is also an educational article (ADR 0004, rule `project.educational-article`): the
concepts it demonstrates (`taxonomies.concept`, defined once in `data/concepts/` in every locale),
a listening guide by part of the song (and by time where sourced, which seeks the player),
objectives, questions, cited sources, credits and open identifiers live in its front matter, and
the page, the concept pages, the glossary and the structured data are derived from them.
`catalog.education` measures the corpus; `x-sonic.edu_required` makes it a requirement.

## Yearbooks

The owner's annual Spotify "Top Songs" playlists become yearbooks (ADR 0005, rule
`project.yearbook-integrity`, skill `import-yearbook`): `scripts/spotify.py` imports them into
`data/backlog/yearbook-<year>.toml`, every item resolves to one review (ISRC, then artist and
song; `review=` / `skip=` from the owner), and the yearbook pages, counts and each song's years
are derived. A song in several years is one page.

```sh
export SPOTIFY_CLIENT_ID=<your Spotify app>   # redirect URI http://127.0.0.1:8765/callback
python3 scripts/spotify.py auth               # once; the token stays outside the repository
python3 scripts/spotify.py discover           # your playlists that name a year
python3 scripts/spotify.py import <playlist> --year 2023 --write
python3 scripts/spotify.py import-export <data export folder> --write
python3 scripts/spotify.py coverage           # per year: present, missing, ambiguous, ...
```

## Spotify history

The owner's whole Spotify library is kept as one record per song and per playlist (ADR 0007,
rule `project.spotify-history`, skill `import-spotify-history`). Each record is Markdown whose
YAML front matter holds only JSON values, so people, LLMs, Majordomus and `json`/`yaml` readers
can all parse it. The repository is public, so the split is strict:

| Where | What | Committed |
|---|---|---|
| `data/spotify/tracks/<id>.md` | a recording: title, artists, album, Spotify ids, liked, yearbook and playlist positions, its review | yes |
| `data/spotify/playlists/<id>.md` | a playlist: kind (liked, own, yearbook, made-for-you, followed), items in order | yes |
| `data/spotify/library.md`, `index.json` | counts, saved albums, followed artists; per review what the history says | yes |
| `data/spotify/private/` | raw web-player snapshots, the data export, the same records with dates added and plays | **never** (ignored, refused by the gate) |

```sh
# scripts/spotify-web-crawl.js in the logged-in web player: SonicCrawl.run(), then download()
# (by hand, in the owner's own session: an owner-accepted risk, ADR 0007, rule project.provider-policy)
python3 scripts/spotify_history.py ingest-snapshot ~/Downloads/<snapshot>.json   # private store
python3 scripts/spotify_history.py import-export <unpacked export folder>          # private store
npm run derive           # the records and yearbooks (where the private store exists), then the catalogue
npm run spotify:check    # the gate: schemas, references, nothing private, records current
npm run spotify:stats
```

A review page reads `index.json`: a song the owner liked or keeps in playlists says so in its
details, and its Spotify link opens the recording itself rather than a search. The landing's "On
repeat this month" shows the owner's reviewed top tracks in rank order.

Every file has a schema (`data/spotify-{track,playlist,library,index,tables,manifest,web-snapshot}.schema.json`),
and `data/spotify/manifest.json` maps the tables, their keys and their foreign keys for
integration and joining. The knowledge record `spotify-history-format` sets out the format, the
scope and the localisation.

## Translate a page

Every page has its Czech counterpart beside it (`<name>.cs.md`), holding only language: the facts
stay in the English file. The procedure is the skill `.ai/repo/skills/translate/SKILL.md`:

```sh
python3 scripts/translate.py status                    # missing, stale or current, per page
python3 scripts/translate.py scaffold content/<file>.md   # the skeleton, every text TODO(translate)
# translate every text in place, then:
python3 scripts/translate.py check content/<file>.cs.md
python3 scripts/translate.py bless content/<file>.cs.md   # after translating a changed English text
python3 scripts/translate.py batches 8                 # the work left, for 8 translators
```

A term keeps its key in both languages (`/genre/house/`, `/cs/genre/house/`); its Czech label is
in `data/i18n/terms/cs.toml` (a concept's in `data/concepts/<slug>.toml`). The home page takes a
browser that prefers Czech to `/cs/` on a first visit; every other URL stays in its language.

## The player

Every track has the same controls, one effect each (component `track_actions`): **Play** plays
that track now, **Play next** puts it after the current one, the **queue** button adds it or
takes it out again, **Radio** and **Play all** replace the queue and say so; the "⋯" menu on
every card lists them all, labelled. When the queue runs out, autoplay (on by default) plays a
random track. The bar: previous,
play/pause, next, repeat, the queue (reorder, remove, shuffle, clear), minimise, close. The
video docks above the bar's right end as a card like the site's other panels: the YouTube
player (never covered, at least 200x200) and, on screens wide and tall enough, a caption with
the playing track's title and artist and the small/large video toggle. The queue survives
navigation and reloads. The address bar always names what is
playing (`?play=<track>&t=<seconds>`), so any page's URL is a link to this song at this moment; a
shared link cues it at that time, paused, ahead of the reader's own queue. A locked phone stops any embedded
video; "Open in the YouTube app" hands the queue to an app that keeps playing. Details:
knowledge `player-and-background-playback`.

## The visualiser

Twenty-five pictures of the music, each an original homage to one Winamp-era visualisation
(MilkDrop, AVS, Geiss, G-Force, WhiteCap and the preset authors of their scenes), listed once in
`data/visualizer.json`: ten 2D modes on p5 (`static/js/viz-2d.js`) and fifteen GPU modes on
three.js (`static/js/viz-gl.js`: MilkDrop-style feedback, fragment shaders, a reaction-diffusion,
3D scenes), each GPU mode with a p5 fallback. Both libraries load only when a mode of theirs is
shown, and the render scale adapts so phones keep their frame rate. Every mode reads one analysis
of the sound per frame (bands with automatic gain, waveform, kick/snare/hat onsets, flux,
centroid, tempo; stereo balance and width, chroma and key, flatness, rolloff, brightness,
K-weighted loudness and dynamics, the bar and its downbeat, sections) from a loopback input or the
microphone ("Follow the music"), or from this tab's audio when the reader picks it by name (analysis
only, nothing recorded or kept; ADR 0009, rule `project.provider-policy`); without any it follows
the player's clock and says so, since a YouTube frame's audio cannot be read. Each mode
has live controls (speed, reaction, colour, trails, symmetry, ...); cinema puts the video across
the screen with the picture around it, never over it. Everything is in the URL: `viz=<mode>`,
`viz.<control>=<value>`, `viz.video=cinema` beside the player's `play` and `t`. Keys: arrows
(mode), C (cinema), F (full screen), Esc.

## Develop

Requirements: Zola (`.zola-version`), Node 22, Python 3.11+ (`.tool-versions`), and
[Majordomus](https://majordomus.dev) for the git hooks.

```sh
npm ci                     # also wires .githooks (core.hooksPath)
npm run dev                # vendor + CSS + catalogue, then zola serve (scripts/dev.mjs)
npm run serve              # serve a built site (public/, or --dir <dir>) at http://127.0.0.1:1111/
npm run preview            # build for the local server, then serve it under /sonic-playground/
npm test                   # unit tests (catalogue, engine)
npm run typecheck          # tsc --checkJs over static/js, pyright over scripts/ and test/
bash scripts/verify.sh     # the whole gate CI runs, browser smoke test included
                           # (CHROME_PATH=<local Chrome> without Playwright's chromium)
python3 scripts/probe-videos.py   # which videos disappeared from YouTube (network)
python3 scripts/probe-links.py    # which external links stopped answering (network)
```

### Ports

`npm run dev`, `npm run serve` and `npm run preview` take their port and host from the first of:
the flag (`--port <n>`, `--host <h>`), the environment (`SONIC_PORT`, `SONIC_HOST`),
package.json's `"config": {"port": 1111, "host": "127.0.0.1"}`, the default (1111, 127.0.0.1);
one module resolves them for both servers (`scripts/port.mjs`). `--port 0` takes a free port, and
the URL actually served is always printed. A value that is no port (an integer 0-65535) exits 2;
a port something already answers on exits 1 before anything starts, naming the port, what holds
it (lsof, on macOS and Linux) and how to choose another.

```sh
npm run dev -- --port 4000 --drafts   # zola serve --port 4000 --interface 127.0.0.1 --drafts
SONIC_PORT=0 npm run preview          # a free port
npm run serve -- --dir /tmp/site --base   # a production build, under config.toml's base_url path
npm pkg set config.port=4000          # a new default (edits package.json)
```

`scripts/serve.mjs` is a zero-dependency static server that answers as GitHub Pages does
(directory index, slash redirect, 404 with `404.html`); it is for looking at a build here, and
nothing deploys it.

`scripts/verify.sh` runs, in order: the content contract (schema, references, one song one
review, prose that names its recording, the minimum length, no stock phrases) and catalogue
currency, the locales,
unit tests, the skill cases (`test/cases/`), type checks, vendored assets and CSS, `zola build`
(internal links are errors), the social cards, the built-site check (every local URL resolves,
every page has complete social tags, every page is linked from another, is its own canonical and is named back by its counterparts), and the browser smoke test (every page class, the
explorer, the player on desktop and phone, the router, the locales, axe-core's WCAG 2.2 A and AA
rules on one page of every kind in light and dark, and a sweep of every sitemap page for console
errors, warnings and failed requests). Last, new code is tested (rule `project.new-code-tested`):
`scripts/coverage.mjs` refuses any line the change adds to `static/js`, `scripts/*.mjs|cjs` or
`scripts/*.py` that no test ran, by file and line, judged against the browser's coverage of the
smoke test's feature checks, Node's own coverage and the unit suite's (`test/pycov.py`); a line
that cannot run under the tests carries `// untested: <reason>`, listed in every run. Locally the sweep visits only the pages the change since
`origin/main` can affect (changed reviews in both languages, their term pages, the home pages),
six browser pages at a time, and every page when a template, style, script, config or interface
string changed or with `VERIFY_FULL=1`; `scripts/verify.sh --sweep-plan <built site>` prints that
plan without running anything. CI always sweeps every page.

## Deploy

Pushing `main` deploys: `.github/workflows/pages.yml` runs the CI gate (`ci.yml`: conventional
commits, `majordomus doctor`, the gate above), deploys exactly the tested artefact to GitHub
Pages, waits until production serves the commit (`revision.txt`) and runs the smoke test against
production. After it, the `deploy-verifier` agent runs `npm run live -- <slug> --expect <sha>`
(`test/e2e/live.cjs`) for each review the push changed, its expectations derived from the
catalogue. The smoke test runs in six parallel jobs in both places (`SMOKE_SHARD=k/6`): shard 1
runs the feature checks and no sweep, and shards 2-6 share the sitemap sweep, each beside the
feature parts `PART_SHARD` gives it (`SMOKE_SWEEP=only`); `test/test_ci_budget.py` models every
shard's minutes within its watchdog, and the job `new-code-tested` judges every shard's browser
coverage; locally one run
checks every feature and sweeps what the change can affect (`VERIFY_FULL=1`: every page). Every job has a deadline (`test/cases/40_workflow_deadlines.sh`). There is no other
deploy target (rule `project.deploy-gate`). `content-health.yml` probes videos and external links
weekly.

## Repository layout

```
content/            reviews (front matter = the database) and pages/ (welcome, author, archive, insights, visualizer)
data/               track.schema.json (contract), review.toml, i18n/, backlog/, videos.json
docs/               visualizer.md, generated from data/visualizer*.json (scripts/viz-docs.py --write)
archetypes/         track.md, the template of a new review
templates/          components.html (UI components), partials/ (shell, player), page templates
static/js/          core (modules), router, player, track-menu, explorer, charts, constellation (a
                    review's Connections), i18n, site (shell)
static/data/        catalog.json, search.json, i18n.json (derived, committed), vendor.json
scripts/            catalog, track, backlog, i18n, og, check-built, check-components, probes, verify,
                    dev, serve and port (the local servers)
test/               unit tests, cases/ (skill and policy cases), e2e/smoke.cjs (Playwright),
                    e2e/live.cjs (one review on production)
types/              sonic.d.ts (the catalogue, i18n and module API, for tsc --checkJs)
.ai/                Majordomus layer: policy, rules, skills, ADRs, knowledge, workflows
.claude/            Claude Code: the add-song skill and the agents
```

## Licence

Reviews and images: CC BY-SA 4.0. Code: see `LICENSE`.

## AI agents

This repository is supervised by Majordomus. An agent starts at [AGENTS.md](AGENTS.md).
Claude Code subagents (`.claude/agents/`) carry no rules of their own; each serves the `.ai/`
layer:

| Agent | Serves | Use |
| --- | --- | --- |
| `song-writer` | skill `add-song` | a batch of songs from `scripts/backlog.py --batches N` |
| `ui-reviewer` | rules ui-components, ui-localised, console-clean | after a change to templates, scripts or styles |
| `deploy-verifier` | rule deploy-gate | after pushing `main`, or when production looks wrong |
