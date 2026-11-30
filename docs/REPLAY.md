# Track evaluation replay

Open [replay.html](../replay.html) directly in a browser. It embeds a recording
of the 90-second `operator_demo`, seed 42, six contacts, in
`radar_off_30s_viso` mode. It starts paused at the first reacquisition during
the configured outage. Move the scrubber to zero to watch the initial track
confirmations. Play/pause, speed, orbit, zoom and time seeking work offline.
Arrow keys orbit the focused canvas, plus and minus zoom, and Home resets the
view. The focused scrubber also supports the arrow, Home and End keys.

## Reading the plot

- Hollow amber diamonds and faint paths show the generator's true positions.
  Bright dots and paths show tracker estimates. Both histories end at the
  selected frame. A thin line connects an estimate to the true entity behind
  its last accepted measurement when the evaluation join is unique.
- A dotted vertical line connects each estimate to its **95% horizontal
  uncertainty ellipse**. The ellipse lies entirely at ground level. Its two
  semiaxes and orientation come directly from that frame. For stale tracks
  the replay uses the propagated estimate. The displayed height is the last
  reported altitude. Camera motion preserves the same metre scale on all axes.
- The outlined circle marks the modelled protected site. The square labelled
  `viso-eo` marks the camera's fixed model position. The ground grid is a
  drawing reference with 250 m spacing.
- Sensor reports, track status and priority come from the selected tracker
  frame. The hatched timeline interval marks the *configured fault* from 40
  through 70 s. The radar health readout changes when the tracker observes the
  missing or returning heartbeats. A reporting camera may have no observation
  of a particular contact.
- Each active one-second camera cue gets a tick, including repeated cues during
  a dwell. The first rest command after an active cue gets a separate event. A reacquisition is the first
  snapshot where the **same** track returns from predicted or stale to updated.
  Initial confirmations are excluded. The dropdown lists every event, including
  simultaneous reacquisitions. Selecting a tick or an option seeks to that time.

The comparison controls select the error strip independently of the fixed 3D recording. Both preview scenarios, all nine sensor modes, and aircraft counts 3, 6 and 10 are available. The preview uses seed 42 for every combination. Each of the 54 local scripts contains one aggregate series, computed from the committed preview API snapshots and the matching synthetic trajectory. The vertical scale stays fixed across selections.

The error strip plots horizontal root mean square error in metres at each recorded time. For tracks with a unique truth association, it sums squared east and north position differences, divides by the number of matched tracks, and takes the square root. Gaps indicate frames without matched tracks. Altitude is excluded.

## Reproducing the recording

Run these commands from the repository root with Python 3.11+ and Node.

```sh
python3 scripts/export_replay.py
python3 scripts/export_replay.py --check
node --test tests/*.test.cjs
```

The exporter runs the existing synthetic generator and tracker twice, following
the procedure in [SYNTHETIC_CAMERA.md](SYNTHETIC_CAMERA.md). The radar-only
pass supplies the camera cue schedule. The second tracker pass receives the
scheduled observations and scan heartbeats. Only after tracking completes does
the exporter read generator truth. It joins the last accepted measurement's
rounded x, y and acquisition time to observation provenance. Ambiguous and
unmatched measurements get no link. This association is for offline evaluation.

The exporter writes [data/replay.json](../data/replay.json) and embeds the same
JSON in the page for direct local opening. The check regenerates the recording
and compares both copies. The Node tests also compare all 451 frames to the
project's committed operator recording. `REPLAY.stateAt(t)` selects the latest
immutable 5 Hz snapshot at or before the requested time, clamped to the run.

<a id="what-is-not-shown"></a>

## Not shown

| Item | Reason |
| --- | --- |
| Per-track update age, measured/predicted readout, boundary distance, closing speed and first-ranked contact | The current track list displays status and priority. These additional readouts are absent. |
| Vertical covariance or a 3D uncertainty volume | The filter estimates planar position and velocity. The recorded ellipse describes horizontal uncertainty only. Altitude has no estimated covariance. |
| Radar location, range or coverage volume | The scenario's radar has no specified position, range limit or vertical field of view. The protected-site radius belongs to the site. |
| Camera coverage wedge, cue bearings and targets | The model defines a horizontal camera sector. By agreement this offline truth comparison shows the camera position, cue timestamps and the return-to-rest command. It omits time-aligned pointing geometry alongside the true routes. The observation-only schematic has its own sector view. |
| Per-track classification and threat score | These tracker snapshots emit status and rule-based attention priority. There is no fused class or threat score in this run. Generator truth classes, individual sensor evidence and schematic artwork labels would misrepresent what the tracker knows. |
| An attributed sensor or sub-frame time for each reacquisition | Reacquisition markers are derived from consecutive 5 Hz snapshots. A nearby cue alone cannot establish which observation caused a particular update. |
| Intermediate positions, future paths, extruded buildings or live Viso results | The replay draws only recorded samples, the modelled site footprint and the fixed simulated camera. Site architecture and live external results are outside this recording. |
