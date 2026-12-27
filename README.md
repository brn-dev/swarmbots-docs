# SwarmBots documentation

[Documentation](https://docs.swarmbots.dev/) · [Benchmark](https://swarmbots.dev/) · [Results](https://results.swarmbots.dev/) · [Source code](https://github.com/brn-dev/swarmbots)

The site renders the guides, examples and installation instructions from [brn-dev/swarmbots](https://github.com/brn-dev/swarmbots). Technical corrections belong in that repository. This repository contains the navigation, introductory page, templates, search and build workflow. Each page links to the source revision used for the build.

The [methods guide](https://docs.swarmbots.dev/methods/) shows how the actor, critic and next-observation predictor use each encoder. Its preset catalog in `site/methods.json` supplies the model selector and search links. Use `/methods/?variant=mat_ind#architecture` to open a preset directly. The full-size view and SVG download use the same diagram as the guide. The benchmark repository generates the separate layer and parameter diagrams.

## Local preview

Use Python 3.11 or later with a checkout of the benchmark. The build reads Markdown and assets without importing the simulator or installing training dependencies.

```sh
python -m venv .venv
.venv/bin/python -m pip install -r requirements.txt
.venv/bin/python build.py ../swarmbots
.venv/bin/python -m http.server 8000 --bind 127.0.0.1 --directory _site
```

On Windows use `.venv\Scripts\python.exe` and replace `../swarmbots` with the path to the benchmark checkout. Open [localhost](http://127.0.0.1:8000/). The site uses root-relative paths.

The build checks internal links and heading anchors. To add a guide, include the Markdown path and label in `GROUPS` in `build.py`. The optional browser test requires Playwright and a Chromium browser. With the local server running, use `node tests/browser.cjs`. Set `PLAYWRIGHT_BROWSER_CHANNEL=msedge` to test with Microsoft Edge.

## Publishing

GitHub Actions publishes the generated `_site` directory to GitHub Pages on pushes to `main` and on manual runs. A daily check at 05:27 UTC rebuilds the site if the benchmark's main branch has changed. Pull requests build and validate the site without publishing. No cross-repository write access is required.
