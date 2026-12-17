import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, realpath, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { test } from 'node:test';
import { PNG } from 'pngjs';
import { requestOllamaCloud } from '../lib/app-cloud.mjs';
import { runLiveHackerNews } from '../lib/app-hacker-news.mjs';
import { previewApp, runApp } from '../lib/app-harness.mjs';
import { liveHead, previewTrajectory, watchPreview } from '../lib/app-live-preview.mjs';

const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const pixel = new PNG({ width: 1, height: 1 });
pixel.data.set([72, 92, 225, 255]);
const png = PNG.sync.write(pixel);
const image = process.env.RECLAIMER_TEST_LIVE_PREVIEW_IMAGE;
const chrome = process.env.RECLAIMER_TEST_LIVE_PREVIEW_CHROME;

async function setup(t) {
  const root = await mkdtemp(path.join(await realpath(tmpdir()), 'reclaimer-live-app-test-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const scope = path.join(root, 'watch');
  const session = path.join(scope, 'session');
  await mkdir(session, { recursive: true });
  const published = [];
  async function publish(id, title) {
    const bundle = path.join(scope, id);
    await mkdir(path.join(bundle, 'artifacts'), { recursive: true });
    await writeFile(path.join(bundle, 'artifacts', 'hero.png'), png);
    const manifest = { protocol_version: 'preview-bundle/v1', bundle_id: id, bundle_kind: 'capture',
      software: 'owned-app-fixture', recipe: 'quick', status: 'ok', created_at: '2026-12-17T00:00:00Z',
      generator: { entry_point: 'owned-app-fixture', command: 'fixture' },
      source: { project_path: 'owned-fixture', project_fingerprint: 'sha256:fixture' },
      summary_path: 'summary.json', artifacts: [{ artifact_id: 'hero', kind: 'image', role: 'hero',
        label: 'Owned fixture image', media_type: 'image/png', path: 'artifacts/hero.png', width: 1, height: 1, bytes: png.length }] };
    await writeFile(path.join(bundle, 'manifest.json'), JSON.stringify(manifest));
    await writeFile(path.join(bundle, 'summary.json'), JSON.stringify({ headline: title, facts: {}, warnings: [] }));
    published.push({ step_id: 'step-' + published.length, bundle_id: id });
    await writeFile(path.join(session, 'trajectory.json'), JSON.stringify({
      protocol_version: 'preview-trajectory/v1', steps: published,
    }));
    await writeFile(path.join(session, 'next.json'), JSON.stringify({
      protocol_version: 'preview-live/v1', status: 'active', current_bundle_id: id,
      current_bundle_dir: bundle, current_step_id: published.at(-1).step_id,
    }));
    await rename(path.join(session, 'next.json'), path.join(session, 'session.json'));
    return bundle;
  }
  return { root, scope, session, publish };
}

async function waitForView(url, id) {
  const deadline = Date.now() + 35000;
  for (;;) {
    const status = await fetch(new URL('state', url)).then(response => response.json());
    if (status.bundle_id === id) return status.view;
    assert.ok(Date.now() < deadline, 'The expected preview head was not published');
    await delay(250);
  }
}

test('live Hacker News fetches only selected public items and verifies the offline harness rendering', async t => {
  const root = await mkdtemp(path.join(await realpath(tmpdir()), 'reclaimer-hacker-news-test-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const origin = 'https://hacker-news.firebaseio.com/v0/';
  const fixture = {
    'topstories.json': [123, 456],
    'item/123.json': { id: 123, title: 'Owned fixture story' },
  };
  const requested = [];
  const fetcher = async (url, { redirect, signal }) => {
    assert.equal(redirect, 'error');
    assert.ok(signal instanceof AbortSignal);
    const item = url.slice(origin.length);
    assert.equal(url, origin + item);
    assert.ok(Object.hasOwn(fixture, item));
    requested.push(item);
    return Response.json(fixture[item]);
  };
  const image = 'sha256:' + 'a'.repeat(64);
  const output = path.join(root, 'live');
  const result = await runLiveHackerNews({
    image, output, limit: 1, fetcher,
    runApp: async (name, args) => {
      assert.equal(name, 'hacker-feeds-cli');
      assert.equal(args.image, image);
      assert.deepEqual(args.args, ['news', '--top', '1']);
      assert.equal(args.hackerNewsSnapshot, true);
      const snapshot = JSON.parse(await readFile(args.inputs[0], 'utf8'));
      assert.deepEqual(Object.keys(snapshot.responses), [origin + 'topstories.json', origin + 'item/123.json']);
      return { receipt: { execution: { stdout: 'TITLE: Owned fixture story' } } };
    },
  });
  assert.equal(result.live_requests.length, 2);
  assert.deepEqual(result.stories, [fixture['item/123.json']]);
  assert.deepEqual(requested, ['topstories.json', 'item/123.json']);

  fixture['topstories.json'] = ['../../value'];
  await assert.rejects(runLiveHackerNews({
    image, output: path.join(root, 'bad'), limit: 1, fetcher,
    runApp: () => assert.fail('An invalid source ID must not launch a worker'),
  }), /invalid story IDs/);
  assert.deepEqual(requested, ['topstories.json', 'item/123.json', 'topstories.json']);
});

test('the Py4CSR image summarizes staged CSV data through the real library', {
  skip: !process.env.RECLAIMER_TEST_PY4CSR_IMAGE,
}, async t => {
  const root = await mkdtemp(path.join(await realpath(tmpdir()), 'reclaimer-py4csr-test-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const fixture = path.join(root, 'fixture.csv');
  const source = 'cohort,value\nA,1\nA,3\nB,8\nB,10\n';
  await writeFile(fixture, source);
  const output = path.join(root, 'summary');
  const result = await runApp('py4csr', {
    image: process.env.RECLAIMER_TEST_PY4CSR_IMAGE, output, inputs: [fixture],
    args: ['summary', '--input', '/project/fixture.csv', '--value', 'value', '--group', 'cohort',
      '--output', '/artifacts/stats.json'],
  });
  const report = JSON.parse(await readFile(path.join(output, 'stats.json'), 'utf8'));
  assert.equal(report.rows, 4);
  const means = report.statistics.filter(row => row.statistic === 'Mean').map(row => [row.treatment, row.value]);
  assert.deepEqual(means, [['A', 2], ['B', 9], ['Total', 5.5]]);
  assert.equal(await readFile(fixture, 'utf8'), source);
  assert.equal(result.receipt.cleanup.completed, true);
});

test('the Obsidian CLI reads staged Markdown and creates an artifact in its own vault', {
  skip: !process.env.RECLAIMER_TEST_OBSIDIAN_IMAGE,
}, async t => {
  const root = await mkdtemp(path.join(await realpath(tmpdir()), 'reclaimer-obsidian-test-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const image = process.env.RECLAIMER_TEST_OBSIDIAN_IMAGE;
  const fixture = path.join(root, 'Probe.md');
  const text = '# Owned note\n\nReclaimer fixture content\n';
  await writeFile(fixture, text);
  const read = await runApp('obsidian-cli', {
    image, output: path.join(root, 'read'), inputs: [fixture], args: ['read', 'file=Probe'],
  });
  assert.equal(read.receipt.execution.stdout.trimEnd(), text.trimEnd());
  assert.equal(await readFile(fixture, 'utf8'), text);
  assert.equal(read.receipt.cleanup.completed, true);

  const create = await runApp('obsidian-cli', {
    image, output: path.join(root, 'create'),
    args: ['create', 'name=Created', 'content=Owned artifact', 'silent'],
  });
  assert.equal((await readFile(path.join(create.output, 'vault', 'Created.md'), 'utf8')).trim(), 'Owned artifact');
  assert.equal(create.receipt.cleanup.completed, true);
});

test('cloud fetch scopes live calls to the selected operation and excludes credential metadata', async () => {
  const calls = [];
  const fetcher = async (url, options) => {
    calls.push({ url, options });
    return new Response(JSON.stringify(calls.length === 1 ? { models: [{ name: 'owned-fixture' }] }
      : { response: 'owned response' }), { headers: { 'content-type': 'application/json' } });
  };
  const models = await requestOllamaCloud('models', { fetcher, token: 'owned-test-token' });
  assert.equal(calls[0].url, 'https://ollama.com/api/tags');
  assert.equal(calls[0].options.redirect, 'error');
  assert.equal(calls[0].options.headers.authorization, undefined);
  assert.equal(models.result.models[0].name, 'owned-fixture');
  await assert.rejects(requestOllamaCloud('generate', { fetcher, model: 'owned-fixture', prompt: 'sample' }), /bearer token/);
  assert.equal(calls.length, 1);
  const generated = await requestOllamaCloud('generate', {
    fetcher, token: 'owned-test-token', model: 'owned-fixture', prompt: 'sample',
  });
  assert.equal(calls[1].url, 'https://ollama.com/api/generate');
  assert.deepEqual(JSON.parse(calls[1].options.body), {
    model: 'owned-fixture', prompt: 'sample', stream: false, options: { num_predict: 256 },
  });
  assert.equal(calls[1].options.headers.authorization, 'Bearer owned-test-token');
  assert.ok(!JSON.stringify(generated).includes('owned-test-token'));
  await assert.rejects(requestOllamaCloud('models', { fetcher: async () =>
    new Response('over limit '.repeat(500000), { headers: { 'content-type': 'application/json' } }) }), /byte limit/);
});

test('live head resolves an in-scope current link and rejects an escaped head', async t => {
  const f = await setup(t);
  const linkedBundle = await f.publish('linked', 'Owned linked head');
  await symlink(linkedBundle, path.join(f.session, 'current'), process.platform === 'win32' ? 'junction' : 'dir');
  const result = await liveHead({ root: f.scope, session: f.session });
  assert.equal(result.id, 'linked');
  const trajectory = await previewTrajectory(f);
  assert.equal(trajectory.trajectory.steps[0].bundle_id, 'linked');
  await rm(path.join(f.session, 'current'));
  await symlink(f.root, path.join(f.session, 'current'), process.platform === 'win32' ? 'junction' : 'dir');
  await assert.rejects(liveHead({ root: f.scope, session: f.session }), /escaped the selected preview root/);
});

test('loopback live preview serves two verified heads and relative assets', { timeout: 90000 }, async t => {
  const f = await setup(t);
  await f.publish('first', 'First verified preview');
  const controller = new AbortController();
  const output = path.join(f.root, 'output');
  let listening;
  const ready = new Promise(resolve => { listening = resolve; });
  const render = image ? previewApp : async (_, { bundle, output: target }) => {
    await mkdir(target);
    const summary = JSON.parse(await readFile(path.join(bundle, 'summary.json'), 'utf8'));
    const html = Buffer.from('<html><p>' + summary.headline + '</p><img src="hero.png"></html>');
    await writeFile(path.join(target, 'preview.html'), html);
    await writeFile(path.join(target, 'hero.png'), png);
    return { artifacts: [{ path: 'preview.html', bytes: html.length, sha256: hash(html) },
      { path: 'hero.png', bytes: png.length, sha256: hash(png) }],
    input_artifacts: [{ path: 'bundle/manifest.json', sha256: hash(await readFile(path.join(bundle, 'manifest.json'))) }] };
  };
  const watching = watchPreview({ ...f, image, output, render, listening, signal: controller.signal,
    durationMs: 70000, pollMs: 400 });
  let completed = false;
  try {
    const url = await Promise.race([ready, watching.then(() => { throw new Error('Preview ended before listening'); })]);
    assert.equal(new URL(url).hostname, '127.0.0.1');
    const first = await waitForView(url, 'first');
    assert.match(await fetch(new URL(first, url)).then(r => r.text()), /First verified preview/);
    const asset = new URL(image ? 'bundle/artifacts/hero.png' : 'hero.png', new URL(first, url));
    const partial = await fetch(asset, { headers: { Range: 'bytes=0-7' } });
    assert.equal(partial.status, 206);
    assert.deepEqual(Buffer.from(await partial.arrayBuffer()), png.subarray(0, 8));
    assert.equal((await fetch(new URL('/etc/passwd', url))).status, 404);
    assert.equal((await fetch(url, { headers: { 'Sec-Fetch-Site': 'cross-site' } })).status, 403);
    let browser;
    let page;
    if (chrome) {
      const { chromium } = await import('playwright-core');
      browser = await chromium.launch({ executablePath: chrome, headless: true });
      t.after(() => browser.close());
      page = await browser.newPage();
      await page.goto(url);
      const frame = page.frameLocator('iframe');
      await frame.getByText('First verified preview').first().waitFor();
      const pixelWidth = await frame.locator('img').first().evaluate(async image => {
        await image.decode();
        return image.naturalWidth;
      });
      assert.equal(pixelWidth, 1);
    }
    await f.publish('second', 'Second verified preview');
    const second = await waitForView(url, 'second');
    assert.notEqual(first, second);
    assert.match(await fetch(new URL(second, url)).then(r => r.text()), /Second verified preview/);
    if (page) await page.frameLocator('iframe').getByText('Second verified preview').first().waitFor();
    assert.match(await fetch(new URL(first, url)).then(r => r.text()), /First verified preview/);
    completed = true;
  } finally {
    controller.abort();
    const report = await watching;
    if (completed) {
      assert.equal(report.status, 'observed');
      assert.deepEqual(report.publications.map(row => row.bundle_id), ['first', 'second']);
      assert.equal(report.reason, 'cancelled');
      await assert.rejects(fetch(report.url));
    } else if (report.last_error) t.diagnostic(report.last_error);
  }
});
