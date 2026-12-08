"""The hosted static demo (site/) is built from the operator view and cannot drift from it.

A visitor to the hosted page has no server behind it, so every request the page
makes has to be answered by a recorded file or by the page's own shim.

site/ is built, not committed (docs/HOSTED_DEMO.md). The tests of the pages and
of what the build scripts plan to record run everywhere. The tests that read
recorded replays and path clouds take the `built_site` fixture: they run when
DRONEWATCH_SITE_DIR names a built folder, as the Pages workflow does on the one
it has just built, and are skipped otherwise.
"""
import importlib.util
import json
import math
import os
from pathlib import Path
import re

import pytest

from dronewatch.api import preview

ROOT = Path(__file__).resolve().parents[1]


def _script(name):
    spec = importlib.util.spec_from_file_location(name, ROOT / "scripts" / f"{name}.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


site = _script("build_site_pages")
replays = _script("build_site")
clouds = _script("build_site_paths")

SOURCE = (ROOT / "preview.html").read_text(encoding="utf-8")
# A root-relative path in a string, a template or a CSS url(): something only a server could answer.
SERVER_PATH = re.compile(r"""(?:["'`]|url\()(/[A-Za-z][\w./-]*)""")
# A file the page reaches relative to itself.
OWN_FILE = re.compile(r"""(?:["'`]|url\()((?:\.\./)?(?:api|assets)/)""")


@pytest.fixture
def built_site():
    """The folder of a built site. With DRONEWATCH_SITE_DIR set nothing is skipped: a missing folder fails."""
    named = os.environ.get("DRONEWATCH_SITE_DIR")
    if not named:
        pytest.skip("needs a built site: build it and set DRONEWATCH_SITE_DIR=site (docs/HOSTED_DEMO.md)")
    folder = (ROOT / named).resolve()
    assert (folder / "api").is_dir(), f"DRONEWATCH_SITE_DIR={named!r} is not a built site"
    return folder


def page_choices():
    """The scenarios and contact counts a visitor can pick on the page."""
    scenarios = re.search(r'<select id="scenario"[^>]*>(.*?)</select>', SOURCE, re.S).group(1)
    counts = re.search(r'id="count-seg"[^>]*>(.*?)</div>', SOURCE, re.S).group(1)
    return (tuple(re.findall(r'<option value="([^"]+)"', scenarios)),
            tuple(int(n) for n in re.findall(r'data-n="(\d+)"', counts)))


# --- the pages ----------------------------------------------------------------

def test_the_build_writes_the_pages_the_picture_and_nojekyll_and_nothing_else(tmp_path):
    assert site.main(["--out", str(tmp_path)]) == 0
    written = {path.relative_to(tmp_path).as_posix() for path in tmp_path.rglob("*") if path.is_file()}
    assert written == {"index.html", "preview/index.html", "assets/drone-types.png", ".nojekyll"}
    for path, content in site.pages(tmp_path).items():
        assert path.read_text(encoding="utf-8") == content
    # The picture is the one the server serves, and .nojekyll is empty.
    assert (tmp_path / "assets" / "drone-types.png").read_bytes() == (ROOT / "static" / "drone-types.png").read_bytes()
    assert (tmp_path / ".nojekyll").read_bytes() == b""


def test_the_check_option_reports_a_folder_that_is_out_of_date(tmp_path):
    assert site.main(["--check", "--out", str(tmp_path)]) == 1, "an empty folder is out of date"
    assert list(tmp_path.iterdir()) == [], "--check must not write anything"
    site.main(["--out", str(tmp_path)])
    assert site.main(["--check", "--out", str(tmp_path)]) == 0
    (tmp_path / "index.html").write_text("an older page", encoding="utf-8")
    assert site.main(["--check", "--out", str(tmp_path)]) == 1


def test_built_pages_are_exactly_what_the_generator_writes(built_site):
    for path, content in site.pages(built_site).items():
        assert path.read_text(encoding="utf-8") == content, (
            f"{path.relative_to(built_site)} is out of date: run python scripts/build_site_pages.py"
        )
    for path, content in site.copies(built_site).items():
        assert path.read_bytes() == content, f"{path.relative_to(built_site)} is missing or out of date"


def test_every_server_path_left_in_the_hosted_page_is_answered_by_the_shim():
    page = site.build(SOURCE, "")
    answered = set(re.findall(r"u\.startsWith\('([^']+)'\)", site.SHIM))
    assert answered, "the shim should name the server paths it answers"
    unanswered = set(SERVER_PATH.findall(page)) - answered
    # Clip addresses are only recognised by this prefix. The hosted page has no clips, so none is ever loaded.
    assert unanswered == {"/api/camera/media/"}


def test_links_to_server_only_pages_are_replaced():
    page = site.build(SOURCE, "")
    links = re.findall(r"""<a\b[^>]*\bhref=["']([^"']+)["']""", page)
    assert links, "the page should still have its links"
    # The links between the two demos stay on this page, which needs no server. Every other link
    # would lead to a page only the server has, and goes to the repository instead.
    same_page = [link for link in links if link.startswith("?demo=")]
    assert sorted(same_page) == ["?demo=cameras", "?demo=viso"]
    assert all(link.startswith("https://github.com/retinapeg/dronewatch") for link in links if link not in same_page)


def test_a_page_one_folder_down_reaches_its_files_one_folder_up():
    root, nested = site.build(SOURCE, ""), site.build(SOURCE, "../")
    assert set(OWN_FILE.findall(root)) == {"api/", "assets/"}
    assert set(OWN_FILE.findall(nested)) == {"../api/", "../assets/"}
    assert len(OWN_FILE.findall(nested)) == len(OWN_FILE.findall(root))


def test_an_edit_that_no_longer_matches_the_operator_view_stops_the_build():
    changed = SOURCE.replace("SIMULATION · NOT LIVE</span>", "SIM</span>")
    with pytest.raises(SystemExit, match="exactly one match"):
        site.build(changed, "")


# --- the recorded replays -------------------------------------------------------

def test_every_choice_on_the_page_is_one_the_server_offers():
    scenarios, counts = page_choices()
    assert scenarios == preview.OPERATOR_SCENARIOS
    assert counts == preview.CONTACT_CHOICES


def test_the_build_plans_a_replay_for_every_choice_on_the_page():
    """Before anything is recorded: the files the build will write are the ones the page can ask for."""
    scenarios, counts = page_choices()
    planned = [replays.replay_name(*choice) for choice in replays.choices()]
    assert len(planned) == len(set(planned))
    # The shim's own file name: tracks__<name>__<seed>__<count>__<mode>.json, with seed 42 when the page gives none.
    assert set(planned) == {f"tracks__{name}__42__{count}__{mode}.json"
                            for name in scenarios for count in counts for mode in preview.SENSOR_LOSS_MODES}


def test_every_choice_on_the_page_has_a_recorded_replay(built_site):
    scenarios, counts = page_choices()
    assert scenarios == preview.OPERATOR_SCENARIOS
    assert counts == preview.CONTACT_CHOICES
    for name in preview.OPERATOR_SCENARIOS:
        for count in preview.CONTACT_CHOICES:
            for mode in preview.SENSOR_LOSS_MODES:
                assert (built_site / "api" / f"tracks__{name}__42__{count}__{mode}.json").is_file(), (name, count, mode)


# --- the recorded path clouds ---------------------------------------------------

def test_the_build_plans_a_cloud_for_every_lost_contact_every_two_seconds():
    """The recorder's own job list, on a hand-made replay. Freshness U is a contact in hand; P and S are lost."""
    replay = {"frames": [
        {"t": 39.8, "tracks": [{"id": "DW-001", "fresh": "U"}, {"id": "DW-002", "fresh": "P"}]},
        {"t": 40.0, "tracks": [{"id": "DW-001", "fresh": "S"}, {"id": "DW-002", "fresh": "P"}]},
        {"t": 41.8, "tracks": [{"id": "DW-001", "fresh": "S"}, {"id": "DW-002", "fresh": "U"}]},
        {"t": 42.0, "tracks": [{"id": "DW-001", "fresh": "S"}]},
    ]}
    jobs = clouds.jobs_for("tracks__operator_demo__42__6__radar_off", replay)
    # The same names tests/site.test.cjs expects the shim to ask for.
    assert [clouds.cloud_name(name, count, mode, track, bucket) for name, count, mode, track, _, bucket in jobs] == [
        "operator_demo__42__6__radar_off__DW-002__19.json",
        "operator_demo__42__6__radar_off__DW-001__20.json",
        "operator_demo__42__6__radar_off__DW-002__20.json",
        "operator_demo__42__6__radar_off__DW-001__21.json",
    ]
    # Each cloud is computed at the first frame of its two seconds.
    assert [t for *_, t, _ in jobs] == [39.8, 40.0, 40.0, 42.0]


def test_every_lost_contact_in_a_recorded_replay_has_its_recorded_path_cloud(built_site):
    recorded = {path.name for path in (built_site / "api" / "paths").iterdir()}
    needed = set()
    for replay in sorted((built_site / "api").glob("tracks__*.json")):
        name, seed, count, mode = replay.stem.split("__")[1:]
        for frame in json.loads(replay.read_text(encoding="utf-8"))["frames"]:
            for track in frame["tracks"]:
                if track.get("fresh") != "U":
                    # The shim asks for one cloud per two seconds of replay time.
                    needed.add(f"{name}__{seed}__{count}__{mode}__{track['id']}__{math.floor(frame['t'] / 2)}.json")
    assert needed, "the recorded replays should contain lost contacts"
    assert needed - recorded == set()


# --- the status files -------------------------------------------------------------

def _assert_the_servers_own_wording(viso, camera):
    # The page shows this state as "VISO · OFFLINE"; any other spelling is printed raw.
    assert viso["state"] == preview.VisoStatus.NOT_CONFIGURED
    assert viso["configured"] is False
    assert camera["results"] == [] and "media" not in camera


def test_the_status_files_the_build_writes_use_the_servers_own_wording():
    written = {name: json.loads(json.dumps(body)) for name, body in replays.status_files().items()}
    assert set(written) == {"viso_status.json", "camera_status.json"}, "the two files the shim asks for"
    _assert_the_servers_own_wording(written["viso_status.json"], written["camera_status.json"])


def test_recorded_status_files_use_the_servers_own_wording(built_site):
    viso = json.loads((built_site / "api" / "viso_status.json").read_text(encoding="utf-8"))
    camera = json.loads((built_site / "api" / "camera_status.json").read_text(encoding="utf-8"))
    _assert_the_servers_own_wording(viso, camera)
