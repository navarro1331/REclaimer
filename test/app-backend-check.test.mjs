import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { promisify } from 'node:util';
import { runBackendCheck } from '../lib/app-backend-check.mjs';

const exec = promisify(execFile);
const vault = 'ytrfte14kw1uex5txaore1emkz';
const item = 'lpmcvyhexqaxetchnuuyg7y4xy';
const title = 'Reclaimer empty test note';
const project = 'OwnedEditorFixture';
const token = 'synthetic-connect-token-for-tests';

async function workspace(t) {
  const root = await mkdtemp(path.join(tmpdir(), 'reclaimer-backend-test-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  return root;
}

test('the 1Password check uses the selected item and keeps authentication out of the worker', async t => {
  const output = path.join(await workspace(t), 'check');
  const endpoint = 'https://connect.invalid';
  const options = {
    image: 'sha256:' + 'a'.repeat(64), output, endpoint, vault, item, expectedTitle: title,
    tokenEnv: 'OWNED_TEST_TOKEN', env: { OWNED_TEST_TOKEN: token },
    fetcher: async (url, init) => {
      assert.equal(url.href, endpoint + '/v1/vaults/' + vault + '/items/' + item);
      assert.equal(init.redirect, 'error');
      assert.equal(init.headers.authorization, 'Bearer ' + token);
      return Response.json({ id: item, title, category: 'SECURE_NOTE', vault: { id: vault }, fields: [], tags: ['private'] });
    },
    runApp: async (name, input) => {
      assert.equal(name, '1password-cli');
      assert.equal(input.backendSnapshot, true);
      assert.ok(!JSON.stringify(input).includes(token));
      const snapshot = JSON.parse(await readFile(input.inputs[0], 'utf8'));
      assert.deepEqual(snapshot.note, { id: item, title, category: 'SECURE_NOTE', vault: { id: vault }, fields: [] });
      return { receipt: { execution: { stdout: JSON.stringify(snapshot.note) } } };
    },
  };
  const result = await runBackendCheck('1password-cli', options);
  assert.equal(result.requests.length, 1);
  assert.ok(!(await readFile(path.join(output, 'backend-receipt.json'), 'utf8')).includes(token));

  const rejected = path.join(path.dirname(output), 'wrong-item');
  await assert.rejects(runBackendCheck('1password-cli', {
    ...options, output: rejected,
    fetcher: async () => Response.json({
      id: item, title, category: 'SECURE_NOTE', vault: { id: vault }, fields: [{ value: 'unexpected value' }],
    }),
    runApp: () => assert.fail('An occupied item must not be handed to the worker'),
  }), /empty fields/);
});

test('the editor check stops when UEAtelier identifies a different project', async t => {
  const methods = [];
  await assert.rejects(runBackendCheck('ueatelier', {
    output: path.join(await workspace(t), 'editor'),
    endpoint: 'http://127.0.0.1:8765/mcp', project,
    fetcher: async (url, init) => {
      assert.equal(url.href, 'http://127.0.0.1:8765/mcp');
      const request = JSON.parse(init.body);
      methods.push(request.method);
      const result = request.id === 1 ? { tools: [{ name: 'unreal.editor_status' }] }
        : { structuredContent: { projectName: 'DifferentProject', editorVersion: '5.7' } };
      return Response.json({ jsonrpc: '2.0', id: request.id, result });
    },
    runApp: () => assert.fail('The CLI must not confirm the wrong editor'),
  }), /different or unavailable test project/);
  assert.deepEqual(methods, ['tools/list', 'tools/call']);
});

const artifacts = [
  ['1password-cli', 'RECLAIMER_TEST_1PASSWORD_IMAGE'],
  ['ueatelier', 'RECLAIMER_TEST_UEATELIER_IMAGE'],
  ['smithue-cli', 'RECLAIMER_TEST_SMITHUE_IMAGE'],
];
for (const [name, variable] of artifacts) {
  test(name + ' backend command uses its native pinned CLI through an owned test server', {
    skip: !process.env[variable],
  }, async t => {
    const root = await workspace(t);
    const observed = [];
    const server = createServer(async (req, res) => {
      observed.push([req.method, req.url]);
      let response;
      if (name === '1password-cli' && req.url === '/v1/vaults/' + vault + '/items/' + item &&
          req.headers.authorization === 'Bearer ' + token) {
        response = { id: item, title, vault: { id: vault }, category: 'SECURE_NOTE', fields: [] };
      } else if (name === 'ueatelier' && req.url === '/mcp' && req.method === 'POST') {
        const chunks = [];
        for await (const chunk of req) chunks.push(chunk);
        const rpc = JSON.parse(Buffer.concat(chunks));
        const result = rpc.method === 'tools/list' ? { tools: [{ name: 'unreal.editor_status' }] }
          : rpc.method === 'tools/call' && rpc.params.name === 'unreal.editor_status'
            ? { structuredContent: { projectName: project, editorVersion: '5.7.2', isPlayInEditor: false } } : null;
        if (result) response = { jsonrpc: '2.0', id: rpc.id, result };
      } else if (name === 'smithue-cli' && req.method === 'GET' && req.url === '/ready') {
        response = { ready: true, version: '0.8.0', pie_active: false };
      }
      if (!response) return res.writeHead(404).end();
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(response));
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    t.after(() => new Promise(resolve => server.close(resolve)));
    const port = server.address().port;
    const endpoint = 'http://127.0.0.1:' + port;
    const output = path.join(root, 'result');
    const args = ['scripts/reclaimer.mjs', 'app', 'backend-check', name, '--image', process.env[variable],
      '--output', output, '--format', 'json'];
    if (name === '1password-cli') args.push('--endpoint', endpoint, '--vault', vault, '--item', item,
      '--token-env', 'RECLAIMER_TEST_CONNECT_TOKEN', '--expected-title', title);
    if (name === 'ueatelier') args.push('--endpoint', endpoint + '/mcp', '--project', project);
    if (name === 'smithue-cli') {
      const file = path.join(root, 'owned.port');
      await writeFile(file, JSON.stringify({ port, pid: process.pid, project_name: project }));
      args.push('--portfile', file, '--project', project);
    }
    const { stdout } = await exec(process.execPath, args, {
      env: { ...process.env, RECLAIMER_TEST_CONNECT_TOKEN: token }, timeout: 60000,
    });
    const result = JSON.parse(stdout);
    assert.equal(result.provider, name);
    assert.equal(result.harness.receipt.cleanup.completed, true);
    assert.equal(observed.length, name === 'ueatelier' ? 2 : 1);
    assert.ok(!stdout.includes(token));
    assert.ok(!(await readFile(path.join(output, 'backend-receipt.json'), 'utf8')).includes(token));
  });
}
