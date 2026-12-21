import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer as createHttpServer } from 'node:http';
import { connect, createServer as createTcpServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { chromium } from 'playwright-core';
import { runtimeChrome } from './runtime-provider-prerequisites.mjs';

const run = promisify(execFile);
const cli = fileURLToPath(new URL('../scripts/reclaimer.mjs', import.meta.url));

test('URL inspection discovers and captures a Chrome tab over one debugger connection', async t => {
  const executablePath = await runtimeChrome(t);
  if (!executablePath) return;
  const profile = await mkdtemp(join(tmpdir(), 'reclaimer-browser-'));
  const http = createHttpServer((req, res) => {
    res.setHeader('Content-Type', 'text/html');
    res.end(req.url === '/board?mode=delivery' ? '<h1>Delivery board fixture</h1>' : '<h1>Other page</h1>');
  });
  let browser;
  let proxy;
  const sockets = new Set();
  try {
    await once(http.listen(0, '127.0.0.1'), 'listening');
    const origin = `http://127.0.0.1:${http.address().port}`;
    const url = `${origin}/board?mode=delivery#kanban`;
    browser = await chromium.launchPersistentContext(profile, { executablePath, headless:true, args:['--remote-debugging-port=0'] });
    await browser.pages()[0].goto(`${origin}/board?mode=other#kanban`);
    const selected = await browser.newPage();
    await selected.goto(url);
    const [port, debuggerPath] = (await readFile(join(profile, 'DevToolsActivePort'), 'utf8')).trim().split(/\r?\n/);
    let connections = 0;
    let budget = 1;
    proxy = createTcpServer(inbound => {
      connections++;
      if (connections > budget) { inbound.destroy(); return; }
      const outbound = connect(Number(port), '127.0.0.1');
      for (const [socket, peer] of [[inbound, outbound], [outbound, inbound]]) {
        sockets.add(socket);
        socket.on('error', () => peer.destroy());
        socket.once('close', () => { sockets.delete(socket); peer.destroy(); });
      }
      inbound.pipe(outbound).pipe(inbound);
    });
    await once(proxy.listen(0, '127.0.0.1'), 'listening');
    const endpoint = `ws://127.0.0.1:${proxy.address().port}${debuggerPath}`;
    const argv = [cli, 'inspect-web-page', endpoint, url, '--include-accessibility-text', '--format', 'json'];
    const capture = JSON.parse((await run(process.execPath, argv, { maxBuffer:8*1024*1024, timeout:20000 })).stdout);
    assert.equal(connections, 1);
    assert.equal(capture.operation, 'inspect_web_page');
    assert.equal(capture.normalized_result.target.target_id, capture.parameters.target_id);
    assert.ok(capture.normalized_result.accessibility.nodes.some(node => node.role === 'heading' && node.name === 'Delivery board fixture'));
    assert.ok(!capture.normalized_result.accessibility.nodes.some(node => node.name === 'Other page'));
    assert.ok(!JSON.stringify(capture).includes(debuggerPath));
    assert.equal(selected.isClosed(), false);

    await (await browser.newPage()).goto(url);
    budget++;
    await assert.rejects(run(process.execPath, argv, { timeout:20000 }), cause => {
      assert.equal(JSON.parse(cause.stdout).error.details.reason, 'target_ambiguous');
      return true;
    });
    assert.equal(connections, 2);
  } finally {
    for (const socket of sockets) socket.destroy();
    if (proxy) await new Promise(resolve => proxy.close(resolve));
    await browser?.close();
    await new Promise(resolve => http.close(resolve));
    await rm(profile, { recursive:true, force:true });
  }
});
