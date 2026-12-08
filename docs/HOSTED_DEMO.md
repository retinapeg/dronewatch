# Hosted static demo

The live demo at <https://retinapeg.github.io/dronewatch/> is a folder of static files, `site/`. There is
no server behind it. The folder is not committed: [`.github/workflows/pages.yml`](../.github/workflows/pages.yml)
builds it on every push to `main`, checks it and publishes it to GitHub Pages.

What the build puts in `site/`:

- `index.html` and `preview/index.html` are the operator view (`preview.html`), built by
  `scripts/build_site_pages.py`. The build adds a small `fetch()` shim at the top of `<head>`, makes the
  asset paths relative, and replaces the links to server-only pages. The same script copies
  `static/drone-types.png` to `assets/` and writes an empty `.nojekyll`.
- `api/tracks__*.json` is the tracker's recorded output (`GET /api/preview/tracks`) for every scenario,
  contact count and sensor mode at seed 42, written by `scripts/build_site.py` calling the real
  `dronewatch.api.preview.get_tracks` once per combination.
- `api/paths/*.json` is the recorded Monte Carlo containment cloud (`GET /api/preview/paths`) for every
  lost contact in those replays, one per two seconds of replay time, written by
  `scripts/build_site_paths.py`.
- `api/viso_status.json` and `api/camera_status.json` stand in for the server's two status replies with
  no Viso Now connection and no camera clips: the same wording for the state, cut down to what the page
  reads, and marked `static_demo`.

Nothing is computed in the browser that the Python tracker did not compute first.

Not available here: camera clips and Viso Now results. The camera window says so. The camera turning to
groups of lost contacts is still shown, with lock brackets on the contacts it has picked up, because that
is part of the recorded replay. Run the server (see the top-level README) for the footage and the verdict.

The camera-network mode (`?demo=cameras`) is complete here: every camera, sight line, fix and the
early-warning counter come from the recorded replay.

## Why it is built and not committed

The folder is about 2,700 files and 180 MB, and all of it can be rebuilt from the code at any commit.
Until December 2026 it was committed, and every change to the tracker meant re-recording and committing
it by hand. A full build took 4 min 40 s on the laptop it was last timed on (8 December 2026: 1.5 min
for the replays, 3 min for the path clouds).

On one machine with one Python version the build is repeatable byte for byte. Between machines or
Python versions the last digit of a number can differ, so nothing compares a built site with one built
elsewhere.

## Building it yourself

```bash
python3 scripts/build_site_pages.py            # the two pages, the picture and .nojekyll
.venv/bin/python scripts/build_site.py         # the replays: runs the tracker once per choice on the page
rm -r site/api/paths                           # on a rebuild only: the next script keeps any cloud that exists
.venv/bin/python scripts/build_site_paths.py   # the path clouds
python3 -m http.server --directory site 8080   # then open http://127.0.0.1:8080
```

`python3 scripts/build_site_pages.py --check` exits with an error if the pages in `site/` are out of date.
`site/` is in `.gitignore`; delete it when you are done.

## How it is checked

- **Everywhere** (`pytest`, `node --test tests/*.test.cjs`, so also in CI): the pages are built into a
  temporary folder, the shim in them is run against every kind of request the page makes, and the files
  the build scripts plan to record are compared with the choices on the page. The JavaScript suite builds
  the pages with `python3` (3.9 or later); set `PYTHON` to name another interpreter.
- **On a built site:** the tests that read recorded replays and path clouds (every choice has its replay,
  every lost contact has its cloud, the status files use the server's wording) are skipped unless
  `DRONEWATCH_SITE_DIR` names a built folder:

  ```bash
  DRONEWATCH_SITE_DIR=site .venv/bin/python -m pytest -q tests/test_site_pages.py
  DRONEWATCH_SITE_DIR=site node --test tests/site.test.cjs
  ```

- **Before every deploy:** the Pages workflow runs those two commands on the folder it has just built,
  and uploads it only if they pass. `tests/test_pages_workflow.py` pins that order.
