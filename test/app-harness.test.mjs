import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { test } from 'node:test';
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
