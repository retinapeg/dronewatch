"""Regenerate the fixed, offline operator_demo evaluation recording and HTML embed."""
from __future__ import annotations

import argparse
import ast
import math
from collections import defaultdict
from dataclasses import replace
import json
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from dronewatch.synthetic.generator import (
    FaultSpec, T_ZERO, VISO_FOV_CENTRE_DEG, VISO_SENSOR_LOCATION,
    generate_scenario, pipeline_input,
)
from dronewatch.tracks.cueing import plan_camera_cues
from dronewatch.tracks.frames import build_timeline
from dronewatch.tracks.tracker import TrackerConfig


def evaluation_links(scenario, admitted):
    """Join the last accepted, rounded measurement back to generator provenance."""
    matches = defaultdict(set)
    for obs in scenario.observations:
        if obs.sensor_id not in admitted or obs.position is None:
            continue
        t = (obs.observed_at - T_ZERO).total_seconds()
        key = tuple(round(v, 1) for v in (obs.position.latitude, obs.position.longitude, t))
        matches[key].add(scenario.ground_truth.source_of(obs.observation_id))
    return {key: next(iter(ids)) for key, ids in matches.items() if len(ids) == 1}


def recording():
    # Same fixed inputs and two tracker passes as the radar_off_30s_viso preview.
    name, seed, count, duration = 'operator_demo', 42, 6, 90
    args = dict(seed=seed, count=count, duration_s=duration)
    faults = FaultSpec.parse('radar:40-70;backup:viso')
    tracker = dict(t_zero=T_ZERO, duration_s=duration, config=TrackerConfig(drop_after_s=45))
    obs, scans = pipeline_input(name, **args, faults=replace(faults, backup=None))
    radar = build_timeline(obs, scans=scans, admit=['radar-north'], **tracker)
    cues = plan_camera_cues(radar['frames'], VISO_SENSOR_LOCATION, rest_deg=VISO_FOV_CENTRE_DEG)
    scheduled = replace(faults, viso_cues=tuple((c['t'], c['centre_deg']) for c in cues))
    scenario = generate_scenario(name, **args, faults=scheduled)
    admitted = ['radar-north', 'viso-eo']
    timeline = build_timeline(scenario.observations, scans=scenario.scans, admit=admitted, **tracker)

    # Everything below is post-run evaluation. Neither tracker pass receives truth.
    links = evaluation_links(scenario, admitted)
    events = []
    for start, end in faults.radar_off:
        events.extend([dict(t=start, kind='outage_start'), dict(t=end, kind='outage_end')])
    active = False
    for cue in cues:
        if cue['target'] is not None:
            events.append(dict(t=cue['t'], kind='camera_cue'))
        elif active:
            events.append(dict(t=cue['t'], kind='camera_rest'))
        active = cue['target'] is not None

    frames = []
    previous = {}
    entities = scenario.ground_truth.entities
    for f in timeline['frames']:
        t = f['t']
        truth = {}
        for e in entities:
            if e.spawn_time <= t and (e.end_time is None or t <= e.end_time):
                p = e.state_at(t)
                truth[e.entity_id] = [p.x, p.y, p.z]
        tracks = {}
        for tr in f['tracks']:
            tid = tr['id']
            if previous.get(tid) in ('P', 'S') and tr['fresh'] == 'U':
                events.append(dict(t=t, kind='reacquired', track=tid))
            xy = tr.get('est', [tr['x'], tr['y']])
            tracks[tid] = dict(position=[*xy, tr['altitude_m']], ell=tr['ell'],
                               status=tr['status'], priority=tr['priority'],
                               entity=links.get(tuple(tr['meas'] or ())))
        frames.append(dict(t=t, truth=truth, tracks=tracks, sources=f['sources']))
        previous = {tr['id']: tr['fresh'] for tr in f['tracks']}

    return dict(scenario=name, seed=seed, mode='radar_off_30s_viso', synthetic=True,
                configured_entities=count, duration_s=timeline['duration_s'],
                frame_hz=timeline['frame_hz'], site=timeline['site'],
                camera=dict(id='viso-eo', xy=list(VISO_SENSOR_LOCATION)),
                radar_off=faults.radar_off, events=sorted(events, key=lambda e: e['t']),
                frames=frames)


def error_series(run, spec):
    faults = FaultSpec.parse(spec['faults'])
    if faults.backup == 'viso':
        cues = run['sensors'][0]['cues']
        faults = replace(faults, viso_cues=tuple((c['t'], c['centre_deg']) for c in cues))
    scenario = generate_scenario(run['scenario'], count=run['configured_entities'],
                                 seed=run['seed'], duration_s=run['duration_s'], faults=faults)
    links = evaluation_links(scenario, spec['admit'])
    entities = {e.entity_id: e for e in scenario.ground_truth.entities}
    result = []
    for frame in run['frames']:
        t = frame['t']
        errors = []
        for track in frame['tracks']:
            entity = entities.get(links.get(tuple(track['meas'] or ())))
            if entity is None or t < entity.spawn_time or (entity.end_time is not None and t > entity.end_time):
                continue
            truth = entity.state_at(t)
            x, y = track.get('est', [track['x'], track['y']])
            errors.append((x - truth.x)**2 + (y - truth.y)**2)
        result.append(round(math.sqrt(sum(errors) / len(errors)), 3) if errors else None)
    return result


def export_comparisons(check):
    # Read the literal API configuration without requiring FastAPI for offline export.
    tree = ast.parse((ROOT / 'dronewatch/api/preview.py').read_text())
    modes = next(ast.literal_eval(node.value) for node in tree.body
                 if isinstance(node, ast.AnnAssign) and node.target.id == 'SENSOR_LOSS_MODES')
    folder = ROOT / 'data' / 'replay-errors'
    if not check:
        folder.mkdir(exist_ok=True)
    def write(name, content):
        path = folder / name
        if check:
            if not path.exists() or path.read_text() != content:
                raise SystemExit(f'Comparison differs: {path}')
        else:
            path.write_text(content)
    peak = 1
    for path in sorted((ROOT / 'site/api').glob('tracks__*.json')):
        run = json.loads(path.read_text())
        series = error_series(run, modes[run['mode']])
        peak = max(peak, max((v for v in series if v is not None), default=0))
        write(path.stem + '.js', 'showReplayErrors(' + json.dumps([path.stem, series],
              separators=(',', ':')) + ');\n')
    catalog = dict(modes=[dict(id=k, label=v['label']) for k, v in modes.items()], peak=math.ceil(peak))
    write('catalog.js', 'const errorCatalog = ' + json.dumps(catalog) + ';\n')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--check', action='store_true', help='verify both committed copies')
    args = parser.parse_args()
    export_comparisons(args.check)
    data = json.dumps(recording(), separators=(',', ':'), allow_nan=False).replace('<', r'\u003c')
    page = ROOT / 'replay.html'
    asset = ROOT / 'data' / 'replay.json'
    tag = '<script type="application/json" id="replay-data">'
    original = page.read_text()
    if original.count(tag) != 1:
        parser.error('expected one replay-data element in replay.html')
    head, content = original.split(tag)
    _, closing, tail = content.partition('</script>')
    if not closing:
        parser.error('missing closing tag for replay-data')
    rendered = head + tag + '\n' + data + '\n' + closing + tail
    if args.check:
        if rendered != original or not asset.exists() or asset.read_text() != data + '\n':
            parser.exit(1, 'Recording differs. Run scripts/export_replay.py to regenerate.\n')
        print('Fresh simulation matches data/replay.json and the HTML embed.')
    else:
        asset.write_text(data + '\n')
        page.write_text(rendered)
        print('Updated data/replay.json and replay.html.')


if __name__ == '__main__':
    main()
