#!/usr/bin/env python3
"""Check the built site: every same-origin URL any page or feed references (src, href, srcset,
poster; any quoting; absolute, root-relative or relative, resolved against the page's deployed
URL) is a file of the build under the site path, and no page embeds a raw iframe (videos go
through the video component). Every <img> has its width and height (nothing shifts as it loads),
and no image a page references weighs more than data/media.toml budget.image_kb (rule
project.media-budget: a page shows derived variants, never a source). Every page has exactly one
<h1>, its title: content headings start at ## (a redirect stub has no <html> and is skipped).
Every page's social card is a .jpg (or the format data/media.toml [social] names) within its
card_kb budget, named with the cache-buster ?v=<[social] version>, and it is that page's own (rule
project.social-preview): og/manifest.json, written by scripts/og.cjs after it rendered the cards,
names it as a card of the page's path, in the page's language, of a kind that has its own design,
with the digest of the very file in the build (a stub under card_min_kb is never a card); a track
page's card in every language is the track card of that very track, with that track's still when
it has a video (or the record art when the still failed to load, recorded and counted against
still_failures_max); a term, concept or yearbook card shows only tracks the page's <main> lists,
in its order.
Every link and button has an accessible name (its text, an aria-label, aria-labelledby, a title or
an image's alt) or is out of reach entirely (aria-hidden="true" and tabindex="-1": a redundant
link beside the one that carries the name), or sits in a subtree not exposed yet (an ancestor or
itself `hidden` or aria-hidden: the player bar and the explorer's "more" button are filled by the
browser when they appear). WCAG 4.1.2.

Zola's link checker validates Markdown links to other pages; it does not see raw HTML in the
reviews or attributes the templates compute. This reads what a browser would request.

    python3 scripts/check-built.py <public dir> <base url>     exit 1 on any finding
"""
from __future__ import annotations

import hashlib
import html
import json
import os
import re
import sys
import tomllib
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import unquote, urljoin, urlsplit

URL_ATTRS = {"src", "href", "poster", "data-copy-link"}
# The social cards are rendered by scripts/og.cjs (a browser); without one (the pre-push gate) the
# tags are still checked, the files are not: CHECK_OG_FILES=0.
OG_FILES = os.environ.get("CHECK_OG_FILES", "1") != "0"
ROOT = Path(__file__).resolve().parent.parent
MEDIA = tomllib.loads((ROOT / "data" / "media.toml").read_text(encoding="utf-8"))
IMAGE_BYTES = MEDIA["budget"]["image_kb"] * 1024
CARD = MEDIA["social"]
CARD_EXT = "jpg" if CARD["format"] == "jpeg" else CARD["format"]
CARD_BYTES = CARD["card_kb"] * 1024
CARD_MIN_BYTES = CARD["card_min_kb"] * 1024
CARD_QUERY = f"?v={CARD['version']}"
# The kinds scripts/og.cjs designs a card for; anything else (a generic card) is refused.
CARD_KINDS = frozenset({"home", "track", "taxonomy", "term", "concept", "yearbook", "yearbooks", "archive",
                        "insights", "welcome", "author", "visualizer", "visualizations", "404"})
# The cards that show the stills of the tracks their page lists, never another page's.
LISTING_KINDS = frozenset({"term", "concept", "yearbook"})
VOID = {"area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "source", "track", "wbr"}


# Every page carries a complete social preview (rule project.social-preview).
SOCIAL = ["og:title", "og:description", "og:url", "og:image", "og:image:width", "og:image:height",
          "og:image:alt", "og:type", "og:site_name", "twitter:card", "twitter:title",
          "twitter:description", "twitter:image", "description"]


class Refs(HTMLParser):
    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.urls: list[str] = []
        self.links: list[str] = []  # every <a href>: what a reader can follow
        self.main_links: list[str] = []  # the <a href> inside <main>, in order: what the page lists
        self.in_main = 0
        self.alternates: dict[str, str] = {}  # hreflang -> the page in that language
        self.redirect = False
        self.lang = ""
        self.iframes = 0
        self.meta: dict[str, str] = {}
        self.canonical = ""
        self.in_title = False
        self.title = ""
        self.images: list[str] = []
        self.h1 = 0
        self.controls: list[dict] = []   # open <a href> / <button>: their name so far
        self.hidden: list[str] = []      # open elements inside a hidden subtree (hidden, aria-hidden)
        self.unnamed: list[str] = []
        # aria-labelledby names a control by other elements' text: an id names nothing until it is
        # resolved, so the text of every element with an id is kept and the check waits for the end.
        self.open_ids: list[tuple[str, str]] = []  # (tag, id) of open elements that carry an id
        self.texts: dict[str, str] = {}
        self.labelled: list[tuple[str, list[str]]] = []  # (control, referenced ids), still unnamed
        self.unsized: list[str] = []
        self.unsourced: list[str] = []
        # The social and search metadata per class (social_meta_problems): every meta in order
        # (og:locale:alternate repeats), the JSON-LD blocks and the page's language.
        self.metas: list[tuple[str, str]] = []
        self.ld: list[str] = []
        self.in_ld = False
        self.lang = ""

    def handle_endtag(self, tag):
        if tag == "title":
            self.in_title = False
        if tag == "main":
            self.in_main -= 1
        if tag == "script":
            self.in_ld = False
        if self.hidden and self.hidden[-1] == tag:
            self.hidden.pop()
        if tag in ("a", "button") and self.controls and self.controls[-1]["tag"] == tag:
            c = self.controls.pop()
            if not c["name"].strip() and not c["hidden"]:
                if c["labelledby"]:
                    self.labelled.append((c["desc"], c["labelledby"]))
                else:
                    self.unnamed.append(c["desc"])
        if self.open_ids and self.open_ids[-1][0] == tag:
            self.open_ids.pop()

    def handle_data(self, data):
        if self.in_title:
            self.title += data
        if self.in_ld:
            self.ld[-1] += data
        for c in self.controls:
            c["name"] += data
        for _, ident in self.open_ids:
            self.texts[ident] = self.texts.get(ident, "") + data

    def close(self) -> None:
        super().close()
        for desc, ids in self.labelled:
            if not "".join(self.texts.get(i, "") for i in ids).strip():
                self.unnamed.append(desc)

    def handle_starttag(self, tag, attrs):
        a = dict(attrs)
        if a.get("id") and tag not in VOID:
            self.open_ids.append((tag, a.get("id") or ""))
        if tag == "title":
            self.in_title = True
        if tag == "html":
            self.lang = a.get("lang") or ""
        if tag == "main":
            self.in_main += 1
        name = a.get("property") or a.get("name")
        if tag == "meta" and name:
            self.meta[name] = a.get("content") or ""
            self.metas.append((name, a.get("content") or ""))
        if tag == "script" and a.get("type") == "application/ld+json":
            self.in_ld = True
            self.ld.append("")
        if tag == "html":
            self.lang = a.get("lang") or ""
        if tag == "link" and a.get("rel") == "canonical":
            self.canonical = a.get("href") or ""
        if tag == "link" and a.get("rel") == "alternate" and a.get("hreflang") and a.get("href"):
            self.alternates[a.get("hreflang") or ""] = a.get("href") or ""
        if tag == "iframe":
            self.iframes += 1
        if tag == "h1":
            self.h1 += 1
        concealed = bool(self.hidden) or "hidden" in a or a.get("aria-hidden") == "true"
        if concealed and tag not in VOID:
            self.hidden.append(tag)
        if (tag == "a" and a.get("href") is not None) or tag == "button":
            named = " ".join(filter(None, [a.get("aria-label"), a.get("title")]))
            hidden = concealed and (a.get("tabindex") == "-1" or len(self.hidden) > 1 or "hidden" in a)
            self.controls.append({"tag": tag, "name": named, "hidden": hidden,
                                  "labelledby": (a.get("aria-labelledby") or "").split(),
                                  "desc": f"<{tag} {'href=' + (a.get('href') or '')[:60] if tag == 'a' else 'class=' + (a.get('class') or '')[:40]}>"})
        if tag == "img" and a.get("alt"):
            for c in self.controls:
                c["name"] += a["alt"]
        if tag == "img" and not (a.get("width") and a.get("height")):
            self.unsized.append(a.get("src") or "?")
        # A YouTube still offers every still data/media.toml [youtube] names, sized for the page
        # (the `still` component): one fixed file is either blurry or several times the bytes.
        if tag == "img" and (a.get("src") or "").startswith("https://i.ytimg.com/") \
                and not (a.get("srcset") and a.get("sizes")):
            self.unsourced.append(a.get("src") or "?")
        href = a.get("href")
        if tag == "a" and href:
            self.links.append(href)
            if self.in_main > 0:
                self.main_links.append(href)
        if tag == "meta" and (a.get("http-equiv") or "").lower() == "refresh":
            self.redirect = True
        if tag in ("img", "source"):
            src = a.get("src")
            if src:
                self.images.append(src)
            self.images += [part.strip().split(" ")[0] for part in (a.get("srcset") or "").split(",") if part.strip()]
        for name, value in attrs:
            if not value:
                continue
            if name in URL_ATTRS:
                self.urls.append(value)
            elif name == "srcset":
                self.urls += [part.strip().split(" ")[0] for part in value.split(",") if part.strip()]


# --- The social and search metadata of every page class (rule project.social-preview) ---------
# templates/base.html derives every page's class and prints it as <meta name="page-class"
# content="<kind>[ <key>]">: "track", "home", "404", or a kind (term, taxonomy, page, section)
# with the term's taxonomy or the page's first path segment ("term concept", "page author").
# A class requires what "*" requires, then its kind's, then its own: a later entry overrides a
# tag, JSON-LD types add up and "no_ld" takes some away. A tag's value is "" (present and not
# empty), "=<v>" (exactly v), "~<v>" (contains v), "#" (positive integers) or "url" (absolute
# URLs of this site, each a file of the build). "when" adds the tags a fact of the page's
# catalogue entry makes due (a track with a known length has music:duration); "first_ld" is the
# type the first node of the first JSON-LD block must be. A page or section class is declared
# here by name before it ships; a term or taxonomy class by its taxonomy in config.toml.
META_CLASSES: dict[str, dict] = {
    "*": {
        "meta": {"robots": "~max-image-preview:large", "og:locale": "", "og:locale:alternate": "",
                 "og:image:type": "~image/", "og:image:secure_url": "url", "og:url": "url",
                 "twitter:image:alt": "", "twitter:site": ""},
        "ld": ["BreadcrumbList", "ImageObject", "WebPage"],
        "hreflang": ["x-default"],
    },
    "home": {"meta": {"og:type": "=website"}, "ld": ["WebSite", "SearchAction"], "no_ld": ["BreadcrumbList"]},
    "track": {
        "meta": {"og:type": "=music.song", "twitter:label1": "", "twitter:data1": ""},
        "ld": ["ItemPage", "MusicRecording", "Article", "LearningResource"], "first_ld": "MusicRecording",
        "when": {"duration": {"music:duration": "#"}, "dated": {"twitter:label2": "", "twitter:data2": ""}},
    },
    "term": {"meta": {"og:type": "=website", "twitter:label1": "", "twitter:data1": "#",
                      "twitter:label2": "", "twitter:data2": ""}, "ld": ["CollectionPage", "ItemList"]},
    "term concept": {"meta": {"og:type": "=article", "article:author": "url", "article:section": ""},
                     "ld": ["DefinedTerm", "DefinedTermSet"], "no_ld": ["ItemList"]},
    "taxonomy": {"meta": {"og:type": "=website"}, "ld": ["CollectionPage", "ItemList"]},
    "taxonomy concept": {"ld": ["DefinedTermSet", "DefinedTerm"], "no_ld": ["ItemList"]},
    "page": {"meta": {"og:type": "=website"}},
    "page author": {"meta": {"og:type": "=profile", "profile:username": ""}, "ld": ["ProfilePage", "Person"]},
    "page welcome": {"ld": ["AboutPage"]},
    "page archive": {"ld": ["CollectionPage"]},
    "page insights": {},
    # The visualiser's directory and its technical guide per mode (templates/visualizer-*.html).
    "page visualizations": {},
    # The visualiser's documentation (templates/visualizer-docs.html), rendered from its registry.
    "page visualizer": {},
    "page yearbook": {"meta": {"og:type": "=music.playlist", "music:creator": "url", "music:song": "url",
                               "music:song:track": "#", "twitter:label1": "", "twitter:data1": "#"},
                      "ld": ["CollectionPage", "MusicPlaylist"]},
    "section": {"meta": {"og:type": "=website"}, "ld": ["CollectionPage"]},
    "section yearbook": {},
    "section visualizations": {},
    "404": {"meta": {"robots": "~noindex", "og:type": "=website", "og:url": ""},
            "no_ld": ["BreadcrumbList", "ImageObject", "WebPage"], "hreflang": []},
}
# What search engines show of a description, what X takes of one, what an unfurl shows.
META_LENGTHS = {"description": (50, 160), "twitter:description": (50, 200), "og:description": (50, 300)}
# The schema.org types a page type counts as too (an ItemPage is a WebPage).
LD_SUPERTYPES = {"ItemPage": "WebPage", "CollectionPage": "WebPage", "ProfilePage": "WebPage",
                 "AboutPage": "WebPage"}
# A value escaped twice: the parser has decoded the attribute once, and JSON-LD is not HTML.
ENTITY = re.compile(r"&(?:amp|quot|apos|lt|gt|nbsp|#\d+|#x[0-9a-fA-F]+);")
# What a cut text must not end on before its ellipsis (an opening mark, a joiner, a full stop).
CUT_TAIL = set(",;:–—-'\"„“”‘’([/.!? ")
OPENERS = "„“\"'‘(["
IMAGE_EXT = (".jpg", ".jpeg", ".png", ".webp", ".svg", ".gif")


def meta_requirements(page_class: str, taxonomies: set[str] | frozenset[str] = frozenset()) -> dict | None:
    """The merged requirements of a page class, or None when the class is not declared."""
    kind, _, key = page_class.partition(" ")
    declared = page_class in META_CLASSES or (kind in ("term", "taxonomy") and key in taxonomies)
    if not declared or kind not in META_CLASSES:
        return None
    merged: dict = {"meta": {}, "ld": set(), "no_ld": set(), "hreflang": [], "when": {}, "first_ld": ""}
    for name in dict.fromkeys(("*", kind, page_class)):
        entry = META_CLASSES.get(name, {})
        merged["meta"].update(entry.get("meta", {}))
        merged["ld"] |= set(entry.get("ld", []))
        merged["no_ld"] |= set(entry.get("no_ld", []))
        merged["hreflang"] = entry.get("hreflang", merged["hreflang"])
        merged["when"].update(entry.get("when", {}))
        merged["first_ld"] = entry.get("first_ld", merged["first_ld"])
    merged["ld"] -= merged["no_ld"]
    return merged


def ld_walk(blocks: list[str]) -> dict:
    """What a page's JSON-LD holds: every @type (with the WebPage a page subtype is too), every
    string, every URL a url, item or @id names, the nodes by @id, the first block's first node
    type, and the reasons of the blocks that are not JSON."""
    out: dict = {"types": set(), "strings": [], "urls": set(), "ids": {}, "first": "", "broken": []}

    def walk(node, key="") -> None:
        if isinstance(node, list):
            for x in node:
                walk(x, key)
        elif isinstance(node, dict):
            kinds = node.get("@type") or []
            for k in kinds if isinstance(kinds, list) else [kinds]:
                out["types"].add(k)
                if k in LD_SUPERTYPES:
                    out["types"].add(LD_SUPERTYPES[k])
            if isinstance(node.get("@id"), str):
                out["ids"].setdefault(node["@id"], node)
            for k, v in node.items():
                walk(v, k)
        elif isinstance(node, str):
            out["strings"].append(node)
            if key in ("url", "item", "@id"):
                out["urls"].add(node)
    for i, block in enumerate(blocks):
        try:
            data = json.loads(block)
        except json.JSONDecodeError as e:
            out["broken"].append(str(e))
            continue
        if i == 0:
            first = (data.get("@graph") or [data])[0] if isinstance(data, dict) else {}
            out["first"] = str(first.get("@type", "")) if isinstance(first, dict) else ""
        walk(data)
    return out


def value_problem(name: str, want: str, values: list[str], site: str) -> str:
    """Why a tag's values do not meet a requirement, or ""."""
    values = [v.strip() for v in values if v.strip()]
    if not values:
        return f"missing {name}"
    if want.startswith("=") and values[0] != want[1:]:
        return f"{name} is {values[0]!r}, its class needs {want[1:]!r}"
    if want.startswith("~") and want[1:] not in values[0]:
        return f"{name} {values[0]!r} lacks {want[1:]!r}"
    if want == "#" and not all(v.isdigit() and int(v) > 0 for v in values):
        return f"{name} {values[:3]!r} is not a positive integer"
    if want == "url" and not all(v.startswith(site) for v in values):
        return f"{name} {values[:3]!r} is not an absolute URL of this site"
    return ""


def cut_problem(name: str, text: str, stopwords: set[str], quotes: str) -> str:
    """Why a text cut to its budget ends badly, or "": an ellipsis after an opening mark, a joiner
    or a full stop, after a stopword of the page's language, or with a quote or a bracket open."""
    if not text.endswith("…"):
        return ""
    body = text[:-1]
    last = (body.split() or [""])[-1].strip("".join(CUT_TAIL)).lower()
    opening, closing = (quotes + "  ")[:2]
    if not body or body[-1] in CUT_TAIL:
        return f"{name} is cut after {body[-1:]!r}: …{text[-30:]}"
    if last in stopwords:
        return f"{name} is cut after the stopword {last!r}: …{text[-30:]}"
    if body.count(opening) > body.count(closing) or body.count("(") > body.count(")") or body.count('"') % 2:
        return f"{name} is cut inside a quote or a bracket: …{text[-30:]}"
    return ""


def sentence_end(before: str, after: str, abbreviations: set[str]) -> bool:
    """Whether `before` + " " + `after` breaks at a sentence: `before` ends with a full stop after
    a word of three or more characters (or a lowercase one of two: "it.", "so.") that starts with
    no digit, holds no other full stop and is no abbreviation of the language
    (seo.abbreviations), and `after` starts with a capital, past an opening quote or bracket.
    Not: "Vol.", "Doug E.", "R.E.A.L.", "15. místa", "Dreadzone vs." (templates/components.html
    seo_cut uses the same definition)."""
    after = after.lstrip(OPENERS)
    if not before.endswith(".") or not after[:1].isupper():
        return False
    word = (before[:-1].split() or [""])[-1].lstrip(OPENERS)
    long_enough = len(word) >= 3 or (len(word) == 2 and word.islower())
    return long_enough and not word[:1].isdigit() and "." not in word and word.lower() not in abbreviations


def stop_problem(name: str, text: str, source: str, abbreviations: set[str]) -> str:
    """Why a text shortened from its source ends neither with an ellipsis nor at a sentence end, or
    "". A later page's " · page N" is set aside; a text that is its source is never judged."""
    core = text
    if not source.startswith(core) and " · " in core:
        core = core.rsplit(" · ", 1)[0]
    if not source or core == source or core.endswith("…") or not source.startswith(core):
        return ""
    if sentence_end(core, source[len(core):].lstrip(), abbreviations):
        return ""
    return f"{name} stops inside a sentence without an ellipsis: …{core[-40:]}"


def page_sources(catalog: dict) -> dict[str, str]:
    """The text each page's description is cut from, by path: a review's description in its
    language, a concept's definition (every page of its listing)."""
    out: dict[str, str] = {}
    for t in catalog.get("tracks", []):
        out[t["path"]] = t.get("description", "")
        for v in (t.get("i18n") or {}).values():
            out[v["path"]] = v.get("description", "")
    langs = catalog.get("languages") or []
    for c in catalog.get("concepts", []):
        for lang, text in (c.get("definition") or {}).items():
            prefix = "" if not langs or lang == langs[0] else f"{lang}/"
            out[f"{prefix}concept/{c['slug']}/"] = text
    return out


def names_problem(text: str, template: str, cap: int = 3) -> str:
    """Why the names a term's description lists (data/i18n seo.term_artists, "{artists}") are not
    at most `cap` distinct people, or ""."""
    before, _, after = template.partition("{artists}")
    if not before or before not in text:
        return ""
    listed = text.split(before, 1)[1]
    listed = listed.split(after, 1)[0] if after and after in listed else listed.rstrip("…")
    names = [n.strip() for n in listed.split(",") if n.strip()]
    if len(names) > cap or len(set(names)) < len(names):
        return f"lists {len(names)} names ({len(set(names))} distinct), at most {cap} distinct: {listed[:80]}"
    return ""


def track_facts(catalog: dict) -> dict[str, set[str]]:
    """The facts of each review page (its path in every language) that make tags due."""
    out: dict[str, set[str]] = {}
    for t in catalog.get("tracks", []):
        x = t.get("extra") or {}
        facts = set()
        if x.get("video_duration"):
            facts |= {"duration", "dated"}
        if x.get("release_year"):
            facts.add("dated")
        for path in [t["path"]] + [v["path"] for v in (t.get("i18n") or {}).values()]:
            out[path] = facts
    return out


def social_meta_problems(rel: str, parser: Refs, facts: dict[str, set[str]], site: str, env: dict,
                         source: str = "") -> list[str]:
    """Everything a page's class requires of its head (META_CLASSES): its tags and their values,
    its description lengths and cuts, an alt text that describes the card, og:locale in the
    page's language and every other one as an alternate, no value escaped twice, every URL it
    names a file of the build, and the page's JSON-LD node naming its canonical URL and language.
    `env`: locale_env() and `exists`, whether a URL of the site is a file of the build."""
    page_class = parser.meta.get("page-class", "").strip()
    if not page_class:
        return [f"{rel}: no <meta name=\"page-class\"> (templates/base.html derives it)"]
    need = meta_requirements(page_class, env["taxonomies"])
    if need is None:
        return [f"{rel}: page class {page_class!r} is not declared in check-built.py META_CLASSES"]
    where = f"{rel} ({page_class})"
    values: dict[str, list[str]] = {}
    for name, content in parser.metas:
        values.setdefault(name, []).append(content)
    due = dict(need["meta"])
    path = rel[: -len("index.html")] if rel.endswith("index.html") else rel
    for fact in sorted(facts.get(path, set())):
        due.update(need["when"].get(fact, {}))
    out = [f"{where}: {p}" for name, want in sorted(due.items())
           if (p := value_problem(name, want, values.get(name, []), site))]
    stop = env["stopwords"].get(parser.lang, set())
    for name, (low, high) in META_LENGTHS.items():
        text = (parser.meta.get(name) or "").strip()
        if text and not low <= len(text) <= high:
            out.append(f"{where}: {name} is {len(text)} characters, its budget is {low}-{high}")
        if p := cut_problem(name, text, stop, env["quotes"].get(parser.lang, "")):
            out.append(f"{where}: {p}")
        if name != "twitter:description" and (
                p := stop_problem(name, text, source, env["abbreviations"].get(parser.lang, set()))):
            out.append(f"{where}: {p}")
    if page_class.startswith("term ") and (
            p := names_problem(parser.meta.get("og:description", ""), env["artists"].get(parser.lang, ""))):
        out.append(f"{where}: og:description {p}")
    if parser.meta.get("og:image:alt", "").strip() == parser.meta.get("og:title", "").strip():
        out.append(f"{where}: og:image:alt only repeats og:title (describe the card)")
    own = env["locales"].get(parser.lang, "")
    if own and parser.meta.get("og:locale") != own:
        out.append(f"{where}: og:locale {parser.meta.get('og:locale')!r} is not the page language's {own!r}")
    others = sorted(v for k, v in env["locales"].items() if k != parser.lang)
    if own and sorted(values.get("og:locale:alternate", [])) != others:
        out.append(f"{where}: og:locale:alternate {values.get('og:locale:alternate', [])} is not every "
                   f"other language {others}")
    out += [f"{where}: no hreflang {lang}" for lang in need["hreflang"] if lang not in parser.alternates]
    for name, content in parser.metas:
        if ENTITY.search(content):
            out.append(f"{where}: {name} is escaped twice: {content[:80]}")
    ld = ld_walk(parser.ld)
    out += [f"{where}: JSON-LD is not JSON ({e})" for e in ld["broken"]]
    out += [f"{where}: JSON-LD holds an HTML entity: {s[:80]}" for s in ld["strings"] if ENTITY.search(s)][:3]
    if missing := sorted(need["ld"] - ld["types"]):
        out.append(f"{where}: JSON-LD lacks {', '.join(missing)}")
    if extra := sorted(need["no_ld"] & ld["types"]):
        out.append(f"{where}: JSON-LD has {', '.join(extra)}, which its class must not")
    if need["first_ld"] and ld["first"] != need["first_ld"]:
        out.append(f"{where}: the first JSON-LD node is {ld['first']!r}, its class needs {need['first_ld']!r}")
    if "WebPage" in need["ld"]:
        node = ld["ids"].get(parser.canonical + "#page")
        if not node:
            out.append(f"{where}: no JSON-LD page node {parser.canonical}#page")
        elif node.get("url") != parser.canonical or node.get("inLanguage") != parser.lang:
            out.append(f"{where}: the JSON-LD page node names {node.get('url')} in {node.get('inLanguage')!r}, "
                       f"not {parser.canonical} in {parser.lang!r}")
    named = {u for u in ld["urls"]} | {v for k, vs in values.items() if due.get(k) == "url" for v in vs}
    for url in sorted(named):
        bare = url.split("#")[0].split("?")[0]
        if bare.startswith(site) and not bare.lower().endswith(IMAGE_EXT) and not env["exists"](bare):
            out.append(f"{where}: names {url}, which is not a page of the build")
    return out


def paginated_problems(descriptions: dict[str, str]) -> list[str]:
    """A later page of a listing whose description is its first page's (a duplicate to a search
    engine)."""
    out = []
    for url, text in sorted(descriptions.items()):
        if m := re.search(r"^(.*/)page/\d+/$", url):
            if descriptions.get(m.group(1)) == text:
                out.append(f"{url}: its description is its first page's ({m.group(1)})")
    return out


def locale_env() -> dict:
    """Each language's og:locale, stopwords, quotation marks and the sentence a term's artists
    are listed in (data/i18n/<lang>.toml seo.locale, seo.stopwords, seo.quotes, seo.term_artists),
    and the taxonomies of config.toml."""
    out: dict = {"locales": {}, "stopwords": {}, "quotes": {}, "artists": {}, "abbreviations": {}}
    for f in sorted((ROOT / "data" / "i18n").glob("*.toml")):
        strings = tomllib.loads(f.read_text(encoding="utf-8"))
        if "seo.locale" in strings:
            out["locales"][f.stem] = strings["seo.locale"]
            out["stopwords"][f.stem] = set(strings.get("seo.stopwords", "").split())
            out["quotes"][f.stem] = strings.get("seo.quotes", "")
            out["artists"][f.stem] = strings.get("seo.term_artists", "")
            out["abbreviations"][f.stem] = set(strings.get("seo.abbreviations", "").split())
    config = tomllib.loads((ROOT / "config.toml").read_text(encoding="utf-8"))
    out["taxonomies"] = {t["name"] for t in config.get("taxonomies", [])}
    return out


def page_url(base: str, rel: str) -> str:
    """The URL the page is served at: dir/index.html is dir/."""
    if rel.endswith("index.html"):
        rel = rel[: -len("index.html")]
    return urljoin(base, rel)


def track_pages(catalog: dict) -> dict[str, dict]:
    """Every track page, by its path in each language ("x/", "cs/x/"): the track it is."""
    pages: dict[str, dict] = {}
    for track in catalog.get("tracks", []):
        pages[track["path"]] = track
        for tr in (track.get("i18n") or {}).values():
            if tr.get("path"):
                pages[tr["path"]] = track
    return pages


def load_manifest(public: Path) -> dict | None:
    """og/manifest.json (cards: key -> what the card shows), None when there is no manifest."""
    file = public / "og" / "manifest.json"
    return json.loads(file.read_text(encoding="utf-8")) if file.is_file() else None


def card_file_problems(card: Path, entry: dict | None) -> list[str]:
    """Why the card file is not the one og.cjs rendered and recorded: a stub, or other bytes."""
    size = card.stat().st_size
    if size < CARD_MIN_BYTES:
        return [f"its social card is a stub ({size} B, under card_min_kb {CARD['card_min_kb']} kB)"]
    if entry is None:
        return []
    if not entry.get("sha256"):
        return ["its social card has no digest in og/manifest.json (written after rendering)"]
    if hashlib.sha256(card.read_bytes()).hexdigest() != entry["sha256"] or size != entry.get("bytes"):
        return ["its social card is not the card og.cjs rendered (its digest differs from og/manifest.json)"]
    return []


def card_problems(page: str, lang: str, listed: list[str], entry: dict | None, track: dict | None,
                  failed: set[str] | frozenset[str] = frozenset()) -> list[str]:
    """Why a page's card is not its own: `page` is its path ("cs/x/", "" for the root, "404"),
    `listed` the track sources its <main> links to, in order, `entry` its card in
    og/manifest.json, `track` the track the page is (None for any other page), `failed` the
    videos whose still the manifest records as failed (still_failures)."""
    if entry is None:
        return ["its social card is not in og/manifest.json (scripts/og.cjs)"]
    out = []
    if entry.get("path") != page:
        out.append(f"its social card is the card of /{entry.get('path')}, not of this page")
    if entry.get("lang") != lang:
        out.append(f"its social card is in {entry.get('lang')!r}, the page in {lang!r}")
    kind = entry.get("kind")
    if kind not in CARD_KINDS:
        out.append(f"its social card is a {kind!r} card, not one of the designed kinds ({', '.join(sorted(CARD_KINDS))})")
    if track is not None:
        if kind != "track" or entry.get("track") != track["source"]:
            out.append(f"its social card is a {kind!r} card of {entry.get('track')!r}, not the track card of "
                       f"{track['source']}")
        elif track.get("youtube") and not track.get("video_gone") and entry.get("still_ok") is False:
            if track["youtube"] not in failed:
                out.append(f"its social card claims {track['youtube']}'s still failed, which is not in "
                           f"og/manifest.json still_failures")
        elif track.get("youtube") and not track.get("video_gone"):
            if not entry.get("still"):
                out.append(f"its social card has no still, though {track['source']} has a video")
            elif f"/vi/{track['youtube']}/" not in entry["still"]:
                out.append(f"its social card shows {entry['still']}, not the still of {track['youtube']}")
    elif kind == "track":
        out.append(f"its social card is the track card of {entry.get('track')!r}, but the page is no track")
    if kind in LISTING_KINDS:
        shown = entry.get("tracks", [])
        foreign = [x for x in shown if x not in listed]
        if foreign:
            out.append(f"its social card shows {len(foreign)} track(s) the page does not list: {', '.join(foreign[:3])}")
        elif [listed.index(x) for x in shown] != sorted(listed.index(x) for x in shown):
            out.append("its social card shows the page's tracks not in the order the page lists them")
    return out


def main() -> int:
    if len(sys.argv) != 3:
        print((__doc__ or "").strip().splitlines()[-1], file=sys.stderr)
        return 2
    public = Path(sys.argv[1]).resolve()
    base = sys.argv[2].rstrip("/") + "/"
    site = urlsplit(base)
    prefix = site.path  # e.g. /sonic-playground/
    origin = f"{site.scheme}://{site.netloc}"
    problems: list[str] = []
    files = sorted(public.rglob("*.html")) + sorted(public.rglob("*.xml"))
    # Reachability: every page is linked from another page, or a reader cannot get to it (the
    # concept pages after the first 24 tracks had no pager, 2026-11-14: 26 pages nobody reached).
    reached: set[Path] = set()
    pages: set[Path] = set()
    # Identity: a page is its own canonical URL (page 2 of a listing used to name page 1, which
    # tells a search engine to drop it), and its language counterparts name it back.
    alternates: dict[str, dict[str, str]] = {}
    # What every card shows (scripts/og.cjs): each page's must be its own.
    manifest = load_manifest(public) if OG_FILES else {}
    if manifest is None:
        problems.append("og/manifest.json: missing (scripts/og.cjs writes it with the cards)")
        manifest = {}
    cards = manifest.get("cards", {})
    failed = manifest.get("still_failures", [])
    if len(failed) > CARD["still_failures_max"]:
        problems.append(f"og/manifest.json: {len(failed)} stills failed to load, over still_failures_max "
                        f"{CARD['still_failures_max']} (data/media.toml [social]): {', '.join(failed[:5])}")
    catalog_file = public / "data" / "catalog.json"
    tracks = track_pages(json.loads(catalog_file.read_text(encoding="utf-8"))) if catalog_file.is_file() else {}
    card_sources = {urlsplit(urljoin(base, path)).path: t.get("source", "") for path, t in tracks.items()}
    # What each page's class requires of its head (social_meta_problems).
    catalog = public / "data" / "catalog.json"
    catalogue = json.loads(catalog.read_text(encoding="utf-8")) if catalog.is_file() else {}
    facts = track_facts(catalogue)
    sources = page_sources(catalogue)
    env = {**locale_env(), "exists": lambda url: (public / unquote(urlsplit(url).path[len(prefix):])
                                                  / ("index.html" if url.endswith("/") else "")).is_file()}
    descriptions: dict[str, str] = {}
    for file in files:
        rel = file.relative_to(public).as_posix()
        text = file.read_text(encoding="utf-8", errors="replace")
        parser = Refs()
        # A feed carries its entries' HTML escaped inside the XML: unescape it to parse it.
        parser.feed(html.unescape(text) if file.suffix == ".xml" else text)
        parser.close()
        if parser.iframes and file.suffix == ".html":
            problems.append(f"{rel}: raw <iframe> (use the video component or a link)")
        if file.suffix == ".html" and "<html" in text[:300]:
            path = re.sub(r"page/\d+/$", "", rel[: -len("index.html")] if rel.endswith("index.html") else rel)
            problems += social_meta_problems(rel, parser, facts, origin + prefix, env, sources.get(path, ""))
            descriptions[page_url(base, rel)] = parser.meta.get("description", "")
            missing = [k for k in SOCIAL if not (parser.meta.get(k) or "").strip()]
            if missing:
                problems.append(f"{rel}: social preview incomplete, missing {', '.join(missing)}")
            if not parser.title.strip() or not parser.canonical:
                problems.append(f"{rel}: no <title> or canonical link")
            for desc in sorted(set(parser.unnamed))[:5]:
                problems.append(f"{rel}: {desc} has no accessible name (text, aria-label, title or an "
                                f"image's alt), and is not hidden as a redundant link")
            if parser.h1 != 1:
                problems.append(f"{rel}: {parser.h1} <h1> elements; a page has exactly one, its title "
                                f"(content starts at ##)")
            image = parser.meta.get("og:image", "")
            if image and image != parser.meta.get("twitter:image"):
                problems.append(f"{rel}: og:image and twitter:image differ")
            if image and not image.startswith(origin + prefix):
                problems.append(f"{rel}: og:image {image} is not an absolute URL of this site")
            elif image and not image.endswith(CARD_QUERY):
                problems.append(f"{rel}: og:image {image} without {CARD_QUERY} (data/media.toml [social] version: "
                                f"a network caches a card by its URL)")
            elif image and not urlsplit(image).path.endswith("." + CARD_EXT):
                problems.append(f"{rel}: og:image {image} is not a .{CARD_EXT} card (data/media.toml [social])")
            elif image and OG_FILES:
                card = public / unquote(urlsplit(image).path[len(prefix):])
                if not card.is_file():
                    problems.append(f"{rel}: og:image {image} does not exist in the build (scripts/og.cjs)")
                elif card.stat().st_size > CARD_BYTES:
                    problems.append(f"{rel}: its social card weighs {card.stat().st_size // 1024} kB, over the "
                                    f"budget of {CARD['card_kb']} kB (data/media.toml [social])")
                if card.is_file():
                    page = "404" if rel == "404.html" else rel[: -len("index.html")]
                    listed = [card_sources[p] for p in (urlsplit(urljoin(page_url(base, rel), h)).path for h in parser.main_links)
                              if p in card_sources]
                    listed = list(dict.fromkeys(listed))
                    entry = cards.get(card.stem)
                    for why in card_problems(page, parser.lang, listed, entry, tracks.get(page), set(failed)) \
                            + card_file_problems(card, entry):
                        problems.append(f"{rel}: {why}")
        here = page_url(base, rel)
        if file.suffix == ".html":
            for src in sorted(set(parser.unsized)):
                problems.append(f"{rel}: <img src={src}> has no width and height (the page shifts as it loads)")
            for src in sorted(set(parser.unsourced))[:5]:
                problems.append(f"{rel}: <img src={src}> is a YouTube still without srcset and sizes "
                                f"(use the still component)")
            for raw in sorted(set(parser.images)):
                target = urlsplit(urljoin(here, raw))
                if (target.scheme, target.netloc) == (site.scheme, site.netloc) and target.path.startswith(prefix):
                    local = public / unquote(target.path[len(prefix):])
                    if local.is_file() and local.stat().st_size > IMAGE_BYTES:
                        problems.append(f"{rel}: {raw} weighs {local.stat().st_size // 1024} kB, over the budget of "
                                        f"{IMAGE_BYTES // 1024} kB (data/media.toml): show its derived variants")
        for raw in set(parser.urls):
            if raw.startswith(("#", "mailto:", "tel:", "javascript:", "data:")):
                continue
            target = urlsplit(urljoin(here, raw))
            if (target.scheme, target.netloc) != (site.scheme, site.netloc):
                continue  # a third party: not ours to resolve
            path = target.path
            if path == prefix.rstrip("/"):
                path = prefix  # the site root without its slash (feeds link it that way)
            if not path.startswith(prefix):
                problems.append(f"{rel}: {raw} resolves outside the site path {prefix}")
                continue
            local = public / unquote(path[len(prefix):])
            if path.endswith("/") or local.is_dir():
                local = local / "index.html"
            if not local.is_file():
                problems.append(f"{rel}: {raw} does not exist in the build")
        if file.suffix == ".html" and file.name == "index.html" and not parser.redirect:
            pages.add(file)
            if parser.canonical and parser.canonical != here:
                problems.append(f"{rel}: canonical {parser.canonical} is not the page itself ({here})")
            alternates[here] = {lang: url for lang, url in parser.alternates.items() if lang != "x-default"}
        if file.suffix == ".html":
            for raw in set(parser.links):
                target = urlsplit(urljoin(here, raw))
                if (target.scheme, target.netloc) != (site.scheme, site.netloc):
                    continue
                path = prefix if target.path == prefix.rstrip("/") else target.path
                if path.startswith(prefix):
                    local = public / unquote(path[len(prefix):])
                    local = local / "index.html" if path.endswith("/") or local.is_dir() else local
                    if local != file:
                        reached.add(local)
    for url, named in sorted(alternates.items()):
        for lang, other in sorted(named.items()):
            if other != url and other in alternates and url not in alternates[other].values():
                problems.append(f"{url[len(base):] or '/'}: names {other} as its {lang} counterpart, "
                                f"which does not name it back (hreflang must be reciprocal)")
    problems += paginated_problems(descriptions)
    for orphan in sorted(pages - reached - {public / "index.html"}):
        problems.append(f"{orphan.parent.relative_to(public).as_posix()}/: no page links to it "
                        f"(a listing without its pager, a page outside every menu)")
    for p in problems:
        print(f"check-built: {p}", file=sys.stderr)
    print(f"check-built: {len(files)} pages and feeds, {len(problems)} problem(s)")
    return 1 if problems else 0


if __name__ == "__main__":
    sys.exit(main())
