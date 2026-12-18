import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { externalPackage } from '../lib/app-external.mjs';
import { inspectAppImage } from '../lib/app-harness.mjs';
import { runOwnedContainer } from '../lib/container-launch.mjs';

const [destination, ...selections] = process.argv.slice(2);
assert.ok(destination && selections.length, 'Pass a new evidence directory and app=sha256:image selections');
const fixtures = new Set(['openwebui', 'palmier', 'pieces', 'clibrowser', 'tinyfish', 'obsidian-agent-cli']);
const source = fileURLToPath(new URL('../test/fixtures/cli-anything-startup/external-http.py', import.meta.url));
const output = path.resolve(destination);
await mkdir(output);
for (const selection of selections) {
  const [app, image, extra] = selection.split('=');
  assert.ok(fixtures.delete(app) && image && !extra, 'Select each supported fixture once');
  const identity = await inspectAppImage(app, image);
  assert.equal(identity.package_sha256, externalPackage(app).sha256);
  const uid = process.getuid?.() || 1000;
  const gid = process.getgid?.() || 1000;
  const argv = ['docker', 'run', '--pull', 'never', '--network', 'none', '--read-only',
    '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges', '--pids-limit', '64',
    '--memory', '512m', '--cpus', '1', '--user', uid + ':' + gid,
    '--tmpfs', '/tmp:rw,nosuid,nodev,size=32m', '--env', 'HOME=/tmp',
    '--env', 'PYTHONDONTWRITEBYTECODE=1',
    '--mount', 'type=bind,source=' + source + ',target=/reclaimer-fixture.py,readonly',
    '--entrypoint', 'python', image, '/reclaimer-fixture.py', app];
  const receipt = await runOwnedContainer(argv, { image, timeout: 30000, maxCaptureBytes: 256 * 1024 });
  const result = JSON.parse(receipt.execution.stdout);
  assert.equal(result.app, app);
  await writeFile(path.join(output, app + '.json'), JSON.stringify({ ...result, receipt }, null, 2) + '\n',
    { flag: 'wx' });
  console.log(app + ' loopback fixture passed');
}
