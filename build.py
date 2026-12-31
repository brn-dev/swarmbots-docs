"""Build the SwarmBots reference site from a checkout of the benchmark."""

import argparse
import json
import posixpath
import re
import shutil
import subprocess
import tomllib
import xml.etree.ElementTree as ET
from functools import partial
from html import escape
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import unquote, urljoin, urlsplit

from jinja2 import Environment, FileSystemLoader, StrictUndefined
from latex2mathml.converter import convert
from markdown_it import MarkdownIt
from markupsafe import Markup
from pygments import highlight
from pygments.formatters import HtmlFormatter
from pygments.lexers import get_lexer_by_name
from pygments.util import ClassNotFound

ROOT = Path(__file__).resolve().parent
SITE = ROOT / "_site"
ORIGIN = "https://docs.swarmbots.dev"
REPO = "https://github.com/brn-dev/swarmbots"
METHODS = "site/methods.html"
REFERENCES = "docs/references.md"
SCALES = ("2.5M", "5M-2L", "5M-3L", "10M-3L", "10M-4L", "10M-5L")

# Keep the publishing list explicit. A local checkout may also contain generated reports.
GROUPS = {
    "Getting started": {
        "docs/README.md": "Overview",
        "README.md": "Installation",
        "docs/gpu_setup.md": "GPU setup",
        "examples/README.md": "Examples",
    },
    "Benchmark": {
        "docs/scenarios.md": "Scenario catalog",
        "docs/api.md": "Python API",
        "docs/benchmark_protocol.md": "Evaluation protocol",
    },
    "Training and analysis": {
        METHODS: "Methods and models",
        "docs/learning.md": "Learning baselines",
        "docs/recording.md": "Video recording",
        "docs/log_plotting.md": "Training plots",
    },
    "Reference": {
        "docs/tools.md": "Command-line tools",
        "docs/policy_parameters/README.md": "Policy parameters",
        "docs/policy_parameters/model_scale.md": "Model scales",
        "docs/policy_parameters/diagrams/README.md": "Policy diagrams",
        REFERENCES: "Related papers and references",
    },
}


def route(file: str) -> str:
    if file == METHODS:
        return "/methods/"
    if file == "README.md":
        return "/installation/"
    slug = file.removeprefix("docs/").removesuffix("README.md").removesuffix(".md")
    slug = slug.replace("_", "-").strip("/")
    return f"/{slug}/" if slug else "/"


PAGES = [
    dict(file=file, url=route(file), group=group, label=label)
    for group, guides in GROUPS.items()
    for file, label in guides.items()
]
LINKS = {p["file"]: p["url"] for p in PAGES}


def method_papers(root: Path, models: list[dict]) -> dict[str, list[dict]]:
    """Reuse the guide's Markdown link definitions for the diagrams' author–year citations."""
    keys = {
        "PPO": ("ppo",),
        "MAPPO": ("mappo", "ppo", "deepsets"),
        "MAT": ("mat", "swarmbots_thesis", "ppo"),
        "MADDPG": ("lowe2017multiagent", "lillicrap2016continuous"),
        "MATD3": ("ackermann2019reducing", "fujimoto2018addressing"),
        "MASAC": ("sac", "sacapps", "deepsets"),
        "TMATD3": ("fujimoto2018addressing", "ackermann2019reducing", "swarmbots_thesis"),
        "TMASAC": ("swarmbots_thesis", "sac", "sacapps", "mat"),
        "LSTM": ("lstm",),
        "sLSTM": ("xlstm",),
    }
    env = {}
    MarkdownIt().parse((root / REFERENCES).read_text(encoding="utf-8"), env)
    citations = {}
    for model in models:
        for group in (model["family"], model.get("memory")):
            if not group or group in citations:
                continue
            citations[group] = []
            for key in keys[group]:
                link = env.get("references", {}).get(key.upper())
                if not link or not link["title"] or not link["href"].startswith("https://"):
                    raise ValueError(f"{REFERENCES}: expected an HTTPS link and citation label for [{key}]")
                citations[group].append(link)
    return citations


def resolve_link(href: str, file: str, root: Path, revision: str) -> str:
    url = urlsplit(href)
    if url.scheme or url.netloc or not url.path:
        return href
    path = posixpath.normpath(posixpath.join(posixpath.dirname(file), unquote(url.path)))
    if path.startswith(("../", "/")) or not (root / path).is_file():
        raise ValueError(f"{file}: missing linked file {path}")
    if path in LINKS:
        dest = LINKS[path]
    elif path.startswith("docs/assets/"):
        dest = "/" + path.removeprefix("docs/")
    else:
        dest = f"{REPO}/blob/{revision}/{path}"
    return dest + ("#" + url.fragment if url.fragment else "")


def code_block(code: str, language: str, attrs: str = "") -> str:
    label = {"bash": "Shell", "powershell": "PowerShell", "python": "Python", "toml": "TOML"}
    try:
        lexer = get_lexer_by_name(language, stripnl=False, ensurenl=False)
    except ClassNotFound:
        lexer = get_lexer_by_name("text")
    colored = highlight(code, lexer, HtmlFormatter(nowrap=True))
    return (
        '<pre tabindex="0"><span class="code-head"><span>'
        + escape(label.get(language, language or "Text"))
        + '</span><button type="button" class="copy" aria-live="polite" hidden>Copy</button></span>'
        + "<code>"
        + colored
        + "</code></pre>"
    )


def parse_guide(file: str, root: Path, revision: str) -> tuple[str, str, list[tuple[str, str]]]:
    text = (root / file).read_text(encoding="utf-8")
    if file == "README.md":
        # Include the checkout, published package and CLI smoke tests.
        text = (
            "# Installation\n\n"
            + text[text.index("## Install\n") + len("## Install\n") : text.index("## Integrate a custom learner\n")]
        )
    md = MarkdownIt("commonmark", {"html": False, "highlight": code_block}).enable("table")
    tokens = md.parse(text)
    title = tokens[1].content
    toc = []
    anchors = set()
    for i, token in enumerate(tokens):
        if token.type == "heading_open":
            heading = tokens[i + 1].content
            slug = re.sub(r"[^\w -]", "", heading.lower()).replace(" ", "-")
            anchor = slug
            if file == "README.md" and token.tag == "h1":
                anchor = "install"
            serial = 0
            while anchor in anchors:
                serial += 1
                anchor = f"{slug}-{serial}"
            anchors.add(anchor)
            token.attrSet("id", anchor)
            if token.tag == "h2":
                toc.append((anchor, heading))
        for child in token.children or []:
            if child.type in ("link_open", "image"):
                key = "href" if child.type == "link_open" else "src"
                child.attrSet(key, resolve_link(child.attrGet(key), file, root, revision))
                if child.type == "image":
                    child.attrSet("loading", "lazy")
    if file == "docs/README.md":
        # The homepage has its own introduction and quick start above the guide directory.
        start = next(i for i, t in enumerate(tokens) if t.attrGet("id") == "guides-by-topic")
        tokens = tokens[start:]
    body = md.renderer.render(tokens, md.options, {})
    body = body.replace("<table>", '<div class="table-wrap" tabindex="0"><table>').replace("</table>", "</table></div>")
    return title, body, toc


class PageIndex(HTMLParser):
    """Collect searchable sections and verify the actual emitted links, including template links."""

    def __init__(self) -> None:
        super().__init__()
        self.ids: set[str] = set()
        self.links: list[str] = []
        self.sections: list[dict[str, str]] = []
        self.in_article = False
        self.heading = False
        self.skip_button = False

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        values = dict(attrs)
        if anchor := values.get("id"):
            if anchor in self.ids:
                raise ValueError(f"Duplicate anchor {anchor}")
            self.ids.add(anchor)
        if link := values.get("href") or values.get("src"):
            self.links.append(link)
        if tag == "article":
            self.in_article = True
        if tag == "button":
            self.skip_button = True
        if self.in_article and tag in ("h1", "h2", "h3"):
            self.heading = True
            self.sections.append({"anchor": values.get("id", ""), "title": "", "text": ""})

    def handle_endtag(self, tag: str) -> None:
        if tag == "article":
            self.in_article = False
        if tag == "button":
            self.skip_button = False
        if self.in_article and self.sections and tag in ("button", "p", "li", "th", "td", "pre"):
            self.sections[-1]["text"] += " "
        if tag in ("h1", "h2", "h3"):
            self.heading = False

    def handle_data(self, data: str) -> None:
        if self.in_article and self.sections and not self.skip_button:
            self.sections[-1]["title" if self.heading else "text"] += data


def check_links(indexes: dict[str, PageIndex]) -> None:
    for path, index in indexes.items():
        for href in index.links:
            target = urlsplit(urljoin(ORIGIN + path, href))
            if target.hostname != urlsplit(ORIGIN).hostname:
                continue
            if target.path not in indexes:
                file = SITE / target.path.lstrip("/")
                if target.path.endswith("/"):
                    file /= "index.html"
                if not file.is_file():
                    raise ValueError(f"{path}: missing destination {href}")
            elif target.fragment and unquote(target.fragment) not in indexes[target.path].ids:
                raise ValueError(f"{path}: missing anchor {href}")


def publish_layers(source: Path, target: Path, models: list[dict], *, required: bool) -> list[dict]:
    """Validate the generator's catalog and publish only its referenced exports."""
    manifest = source / "diagrams.json"
    if not required and not manifest.is_file():
        return []
    presets = {m["key"]: m for m in models}
    missing = {(key, slug) for key in presets for slug in SCALES}
    layers = []
    for record in json.loads(manifest.read_text(encoding="utf-8")):
        variant = record["variant"]
        slug = record["scale"].split(" ", 1)[0]
        if (variant, slug) not in missing:
            raise ValueError(f"Unknown or duplicate diagram {slug}/{variant}")
        missing.remove((variant, slug))
        roles = record["role_parameters"]
        if (
            set(roles) != {"actor", "critic", "shared_encoder", "next_obs_prediction"}
            or any(type(n) is not int or n < 0 for n in roles.values())
            or sum(roles[k] for k in ("actor", "critic", "shared_encoder")) != record["main_parameters"]
            or roles["next_obs_prediction"] != record["nop_parameters"]
            or bool(roles["shared_encoder"]) != presets[variant].get("shared", False)
            or bool(record["nop_parameters"]) == presets[variant].get("noNop", False)
        ):
            raise ValueError(f"Inconsistent parameter counts for {slug}/{variant}")
        width, height = record["width"], record["height"]
        svg = ET.parse(source / slug / f"{variant}.svg").getroot()
        if width <= 0 or height <= 0 or svg.get("viewBox") != f"0 0 {width} {height}":
            raise ValueError(f"Inconsistent diagram dimensions for {slug}/{variant}")
        layers.append(dict(
            variant=variant, scale=record["scale"], slug=slug, width=width, height=height,
            main_parameters=record["main_parameters"], nop_parameters=record["nop_parameters"],
            role_parameters=roles,
        ))
    if missing:
        raise ValueError(f"Missing diagrams {sorted(missing)}. Regenerate all scales with --include-hidden.")
    for layer in layers:
        folder = target / layer["slug"]
        folder.mkdir(parents=True, exist_ok=True)
        for ext in ("svg", "mmd", "dot", "md"):
            name = f"{layer['variant']}.{ext}"
            shutil.copyfile(source / layer["slug"] / name, folder / name)
    shutil.copyfile(manifest, target / manifest.name)
    return layers


def equation(source: str, display: str = "block") -> Markup:
    """Render trusted template expressions as selectable MathML."""
    return Markup(convert(source.strip(), display=display))


def build(root: Path, *, require_diagrams: bool = False) -> None:
    revision = subprocess.check_output(["git", "-C", root, "rev-parse", "HEAD"], text=True).strip()
    version = tomllib.loads((root / "pyproject.toml").read_text(encoding="utf-8"))["project"]["version"]
    theme = ROOT / "site"
    templates = Environment(
        autoescape=True,
        loader=FileSystemLoader(theme),
        undefined=StrictUndefined,
        trim_blocks=True,
        lstrip_blocks=True,
    )
    templates.filters["equation"] = equation
    templates.globals["math"] = partial(equation, display="inline")
    template = templates.get_template("page.html")
    SITE.mkdir(exist_ok=True)
    shutil.copytree(theme / "fonts", SITE / "fonts", dirs_exist_ok=True)
    (SITE / "assets").mkdir(exist_ok=True)
    for name in ("wall.gif", "find-opening.gif"):
        shutil.copyfile(root / "docs" / "assets" / name, SITE / "assets" / name)
    shutil.copyfile(root / "website" / "swarmbots.svg", SITE / "swarmbots.svg")
    for name in ("docs.css", "docs.js", "methods.css", "methods.js", "diagrams.js", "layers.js"):
        shutil.copyfile(theme / name, SITE / name)

    models = json.loads((theme / "methods.json").read_text(encoding="utf-8"))
    gallery = SITE / "policy-diagrams"
    gallery.mkdir(exist_ok=True)
    shutil.copyfile(theme / "redirect.html", gallery / "index.html")
    layers = publish_layers(root / "docs/policy_parameters/diagrams", gallery, models, required=require_diagrams)
    indexes = {}
    sections = []
    for i, page in enumerate(PAGES):
        if page["file"] == METHODS:
            title, body = page["label"], ""
            toc = [
                ("architecture", "Full architecture"),
                ("layers", "Layers and parameters"),
                ("execution", "Action selection"),
                ("factorization", "Policy factorization"),
                ("training", "Critic and objective"),
                ("losses", "Training losses"),
                ("prediction", "Prediction"),
                ("comparison", "Related models"),
            ]
        else:
            title, body, toc = parse_guide(page["file"], root, revision)
        path = page["url"]
        html = template.render(
            page=page,
            models=models if page["file"] == METHODS else None,
            papers=method_papers(root, models) if page["file"] == METHODS else None,
            layers=layers,
            pages=PAGES,
            groups=GROUPS,
            title=title,
            body=body,
            toc=toc,
            previous=PAGES[i - 1] if i else None,
            following=PAGES[i + 1] if i + 1 < len(PAGES) else None,
            version=version,
            repo=REPO,
            origin=ORIGIN,
            revision=revision,
        )
        directory = SITE / path.strip("/")
        directory.mkdir(parents=True, exist_ok=True)
        (directory / "index.html").write_text(html, encoding="utf-8")
        index = PageIndex()
        index.feed(html)
        indexes[path] = index
        if page["file"] == METHODS:
            sections.append(
                dict(
                    url=path,
                    guide=title,
                    title=title,
                    text="The full architecture diagram shows how the actor selects actions and how the critic and next-observation prediction contribute to training.",
                )
            )
            sections.append(
                dict(
                    url=path + "#layers",
                    guide=title,
                    title="Layers and parameters",
                    text="Policy diagrams show layer dimensions and parameter counts for each model and scale on WallEasy.",
                )
            )
            indexed_families = set()
            indexed_actors = set()
            for model in models:
                family = model["family"]
                actor = model["actor"]
                if (family, actor) not in indexed_actors:
                    indexed_actors.add((family, actor))
                    sections.append(dict(
                        url=path + "?variant=" + model["key"] + "#factorization",
                        guide=title,
                        title=f"{family} · {model['label']} policy factorization",
                        text={
                            "local": "Decentralized actor with local observations and public task variables.",
                            "joint": "Joint observations and conditionally independent actions.",
                            "attention": "Self-attention over public observations and parallel action selection.",
                            "qcx": "Autoregressive joint policy conditioned on earlier actions in robot slot order.",
                            "original": "Autoregressive joint policy with a shifted action sequence.",
                        }[actor],
                    ))
                if family not in indexed_families:
                    indexed_families.add(family)
                    sections.append(dict(
                        url=path + "?variant=" + model["key"] + "#losses",
                        guide=title,
                        title=family + " training losses",
                        text={
                            "ppo": "Clipped policy loss, entropy, value targets, PopArt and next-observation prediction.",
                            "ddpg": "Deterministic actor loss, critic loss, Bellman target and next-observation prediction.",
                            "td3": "Delayed actor loss, twin critics, target smoothing and next-observation prediction.",
                            "sac": "Actor and critic losses, entropy temperature, Bellman target and next-observation prediction.",
                        }[model["objective"]],
                    ))
                sections.append(
                    dict(
                        url=path + "?variant=" + model["key"],
                        guide=title,
                        title=model["family"] + " · " + model["label"],
                        text=model["key"]
                        + " · "
                        + model["key"].replace("__", " ").replace("_", "-")
                        + " · "
                        + model["objective"].upper(),
                    )
                )
            continue
        for section in index.sections:
            suffix = "#" + section["anchor"] if section["anchor"] else ""
            sections.append(
                dict(
                    url=path + suffix,
                    guide=page["label"],
                    title=section["title"].strip(),
                    text=" ".join(section["text"].split()),
                )
            )

    check_links(indexes)
    (SITE / "search.json").write_text(json.dumps(sections, ensure_ascii=False), encoding="utf-8")
    (SITE / "sitemap.txt").write_text("".join(ORIGIN + path + "\n" for path in indexes), encoding="utf-8")
    (SITE / "revision.txt").write_text(revision + "\n", encoding="utf-8")
    print(f"Checked {len(indexes)} pages and {len(sections)} sections from {revision[:8]}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path, help="Local checkout of brn-dev/swarmbots")
    parser.add_argument("--require-diagrams", action="store_true", help="Fail if the diagram catalog is absent")
    args = parser.parse_args()
    build(args.source.resolve(), require_diagrams=args.require_diagrams)
