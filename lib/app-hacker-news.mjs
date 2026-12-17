import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, realpath, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { readCloudJson } from './app-cloud.mjs';

const endpoint = 'https://hacker-news.firebaseio.com/v0/';
const top = 'topstories.json';
const dataFile = 'hacker-news-live.json';
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');

export const hackerNewsPreload = String.raw`
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { createRequire } = require('node:module');

const hf = createRequire('/usr/local/lib/node_modules/hacker-feeds-cli/package.json');
const axios = hf('axios');
const { responses } = JSON.parse(fs.readFileSync('/project/hacker-news-live.json', 'utf8'));
const requested = new Set();

axios.defaults.adapter = async config => {
  const url = config.url;
  assert.equal(config.method, 'get');
  assert.ok(Object.hasOwn(responses, url), 'Hacker News request is outside the fetched data');
  assert.ok(!requested.has(url), 'Hacker News request was repeated');
  requested.add(url);
  return { data: responses[url], status: 200, statusText: 'OK', headers: {}, config };
};
process.on('exit', () => {
  if (requested.size !== Object.keys(responses).length) process.exitCode = 1;
});
`;

export async function runLiveHackerNews({ image, output, limit = 5, signal, runApp, fetcher = fetch }) {
  assert.ok(Number.isSafeInteger(limit) && limit >= 1 && limit <= 10, 'Select 1 to 10 Hacker News stories');
  const absolute = path.resolve(output);
  const directory = path.join(await realpath(path.dirname(absolute)), path.basename(absolute));
  await mkdir(directory, { mode: 0o700 });
  const deadline = AbortSignal.timeout(20000);
  const requestSignal = signal ? AbortSignal.any([signal, deadline]) : deadline;

  async function fetchResponse(relative) {
    const url = endpoint + relative;
    const response = await fetcher(url, {
      headers: { accept: 'application/json' }, redirect: 'error', signal: requestSignal,
    });
    const { bytes, parsed } = await readCloudJson(response, { provider: 'Hacker News', limit: 128 * 1024 });
    return { data: parsed, evidence: { endpoint: url, status_code: response.status, sha256: sha256(bytes) } };
  }

  const topResponse = await fetchResponse(top);
  assert.ok(Array.isArray(topResponse.data) && topResponse.data.length >= limit, 'Hacker News returned too few story IDs');
  const ids = topResponse.data.slice(0, limit);
  assert.ok(new Set(ids).size === limit && ids.every(id => Number.isSafeInteger(id) && id > 0),
    'Hacker News returned invalid story IDs');
  const items = await Promise.all(ids.map(id => fetchResponse('item/' + id + '.json')));
  const stories = items.map(({ data }, index) => {
    assert.ok(data?.id === ids[index] && typeof data.title === 'string' && data.title.trim() &&
      Buffer.byteLength(data.title) <= 2048, 'Hacker News returned an invalid story');
    return { id: data.id, title: data.title, ...(typeof data.url === 'string' ? { url: data.url } : {}) };
  });
  const requests = [topResponse, ...items];
  const responses = Object.fromEntries(requests.map(({ evidence, data }) => [evidence.endpoint, data]));
  const snapshot = path.join(directory, dataFile);
  const bytes = Buffer.from(JSON.stringify({ responses }) + '\n');
  await writeFile(snapshot, bytes, { flag: 'wx', mode: 0o600 });

  const harness = await runApp('hacker-feeds-cli', {
    image, output: path.join(directory, 'harness'), inputs: [snapshot],
    args: ['news', '--top', String(limit)], hackerNewsSnapshot: true, signal,
  });
  assert.ok(stories.every(story => harness.receipt.execution.stdout.includes(story.title)),
    'The Hacker Feeds output did not contain every selected live story');
  const receipt = {
    provider: 'hacker-news', image, live_requests: requests.map(result => result.evidence),
    snapshot_sha256: sha256(bytes), stories, harness,
  };
  await writeFile(path.join(directory, 'live-receipt.json'), JSON.stringify(receipt, null, 2) + '\n',
    { flag: 'wx', mode: 0o600 });
  return receipt;
}
