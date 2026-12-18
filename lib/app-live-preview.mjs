import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { lstat, mkdir, realpath, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { Context } from './core.mjs';

const reader = new Context();
const maxJsonBytes = 2 * 1024 * 1024;
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const encode = data => JSON.stringify(data, null, 2) + '\n';
const contentTypes = new Map([
  ['.html', 'text/html; charset=utf-8'], ['.css', 'text/css; charset=utf-8'],
  ['.json', 'application/json'], ['.png', 'image/png'], ['.jpeg', 'image/jpeg'],
  ['.jpg', 'image/jpeg'], ['.svg', 'image/svg+xml'], ['.webp', 'image/webp'],
  ['.gif', 'image/gif'], ['.mp4', 'video/mp4'], ['.webm', 'video/webm'],
  ['.mp3', 'audio/mpeg'], ['.wav', 'audio/wav'], ['.ogg', 'audio/ogg'],
  ['.txt', 'text/plain; charset=utf-8'],
]);

function inside(root, candidate) {
  const relative = path.relative(root, candidate);
  return relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative);
}

async function containedPath(root, candidate, message) {
  const resolved = await realpath(candidate);
  assert.ok(inside(root, resolved), message);
  return resolved;
}

async function sessionPaths(directory, scope) {
  const session = await realpath(directory);
  const root = await realpath(scope ?? session);
  assert.ok(inside(root, session), 'The selected session is outside the preview root');
  return { root, session };
}

async function loadSession({ root, session }) {
  const metadata = await containedPath(root, path.join(session, 'session.json'), 'Live session metadata escaped the preview root');
  const bytes = await reader.read(metadata, { maxBytes: maxJsonBytes });
  const state = JSON.parse(bytes);
  assert.equal(state?.protocol_version, 'preview-live/v1', 'Unsupported live preview protocol');
  assert.ok(typeof state.current_bundle_id === 'string' && state.current_bundle_id.length <= 256,
    'Live preview is missing a valid bundle ID');
  return { state, sha256: sha(bytes) };
}

export async function liveHead({ root, session }) {
  const { state, sha256 } = await loadSession({ root, session });
  const pointer = state.current_link ?? 'current';
  assert.match(pointer, /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}$/, 'Use a session-relative head link');
  let target = path.join(session, pointer);
  try {
    await lstat(target);
  } catch (error) {
    if (error.code !== 'ENOENT' || typeof state.current_bundle_dir !== 'string') throw error;
    target = path.resolve(session, state.current_bundle_dir);
  }
  const bundle = await containedPath(root, target, 'Live bundle escaped the selected preview root');
  const manifest = await containedPath(bundle, path.join(bundle, 'manifest.json'), 'Live bundle manifest escaped its bundle');
  const manifestBytes = await reader.read(manifest, { maxBytes: maxJsonBytes });
  const declaration = JSON.parse(manifestBytes);
  assert.equal(declaration?.protocol_version, 'preview-bundle/v1');
  assert.equal(declaration.bundle_id, state.current_bundle_id, 'Session head and manifest disagree');
  return { bundle, id: state.current_bundle_id, manifest_sha256: sha(manifestBytes), session_sha256: sha256,
    step: typeof state.current_step_id === 'string' ? state.current_step_id.slice(0, 128) : null,
    status: state.status === 'stopped' ? 'stopped' : 'active' };
}

export async function previewTrajectory({ session, scope }) {
  const location = await sessionPaths(session, scope);
  const { state } = await loadSession(location);
  const pointer = state.trajectory_path ?? 'trajectory.json';
  assert.ok(typeof pointer === 'string' && !path.isAbsolute(pointer), 'Select a session-relative trajectory');
  const file = await containedPath(location.root, path.resolve(location.session, pointer),
    'Live trajectory escaped the selected preview root');
  const bytes = await reader.read(file, { maxBytes: maxJsonBytes });
  const trajectory = JSON.parse(bytes);
  assert.equal(trajectory?.protocol_version, 'preview-trajectory/v1');
  assert.ok(Array.isArray(trajectory.steps) && trajectory.steps.length <= 2048, 'Live trajectory exceeded its step limit');
  return { trajectory, sha256: sha(bytes) };
}

const viewer = '<!doctype html><html lang="en"><meta charset="utf-8"><title>Reclaimer live preview</title>' +
  '<style>body{margin:0;background:#102031;color:#eff6ff;font:16px system-ui}header{padding:1rem}' +
  'iframe{display:block;width:100%;height:calc(100vh - 4rem);border:0;background:white}</style>' +
  '<header id="status">Waiting for a preview</header><iframe sandbox="allow-same-origin" title="Current preview"></iframe>' +
  '<script src="/viewer.js" defer></script></html>';
const script = "let shown;const label=document.querySelector('#status'),frame=document.querySelector('iframe');" +
  "async function refresh(){try{const r=await fetch('/state',{cache:'no-store'});const s=await r.json();" +
  "label.textContent=s.notice||(s.bundle_id?'Current bundle '+s.bundle_id:'Waiting for a preview');" +
  "if(s.view&&s.view!==shown){frame.src=s.view;shown=s.view;}}catch{label.textContent='Live preview ended';}" +
  "setTimeout(refresh,1000);}refresh();";
const framePolicy = "default-src 'none'; img-src 'self' data:; media-src 'self'; style-src 'self' 'unsafe-inline'; frame-ancestors 'self'";
const viewerPolicy = "default-src 'none'; connect-src 'self'; frame-src 'self'; script-src 'self'; style-src 'unsafe-inline'; frame-ancestors 'none'";

function send(response, request, type, value) {
  const bytes = Buffer.from(value);
  response.writeHead(200, { 'Content-Type': type, 'Content-Length': bytes.length });
  response.end(request.method === 'HEAD' ? undefined : bytes);
}

function getRange(header, size) {
  if (!header) return null;
  const match = /^bytes=(\d*)-(\d*)$/.exec(header);
  if (!match || !match[1] && !match[2] || size === 0) return false;
  const start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]));
  const end = match[1] && match[2] ? Math.min(size - 1, Number(match[2])) : size - 1;
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start >= size || end < start) return false;
  return { start, end };
}

function previewServer(state, published) {
  return createServer(async (request, response) => {
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    response.setHeader('Referrer-Policy', 'no-referrer');
    response.setHeader('Content-Security-Policy', framePolicy);
    if (request.headers.host !== '127.0.0.1:' + request.socket.localPort ||
      request.headers['sec-fetch-site'] === 'cross-site' || !['GET', 'HEAD'].includes(request.method)) {
      response.writeHead(403).end();
      return;
    }
    try {
      const pathname = decodeURIComponent(request.url.split('?', 1)[0]);
      if (pathname === '/') {
        response.setHeader('Content-Security-Policy', viewerPolicy);
        send(response, request, 'text/html; charset=utf-8', viewer);
        return;
      }
      if (pathname === '/viewer.js') {
        send(response, request, 'text/javascript; charset=utf-8', script);
        return;
      }
      if (pathname === '/state') {
        send(response, request, 'application/json', encode(state));
        return;
      }
      const match = /^\/view\/([1-9]\d*)\/(.+)$/.exec(pathname);
      const publishedView = match && published.get(Number(match[1]));
      const record = publishedView && publishedView.files.get(match[2]);
      if (!record) {
        response.writeHead(404).end();
        return;
      }
      const target = await containedPath(publishedView.directory,
        path.join(publishedView.directory, record.path), 'Preview artifact escaped its output');
      const details = await lstat(target);
      assert.ok(details.isFile() && details.size === record.bytes, 'Verified preview artifact changed');
      const range = getRange(request.headers.range, details.size);
      if (range === false) {
        response.writeHead(416, { 'Content-Range': 'bytes */' + details.size }).end();
        return;
      }
      const headers = {
        'Content-Type': contentTypes.get(path.extname(target).toLowerCase()) ?? 'application/octet-stream',
        'Content-Length': range ? range.end - range.start + 1 : details.size,
        'Accept-Ranges': 'bytes',
      };
      if (range) headers['Content-Range'] = 'bytes ' + range.start + '-' + range.end + '/' + details.size;
      response.writeHead(range ? 206 : 200, headers);
      if (request.method === 'HEAD') response.end();
      else createReadStream(target, range ?? {}).on('error', () => response.destroy()).pipe(response);
    } catch {
      if (response.headersSent) response.destroy();
      else response.writeHead(404).end();
    }
  });
}

function openBrowser(url) {
  const commands = {
    win32: ['rundll32.exe', 'url.dll,FileProtocolHandler', url],
    darwin: ['open', url],
    linux: ['xdg-open', url],
  };
  const command = commands[process.platform];
  if (!command) return;
  const child = spawn(command[0], command.slice(1), { shell: false, windowsHide: true, detached: true, stdio: 'ignore' });
  child.on('error', () => {});
  child.unref();
}

export async function watchPreview({
  session, scope, image, output, render, signal, port = 0, pollMs = 1000,
  durationMs = 300000, open = false, listening = () => {},
}) {
  assert.ok(Number.isSafeInteger(port) && port >= 0 && port <= 65535);
  assert.ok(Number.isSafeInteger(pollMs) && pollMs >= 250 && pollMs <= 10000);
  assert.ok(Number.isSafeInteger(durationMs) && durationMs >= 1000 && durationMs <= 3600000);
  const location = await sessionPaths(session, scope);
  const target = path.resolve(output);
  const directory = path.join(await realpath(path.dirname(target)), path.basename(target));
  assert.ok(!inside(location.root, directory), 'Keep live preview output separate from the watched root');
  await mkdir(directory, { mode: 0o700 });
  const state = { bundle_id: null, view: null };
  const published = new Map();
  const reports = [];
  const server = previewServer(state, published);
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', resolve);
  });
  const url = 'http://127.0.0.1:' + server.address().port + '/';
  const stopAfter = AbortSignal.timeout(durationMs);
  const stop = signal ? AbortSignal.any([signal, stopAfter]) : stopAfter;
  let lastKey;
  let lastError;
  let attempt = 0;
  try {
    listening(url);
    if (open) openBrowser(url);
    while (!stop.aborted && attempt < 32) {
      try {
        const head = await liveHead(location);
        const key = head.bundle + '\0' + head.manifest_sha256;
        if (lastKey !== key) {
          const generation = ++attempt;
          const output = path.join(directory, 'view-' + generation);
          const result = await render('html', { bundle: head.bundle, image, output, signal: stop });
          const sameHead = await liveHead(location);
          const manifest = result.input_artifacts.find(item => item.path === 'bundle/manifest.json');
          assert.equal(manifest?.sha256, head.manifest_sha256, 'Manifest changed during live capture');
          assert.equal(sameHead.bundle, head.bundle, 'Live head advanced during capture');
          assert.equal(sameHead.manifest_sha256, head.manifest_sha256, 'Live manifest changed during capture');
          const files = new Map(result.artifacts.map(row => [row.path, row]));
          assert.ok(files.has('preview.html'), 'Live renderer did not generate a preview page');
          published.set(generation, { directory: await realpath(output), files });
          reports.push({ generation, bundle_id: head.id, manifest_sha256: head.manifest_sha256,
            preview_sha256: files.get('preview.html').sha256, step: head.step });
          await writeFile(path.join(directory, 'publications.jsonl'), JSON.stringify(reports.at(-1)) + '\n', { flag: 'a' });
          state.bundle_id = head.id;
          state.view = '/view/' + generation + '/preview.html';
          lastKey = key;
        }
        delete state.notice;
      } catch (error) {
        if (!stop.aborted) {
          state.notice = 'Preview refresh pending. The last verified preview is retained.';
          lastError = error.message.slice(0, 1024);
        }
      }
      await delay(pollMs, undefined, { signal: stop }).catch(error => {
        if (error.name !== 'AbortError') throw error;
      });
    }
  } finally {
    const closed = new Promise(resolve => server.close(resolve));
    server.closeAllConnections();
    await closed;
  }
  return { url, output: directory, publications: reports, last_error: lastError,
    status: reports.length ? 'observed' : 'no-preview-observed',
    reason: signal?.aborted ? 'cancelled' : attempt >= 32 ? 'publication-limit' : 'duration-ended' };
}
