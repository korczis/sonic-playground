#!/usr/bin/env python3
"""The visualiser's documentation and data checks, derived from its data.

    python3 scripts/viz-docs.py --write    write docs/visualizer.md
    python3 scripts/viz-docs.py --check    validate the data and refuse a stale docs/visualizer.md

The data: data/visualizer.json (modes, parameters, keys, overlays, the show model, URL keys) and
data/visualizer-sets.json (sets of cues, schema data/visualizer-sets.schema.json); the words: the
interface strings of data/i18n/en.toml, the same the site's page (templates/visualizer-docs.html)
renders in every language. Every error names the entry it is about ("sets[0].cues[2].mode: ...").
"""

import json
import re
import sys
import tomllib
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
REGISTRY = ROOT / "data" / "visualizer.json"
SETS = ROOT / "data" / "visualizer-sets.json"
SETS_SCHEMA = ROOT / "data" / "visualizer-sets.schema.json"
STRINGS = ROOT / "data" / "i18n" / "en.toml"
OVERLAY_JS = ROOT / "static" / "js" / "viz-overlay.js"
OUT = ROOT / "docs" / "visualizer.md"
PLACES = {"top-left", "top", "top-right", "left", "right", "bottom-left", "bottom", "bottom-right"}
WHEN = {"open", "hud", "set"}
# The registry sections the page and this file document with a table of their own; any other is
# documented as its data (a section another branch adds, such as a video section).
KNOWN = {"groups", "packs", "safety", "calm", "background", "aliases", "params", "modes", "keys", "keycaps",
         "overlays", "show", "url"}


def load(path: Path) -> dict:
    return json.loads(path.read_text(encoding="utf-8"))


# ---- A JSON Schema validator for the subset the data's schemas use. ----------------------------

TYPES = {"object": dict, "array": list, "string": str, "boolean": bool}


def is_type(value, kind: str) -> bool:
    if kind == "integer":
        return isinstance(value, int) and not isinstance(value, bool)
    if kind == "number":
        return isinstance(value, (int, float)) and not isinstance(value, bool)
    return isinstance(value, TYPES[kind])


def validate(schema: dict, value, where: str) -> list[str]:
    """Every way the value breaks the schema, each named by its place ("sets[0].id")."""
    errors: list[str] = []
    kind = schema.get("type")
    if kind and not is_type(value, kind):
        return [f"{where}: is {type(value).__name__}, the schema asks for {kind}"]
    if "enum" in schema and value not in schema["enum"]:
        errors.append(f"{where}: {value!r} is none of {schema['enum']}")
    if "pattern" in schema and isinstance(value, str) and not re.search(schema["pattern"], value):
        errors.append(f"{where}: {value!r} does not match {schema['pattern']}")
    if "minimum" in schema and is_type(value, "number") and value < schema["minimum"]:
        errors.append(f"{where}: {value} is under {schema['minimum']}")
    if "maximum" in schema and is_type(value, "number") and value > schema["maximum"]:
        errors.append(f"{where}: {value} is over {schema['maximum']}")
    if isinstance(value, dict):
        for name in schema.get("required", []):
            if name not in value:
                errors.append(f"{where}: {name} is missing")
        props = schema.get("properties", {})
        extra = schema.get("additionalProperties", True)
        for name, item in value.items():
            if name in props:
                errors += validate(props[name], item, f"{where}.{name}")
            elif extra is False:
                errors.append(f"{where}: {name} is not a property the schema knows")
            elif isinstance(extra, dict):
                errors += validate(extra, item, f"{where}.{name}")
    if isinstance(value, list):
        if len(value) < schema.get("minItems", 0):
            errors.append(f"{where}: fewer than {schema['minItems']} item(s)")
        for i, item in enumerate(value):
            if "items" in schema:
                errors += validate(schema["items"], item, f"{where}[{i}]")
    if "oneOf" in schema:
        passing = sum(1 for s in schema["oneOf"] if not validate(s, value, where))
        if passing != 1:
            errors.append(f"{where}: matches {passing} of the {len(schema['oneOf'])} alternatives, not exactly one")
    if "anyOf" in schema and not any(not validate(s, value, where) for s in schema["anyOf"]):
        errors.append(f"{where}: matches none of its alternatives")
    if "not" in schema and not validate(schema["not"], value, where):
        errors.append(f"{where}: matches what the schema forbids")
    return errors


# ---- The registry, as the page reads it. -------------------------------------------------------

def registry(conf: dict) -> dict:
    """The registry with every mode's own parameters joined to the vocabulary (as
    static/js/visualizer.js does): params maps each name to its range and, for an own one, its mode."""
    out = dict(conf)
    params = {name: dict(p) for name, p in conf["params"].items()}
    modes = []
    for m in conf["modes"]:
        names = []
        for p in m["params"]:
            if isinstance(p, dict):
                params[p["name"]] = {k: p[k] for k in ("min", "max", "step", "default")} | {"own": m["id"]}
                names.append(p["name"])
            else:
                names.append(p)
        modes.append(dict(m, params=names))
    out["params"], out["modes"] = params, modes
    return out


def key_table(conf: dict) -> list[dict]:
    """Every entry of the key table: the declared ones, then each overlay's."""
    table = [dict(v, action=k) for k, v in conf["keys"].items()]
    return table + [{"action": f"overlay.{o['id']}", "keys": [o["key"]]} for o in conf["overlays"]]


BINDING = re.compile(r"^(Shift\+)?(#[A-Za-z0-9]+|[A-Za-z]+|.)$")


def keycap(binding: str, caps: dict) -> str:
    """A binding as its keycap reads (static/js/visualizer.js keycap, the keycap component)."""
    def one(part: str) -> str:
        if part in caps:
            return caps[part]
        if re.fullmatch(r"#Digit\d", part):
            return part[6:]
        if re.fullmatch(r"#Key[A-Z]", part):
            return part[4:]
        return part.upper() if len(part) == 1 else part
    return " ".join(one(p) for p in binding.split("+"))


# ---- The checks. -------------------------------------------------------------------------------

def check_registry(conf: dict) -> list[str]:
    errors: list[str] = []
    names = list(conf["params"])
    for i, m in enumerate(conf["modes"]):
        for p in m["params"]:
            if isinstance(p, dict):
                if set(p) != {"name", "min", "max", "step", "default"}:
                    errors.append(f"modes[{i}] ({m['id']}).params: an own parameter is {{name, min, max, step, default}}, not {sorted(p)}")
                elif not p["min"] <= p["default"] <= p["max"] or p["step"] <= 0:
                    errors.append(f"modes[{i}] ({m['id']}).params.{p['name']}: the default lies outside its range or the step is not positive")
                if p.get("name") in names:
                    errors.append(f"modes[{i}] ({m['id']}).params.{p.get('name')}: the name is taken by another parameter")
                names.append(p.get("name"))
            elif p not in conf["params"]:
                errors.append(f"modes[{i}] ({m['id']}).params: {p!r} is no parameter of the vocabulary")
    seen: dict[str, str] = {}
    for k in key_table(conf):
        where = f"keys.{k['action']}" if not k["action"].startswith("overlay.") else f"overlays ({k['action'][8:]}).key"
        if k.get("when", "open") not in WHEN:
            errors.append(f"{where}.when: {k.get('when')!r} is none of {sorted(WHEN)}")
        if not k["keys"]:
            errors.append(f"{where}: no binding")
        for b in k["keys"]:
            if not BINDING.match(b):
                errors.append(f"{where}: {b!r} is no binding ('h', 'ArrowRight', '#Digit1', 'Shift+...')")
            norm = b if "#" in b else b.lower()
            if norm in seen:
                errors.append(f"{where}: {b!r} is bound to {seen[norm]} already")
            seen[norm] = k["action"]
    drawings = set(re.findall(r"^    ([a-z]+): function \(ctx", OVERLAY_JS.read_text(encoding="utf-8"), re.M))
    ids = [o["id"] for o in conf["overlays"]]
    for i, o in enumerate(conf["overlays"]):
        if o.get("at") not in PLACES:
            errors.append(f"overlays[{i}] ({o['id']}).at: {o.get('at')!r} is none of {sorted(PLACES)}")
        if o.get("draw") not in drawings:
            errors.append(f"overlays[{i}] ({o['id']}).draw: {o.get('draw')!r} is no drawing of static/js/viz-overlay.js ({sorted(drawings)})")
    if len(ids) != len(set(ids)):
        errors.append("overlays: an id is used twice")
    for kind, t in conf["show"]["transitions"].items():
        if t.get("via") not in {"black", "veil", "blend"}:
            errors.append(f"show.transitions.{kind}.via: {t.get('via')!r} is none of black, veil, blend")
    return errors


def safety(conf: dict) -> tuple[dict, dict]:
    """The reader's photosensitivity limits (data/visualizer.json "safety"): the withheld modes
    (mode -> the safe mode played instead) and the caps (parameter -> its highest value)."""
    s = conf.get("safety", {})
    return s.get("withheld", {}), {k[:-4]: v for k, v in s.items() if k.endswith("_max")}


def plays(mode: str, withheld: dict) -> str:
    """The mode that draws in place of `mode` (static/js/visualizer.js effective(), rule
    project.viz-flash-safe): a withheld mode resolves through safety.withheld, followed along a
    chain and stopped where it would come back to a mode already passed."""
    seen = {mode}
    while mode in withheld and withheld[mode] not in seen:
        mode = withheld[mode]
        seen.add(mode)
    return mode


def check_sets(conf: dict, sets: dict, schema: dict) -> list[str]:
    errors = validate(schema, sets, "sets.json")
    if errors:
        return errors
    reg = registry(conf)
    withheld, caps = safety(conf)
    by = {m["id"]: m for m in reg["modes"]}
    ids = [s["id"] for s in sets["sets"]]
    if len(ids) != len(set(ids)):
        errors.append("sets: an id is used twice")
    for i, s in enumerate(sets["sets"]):
        for j, c in enumerate(s["cues"]):
            where = f"sets[{i}] ({s['id']}).cues[{j}]"
            mode = by.get(c["mode"])
            if c["mode"] in withheld:
                errors.append(f"{where}.mode: {c['mode']!r} is withheld for photosensitivity (safety.withheld; it would play {withheld[c['mode']]})")
            if not mode:
                errors.append(f"{where}.mode: {c['mode']!r} is no mode of data/visualizer.json")
                continue
            for k, v in c.get("params", {}).items():
                p = reg["params"].get(k)
                if k not in mode["params"] or not p:
                    errors.append(f"{where}.params.{k}: {c['mode']} has no such parameter ({mode['params']})")
                elif not p["min"] <= v <= p["max"]:
                    errors.append(f"{where}.params.{k}: {v} lies outside {p['min']}..{p['max']}")
                elif k in caps and v > caps[k]:
                    errors.append(f"{where}.params.{k}: {v} is over the reader's cap {caps[k]} (safety.{k}_max)")
            kind = c.get("transition", {}).get("kind", "fade")
            if kind not in conf["show"]["transitions"]:
                errors.append(f"{where}.transition.kind: {kind!r} is no transition of data/visualizer.json show.transitions")
    return errors


# ---- The page. ---------------------------------------------------------------------------------

def bars(n) -> str:
    """A count of bars in English ("1 bar", "8 bars")."""
    return f"{n} bar" if n == 1 else f"{n} bars"


def render(conf: dict, sets: dict, t: dict) -> str:
    reg = registry(conf)
    withheld, caps = safety(conf)
    lines = [
        "<!-- Generated by scripts/viz-docs.py from data/visualizer.json, data/visualizer-sets.json and",
        "     data/i18n/en.toml: edit those, then run python3 scripts/viz-docs.py --write. -->",
        "",
        f"# {t['vdocs.title']}",
        "",
        t["vdocs.lead"],
        "",
        "The site renders the same data in every language at `/visualizer/` (templates/visualizer-docs.html).",
        "",
        f"## {t['vdocs.modes']}",
        "",
        t["vdocs.modes_caption"],
        "",
        "| Mode | Id | Group | Engine | Fallback | Parameters | Homage |",
        "|---|---|---|---|---|---|---|",
    ]
    for m in reg["modes"]:
        engine = t[f"viz.engine.{m['engine']}"] + (f" (`viz-{m['pack']}.js`)" if m.get("pack") else "")
        fallback = t["viz.mode." + plays(m["fallback"], withheld)] if m.get("fallback") else ""
        if m["id"] in withheld:
            fallback = t["vdocs.withheld"].replace("{mode}", t["viz.mode." + plays(m["id"], withheld)])
        lines.append(f"| {t['viz.mode.' + m['id']]} | `{m['id']}` | {t['viz.group.' + m['group']]} | {engine} | {fallback} | "
                     + ", ".join(f"`{p}`" for p in m["params"]) + f" | {t['viz.hint.' + m['id']]} |")
    lines += ["", f"## {t['vdocs.params']}", "", t["vdocs.params_caption"], "",
              "| Parameter | URL key | Range / step | Default | What it does | Modes |", "|---|---|---|---|---|---|"]
    for name, p in reg["params"].items():
        users = [m["id"] for m in reg["modes"] if name in m["params"]]
        cap = " (" + t["vdocs.capped"].replace("{max}", str(caps[name])) + ")" if name in caps else ""
        lines.append(f"| {t['viz.param.' + name]} | `viz.{name}` | {p['min']} - {p['max']} / {p['step']}{cap} | {p['default']} | "
                     f"{t['viz.param_doc.' + name]} | {', '.join(users)} |")
    lines += ["", f"## {t['vdocs.keys']}", "", t["vdocs.keys_caption"], "",
              "| Keys | Action | Id | When | Output window |", "|---|---|---|---|---|"]
    for k in key_table(conf):
        caps = " / ".join(f"`{keycap(b, conf['keycaps'])}`" for b in k["keys"])
        if k["action"].startswith("overlay."):
            what = t["viz.key.overlay"].replace("{name}", t["viz.overlay." + k["action"][8:]])
        else:
            what = t["viz.key." + k["action"]]
        lines.append(f"| {caps} | {what} | `{k['action']}` | {t['vdocs.when.' + k.get('when', 'open')]} | "
                     f"{t['vdocs.yes'] if k.get('output') else t['vdocs.no']} |")
    lines += ["", f"## {t['vdocs.overlays']}", "", t["vdocs.overlays_caption"], "",
              "| Overlay | Key | Place | What it shows | Reads |", "|---|---|---|---|---|"]
    for o in conf["overlays"]:
        lines.append(f"| {t['viz.overlay.' + o['id']]} (`{o['id']}`) | `{keycap(o['key'], conf['keycaps'])}` | {t['vdocs.at.' + o['at']]} | "
                     f"{t['viz.overlay_doc.' + o['id']]} | {', '.join('`' + f + '`' for f in o['shows'])} |")
    lines += ["", f"## {t['vdocs.url']}", "", t["vdocs.url_caption"], "", "| Key | Meaning |", "|---|---|"]
    for key, doc in conf["url"].items():
        lines.append(f"| `{key}` | {t['viz.url.' + doc]} |")
    lines += ["", f"## {t['vdocs.sets']}", "", t["vdocs.sets_caption"], ""]
    for s in sets["sets"]:
        lines += [f"### {t['viz.set.' + s['id']]} (`?viz.set={s['id']}`)", "",
                  t["vdocs.set_loop"] if s.get("loop") else t["vdocs.set_once"], "",
                  "| # | Mode | Parameters | Length | Transition |", "|---|---|---|---|---|"]
        for i, c in enumerate(s["cues"], 1):
            ln = c["length"]
            if "until" in ln:
                length = f"{t['viz.length.until']}: {t['viz.until.' + ln['until']]}" + (f" (at most {bars(ln['bars'])})" if "bars" in ln else "")
            elif "bars" in ln:
                length = bars(ln["bars"])
            else:
                length = f"{ln['seconds']} {t['viz.length.seconds'].lower()}"
            tr = c.get("transition", {"kind": "fade"})
            params = ", ".join(f"{k}={v}" for k, v in c.get("params", {}).items())
            lines.append(f"| {i} | {t['viz.mode.' + c['mode']]} | {params} | {length} | {t['viz.transition.' + tr['kind']]}"
                         + (f" ({bars(tr['bars'])})" if "bars" in tr else "") + " |")
        lines.append("")
    lines += [f"## {t['vdocs.transitions']}", "", t["vdocs.transitions_caption"], "",
              "| Transition | Id | Drawn via | What it does |", "|---|---|---|---|"]
    for kind, tr in conf["show"]["transitions"].items():
        lines.append(f"| {t['viz.transition.' + kind]} | `{kind}` | {t['vdocs.via.' + tr['via']]} | {t['viz.transition_doc.' + kind]} |")
    lines += ["", f"## {t['vdocs.projector']}", "", t["vdocs.projector_text"], "",
              f"## {t['vdocs.blending']}", "", t["vdocs.blending_text"], "",
              "Inputs today: " + ", ".join(f"`{k}`" for k in conf["show"]["blend"]["inputs"])
              + "; ops: " + ", ".join(f"`{k}`" for k in conf["show"]["blend"]["ops"]) + ".", "",
              *BLEND_NOTE, "",
              f"## {t['vdocs.hack']}", "", t["vdocs.hack_caption"], ""]
    lines += [f"- {t['vdocs.hack_' + k]}" for k in ("mode", "param", "overlay", "set", "key")]
    lines += ["", *CONTRACTS]
    more = [k for k in conf if k not in KNOWN and not k.startswith("$")]
    if more:
        lines += ["", f"## {t['vdocs.more']}", "", t["vdocs.more_caption"], ""]
        for k in more:
            lines += [f"### `{k}`", "", "```json", json.dumps(conf[k], indent=2, ensure_ascii=False), "```", ""]
    return "\n".join(lines).rstrip() + "\n"


# The blend interface, for whoever builds the next kind of source or the GPU compositor.
BLEND_NOTE = [
    "### The blend interface",
    "",
    "- A **source** is `{el, ready(), remove(), handle?}`: a layer element, whether it draws yet, its",
    "  removal; a picture's source also carries its sketch `handle`. `SonicVisualizer.blendSource(kind,",
    "  make)` registers a kind (`picture` is built in); `SonicVisualizer.blend(kind, spec, ms)` blends",
    "  the picture shown to a new source of that kind over `ms` milliseconds.",
    "- **Today's compositor** is the browser: the incoming layer lies over the stage and its opacity",
    "  rises linearly once it draws (the `mix` op). A picture that wins becomes the stage; a source",
    "  without a handle (a video) stays over the picture at the amount reached until it is removed or",
    "  the picture closes. `SonicVisualizer.blending()` reports `{from, to, amount}` while it runs.",
    "- **The GPU compositor** is the next step, for ops the browser cannot composite (add, screen,",
    "  difference, a luma key): each source renders into a texture instead of a canvas (a WebGL",
    "  picture's `renderTo(target)`, a video's texture), and one composite pass in viz-gl.js mixes the",
    "  two by the op and the amount. The ops join `show.blend.ops` as data; the transitions and the",
    "  sets do not change, since they speak only of a kind, a spec and a duration.",
    "- A transition never brightens in a step: a crossfade rises over at least a quarter bar, a fade",
    "  passes through black, and the flash governor of viz-map.js keeps binding every picture drawn.",
]

# The data contracts, in one place.
CONTRACTS = [
    "### The data contracts",
    "",
    "- `data/visualizer.json` is the registry: `modes` (id, engine, group, fallback, pack, needs,",
    "  params, defaults), `params` (the vocabulary: min, max, step, default), `keys` (action id ->",
    "  keys, when, output, arg), `keycaps`, `overlays` (id, key, at, draw, shows), `show` (lengths,",
    "  until, transitions, blend), `url`. Each section's `$` note says who reads it.",
    "- `data/visualizer-sets.json` holds the sets; `data/visualizer-sets.schema.json` is its schema;",
    "  `scripts/viz-docs.py --check` validates both files and their cross-references (a cue's mode,",
    "  parameters and ranges, a transition's kind, overlay places and drawings, unique keys) and",
    "  refuses this page when it is stale.",
    "- Words are interface strings: `viz.mode.<id>`, `viz.hint.<id>`, `viz.param.<name>`,",
    "  `viz.param_doc.<name>`, `viz.key.<action>`, `viz.overlay.<id>`, `viz.overlay_doc.<id>`,",
    "  `viz.set.<id>`, `viz.transition.<kind>`, `viz.transition_doc.<kind>`, `viz.url.<id>`, in",
    "  `data/i18n/en.toml` and every other locale (`scripts/i18n.py` derives the keys from the data).",
]


def strings() -> dict:
    return tomllib.loads(STRINGS.read_text(encoding="utf-8"))


def main(argv: list[str]) -> int:
    conf, sets, schema = load(REGISTRY), load(SETS), load(SETS_SCHEMA)
    errors = check_registry(conf) + check_sets(conf, sets, schema)
    for e in errors:
        print(f"viz-docs: {e}", file=sys.stderr)
    if errors:
        return 1
    page = render(conf, sets, strings())
    if "--write" in argv:
        OUT.parent.mkdir(exist_ok=True)
        OUT.write_text(page, encoding="utf-8")
        print(f"viz-docs: wrote {OUT.relative_to(ROOT)}")
        return 0
    if not OUT.exists() or OUT.read_text(encoding="utf-8") != page:
        print(f"viz-docs: {OUT.relative_to(ROOT)} is stale; run python3 scripts/viz-docs.py --write", file=sys.stderr)
        return 1
    print(f"viz-docs: {len(conf['modes'])} modes, {len(key_table(conf))} keys, {len(sets['sets'])} sets; data valid, docs current")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
