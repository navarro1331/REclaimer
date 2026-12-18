import assert from 'node:assert/strict';
import { copyFile, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { appCatalog } from '../lib/app-harness.mjs';
import { requireComplete, runOwnedContainer } from '../lib/container-launch.mjs';
import { execute } from '../lib/local-command.mjs';

const [sourceArg, outputArg, ...selected] = process.argv.slice(2);
assert.ok(sourceArg && outputArg, 'Usage: node scripts/verify-app-startup.mjs <pinned-source> <new-evidence-dir>');
const source = await realpath(sourceArg);
const requested = path.resolve(outputArg);
const output = path.join(await realpath(path.dirname(requested)), path.basename(requested));
assert.ok(!/[,\r\n]/.test(output), 'Evidence path cannot contain commas or newlines');
await mkdir(output);
const scratch = await mkdtemp(path.join(await realpath(tmpdir()), 'reclaimer-startup-'));
const { revision, apps } = appCatalog();
const checkedApps = selected.length
  ? selected.map(name => {
      const app = apps.find(item => item.name === name && item.build_system === 'python');
      assert.ok(app, 'Unknown in-tree Python app: ' + name);
      return app;
    })
  : apps;

async function run(argv, title, timeout = 120000) {
  const result = await execute(argv, { timeout, maxCaptureBytes: 2 * 1024 * 1024 });
  requireComplete(result, title);
  return result.stdout.trim();
}

try {
  const actual = await run(['git', '-C', source, 'rev-parse', revision + '^{commit}'], 'Verify the pinned app commit');
  assert.equal(actual, revision);
  const packages = [...new Set(checkedApps.filter(app => app.build_system === 'python').map(app => app.source_path))];
  const archive = path.join(scratch, 'source.tar');
  await run(['git', '-C', source, 'archive', '--format=tar', '--output=' + archive,
    revision, '--', ...packages], 'Materialize the selected package sources');
  await writeFile(path.join(scratch, 'catalog.json'), JSON.stringify({ revision, apps: checkedApps }));
  if (checkedApps.some(app => app.name === 'videocaptioner')) {
    await copyFile(new URL('../lib/app-overlays/videocaptioner-review.py', import.meta.url),
      path.join(scratch, 'videocaptioner-review.py'));
  }
  const imagePath = path.join(output, 'image-id');
  const context = fileURLToPath(new URL('../test/fixtures/cli-anything-startup/', import.meta.url));
  await run(['docker', 'build', '--pull=false', '--iidfile', imagePath, context], 'Build the verification image', 360000);
  const image = (await readFile(imagePath, 'utf8')).trim();
  assert.match(image, /^sha256:[a-f0-9]{64}$/);
  const argv = ['docker', 'run', '--pull', 'never', '--network', 'none', '--read-only', '--cap-drop', 'ALL',
    '--security-opt', 'no-new-privileges', '--pids-limit', '192', '--cpus', '2', '--memory', '2g',
    '--user', (process.getuid?.() || 1000) + ':' + (process.getgid?.() || 1000),
    '--tmpfs', '/tmp:rw,nosuid,nodev,size=768m',
    '--mount', 'type=bind,source=' + scratch + ',target=/project,readonly',
    '--mount', 'type=bind,source=' + output + ',target=/artifacts', image];
  try {
    const receipt = await runOwnedContainer(argv, { image, timeout: 540000, maxCaptureBytes: 1024 * 1024 });
    await writeFile(path.join(output, 'worker-receipt.json'), JSON.stringify(receipt, null, 2) + '\n');
    console.log(receipt.execution.stdout.trim());
    console.log(path.join(output, 'python-startup.json'));
  } catch (error) {
    if (error.receipt) await writeFile(path.join(output, 'worker-receipt.json'), JSON.stringify(error.receipt, null, 2) + '\n');
    throw error;
  }
} finally {
  await rm(scratch, { recursive: true, force: true });
}
