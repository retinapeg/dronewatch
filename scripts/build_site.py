"""Record the tracker's replay output for the static GitHub Pages demo (site/api/).

Runs the real get_tracks() for every operator scenario x contact count x sensor-loss mode at
seed 42 and writes one JSON file per combination. Requires the project's dependencies.
"""
from __future__ import annotations
import json, pathlib, sys
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))
from dronewatch.api import preview as p  # noqa: E402

OUT = pathlib.Path(__file__).resolve().parents[1] / "site" / "api"
SEED = 42


def choices() -> list[tuple[str, int, str]]:
    """Every scenario, contact count and sensor mode a visitor to the page can pick."""
    return [(name, count, mode) for name in p.OPERATOR_SCENARIOS for count in p.CONTACT_CHOICES
            for mode in p.SENSOR_LOSS_MODES]


def replay_name(name: str, count: int, mode: str) -> str:
    """The file one replay is recorded under. The hosted page's shim asks for this same name."""
    return f"tracks__{name}__{SEED}__{count}__{mode}.json"


def status_files() -> dict[str, dict]:
    """Stand-ins for the server's two status replies with no Viso Now connection and no camera clips:
    the same wording for the state, cut down to what the page reads, and marked static_demo."""
    return {
        # Same wording the server reports with no secret set, so the page shows "VISO · OFFLINE" rather than a raw state name.
        "viso_status.json": {"state": p.VisoStatus.NOT_CONFIGURED, "configured": False, "header_name": None, "static_demo": True},
        "camera_status.json": {"delivery_count": 0, "mapped_count": 0, "probe_count": 0, "last_receipt_at": None, "results": [], "static_demo": True},
    }


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    for name, count, mode in choices():
        d = p.get_tracks(name=name, seed=SEED, count=count, duration_s=p.OPERATOR_DEMO_DURATION_S, mode=mode)
        (OUT / replay_name(name, count, mode)).write_text(json.dumps(d, separators=(",", ":")))
    for filename, body in status_files().items():
        (OUT / filename).write_text(json.dumps(body))
    print(f"wrote {len(choices())} replays to {OUT}")


if __name__ == "__main__":
    main()
