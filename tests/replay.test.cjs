const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const html = fs.readFileSync(path.join(__dirname, '..', 'replay.html'), 'utf8');
const source = html.match(/<script id="replay-core">([\s\S]*?)<\/script>/)[1];
const replay = vm.runInThisContext(`(()=>{${source}\nreturn REPLAY;})()`);

test('playing to each scrub time gives exactly the same poses', () => {
  const sample = replay.playback(0, 125);
  for (const target of [317, 4373, 8000, 10000, 18231, 25670, 30000]) {
    for (let ms = 0; ms < target; ms += 97) {
      assert.equal(sample(125 + ms).time, ms / 1000);
    }
    const frame = sample(125 + target);
    assert.equal(frame.time, target / 1000);
    assert.deepEqual(frame.drones, replay.stateAt(target / 1000));
  }
});

test('the same 144 aircraft have finite, independent poses throughout the show', () => {
  assert.equal(replay.duration, 30);
  const ids = Array.from({length: 144}, (_, i) => i);
  for (let t = 0; t <= replay.duration; t += .25) {
    const poses = replay.stateAt(t);
    assert.deepEqual(poses.map(p => p.id), ids);
    for (const {x,y,z,warmth} of poses) {
      assert.ok([x,y,z,warmth].every(Number.isFinite));
      assert.ok(z > 0 && warmth >= 0 && warmth <= 1);
    }
  }
  const saved = replay.stateAt(8.43);
  const changed = replay.stateAt(8.43);
  changed[0].x = 1000;
  changed.reverse();
  replay.stateAt(30);
  assert.deepEqual(replay.stateAt(8.43), saved);
  assert.deepEqual(replay.stateAt(-1), replay.stateAt(0));
  assert.deepEqual(replay.stateAt(31), replay.stateAt(30));
});

test('cue times resolve to a ringed globe, opposing helical strands and six petals', () => {
  assert.deepEqual(replay.cues.map(c => [c.time, c.name]), [[0,'Saturn'], [10,'Double helix'], [20,'Starflower']]);
  assert.deepEqual([0,9.99,10,19.99,20,30].map(replay.cueAt), [0,0,1,1,2,2]);

  const radii = replay.stateAt(0).map(p => Math.hypot(p.x, p.y, p.z - 21));
  for (const [radius, count] of [[9,72], [15.6,32], [19,40]]) {
    assert.equal(radii.filter(r => Math.abs(r - radius) < .02).length, count);
  }

  const helix = replay.stateAt(10);
  for (const x of [-18.5, 18.5]) {
    const ends = helix.filter(p => p.x === x);
    assert.equal(ends.length, 2);
    assert.ok(Math.abs(Math.hypot(ends[0].y-ends[1].y, ends[0].z-ends[1].z) - 14) < 1e-9);
  }

  // In the flower's plane each petal has a single tip at the outer radius.
  const tips = replay.stateAt(20).filter(p => Math.hypot(p.x, (p.z - 21) / .87) > 15.95);
  assert.equal(tips.length, 6);
  const sectors = tips.map(p => Math.round(3 * Math.atan2((p.z-21)/.87, p.x) / Math.PI));
  assert.equal(new Set(sectors.map(s => (s + 6) % 6)).size, 6);
});

test('no aircraft jumps when a morph starts or a formation takes over', () => {
  for (const boundary of [6, 10, 16, 20]) {
    const before = replay.stateAt(boundary - .001);
    const after = replay.stateAt(boundary + .001);
    for (const p of after) {
      const q = before[p.id];
      assert.ok(Math.hypot(p.x-q.x, p.y-q.y, p.z-q.z) < .02);
    }
  }
});

test('trail samples come from past show times, including after a backwards seek', () => {
  assert.deepEqual(replay.trailAt(0), []);
  assert.deepEqual(replay.trailAt(.05), [replay.stateAt(0)]);
  const t = 17.78;
  const expected = Array.from({length: 7}, (_, i) => replay.stateAt(t - (7-i) * .18));
  assert.deepEqual(replay.trailAt(t), expected);
  replay.trailAt(29.9);
  assert.deepEqual(replay.trailAt(t), expected);
  assert.deepEqual(replay.trailAt(32), replay.trailAt(30));
});

test('playback rate changes, pause/resume and seeks re-anchor without a time jump', () => {
  for (const rate of [.5, 1, 1.5, 2]) {
    const play = replay.playback(4, 100, rate);
    assert.equal(play(50).time, 4);
    assert.equal(play(1100).time, 4 + rate);
    const paused = play(2100);
    const resume = replay.playback(paused.time, 8000, 2);
    assert.deepEqual(resume(8000), paused);
    assert.equal(resume(8500).time, paused.time + 1);
    const seek = replay.playback(.25, 8600, rate);
    assert.deepEqual(seek(9600).drones, replay.stateAt(.25 + rate));
    assert.deepEqual(seek(90000), {time: 30, drones: replay.stateAt(30)});
  }
});
