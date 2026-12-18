import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, realpath, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { readCloudJson } from './app-cloud.mjs';
import { Context } from './core.mjs';

const providers = new Set(['1password-cli', 'ueatelier', 'smithue-cli']);
const loopback = new Set(['127.0.0.1', '[::1]']);
const vaultIdentifier = /^[a-z0-9]{26}$/;
const envIdentifier = /^[A-Z][A-Z0-9_]{2,79}$/;
const reader = new Context();
const digest = value => createHash('sha256').update(value).digest('hex');

export function isBackendCheck(name) {
  return providers.has(name);
}

function endpointAt(value, pathname, allowHttps = false) {
  assert.ok(typeof value === 'string' && value, 'Supply the approved backend URL');
  const url = new URL(value);
  assert.ok(!url.username && !url.password && !url.search && !url.hash && url.pathname === pathname &&
    (url.protocol === 'http:' && loopback.has(url.hostname) || allowHttps && url.protocol === 'https:'),
  'Supply the approved backend URL without credentials, query parameters, or redirects');
  return url;
}

function requiredText(value, field, max = 160) {
  assert.ok(typeof value === 'string' && value.trim() && Buffer.byteLength(value) <= max &&
    !/[\u0000-\u001f\u007f]/.test(value), 'Invalid ' + field);
  return value;
}

async function connectNote({ endpoint, vault, item, tokenEnv, expectedTitle, env }, request) {
  assert.match(vault ?? '', vaultIdentifier, 'Supply a dedicated vault ID');
  assert.match(item ?? '', vaultIdentifier, 'Supply the ID of the empty test note');
  requiredText(expectedTitle, 'expected test note title');
  assert.match(tokenEnv ?? '', envIdentifier, 'Name the environment variable for the approved Connect token');
  const origin = endpointAt(endpoint, '/', true);
  const token = env[tokenEnv];
  requiredText(token, 'Connect token in the selected environment variable', 8192);
  const route = '/v1/vaults/' + vault + '/items/' + item;
  const data = await request(new URL(route, origin), { headers: { authorization: 'Bearer ' + token } });
  assert.ok(data?.id === item && data?.vault?.id === vault && data?.category === 'SECURE_NOTE' &&
    data?.title === expectedTitle, 'Connect returned a different item from the selected test note');
  assert.ok((data.fields === undefined || Array.isArray(data.fields) &&
    data.fields.every(field => field && (field.value === undefined || field.value === ''))) &&
    (data.files === undefined || Array.isArray(data.files) && data.files.length === 0),
  'The dedicated test note must have empty fields and no attachments');
  return { route, note: { id: item, vault: { id: vault }, category: 'SECURE_NOTE', title: expectedTitle, fields: [] } };
}

async function atelierStatus({ endpoint, project }, request) {
  requiredText(project, 'expected test project');
  const url = endpointAt(endpoint, '/mcp');
  async function rpc(id, method, params) {
    const result = await request(url, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id, method, params }),
    });
    assert.ok(result?.jsonrpc === '2.0' && result.id === id && !result.error && result.result,
      'UEAtelier returned an invalid ' + method + ' response');
    return result.result;
  }
  const list = await rpc(1, 'tools/list', {});
  assert.ok(Array.isArray(list.tools) && list.tools.length <= 1024 &&
    list.tools.some(tool => tool?.name === 'unreal.editor_status'), 'UEAtelier editor status capability is unavailable');
  const tools = list.tools.map(tool => ({ name: requiredText(tool?.name, 'UEAtelier tool name', 256) }));
  const result = await rpc(2, 'tools/call', { name: 'unreal.editor_status', arguments: {} });
  const status = result.structuredContent;
  assert.ok(!result.isError && status?.projectName === project, 'UEAtelier reported a different or unavailable test project');
  return { tools, status: {
    projectName: project,
    editorVersion: requiredText(status.editorVersion ?? status.engineVersion ?? status.unrealVersion ??
      status.version ?? status.version_string, 'Unreal editor version'),
    ...(typeof status.isPlayInEditor === 'boolean' ? { isPlayInEditor: status.isPlayInEditor } : {}),
  } };
}

async function smithStatus({ project, portfile }, request) {
  requiredText(project, 'expected test project');
  assert.ok(portfile, 'Select the SmithUE portfile for the running test project');
  const binding = JSON.parse((await reader.read(portfile, { maxBytes: 16384 })).toString('utf8'));
  assert.ok(binding?.project_name === project && Number.isSafeInteger(binding.pid) && binding.pid > 0 &&
    Number.isSafeInteger(binding.port) && binding.port > 0 && binding.port <= 65535,
  'The SmithUE portfile does not identify the selected test project');
  const data = await request(new URL('http://127.0.0.1:' + binding.port + '/ready'));
  assert.ok(data?.ready === true && typeof data.pie_active === 'boolean', 'SmithUE did not report a ready editor');
  assert.ok(data.project_name === undefined || data.project_name === project,
    'SmithUE reported a different test project');
  return { project, pid: binding.pid, ready: {
    ready: true, pie_active: data.pie_active, version: requiredText(data.version, 'SmithUE version'),
  } };
}

function verifyClient(name, snapshot, stdout) {
  const value = JSON.parse(stdout);
  if (name === '1password-cli') {
    const note = snapshot.note;
    assert.ok(value.id === note.id && value.vault?.id === note.vault.id && value.category === note.category &&
      value.title === note.title, 'The 1Password CLI returned a different test note');
  } else if (name === 'ueatelier') {
    assert.ok(value.connected === true && value.projectName === snapshot.status.projectName &&
      value.editorVersion === snapshot.status.editorVersion && value.toolCount === snapshot.tools.length &&
      value.isPlayInEditor === snapshot.status.isPlayInEditor,
    'The UEAtelier CLI did not confirm the selected editor');
  } else {
    assert.ok(value.ready === true && value.project_name === snapshot.project && value.pid === snapshot.pid &&
      value.version === snapshot.ready.version && value.pie_active === snapshot.ready.pie_active,
    'The SmithUE CLI did not confirm the selected editor');
  }
}

export async function runBackendCheck(name, { image, output, signal, runApp, fetcher = fetch, env = process.env, ...selection }) {
  assert.ok(isBackendCheck(name), 'Unknown backend check');
  const absolute = path.resolve(output);
  const directory = path.join(await realpath(path.dirname(absolute)), path.basename(absolute));
  await mkdir(directory, { mode: 0o700 });
  const deadline = AbortSignal.timeout(20000);
  const requestSignal = signal ? AbortSignal.any([signal, deadline]) : deadline;
  const requests = [];
  async function request(url, init = {}) {
    const response = await fetcher(url, {
      ...init, headers: { accept: 'application/json', ...init.headers }, redirect: 'error', signal: requestSignal,
    });
    const { parsed } = await readCloudJson(response, { provider: name, limit: 2 * 1024 * 1024 });
    requests.push({ endpoint: url.href, method: init.method ?? 'GET', http_status: response.status });
    return parsed;
  }
  const probe = { '1password-cli': connectNote, ueatelier: atelierStatus, 'smithue-cli': smithStatus }[name];
  const snapshot = await probe({ ...selection, env }, request);
  const serialized = Buffer.from(JSON.stringify(snapshot) + '\n');
  const file = path.join(directory, 'backend-snapshot.json');
  await writeFile(file, serialized, { flag: 'wx', mode: 0o600 });
  const harness = await runApp(name, {
    image, output: path.join(directory, 'harness'), inputs: [file], backendSnapshot: true, signal, timeout: 30000,
  });
  verifyClient(name, snapshot, harness.receipt.execution.stdout);
  const receipt = { provider: name, image, requests, snapshot_sha256: digest(serialized), harness };
  await writeFile(path.join(directory, 'backend-receipt.json'), JSON.stringify(receipt, null, 2) + '\n',
    { flag: 'wx', mode: 0o600 });
  return receipt;
}
