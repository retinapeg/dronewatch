"""Offline checks that the Pages workflow builds the site, checks it and only then publishes it.

site/ is not committed, so the tests that read recorded replays and path clouds
(in tests/test_site_pages.py and tests/site.test.cjs) are skipped in the normal
CI run. This workflow is where they run: on the folder it has just built, before
the upload. These checks keep that true.

Like tests/test_ci_workflow.py, they pin the workflow's fixed indentation layout
and whole lines, so a command that is commented out, moved to another step or
given `|| true` no longer counts.
"""
from pathlib import Path
import re

WORKFLOWS = Path(__file__).resolve().parents[1] / ".github/workflows"
PAGES = (WORKFLOWS / "pages.yml").read_text(encoding="utf-8")

#: The whole check: both site test files, in one step, with the variable that makes them
#: read the built folder and stops anything in them being skipped.
CHECK = (
    "        env:\n"
    "          DRONEWATCH_SITE_DIR: site\n"
    "        run: |\n"
    "          python -m pytest -q tests/test_site_pages.py\n"
    "          node --test tests/site.test.cjs\n"
)


def position(text):
    assert PAGES.count(text) == 1, f"expected exactly once in pages.yml: {text!r}"
    return PAGES.index(text)


def test_the_site_is_built_then_checked_and_only_then_published():
    in_order = [
        "\n        run: python scripts/build_site_pages.py\n",
        "\n        run: python scripts/build_site.py\n",
        "\n        run: python scripts/build_site_paths.py\n",
        CHECK,
        "\n        uses: actions/upload-pages-artifact@",
        "\n        uses: actions/deploy-pages@",
    ]
    positions = [position(text) for text in in_order]
    assert positions == sorted(positions)


def test_the_folder_that_was_built_and_checked_is_the_one_published():
    assert re.search(r"\n        uses: actions/upload-pages-artifact@\S+(?: #[^\n]*)?\n        with:\n          path: site\n", PAGES)


def test_no_step_is_conditional_allowed_to_fail_or_run_in_another_shell():
    # The default shell stops a step at its first failing command; another one might not.
    assert not re.search(r"(?m)^\s*(?:-\s+)?(?:if|continue-on-error|shell|defaults)\s*:", PAGES)


def test_it_runs_on_every_push_to_main_and_when_started_by_hand():
    triggers = PAGES.split("\non:\n", 1)[1].split("\npermissions:", 1)[0]
    # No paths filter: the site is built from the tracker, so any push may change it.
    assert triggers.split() == ["push:", "branches:", "[main]", "workflow_dispatch:"]


def test_it_builds_with_the_python_that_ci_tests_with():
    version = re.compile(r'python-version: "([\d.]+)"')
    ci = (WORKFLOWS / "ci.yml").read_text(encoding="utf-8")
    assert version.findall(PAGES) == version.findall(ci) != []
