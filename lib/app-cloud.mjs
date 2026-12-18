import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, realpath, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { Context } from './core.mjs';

const origin = 'https://ollama.com';
const timeoutMs = 30000;
const responseLimit = 4 * 1024 * 1024;
const requestLimit = 64 * 1024;
const sha256 = value => createHash('sha256').update(value).digest('hex');
const reader = new Context();

export const ollamaModelReplay = String.raw`import http.server
import pathlib
import subprocess
import threading

payload = pathlib.Path('/project/cloud-models.json').read_bytes()

class ModelList(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        if self.path == '/api/tags':
            self.send_response(200)
            self.send_header('Content-Type', 'application/json')
            self.send_header('Content-Length', str(len(payload)))
            self.end_headers()
            self.wfile.write(payload)
        else:
            self.send_error(404)

    def log_message(self, *args):
        pass

with http.server.HTTPServer(('127.0.0.1', 0), ModelList) as server:
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        result = subprocess.run(
            ['cli-anything-ollama', '--host', 'http://127.0.0.1:' + str(server.server_port),
             '--json', 'model', 'list'],
            shell=False,
            check=False,
        )
    finally:
        server.shutdown()
        thread.join()
    raise SystemExit(result.returncode)`;

export async function readCloudJson(response, { provider = 'Ollama Cloud', limit = responseLimit } = {}) {
  assert.ok(response.ok, provider + ' responded HTTP ' + response.status);
  assert.match(response.headers.get('content-type') ?? '', /^application\/json\b/i,
    provider + ' returned a non-JSON response');
  assert.ok(response.body, provider + ' returned an empty response');
  const stream = response.body.getReader();
  const chunks = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await stream.read();
      if (done) break;
      size += value.byteLength;
      assert.ok(size <= limit, provider + ' response exceeds the byte limit');
      chunks.push(Buffer.from(value));
    }
  } finally {
    await stream.cancel().catch(() => {});
    stream.releaseLock();
  }
  const bytes = Buffer.concat(chunks, size);
  return { bytes, parsed: JSON.parse(bytes.toString('utf8')) };
}

export async function requestOllamaCloud(operation, {
  token, model, prompt, signal, fetcher = fetch,
} = {}) {
  const models = operation === 'models';
  assert.ok(models || operation === 'generate', 'Unknown Ollama Cloud operation');
  if (!models) {
    assert.ok(typeof token === 'string' && token.length > 0 && token.length <= 4096 && !/[\r\n]/.test(token),
      'Provide an Ollama Cloud bearer token through the selected local environment variable');
    assert.match(model, /^[a-zA-Z0-9][a-zA-Z0-9_/.:@-]{0,159}$/, 'Select an explicit Ollama Cloud model');
    assert.ok(typeof prompt === 'string' && prompt.length > 0 && Buffer.byteLength(prompt) <= requestLimit,
      'Provide a nonempty prompt within the request limit');
  }
  const operationPath = models ? '/api/tags' : '/api/generate';
  const endpoint = origin + operationPath;
  const method = models ? 'GET' : 'POST';
  const body = models ? undefined : JSON.stringify({ model, prompt, stream: false, options: { num_predict: 256 } });
  const headers = { accept: 'application/json' };
  if (!models) {
    headers.authorization = 'Bearer ' + token;
    headers['content-type'] = 'application/json';
  }
  const timeout = AbortSignal.timeout(timeoutMs);
  const response = await fetcher(endpoint, {
    method, headers, body, redirect: 'error', signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
  });
  const { bytes, parsed } = await readCloudJson(response);
  assert.ok(models ? Array.isArray(parsed?.models) : typeof parsed?.response === 'string',
    'Ollama Cloud returned an unexpected result shape');
  return { endpoint, status_code: response.status, body_sha256: sha256(bytes), bytes, result: parsed };
}

export async function cloudApp(operation, {
  output, image, promptFile, tokenEnv, model, signal, runModelSnapshot,
}) {
  assert.ok(operation === 'models' || operation === 'generate', 'Unknown cloud operation');
  if (operation === 'models') assert.ok(image, 'Supply a local CLI-Anything Ollama image');
  else assert.match(tokenEnv, /^[A-Z][A-Z0-9_]{2,79}$/, 'Name the environment variable holding the bearer token');
  const absolute = path.resolve(output);
  const directory = path.join(await realpath(path.dirname(absolute)), path.basename(absolute));
  const prompt = operation === 'generate'
    ? (await reader.read(promptFile, { maxBytes: requestLimit })).toString('utf8') : undefined;
  const token = operation === 'generate' ? process.env[tokenEnv] : undefined;
  if (operation === 'generate') assert.ok(token, 'The selected local bearer token variable is missing');
  await mkdir(directory, { mode: 0o700 });
  const requestRecord = path.join(directory, 'cloud-request.json');
  await writeFile(requestRecord, JSON.stringify({
    operation, state: 'attempt-recorded', model, input_sha256: prompt ? sha256(prompt) : undefined,
  }) + '\n', { flag: 'wx' });
  const cloud = await requestOllamaCloud(operation, { token, model, prompt, signal });
  const responseFile = path.join(directory, operation === 'models' ? 'cloud-models.json' : 'cloud-response.json');
  await writeFile(responseFile, cloud.bytes, { flag: 'wx' });
  const receipt = { provider: 'ollama-cloud', endpoint: cloud.endpoint, status_code: cloud.status_code,
    response_sha256: cloud.body_sha256, response_file: responseFile,
    ...(operation === 'models' ? { model_count: cloud.result.models.length } : { model }),
  };
  await writeFile(path.join(directory, 'cloud-receipt.json'), JSON.stringify(receipt, null, 2) + '\n', { flag: 'wx' });
  if (operation === 'generate') return receipt;
  const harness = await runModelSnapshot('ollama', {
    image, output: path.join(directory, 'harness'), inputs: [responseFile], cloudModelSnapshot: true, signal,
  });
  const observed = JSON.parse(harness.receipt.execution.stdout);
  assert.deepEqual(observed.models, cloud.result.models, 'The Ollama harness returned a different cloud catalog');
  return { ...receipt, harness };
}
