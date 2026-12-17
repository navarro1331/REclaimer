export const pythonBackendReplay = String.raw`
import json
import os
import pathlib
import subprocess
import sys
import threading
from http.server import BaseHTTPRequestHandler, HTTPServer

name = sys.argv[1]
data = json.loads(pathlib.Path("/project/backend-snapshot.json").read_text())
seen = []
mcp_responses = {"tools/list": {"tools": data.get("tools", [])},
                 "tools/call": {"structuredContent": data.get("status")}}

class Backend(BaseHTTPRequestHandler):
    def send_json(self, value):
        payload = json.dumps(value).encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(payload)))
        self.end_headers()
        self.wfile.write(payload)

    def do_GET(self):
        if name != "1password-cli" or self.path != data["route"]:
            self.send_error(404)
            return
        if self.headers.get("Authorization") != "Bearer reclaimer-loopback":
            self.send_error(401)
            return
        seen.append("note")
        self.send_json(data["note"])

    def do_POST(self):
        if name != "ueatelier" or self.path != "/mcp":
            self.send_error(404)
            return
        size = int(self.headers.get("Content-Length", 0))
        if not 0 < size <= 4096:
            self.send_error(413)
            return
        request = json.loads(self.rfile.read(size))
        method = request.get("method")
        expected = {"name": "unreal.editor_status", "arguments": {}} if method == "tools/call" else {}
        if method not in mcp_responses or request.get("params") != expected:
            self.send_error(404)
            return
        seen.append(method)
        self.send_json({"jsonrpc": "2.0", "id": request["id"], "result": mcp_responses[method]})

    def log_message(self, *args):
        pass

with HTTPServer(("127.0.0.1", 0), Backend) as server:
    url = "http://127.0.0.1:" + str(server.server_port)
    env = os.environ.copy()
    if name == "1password-cli":
        note = data["note"]
        env.update(OP_CONNECT_HOST=url, OP_CONNECT_TOKEN="reclaimer-loopback")
        command = ["op", "item", "get", note["id"], "--vault", note["vault"]["id"], "--format=json"]
        expected_requests = ["note"]
    else:
        command = ["cli-anything-ueatelier", "--endpoint", url + "/mcp", "--http-timeout", "10", "--json", "status"]
        expected_requests = ["tools/list", "tools/call"]
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        result = subprocess.run(command, env=env, check=False, timeout=18)
    finally:
        server.shutdown()
        thread.join()
    if result.returncode == 0 and seen != expected_requests:
        raise RuntimeError("The CLI used an unexpected backend request sequence")
    raise SystemExit(result.returncode)
`;

export const smithBackendReplay = String.raw`
import { createServer } from 'node:http';
import { once } from 'node:events';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { spawn } from 'node:child_process';

const data = JSON.parse(await readFile('/project/backend-snapshot.json', 'utf8'));
const payload = JSON.stringify(data.ready);
const server = createServer((request, response) => {
  if (request.method !== 'GET' || request.url !== '/ready') {
    response.writeHead(404).end();
    return;
  }
  response.writeHead(200, { 'content-type': 'application/json' }).end(payload);
});
server.listen(0, '127.0.0.1');
await once(server, 'listening');
try {
  const marker = '/tmp/reclaimer-smithue/.smithue';
  await mkdir(marker, { recursive: true });
  await writeFile(marker + '/' + data.pid + '.port', JSON.stringify({
    port: server.address().port, pid: data.pid, project_name: data.project, project: '/project/Verified.uproject',
  }), { flag: 'wx' });
  const child = spawn('smithue-cli', ['--pid', String(data.pid), '--terse', 'status'], {
    shell: false, stdio: 'inherit', env: { ...process.env, LOCALAPPDATA: '/tmp/reclaimer-smithue' },
  });
  const [code] = await once(child, 'exit');
  process.exitCode = code ?? 1;
} finally {
  server.close();
}
`;
