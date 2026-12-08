// The hosted static pages answer the operator view's requests from recorded files.
// These run the shim that scripts/build_site_pages.py puts at the top of each page.
//
// site/ is built, not committed (docs/HOSTED_DEMO.md). With DRONEWATCH_SITE_DIR set, as the Pages
// workflow sets it on the folder it has just built, everything is read from that folder and nothing
// is skipped. Without it the two pages are built here into a temporary folder, and the tests that
// need a recorded replay or path cloud are skipped.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.join(__dirname, '..');
const BUILT = process.env.DRONEWATCH_SITE_DIR ? path.resolve(ROOT, process.env.DRONEWATCH_SITE_DIR) : null;
const NEEDS_BUILT_SITE = BUILT ? false : 'needs a built site: build it and set DRONEWATCH_SITE_DIR=site (docs/HOSTED_DEMO.md)';

function buildPages() {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'dronewatch-site-'));
  process.on('exit', () => fs.rmSync(out, { recursive: true, force: true }));
  // The pages script needs only the standard library, so any Python 3.9 or later will do (set PYTHON to
  // name another one). No Python is a failure, not a skip.
  execFileSync(process.env.PYTHON || 'python3', [path.join(ROOT, 'scripts', 'build_site_pages.py'), '--out', out], { stdio: 'pipe' });
  return out;
}

const SITE = BUILT || buildPages();

// Load a page's shim with a stand-in for the browser's fetch that records what was asked for.
function load(page, respond) {
  const html = fs.readFileSync(path.join(SITE, page), 'utf8');
  const source = html.match(/<head>\s*<script>([\s\S]*?)<\/script>/)[1];
  const asked = [];
  const window = {
    fetch: async (url) => {
      asked.push(String(url));
      return respond ? respond(String(url), asked.length) : new Response(JSON.stringify({ file: String(url) }), { status: 200 });
    },
  };
  vm.runInNewContext(source, { window, location: { origin: 'https://example.test' }, URL, Response, Promise, JSON, Math, parseFloat, String, Error });
  return { fetch: window.fetch, asked };
}

for (const [page, base] of [['index.html', ''], ['preview/index.html', '../']]) {
  test(`${page}: a replay request asks for the file named after its scenario, seed, count and mode`, async () => {
    const { fetch, asked } = load(page);
    await fetch('/api/preview/tracks?name=operator_demo_signal_loss&seed=42&count=10&mode=radar_off_30s_viso');
    await fetch('/api/preview/tracks');
    assert.deepEqual(asked, [
      `${base}api/tracks__operator_demo_signal_loss__42__10__radar_off_30s_viso.json`,
      // What the page gets when it names nothing: the choices it starts with.
      `${base}api/tracks__operator_demo__42__6__normal.json`,
    ]);
  });

  test(`${page}: a replay request is answered by its recorded file`, { skip: NEEDS_BUILT_SITE }, async () => {
    const { fetch, asked } = load(page);
    await fetch('/api/preview/tracks?name=operator_demo_signal_loss&seed=42&count=10&mode=radar_off_30s_viso');
    assert.deepEqual(asked, [`${base}api/tracks__operator_demo_signal_loss__42__10__radar_off_30s_viso.json`]);
    assert.ok(fs.existsSync(path.join(SITE, 'api', 'tracks__operator_demo_signal_loss__42__10__radar_off_30s_viso.json')));
  });

  test(`${page}: a path-cloud request asks for the cloud of the two seconds it falls in`, async () => {
    // The same names tests/test_site_pages.py expects the recorder to write.
    for (const [t, bucket] of [[40, 20], [41.9, 20], [42, 21], [39.8, 19]]) {
      const { fetch, asked } = load(page);
      await fetch(`/api/preview/paths?name=operator_demo&seed=42&count=6&mode=radar_off&track=DW-001&t=${t}&paths=140&horizon_s=20`);
      assert.deepEqual(asked, [`${base}api/paths/operator_demo__42__6__radar_off__DW-001__${bucket}.json`]);
    }
  });

  test(`${page}: a path-cloud request is answered by the cloud recorded for that two seconds`, { skip: NEEDS_BUILT_SITE }, async () => {
    // Build the request from a cloud that exists, at both ends of its two-second window.
    const file = fs.readdirSync(path.join(SITE, 'api', 'paths')).sort()[0];
    const [name, seed, count, mode, track, bucket] = file.replace(/\.json$/, '').split('__');
    for (const t of [Number(bucket) * 2, Number(bucket) * 2 + 1.9]) {
      const { fetch, asked } = load(page);
      await fetch(`/api/preview/paths?name=${name}&seed=${seed}&count=${count}&mode=${mode}&track=${track}&t=${t}&paths=140&horizon_s=20`);
      assert.deepEqual(asked, [`${base}api/paths/${file}`]);
    }
  });

  test(`${page}: the status files are fetched once however often the page polls`, async () => {
    const { fetch, asked } = load(page);
    for (let i = 0; i < 20; i += 1) {
      const camera = await (await fetch('/api/camera/status', { cache: 'no-store' })).json();
      const viso = await (await fetch('/api/preview/viso/status')).json();
      assert.equal(camera.file, `${base}api/camera_status.json`);
      assert.equal(viso.file, `${base}api/viso_status.json`);
    }
    assert.deepEqual(asked.sort(), [`${base}api/camera_status.json`, `${base}api/viso_status.json`]);
  });
}

test('a status file that failed to load is asked for again on the next poll', async () => {
  const { fetch, asked } = load('index.html', (url, n) => (n === 1
    ? new Response('missing', { status: 404 })
    : new Response(JSON.stringify({ state: 'NOT CONFIGURED' }), { status: 200 })));
  await assert.rejects(fetch('/api/preview/viso/status'));
  assert.deepEqual(await (await fetch('/api/preview/viso/status')).json(), { state: 'NOT CONFIGURED' });
  assert.equal(asked.length, 2);
});

test('camera results come back empty without any request', async () => {
  const { fetch, asked } = load('index.html');
  const reply = await fetch('/api/preview/viso/evidence?name=operator_demo&seed=42&count=6&mode=normal&t=43');
  assert.equal(reply.ok, true);
  assert.deepEqual(await reply.json(), { results: [], uncorrelated_results: [], pending_count: 0, static_demo: true });
  assert.deepEqual(asked, []);
});

test('anything else is passed through unchanged', async () => {
  const { fetch, asked } = load('preview/index.html');
  await fetch('../assets/drone-types.png');
  assert.deepEqual(asked, ['../assets/drone-types.png']);
});
