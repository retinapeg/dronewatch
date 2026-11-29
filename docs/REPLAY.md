# Synthetic airfield replay

Open `replay.html` directly in a browser. The page works offline. Press Play or
Pause, or move the timeline to any point in the eight-second crossing. Drag the
scene to orbit and use the wheel or a two-finger pinch to zoom.

Both quadcopters and the airfield are synthetic. The embedded scene uses the
clip 03 flight equations and airfield layout from `scripts/render_viso_media.py`
with simplified canvas geometry. Time determines each pose independently of
the viewing angle and playback history.

Run `node --test tests/replay.test.cjs` to check the clock and scene state.
Browser gestures and visual output were not tested with browser automation.
