# Orrery

Open [replay.html](../replay.html) directly in a browser and press **Play**.
The page is a self-contained, synthetic 30-second drone show. All 144 aircraft,
the airfield, the lighting and the landscape are drawn locally with Canvas 2D.

| Show time | Formation |
| --- | --- |
| 00:00 | Saturn, a rotating globe with two inclined rings |
| 00:10 | Double helix, two rotating strands joined by illuminated rungs |
| 00:20 | Starflower, a six-petal bloom with a smaller amber centre |

Select a formation to jump to it, or drag the scrubber to any time. Both work
while playing or paused. The speed selector runs from 0.5× to 2×. Playback
stops at 00:30. Press Play again to restart.

Drag to orbit, then scroll or pinch to zoom. With keyboard focus on the scene,
use the arrow keys to orbit, plus or minus to zoom, and Home to reset the view.
The **Reset view** button also restores the opening camera angle.

## How the replay works

Each aircraft keeps its identity as the formations turn and change. The two
four-second transitions pair nearby points in successive formations and ease
between their moving positions. `REPLAY.stateAt(t)` returns new poses from show
time alone. The renderer samples up to 1.26 seconds of earlier poses for the
light trails, so a backwards seek reconstructs the same scene as forward play.
Playback maps elapsed wall time to show time and re-anchors on seeks and speed
changes. The camera operates independently.

This choreography is specific to the replay. The separate eight-second Viso
camera clips are documented in [SYNTHETIC_CAMERA.md](SYNTHETIC_CAMERA.md).

Run all three Node suites from the repository root.

```sh
node --test tests/replay.test.cjs tests/dashboard.test.cjs tests/camera.test.cjs
```
