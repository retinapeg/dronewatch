const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { execFileSync } = require('node:child_process');

const root = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const html = read('replay.html');
const embedded = html.match(/<script type="application\/json" id="replay-data">\n(.*?)\n<\/script>/s)[1];
const source = html.match(/<script id="replay-core">([\s\S]*?)<\/script>/)[1];
const document = {getElementById(id) { assert.equal(id, 'replay-data'); return {textContent: embedded}; }};
const replay = vm.runInThisContext(`(document => {${source}\nreturn REPLAY;})`)(document);
const run = replay.data;
const reference = JSON.parse(read('site/api/tracks__operator_demo__42__6__radar_off_30s_viso.json'));

test('regenerating from Python reproduces the standalone JSON and offline HTML embed', () => {
  assert.equal(read('data/replay.json'), embedded + '\n');
  execFileSync('python3', ['-B', 'scripts/export_replay.py', '--check'], {cwd:root});
  assert.equal(run.scenario, reference.scenario);
  assert.equal(run.seed, 42);
  assert.equal(run.mode, reference.mode);
  assert.equal(run.synthetic, true);
  assert.equal(run.configured_entities, 6);
  assert.deepEqual(run.site, reference.site);
  const camera = reference.sensors.find(s => s.id === 'viso-eo');
  assert.deepEqual(run.camera, {id:camera.id, xy:[camera.x, camera.y]});
});

test('all true positions match the original generator trajectory samples', () => {
  // In this scenario the cue schedule changes observations, not entity motion.
  const raw = execFileSync('python3', ['-B', '-c', `
import json
from dronewatch.synthetic.generator import generate_scenario
scenario = generate_scenario('operator_demo', seed=42, count=6, duration_s=90)
print(json.dumps({e.entity_id: [[p.t, p.x, p.y, p.z] for p in e.trajectory]
                  for e in scenario.ground_truth.entities}))
`], {cwd:root, encoding:'utf8'});
  for (const [id, samples] of Object.entries(JSON.parse(raw))) {
    assert.equal(samples.length, run.frames.length);
    for (const [t, x, y, z] of samples) {
      assert.equal(replay.stateAt(t).t, t);
      assert.deepEqual(replay.stateAt(t).truth[id], [x,y,z]);
    }
  }
});

test('every frame matches the independent operator recording, including stale estimates', () => {
  assert.equal(run.frames.length, 451);
  assert.equal(run.frames.length, reference.frames.length);
  let separateEstimate = false;
  for (const [i,f] of reference.frames.entries()) {
    const actual = replay.stateAt(f.t);
    assert.equal(actual.t, f.t);
    assert.deepEqual(actual.sources, f.sources);
    assert.deepEqual(Object.keys(actual.tracks).sort(), f.tracks.map(t => t.id).sort());
    assert.equal(Object.keys(actual.truth).length, run.configured_entities);
    for (const t of f.tracks) {
      const tr = actual.tracks[t.id];
      assert.deepEqual(tr.position, [...(t.est ?? [t.x,t.y]), t.altitude_m]);
      assert.deepEqual(tr.ell, t.ell);
      assert.equal(tr.status, t.status);
      assert.equal(tr.priority, t.priority);
      assert.ok(actual.truth[tr.entity].every(Number.isFinite));
      if (t.est && (t.est[0] !== t.x || t.est[1] !== t.y)) separateEstimate = true;
    }
  }
  assert.ok(separateEstimate);
});

test('ground uncertainty has the recorded orientation and semiaxes at elevation zero', () => {
  const tr = {position:[238,-57,150], ell:[85,24,37]};
  const points = replay.groundEllipse(tr);
  const theta = tr.ell[2]*Math.PI/180;
  for (const [x,y,z] of points) {
    const dx=x-tr.position[0], dy=y-tr.position[1];
    const u=dx*Math.cos(theta)+dy*Math.sin(theta), v=-dx*Math.sin(theta)+dy*Math.cos(theta);
    assert.equal(z,0);
    assert.ok(Math.abs((u/85)**2+(v/24)**2-1)<1e-12);
  }
  assert.ok(Math.abs(points[0][0]-238-85*Math.cos(theta))<1e-9);
});

test('every targeted camera sample and same-ID return to updated has its own timestamp', () => {
  const events = kind => run.events.filter(e=>e.kind===kind);
  assert.deepEqual(run.radar_off, [[40,70]]);
  assert.deepEqual(events('outage_start').map(e=>e.t), [40]);
  assert.deepEqual(events('outage_end').map(e=>e.t), [70]);
  const cues = reference.sensors[0].cues;
  assert.deepEqual(events('camera_cue'), cues.filter(c=>c.target!==null).map(c=>({t:c.t,kind:'camera_cue'})));
  assert.deepEqual(events('camera_rest').map(e=>e.t), cues.filter((c,i)=>i && c.target===null && cues[i-1].target!==null).map(c=>c.t));
  const expected = [];
  for (let i=1;i<reference.frames.length;i++) {
    const previous = new Map(reference.frames[i-1].tracks.map(t=>[t.id,t.fresh]));
    const f = reference.frames[i];
    for (const t of f.tracks) {
      if (['P','S'].includes(previous.get(t.id)) && t.fresh==='U') {
        expected.push({t:f.t,kind:'reacquired',track:t.id});
      }
    }
  }
  assert.deepEqual(events('reacquired'), expected);
  assert.ok(expected.length>0);
});

test('seeks use only samples at or before the playhead and cannot mutate later results', () => {
  assert.equal(replay.stateAt(-5),run.frames[0]);
  assert.equal(replay.stateAt(100),run.frames.at(-1));
  const saved = replay.stateAt(44.999);
  assert.equal(saved.t,44.8);
  assert.equal(replay.stateAt(45).t,45);
  replay.stateAt(89.2);
  assert.equal(replay.stateAt(44.999),saved);
  assert.ok(Object.isFrozen(saved.truth));
  const p = Object.values(saved.tracks)[0].position;
  assert.equal(Reflect.set(p,0,Infinity),false);
  assert.ok(Number.isFinite(p[0]));
});

test('speed, pause/resume, backwards seeks and the end use the same recording', () => {
  for (const rate of [.5,1,1.5,2]) {
    const play = replay.playback(5,100,rate);
    assert.equal(play(80).time,5);
    const paused = play(1350);
    assert.equal(paused.time,5+1.25*rate);
    const resume = replay.playback(paused.time,4000,2);
    assert.deepEqual(resume(4000),paused);
    assert.equal(resume(4250).time,paused.time+.5);
    const seek = replay.playback(.25,4500,rate);
    assert.equal(seek(5500).frame,replay.stateAt(.25+rate));
    assert.deepEqual(seek(205000),{time:90,frame:run.frames.at(-1)});
  }
});

test('horizontal RMS uses only matched estimates and leaves empty samples missing', () => {
  const frame = {truth:{a:[0,0,200], b:[1,1,50]}, tracks:{
    first:{entity:'a', position:[3,4,0]}, second:{entity:'b', position:[1,1,0]},
    unmatched:{entity:null, position:[90,90,90]}
  }};
  assert.equal(replay.horizontalError(frame), Math.sqrt(25 / 2));
  assert.equal(replay.horizontalError({...frame, truth:{}}), null);
});

test('offline comparison files cover every preview selection on one error scale', () => {
  const catalog = vm.runInNewContext(read('data/replay-errors/catalog.js') + '\nerrorCatalog');
  const preview = read('preview.html');
  const scenarios = preview.match(/<select id="scenario"[^>]*>(.*?)<\/select>/s)[1];
  assert.deepEqual(Array.from(catalog.modes, m => [m.id, m.label]),
    reference.modes.map(m => [m.id, m.label]));
  for (const [, scenario] of scenarios.matchAll(/value="([^"]+)"/g)) {
    for (const [, count] of preview.matchAll(/data-n="(\d+)"/g)) {
      for (const mode of catalog.modes) {
        const key = ['tracks', scenario, reference.seed, count, mode.id].join('__');
        let series;
        vm.runInNewContext(read('data/replay-errors/' + key + '.js'), {
          showReplayErrors([id, values]) { assert.equal(id, key); series = values; }
        });
        assert.equal(series.length, run.frames.length);
        assert.ok(series.some(Number.isFinite));
        assert.ok(series.every(v => v === null || Number.isFinite(v) && v >= 0 && v <= catalog.peak));
        if (scenario === run.scenario && Number(count) === run.configured_entities && mode.id === run.mode) {
          run.frames.forEach((frame, i) => {
            const rms = replay.horizontalError(frame);
            if (rms === null) assert.equal(series[i], null);
            else assert.ok(Math.abs(series[i] - rms) <= 0.000501);
          });
        }
      }
    }
  }
});
