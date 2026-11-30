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

for (const entry of ['preview.html', 'site/index.html', 'site/preview/index.html']) {
  test(`${entry} offers both original scenarios and starts in the 2D view`, () => {
    const page = read(entry);
    const scenario = page.match(/<select\b[^>]*\bid="scenario"[^>]*>([\s\S]*?)<\/select>/);
    assert.ok(scenario, 'scenario menu exists');
    const choices = [...scenario[1].matchAll(/<option\s+value="([^"]+)"/g)].map(match => match[1]);
    assert.deepEqual(choices, ['operator_demo', 'operator_demo_signal_loss']);

    for (const [id, pressed] of [['view-2d', 'true'], ['view-3d', 'false']]) {
      const button = page.match(new RegExp(`<button\\b[^>]*\\bid="${id}"[^>]*>`));
      assert.ok(button, `missing ${id} button`);
      assert.ok(button[0].includes(`aria-pressed="${pressed}"`), `${id} selection`);
    }
    assert.match(page, /<svg\b[^>]*\bid="stage"/);
    assert.match(page, /<svg\b[^>]*\bid="archive-stage"/);
    assert.match(page, /<input\b(?=[^>]*\bid="archive-frame")(?=[^>]*\btype="range")[^>]*>/);
    for (const id of ['archive-outage-start', 'archive-outage-end']) {
      assert.ok(new RegExp(`<button\\b[^>]*\\bid="${id}"`).test(page), `missing ${id} button`);
    }
  });
}

class SvgNode extends EventTarget {
  constructor(name) {
    super();
    this.name = name;
    this.attrs = {};
    this.style = {};
    this.children = [];
  }
  setAttribute(key, value) { this.attrs[key] = String(value); }
  getBoundingClientRect() { return {width:800, height:480}; }
  append(...children) { this.children.push(...children); }
  replaceChildren(...children) { this.children = children; }
  all(name) {
    return this.children.flatMap(child => [...(child.name === name ? [child] : []), ...child.all(name)]);
  }
}

function archiveViewer(fetch, staticSite = false) {
  const window = {};
  const document = {createElementNS: (_, name) => new SvgNode(name), currentScript: {
    src: 'https://example.invalid/demo/assets/operator-map-3d.js',
    hasAttribute: name => name === 'data-static-archive' && staticSite
  }};
  class ResizeObserver { observe() {} disconnect() {} }
  vm.runInNewContext(read('site/assets/operator-map-3d.js'), {window, document, fetch, URL, AbortController, ResizeObserver});
  return window.ArchiveMap;
}

async function renderSamples(samples) {
  const frames = samples.map((sample, t) => ({
    t, tracks: [{id:'sample', x:10, y:20, altitude_m:5, ell:[4, 2, 30], ...sample}]
  }));
  const archive = {...reference, site:{name:'origin', x:0, y:0, radius_m:100}, frames};
  const svg = new SvgNode('svg');
  const viewer = await archiveViewer(async () => ({ok:true, json:async () => archive}))
    .open(svg, {scenario:archive.scenario, count:archive.configured_entities, mode:archive.mode});
  return index => {
    viewer.show(index);
    const outline = svg.all('polygon')[0].attrs.points;
    const {cx, cy} = svg.all('circle')[0].attrs;
    const stem = svg.all('line').find(({attrs}) => attrs.x2 === cx && attrs.y2 === cy);
    assert.ok(stem, 'a stem ends at the elevated point');
    return {outline, marker:[Number(cx), Number(cy)], base:[Number(stem.attrs.x1), Number(stem.attrs.y1)]};
  };
}

test('raising a recorded point changes its stem height and preserves the ground footprint', async () => {
  const render = await renderSamples([{altitude_m:5}, {altitude_m:25}]);
  const low = render(0), high = render(1);
  assert.deepEqual(high.base, low.base);
  assert.ok(high.marker[1] < low.marker[1]);
  assert.equal(high.outline, low.outline);
  const points = high.outline.trim().split(/\s+/).map(pair => pair.split(',').map(Number));
  for (const axis of [0, 1]) {
    const centre = points.reduce((sum, p) => sum + p[axis], 0) / points.length;
    assert.ok(Math.abs(centre - high.base[axis]) < 1e-6, 'ground footprint centres on the stem base');
  }
});

test('an archived estimate renders at the same point as its explicitly recorded coordinates', async () => {
  const render = await renderSamples([{}, {fresh:'S', est:[-25, 16]}, {x:-25, y:16}]);
  const original = render(0), estimated = render(1), explicit = render(2);
  assert.notDeepEqual(original.marker, explicit.marker);
  assert.deepEqual(estimated, explicit);
});

test('the archive viewer rejects unknown scenarios before requesting a recording', async () => {
  const requests = [];
  const viewer = archiveViewer(url => requests.push(url));
  await assert.rejects(viewer.open(null, {scenario:'../custom', count:6, mode:'normal'}));
  assert.deepEqual(requests, []);
});

test('the archive viewer rejects mismatched or unmarked recordings before display', async () => {
  const scenario = reference.scenario, count = reference.configured_entities, mode = reference.mode;
  for (const override of [{synthetic:false}, {scenario:'other'}, {frames:[]}]) {
    const requests = [];
    const viewer = archiveViewer(async url => {
      requests.push(url.pathname);
      return {ok:true, json:async () => ({...reference, ...override})};
    });
    await assert.rejects(viewer.open(null, {scenario, count, mode}), /archive metadata/i);
    assert.deepEqual(requests, [`/demo/assets/archive/tracks__${scenario}__42__${count}__${mode}.json`]);
  }
});

test('static viewers resolve recordings under the deployment prefix', async () => {
  const requests = [];
  const viewer = archiveViewer(async url => {
    requests.push(url.pathname);
    return {ok:false};
  }, true);
  await assert.rejects(viewer.open(null, {scenario:'operator_demo', count:3, mode:'normal'}));
  assert.deepEqual(requests, ['/demo/api/tracks__operator_demo__42__3__normal.json']);
});

test('archive outage navigation uses the configured interval for the chosen recording', async () => {
  for (const [mode, expected] of [
    ['normal', []], ['radar_degraded', []], ['radar_off', [[40,55]]],
    ['radar_off_30s_viso', [[40,70]]]
  ]) {
    const archive = JSON.parse(read(`site/api/tracks__operator_demo__42__6__${mode}.json`));
    const requests = [];
    const api = archiveViewer(async url => {
      requests.push(url.pathname);
      return {ok:true, json:async () => archive};
    });
    const viewer = await api.open(new SvgNode('svg'), {scenario:'operator_demo', count:6, mode});
    assert.deepEqual(Array.from(viewer.radar_off, pair => Array.from(pair)), expected, mode);
    for (const t of expected.flat()) assert.ok(viewer.frames.some(frame => frame.t === t));
    assert.deepEqual(requests, [`/demo/assets/archive/tracks__operator_demo__42__6__${mode}.json`]);
    viewer.dispose();
  }
});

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
