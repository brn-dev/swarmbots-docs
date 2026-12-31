# SwarmBots documentation

[Documentation](https://docs.swarmbots.dev/) · [Benchmark](https://swarmbots.dev/) · [Results](https://results.swarmbots.dev/) · [Source code](https://github.com/brn-dev/swarmbots)

The site renders the guides, examples and installation instructions from [brn-dev/swarmbots](https://github.com/brn-dev/swarmbots). Technical corrections belong in that repository. This repository contains the navigation, introductory page, templates, search and build workflow. Each page links to the source revision used for the build.

The [methods guide](https://docs.swarmbots.dev/methods/) has two views for the selected preset. [Architecture](https://docs.swarmbots.dev/methods/?variant=tmasac#architecture) shows how the actor, critic and next-observation predictor use each encoder. [Layers and parameters](https://docs.swarmbots.dev/methods/?variant=tmasac&size=5M-2L#layers) gives layer dimensions and measured parameter counts for the selected model size on WallEasy. The preset catalog in `site/methods.json` supplies the model selector and search links.

The [references page](https://docs.swarmbots.dev/references/) explains the relationship between each paper and SwarmBots. The methods guide uses the same Markdown link definitions in `docs/references.md`. Each definition uses the BibTeX key as its label and the short author–year citation as its title. The mapping in `method_papers` in `build.py` selects sources by method family and recurrent cell. Method notes link to the matching family heading on the references page.

The [policy factorization](https://docs.swarmbots.dev/methods/?variant=mat_qcx#factorization) and [training losses](https://docs.swarmbots.dev/methods/?variant=mat_qcx#losses) follow the selected preset. The builder converts the LaTeX equations in `site/methods.html`, `site/factorization.html` and `site/losses.html` to native MathML. The action diagram shows the conditional distribution or deterministic action for the selected robot.

The methods page serves [Latin Modern Math](site/fonts/README.md) locally for inline symbols and displayed formulas. Bold **o** and **a** denote the joint public observation and joint action. In the training equations, the robot index precedes the time index. A tilde marks an action sampled from the current policy during a SAC update. The action diagram and policy factorization omit the time index because they describe a single step.

## Local preview

Use Python 3.11 or later with a checkout of the benchmark. A preview of the guides and architecture view needs only the documentation dependencies. The build includes the layer diagrams when the benchmark checkout contains the generated catalog.

```sh
python -m venv .venv
.venv/bin/python -m pip install -r requirements.txt
.venv/bin/python build.py ../swarmbots
.venv/bin/python -m http.server 8000 --bind 127.0.0.1 --directory _site
```

On Windows use `.venv\Scripts\python.exe` and replace `../swarmbots` with the path to the benchmark checkout. Open [localhost](http://127.0.0.1:8000/). The site uses root-relative paths.

### Layer diagrams

To preview the full site, generate all variants and scales in the benchmark checkout using its own Python environment. Run the following from the documentation repository with [uv](https://docs.astral.sh/uv/) installed.

```sh
(
  cd ../swarmbots
  uv sync --locked --no-default-groups
  .venv/bin/python -m swarmbots.tools.diagram_policy_architectures --include-hidden
)
.venv/bin/python build.py ../swarmbots --require-diagrams
```

The generator writes `docs/policy_parameters/diagrams/diagrams.json` and the per-model files in the benchmark checkout. The build checks that every preset has all supported scales, verifies parameter totals and SVG dimensions, then copies the catalog and exports to `_site/policy-diagrams/`. Generated files stay out of Git. The browser loads the selected SVG on demand.

The build checks internal links and heading anchors. To add a guide, include the Markdown path and label in `GROUPS` in `build.py`. Run `.venv/bin/python -m unittest discover -s tests` for the catalog checks. The optional browser test requires a full preview, Playwright and a Chromium browser. With the local server running, use `node tests/browser.cjs`. Set `PLAYWRIGHT_BROWSER_CHANNEL=msedge` to test with Microsoft Edge.

## Publishing

GitHub Actions generates diagrams from the same benchmark revision as the guides and publishes `_site` to GitHub Pages on pushes to `main` and on manual runs. A daily check at 05:27 UTC rebuilds the site if the benchmark's main branch has changed. Pull requests build and validate the site without publishing. No cross-repository write access is required.
