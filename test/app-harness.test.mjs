import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { test } from 'node:test';
import { externalInstructions, externalPackage, externalStages } from '../lib/app-external.mjs';
import { appCatalog, appInfo, appMatrices, appMatrixPlan, appWorkflow, runApp } from '../lib/app-harness.mjs';

test('pinned source retains app and matrix coverage without installer commands', () => {
  const { apps, total, revision } = appCatalog();
  assert.equal(total, 104);
  assert.match(revision, /^[a-f0-9]{40}$/);
  assert.equal(apps.filter(app => app.source_path).length, 69);
  assert.ok(apps.every(app => !Object.hasOwn(app, 'install_cmd')));
  assert.equal(appInfo('rekordbox').origin, 'source-tree');
  assert.equal(appInfo('drawio').workflow, 'isolated-image');
  assert.equal(appInfo('1password-cli').workflow, 'external-reference');
  assert.equal(appCatalog({ query: 'draw.io', category: 'diagrams' }).apps[0].name, 'drawio');
  assert.throws(() => appInfo('toString'), /Unknown app/);
  assert.equal(appMatrices().matrices.length, 5);
});

test('external app recipes bind public artifacts to checksums and preserve explicit native requirements', () => {
  const external = appCatalog().apps.filter(app => !app.source_path);
  assert.equal(external.length, 35);
  const locked = external.filter(app => externalPackage(app.name));
  for (const app of locked) {
    const recipe = externalPackage(app.name);
    const lines = [...externalStages(recipe), ...externalInstructions(recipe, app.entry_point)];
    assert.ok(lines.some(line => line.startsWith('ADD --checksum=sha256:' + recipe.sha256 + ' ')));
    assert.ok(lines.filter(line => line.startsWith('RUN ')).every(line => Array.isArray(JSON.parse(line.slice(4)))));
    assert.equal(appInfo(app.name).provisioning.mode, 'locked-package');
  }
  assert.match(externalPackage('minimax-cli').url, /\/mmx-cli\//);
  assert.equal(appInfo('arcgis-pro').provisioning.mode, 'native-backend');
  assert.equal(appInfo('cloakbrowser').provisioning.mode, 'reference-only');
  assert.throws(() => externalInstructions({ ...externalPackage('sentry'), sha256: 'missing' }, 'sentry-cli'),
    /match/);
  assert.throws(() => externalInstructions({
    ...externalPackage('sentry'), url: 'https://example.invalid/package.tar.gz',
  }, 'sentry-cli'), /Invalid external package URL/);
});

test('matrix planning keeps only the requested capability and declared offline providers', () => {
  const plan = appMatrixPlan('video-creation', { capability: 'package.encode', offline: true });
  assert.equal(plan.capabilities.length, 1);
  assert.equal(plan.capabilities[0].id, 'package.encode');
  assert.ok(plan.capabilities[0].providers.length > 0);
  assert.ok(plan.capabilities[0].providers.every(provider => provider.offline));
  assert.throws(() => appMatrixPlan('video-creation', { recipe: 'missing' }), /Unknown matrix recipe/);
  assert.throws(() => appMatrixPlan('video-creation', { recipe: 'ai-short', capability: 'package.encode' }),
    /Select a recipe or a capability/);
  assert.match(appWorkflow('generate').guide, /commands\/cli-anything\.md$/);
  assert.throws(() => appWorkflow('__proto__'), /Unknown workflow/);
});

test('strict app entry point rejects free-form shell arguments and mutable image tags', async () => {
  await assert.rejects(runApp('drawio', { image: 'drawio:latest', output: 'unused' }), /exact local image ID/);
  await assert.rejects(runApp('drawio', { args: 'not-an-array', image: 'unused', output: 'unused' }),
    /JSON string argument array/);
  await assert.rejects(runApp('clibrowser', { args: ['--stealth'], image: 'unused', output: 'unused' }),
    /without browser evasion/);
  await assert.rejects(runApp('drawio', { args: ['bad\0argument'], image: 'unused', output: 'unused' }),
    /JSON string argument array/);
});

test('app catalog is callable from the normal Reclaimer CLI and historical alias', () => {
  for (const script of ['scripts/reclaimer.mjs', 'scripts/real.mjs']) {
    const result = execFileSync(process.execPath, [script, 'app', 'info', 'drawio', '--format', 'json'],
      { encoding: 'utf8', timeout: 15000, shell: false, windowsHide: true });
    assert.equal(JSON.parse(result).entry_point, 'cli-anything-drawio');
  }
});
