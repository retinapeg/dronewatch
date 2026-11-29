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
  for (const target of [317, 1500, 4373, 8000]) {
    for (let ms = 0; ms < target; ms += 17) {
      assert.equal(sample(125 + ms).time, ms / 1000);
    }
    const frame = sample(125 + target);
    assert.equal(frame.time, target / 1000);
    assert.deepEqual(frame.drones, replay.stateAt(target / 1000));
  }
});

test('clip 03 has two moving drones and repeatable finite poses at both ends', () => {
  assert.equal(replay.duration, 8);
  const start = replay.stateAt(0), end = replay.stateAt(replay.duration);
  assert.equal(start.length, 2);
  assert.equal(end.length, 2);
  for (const time of [0, 3.25, replay.duration]) {
    const poses = replay.stateAt(time);
    replay.stateAt(1);
    assert.deepEqual(replay.stateAt(time), poses);
    for (const {x,y,z} of poses) assert.ok([x,y,z].every(Number.isFinite));
  }
  assert.equal(start[0].x, -13.4);
  assert.equal(start[1].x, 14.5);
  assert.ok(end[0].x > start[0].x);
  assert.ok(end[1].x < start[1].x);
});
