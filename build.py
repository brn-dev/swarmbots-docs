"""Build the SwarmBots reference site from a checkout of the benchmark."""

import argparse
import json
import posixpath
import re
import shutil
import subprocess
import tomllib
from html import escape
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import unquote, urljoin, urlsplit

from jinja2 import Environment, FileSystemLoader, StrictUndefined
from markdown_it import MarkdownIt
from pygments import highlight
from pygments.formatters import HtmlFormatter
from pygments.lexers import get_lexer_by_name
from pygments.util import ClassNotFound

ROOT = Path(__file__).resolve().parent
SITE = ROOT / "_site"
ORIGIN = "https://docs.swarmbots.dev"
REPO = "https://github.com/brn-dev/swarmbots"
METHODS = "site/methods.html"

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
        "docs/references.md": "References",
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
                if not (SITE / target.path.lstrip("/")).is_file():
                    raise ValueError(f"{path}: missing destination {href}")
            elif target.fragment and unquote(target.fragment) not in indexes[target.path].ids:
                raise ValueError(f"{path}: missing anchor {href}")


def build(root: Path) -> None:
    revision = subprocess.check_output(["git", "-C", root, "rev-parse", "HEAD"], text=True).strip()
    version = tomllib.loads((root / "pyproject.toml").read_text(encoding="utf-8"))["project"]["version"]
    theme = ROOT / "site"
    template = Environment(
        autoescape=True,
        loader=FileSystemLoader(theme),
        undefined=StrictUndefined,
        trim_blocks=True,
        lstrip_blocks=True,
    ).get_template("page.html")
    SITE.mkdir(exist_ok=True)
    (SITE / "assets").mkdir(exist_ok=True)
    for name in ("wall.gif", "find-opening.gif"):
        shutil.copyfile(root / "docs" / "assets" / name, SITE / "assets" / name)
    shutil.copyfile(root / "website" / "swarmbots.svg", SITE / "swarmbots.svg")
    for name in ("docs.css", "docs.js", "methods.css", "methods.js", "diagrams.js"):
        shutil.copyfile(theme / name, SITE / name)

    models = json.loads((theme / "methods.json").read_text(encoding="utf-8"))
    indexes = {}
    sections = []
    for i, page in enumerate(PAGES):
        if page["file"] == METHODS:
            title, body = page["label"], ""
            toc = [
                ("architecture", "Full architecture"),
                ("execution", "Action selection"),
                ("training", "Critic and objective"),
                ("prediction", "Prediction"),
                ("comparison", "Related models"),
                ("details", "Model dimensions"),
            ]
        else:
            title, body, toc = parse_guide(page["file"], root, revision)
        path = page["url"]
        html = template.render(
            page=page,
            models=models if page["file"] == METHODS else None,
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
                    text="Full architecture diagram, action selection, critic and training objective, next-observation prediction and model dimensions.",
                )
            )
            for model in models:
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
    build(parser.parse_args().source.resolve())
