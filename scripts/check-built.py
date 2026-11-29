#!/usr/bin/env python3
"""Check the built site: every same-origin URL any page or feed references (src, href, srcset,
poster; any quoting; absolute, root-relative or relative, resolved against the page's deployed
URL) is a file of the build under the site path, and no page embeds a raw iframe (videos go
through the video component). Every <img> has its width and height (nothing shifts as it loads),
and no image a page references weighs more than data/media.toml budget.image_kb (rule
project.media-budget: a page shows derived variants, never a source). Every page has exactly one
<h1>, its title: content headings start at ## (a redirect stub has no <html> and is skipped).
Every page's social card is a .jpg (or the format data/media.toml [social] names) within its
card_kb budget.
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

import html
import json
import os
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
        self.alternates: dict[str, str] = {}  # hreflang -> the page in that language
        self.redirect = False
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
# URLs of this site). "when" adds the tags a fact of the page's catalogue entry makes due (a
# track with a known length has music:duration). A kind not in the table is refused: a new
# class is declared here before it ships.
META_CLASSES: dict[str, dict] = {
    "*": {
        "meta": {"robots": "~max-image-preview:large", "og:locale": "", "og:locale:alternate": "",
                 "og:image:type": "~image/", "og:image:secure_url": "url", "twitter:image:alt": "",
                 "twitter:site": ""},
        "ld": ["BreadcrumbList", "ImageObject", "WebPage"],
        "hreflang": ["x-default"],
    },
    "home": {"meta": {"og:type": "=website"}, "ld": ["WebSite", "SearchAction"], "no_ld": ["BreadcrumbList"]},
    "track": {
        "meta": {"og:type": "=music.song", "twitter:label1": "", "twitter:data1": ""},
        "ld": ["ItemPage", "MusicRecording", "Article", "LearningResource"],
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
    "page yearbook": {"meta": {"og:type": "=music.playlist", "music:creator": "url", "music:song": "url",
                               "music:song:track": "#", "twitter:label1": "", "twitter:data1": "#"},
                      "ld": ["CollectionPage", "MusicPlaylist"]},
    "section": {"meta": {"og:type": "=website"}, "ld": ["CollectionPage"]},
    "404": {"meta": {"robots": "~noindex", "og:type": "=website"},
            "no_ld": ["BreadcrumbList", "ImageObject", "WebPage"], "hreflang": []},
}
# What search engines show of a description, what X takes of one, what an unfurl shows.
META_LENGTHS = {"description": (50, 160), "twitter:description": (50, 200), "og:description": (50, 300)}
# The schema.org types a page type counts as too (an ItemPage is a WebPage).
LD_SUPERTYPES = {"ItemPage": "WebPage", "CollectionPage": "WebPage", "ProfilePage": "WebPage",
                 "AboutPage": "WebPage"}


def meta_requirements(page_class: str) -> dict | None:
    """The merged requirements of a page class, or None when its kind is not declared."""
    kind = page_class.split(" ")[0]
    if kind not in META_CLASSES:
        return None
    merged: dict = {"meta": {}, "ld": set(), "no_ld": set(), "hreflang": [], "when": {}}
    for key in dict.fromkeys(("*", kind, page_class)):
        entry = META_CLASSES.get(key, {})
        merged["meta"].update(entry.get("meta", {}))
        merged["ld"] |= set(entry.get("ld", []))
        merged["no_ld"] |= set(entry.get("no_ld", []))
        merged["hreflang"] = entry.get("hreflang", merged["hreflang"])
        merged["when"].update(entry.get("when", {}))
    merged["ld"] -= merged["no_ld"]
    return merged


def ld_types(blocks: list[str]) -> tuple[set[str], list[str]]:
    """Every @type in a page's JSON-LD (with the WebPage a page subtype is too), and the reasons
    of the blocks that are not JSON."""
    found: set[str] = set()
    broken: list[str] = []

    def walk(node) -> None:
        if isinstance(node, list):
            for x in node:
                walk(x)
        elif isinstance(node, dict):
            kinds = node.get("@type") or []
            for k in kinds if isinstance(kinds, list) else [kinds]:
                found.add(k)
                if k in LD_SUPERTYPES:
                    found.add(LD_SUPERTYPES[k])
            for v in node.values():
                walk(v)
    for block in blocks:
        try:
            walk(json.loads(block))
        except json.JSONDecodeError as e:
            broken.append(str(e))
    return found, broken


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


def social_meta_problems(rel: str, parser: Refs, facts: dict[str, set[str]], site: str,
                         locales: dict[str, str]) -> list[str]:
    """Everything a page's class requires of its head (META_CLASSES), its description lengths,
    an alt text that describes the card, og:locale in the page's language and every other one
    as an alternate."""
    page_class = parser.meta.get("page-class", "").strip()
    if not page_class:
        return [f"{rel}: no <meta name=\"page-class\"> (templates/base.html derives it)"]
    need = meta_requirements(page_class)
    if need is None:
        return [f"{rel}: page class {page_class!r} is not declared in check-built.py META_CLASSES"]
    values: dict[str, list[str]] = {}
    for name, content in parser.metas:
        values.setdefault(name, []).append(content)
    due = dict(need["meta"])
    path = rel[: -len("index.html")] if rel.endswith("index.html") else rel
    for fact in sorted(facts.get(path, set())):
        due.update(need["when"].get(fact, {}))
    out = [f"{rel} ({page_class}): {p}" for name, want in sorted(due.items())
           if (p := value_problem(name, want, values.get(name, []), site))]
    for name, (low, high) in META_LENGTHS.items():
        n = len((parser.meta.get(name) or "").strip())
        if n and not low <= n <= high:
            out.append(f"{rel} ({page_class}): {name} is {n} characters, its budget is {low}-{high}")
    if parser.meta.get("og:image:alt", "").strip() == parser.meta.get("og:title", "").strip():
        out.append(f"{rel} ({page_class}): og:image:alt only repeats og:title (describe the card)")
    own = locales.get(parser.lang, "")
    if own and parser.meta.get("og:locale") != own:
        out.append(f"{rel} ({page_class}): og:locale {parser.meta.get('og:locale')!r} is not the "
                   f"page language's {own!r}")
    others = sorted(v for k, v in locales.items() if k != parser.lang)
    if own and sorted(values.get("og:locale:alternate", [])) != others:
        out.append(f"{rel} ({page_class}): og:locale:alternate {values.get('og:locale:alternate', [])} "
                   f"is not every other language {others}")
    out += [f"{rel} ({page_class}): no hreflang {lang}" for lang in need["hreflang"]
            if lang not in parser.alternates]
    found, broken = ld_types(parser.ld)
    out += [f"{rel} ({page_class}): JSON-LD is not JSON ({e})" for e in broken]
    if missing := sorted(need["ld"] - found):
        out.append(f"{rel} ({page_class}): JSON-LD lacks {', '.join(missing)}")
    if extra := sorted(need["no_ld"] & found):
        out.append(f"{rel} ({page_class}): JSON-LD has {', '.join(extra)}, which its class must not")
    return out


def locale_codes() -> dict[str, str]:
    """Each language's og:locale (data/i18n/<lang>.toml seo.locale)."""
    out = {}
    for f in sorted((ROOT / "data" / "i18n").glob("*.toml")):
        strings = tomllib.loads(f.read_text(encoding="utf-8"))
        if "seo.locale" in strings:
            out[f.stem] = strings["seo.locale"]
    return out


def page_url(base: str, rel: str) -> str:
    """The URL the page is served at: dir/index.html is dir/."""
    if rel.endswith("index.html"):
        rel = rel[: -len("index.html")]
    return urljoin(base, rel)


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
    # What each page's class requires of its head (social_meta_problems).
    catalog = public / "data" / "catalog.json"
    facts = track_facts(json.loads(catalog.read_text(encoding="utf-8"))) if catalog.is_file() else {}
    locales = locale_codes()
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
            problems += social_meta_problems(rel, parser, facts, origin + prefix, locales)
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
            elif image and not image.endswith("." + CARD_EXT):
                problems.append(f"{rel}: og:image {image} is not a .{CARD_EXT} card (data/media.toml [social])")
            elif image and OG_FILES:
                card = public / unquote(urlsplit(image).path[len(prefix):])
                if not card.is_file():
                    problems.append(f"{rel}: og:image {image} does not exist in the build (scripts/og.cjs)")
                elif card.stat().st_size > CARD_BYTES:
                    problems.append(f"{rel}: its social card weighs {card.stat().st_size // 1024} kB, over the "
                                    f"budget of {CARD['card_kb']} kB (data/media.toml [social])")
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
    for orphan in sorted(pages - reached - {public / "index.html"}):
        problems.append(f"{orphan.parent.relative_to(public).as_posix()}/: no page links to it "
                        f"(a listing without its pager, a page outside every menu)")
    for p in problems:
        print(f"check-built: {p}", file=sys.stderr)
    print(f"check-built: {len(files)} pages and feeds, {len(problems)} problem(s)")
    return 1 if problems else 0


if __name__ == "__main__":
    sys.exit(main())
