"""Offline checks that the Pages workflow builds the site, checks it and only then publishes it.

site/ is not committed, so the tests that read recorded replays and path clouds
(in tests/test_site_pages.py and tests/site.test.cjs) are skipped in the normal
CI run. This workflow is where they run: on the folder it has just built, before
the upload. These checks keep that true.
"""
from pathlib import Path
import re

WORKFLOWS = Path(__file__).resolve().parents[1] / ".github/workflows"
PAGES = (WORKFLOWS / "pages.yml").read_text(encoding="utf-8")


def position(text):
    assert PAGES.count(text) == 1, f"expected exactly once in pages.yml: {text!r}"
    return PAGES.index(text)


def test_the_site_is_built_then_checked_and_only_then_published():
    in_order = [
        "run: python scripts/build_site_pages.py",
        "run: python scripts/build_site.py",
        "run: python scripts/build_site_paths.py",
        # With this set, the two site test files read the built folder and nothing in them is skipped.
        "DRONEWATCH_SITE_DIR: site",
        "python -m pytest -q tests/test_site_pages.py",
        "node --test tests/site.test.cjs",
        "uses: actions/upload-pages-artifact@",
        "uses: actions/deploy-pages@",
    ]
    positions = [position(text) for text in in_order]
    assert positions == sorted(positions)


def test_the_folder_that_was_built_and_checked_is_the_one_published():
    assert re.search(r"uses: actions/upload-pages-artifact@\S+\n\s+with:\n\s+path: site\n", PAGES)


def test_no_step_is_conditional_or_allowed_to_fail():
    assert not re.search(r"(?m)^\s*(?:if|continue-on-error):", PAGES)


def test_it_runs_on_every_push_to_main_and_when_started_by_hand():
    triggers = PAGES.split("\non:\n", 1)[1].split("\npermissions:", 1)[0]
    # No paths filter: the site is built from the tracker, so any push may change it.
    assert triggers.split() == ["push:", "branches:", "[main]", "workflow_dispatch:"]


def test_it_builds_with_the_python_that_ci_tests_with():
    version = re.compile(r'python-version: "([\d.]+)"')
    ci = (WORKFLOWS / "ci.yml").read_text(encoding="utf-8")
    assert version.findall(PAGES) == version.findall(ci) != []
