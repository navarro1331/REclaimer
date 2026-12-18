import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { copyFile, lstat, mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import catalog from './app-harness-catalog.json' with { type: 'json' };
import { execute } from './local-command.mjs';
import { androidBundleRunner, externalPackage, externalBase, externalStages, externalInstructions } from './app-external.mjs';
import { Context } from './core.mjs';
import { ollamaModelReplay } from './app-cloud.mjs';
import { hackerNewsPreload } from './app-hacker-news.mjs';
import { isBackendCheck } from './app-backend-check.mjs';
import { pythonBackendReplay, smithBackendReplay } from './app-backend-replay.mjs';
import { browserCdpRunner } from './app-browser-cdp.mjs';
import { desktopRunner } from './app-desktop.mjs';
import { obsidianRunner } from './app-obsidian.mjs';
import { videoPresetRunner } from './app-video.mjs';
import { requireComplete, runOwnedContainer } from './container-launch.mjs';

const pin = catalog.revision;
const imagePattern = /^sha256:[a-f0-9]{64}$/;
const executablePattern = /^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/;
const maxCaptureBytes = 1024 * 1024;
const maxArtifactBytes = 64 * 1024 * 1024;
const platformBackends = new Set(['arcgis-pro', 'obsidian-cli', 'stata']);
const externalDisposition = name => platformBackends.has(name) ? 'native-backend'
  : name === 'cloakbrowser' ? 'reference-only' : 'prepared-base';
const defaultBases = {
  python: 'python:3.12-slim@sha256:5b5fe805d367f8f5a359ded6ab2652b7f9a206453ee6ee789c0045ba6ec15016',
  node: 'node:24-alpine@sha256:116b800c3754b440ee0aa3ed2f20f5bf3d99a554bfd9adeea09ea8017f6e85f5',
};
const desktopPackages = new Map([
  ['inkscape', ['inkscape', 'xvfb', 'fonts-dejavu-core']],
  ['obsidian-cli', ['xvfb', 'fonts-dejavu-core', 'libasound2t64']],
  ['libreoffice', ['libreoffice-writer', 'libreoffice-calc', 'libreoffice-impress', 'xvfb', 'fonts-dejavu-core']],
  ['videocaptioner', ['ffmpeg', 'xvfb', 'fonts-dejavu-core']],
]);
const previewHub = {
  name: 'preview-hub', entry_point: 'cli-hub', source_path: 'cli-hub', build_system: 'python',
};
const git = ['git', '-c', 'credential.helper=', '-c', 'core.hooksPath=NUL'];
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const reader = new Context();
const encode = value => JSON.stringify(value, null, 2) + '\n';

async function checked(argv, label, { timeout = 30000, env, signal } = {}) {
  const result = await execute(argv, { timeout, maxCaptureBytes, env, signal });
  requireComplete(result, label);
  return result.stdout.trim();
}

function pinnedLink(pathname) {
  return catalog.source + '/blob/' + pin + '/' + pathname;
}

function catalogEntry(name) {
  const app = name === previewHub.name ? previewHub : catalog.apps.find(item => item.name === name);
  assert.ok(app, 'Unknown app: ' + name);
  return app;
}

export function appCatalog({ query = '', category = '' } = {}) {
  const term = query.toLowerCase();
  const apps = catalog.apps.filter(app => (!category || app.category === category) &&
    [app.name, app.display_name, app.description, app.category].some(value => value?.toLowerCase().includes(term)));
  return { source: catalog.source, revision: pin, total: apps.length, apps };
}

export function appInfo(name) {
  const app = catalogEntry(name);
  const { skill_md: skill, ...details } = app;
  const workflow = app.source_path ? 'isolated-image' : 'external-reference';
  const recipe = externalPackage(name);
  return { revision: pin, workflow, ...details,
    ...(!app.source_path ? { provisioning: recipe ? { mode: 'locked-package', ...recipe } : { mode: externalDisposition(name) } } : {}),
    desktop_profile: desktopPackages.has(name) ? 'bundled' : 'prepared-base',
    skill: skill?.endsWith('/SKILL.md') && /^[a-zA-Z0-9_./-]+$/.test(skill) ? pinnedLink(skill) : null };
}

export function appMatrices(name) {
  const matrices = name ? catalog.matrices.filter(matrix => matrix.name === name) : catalog.matrices;
  assert.ok(matrices.length, 'Unknown workflow matrix: ' + name);
  return { revision: pin, matrices };
}


export function appMatrixPlan(name, { recipe, capability, offline = false } = {}) {
  assert.ok(!(recipe && capability), 'Select a recipe or a capability');
  const [matrix] = appMatrices(name).matrices;
  const selectedRecipe = recipe && matrix.recipes.find(item => item.id === recipe);
  assert.ok(!recipe || selectedRecipe, 'Unknown matrix recipe: ' + recipe);
  assert.ok(!capability || matrix.capabilities.some(item => item.id === capability), 'Unknown capability: ' + capability);
  const keys = capability ? [capability] : selectedRecipe?.capabilities_used;
  const capabilities = matrix.capabilities.filter(item => !keys || keys.includes(item.id)).map(item => ({
    ...item, providers: item.providers.filter(provider => !offline || provider.offline === true),
  }));
  const packages = [];
  const packagesInScope = new Set(matrix.clis);
  const providerWords = new Set(capabilities.flatMap(item => item.providers.flatMap(
    provider => provider.name?.toLowerCase().match(/[a-z0-9][a-z0-9._-]*/g) ?? [])));
  const restrictToProviders = Boolean(keys || offline);
  for (const app of catalog.apps) {
    const observedProvider = providerWords.has(app.name) || providerWords.has(app.entry_point?.toLowerCase());
    if (observedProvider || !restrictToProviders && packagesInScope.has(app.name)) {
      packages.push({ app: app.name, package_available: Boolean(app.source_path || externalPackage(app.name)), requires: app.requires ?? null });
    }
  }
  return { matrix: name, revision: pin, recipe: recipe ?? null, offline, capabilities, packages };
}

export async function buildAppMatrix(name, { source, recipe, capability, offline, signal }) {
  const plan = appMatrixPlan(name, { recipe, capability, offline });
  const built = [];
  const external = [];
  const failed = [];
  for (const item of plan.packages) {
    signal?.throwIfAborted();
    if (!item.package_available) {
      external.push(item);
      continue;
    }
    try {
      built.push(await buildAppImage(item.app, { source, signal }));
    } catch (error) {
      if (signal?.aborted) throw error;
      failed.push({ app: item.app, message: error.message.slice(0, 8192) });
    }
  }
  return { matrix: name, revision: pin, built, external, failed };
}

export async function installedAppImages() {
  const raw = await checked(['docker', 'image', 'ls', '--all', '--no-trunc', '--format', '{{.ID}}',
    '--filter', 'label=reclaimer.app'],
    'List CLI-Anything app images');
  const images = [...new Set(raw.split(/\s+/).filter(id => imagePattern.test(id)))];
  const installed = [];
  for (const image of images) {
    const data = await checked(['docker', 'image', 'inspect', '--format', '{{json .Config.Labels}}', image],
      'Inspect app image');
    const labels = JSON.parse(data);
    const app = labels?.['reclaimer.app'];
    const revision = labels?.['org.opencontainers.image.revision'];
    const compatible = revision === pin || labels?.['reclaimer.app.catalog_revision'] === pin;
    if (app && compatible) {
      installed.push({ app, image, revision, with_tests: labels['reclaimer.app.tests'] === 'true',
        ...(labels['reclaimer.app.package_sha256'] ? { package_sha256: labels['reclaimer.app.package_sha256'] } : {}) });
    }
  }
  return { revision: pin, installed };
}

export function appWorkflow(action) {
  const phases = {
    generate: ['Analyze the target source and supported backend', 'Define app command inputs, outputs, and state',
      'Build a harness and make machine-readable output available', 'Verify artifact contents and file effects',
      'Publish local skill documentation for the tested interface'],
    refine: ['Identify the missing operation in the existing harness',
      'Verify the backend entry point and add the smallest compatible command', 'Rerun prior and new behavior checks'],
    test: ['Exercise valid inputs, invalid inputs, and backend failures',
      'Compare outputs and file effects to the app interface or an owned reference fixture'],
    validate: ['Check input containment, output schema, dependency and license provenance',
      'Verify results against an owned fixture before registering the command for use'],
  };
  assert.ok(Object.hasOwn(phases, action), 'Unknown workflow: ' + action);
  const commands = { generate: 'cli-anything', refine: 'refine', test: 'test', validate: 'validate' };
  return { action, revision: pin, phases: phases[action],
    guide: pinnedLink('cli-anything-plugin/commands/' + commands[action] + '.md'),
    backend: 'Operator-selected app interface or owned fixture' };
}

async function newDirectory(target) {
  const resolved = path.resolve(target);
  const canonical = path.join(await realpath(path.dirname(resolved)), path.basename(resolved));
  assert.ok(!/[,\r\n]/.test(canonical), 'Workspace path cannot contain commas or newlines');
  await mkdir(canonical, { mode: 0o700 });
  return canonical;
}

async function tempDirectory(kind) {
  return mkdtemp(path.join(await realpath(tmpdir()), 'reclaimer-app-' + kind + '-'));
}

async function sourceRoot(directory) {
  const root = await realpath(directory);
  const gitRoot = await checked([...git, '-C', root, 'rev-parse', '--show-toplevel'], 'Read source checkout');
  assert.equal(await realpath(gitRoot), root, 'Select the CLI-Anything checkout root');
  const observed = await checked([...git, '-C', root, 'rev-parse', pin + '^{commit}'], 'Locate pinned source');
  assert.equal(observed, pin, 'CLI-Anything source revision mismatch');
  return root;
}

export async function fetchAppSource(output) {
  const directory = await newDirectory(output);
  const env = { ...process.env, GIT_TERMINAL_PROMPT: '0' };
  await checked([...git, '-C', directory, 'init', '--template='], 'Initialize app source depot', { env });
  await checked([...git, '-C', directory, 'fetch', '--no-tags', '--depth', '1', catalog.source + '.git', pin],
    'Fetch pinned CLI-Anything', { env, timeout: 180000 });
  await checked([...git, '-C', directory, 'update-ref', '--no-deref', 'HEAD', pin],
    'Set pinned app source', { env });
  await sourceRoot(directory);
  return { path: directory, revision: pin, checkout_materialized: false };
}

async function archive(source, target, selected = [], revision = pin) {
  const paths = await checked([...git, '-C', source, 'ls-tree', '-r', '-l', revision, '--', ...selected],
    'Inspect pinned source files');
  const entries = paths.split('\n');
  assert.ok(paths && entries.length <= 4096, 'The selected source tree exceeds the file count limit');
  let total = 0;
  for (const line of entries) {
    const entry = /^100(?:644|755) blob [a-f0-9]{40} +([0-9]+)\t/.exec(line);
    assert.ok(entry, 'App source archive requires ordinary tracked files');
    const bytes = Number(entry[1]);
    assert.ok(bytes <= 64 * 1024 * 1024, 'Individual app source file exceeds the byte limit');
    total += bytes;
  }
  assert.ok(total + entries.length * 2048 <= 128 * 1024 * 1024,
    'App source exceeds the aggregate archive limit');
  await checked([...git, '-C', source, 'archive', '--format=tar', '--output=' + target, revision, '--', ...selected],
    'Export pinned source', { timeout: 90000 });
  const info = await lstat(target);
  assert.ok(info.isFile() && info.size <= 128 * 1024 * 1024, 'Exported source exceeds archive size limit');
  return { path: target, bytes: info.size, sha256: sha(await reader.read(target, { maxBytes: 128 * 1024 * 1024 })) };
}

export async function exportTooling({ source, output, action, evidence }) {
  const workflow = appWorkflow(action);
  const checkout = await sourceRoot(source);
  const directory = await newDirectory(output);
  const source_archive = await archive(checkout, path.join(directory, 'cli-anything.tar'));
  const result = { workflow, source_archive, mode: 'developer-tooling' };
  if (evidence) {
    const data = await reader.read(evidence, { maxBytes: 8 * 1024 * 1024 });
    const record = JSON.parse(data);
    const item = record?.structuredContent ?? record;
    assert.ok(item && (typeof item.evidence_id === 'string' && Object.hasOwn(item, 'normalized_result')
      || Array.isArray(item.records)), 'Select a Reclaimer evidence record or bundle');
    const destination = path.join(directory, 'reclaimer-evidence.json');
    await writeFile(destination, data, { flag: 'wx' });
    result.evidence = { path: destination, sha256: sha(data), bytes: data.length, role: 'reference-data' };
  }
  await writeFile(path.join(directory, 'workflow.json'), encode(result), { flag: 'wx' });
  return result;
}

function dockerfile(app, base, withTests, desktop, recipe) {
  const source = '/opt/cli-anything/' + app.source_path;
  const generated = Boolean(app.revision);
  const localDependencyFlags = generated ? ['--no-index', '--no-build-isolation'] : [];
  const npmFlags = ['--ignore-scripts', '--no-audit', '--no-fund', ...(generated ? ['--offline'] : [])];
  const commands = !app.source_path ? [] : app.build_system === 'python'
    ? [['python', '-m', 'pip', 'install', '--no-cache-dir', ...localDependencyFlags, source,
      ...(app.name === 'videocaptioner' ? ['httpx', 'videocaptioner==1.4.2'] : [])],
      ...(withTests ? [['python', '-m', 'pip', 'install', '--no-cache-dir', 'pytest']] : [])]
    : [['npm', 'install', ...npmFlags, '--prefix', source, ...(withTests ? [] : ['--omit=dev'])],
      ['npm', 'install', '--global', ...npmFlags, source]];
  return [
    ...(recipe ? ['# syntax=docker/dockerfile:1@sha256:572cebbc2b15e6f84c077742952674889cb63cd5e9b80abdffcbe587b6f19183', ...externalStages(recipe)] : []),
    'FROM ' + base,
    'LABEL org.opencontainers.image.revision="' + (app.revision ?? pin) + '"',
    'LABEL reclaimer.app.catalog_revision="' + pin + '"',
    'LABEL reclaimer.app.entry="' + app.entry_point + '"',
    'LABEL reclaimer.app.base="' + base + '"',
    'LABEL reclaimer.app="' + app.name + '"',
    'LABEL reclaimer.app.tests="' + String(withTests) + '"',
    'LABEL reclaimer.app.desktop="' + String(desktop) + '"',
    'ENV CLI_HUB_NO_ANALYTICS=1 PYTHONDONTWRITEBYTECODE=1',
    ...(desktop && desktopPackages.has(app.name) && !app.preparedDesktopBase ? [
      'RUN ["apt-get","update"]',
      'RUN ' + JSON.stringify(['apt-get', 'install', '-y', '--no-install-recommends', ...desktopPackages.get(app.name)]),
    ] : []),
    'ADD source.tar /opt/cli-anything/',
    ...(app.name === 'videocaptioner' ? [
      'COPY videocaptioner-review.py /opt/cli-anything/videocaptioner/agent-harness/cli_anything/videocaptioner/core/review.py',
    ] : []),
    ...commands.map(command => 'RUN ' + JSON.stringify(command)),
    ...(recipe ? externalInstructions(recipe, app.entry_point) : []),
    ...(app.name === 'py4csr' && recipe ? ['COPY --chmod=755 tracecsr.py /usr/local/bin/tracecsr'] : []),
    'WORKDIR /project',
    'ENTRYPOINT ' + JSON.stringify([app.entry_point]),
    '',
  ].join('\n');
}

export async function prepareAppImage(name, { source, output, base, withTests = false, desktop = false }) {
  const app = { ...catalogEntry(name) };
  if (name === 'obsidian-cli' && !base) desktop = true;
  app.preparedDesktopBase = Boolean(base && base !== defaultBases[app.build_system]);
  assert.ok(!desktop || desktopPackages.has(name) || base,
    'Supply a digest-pinned base containing Python, Xvfb, and the selected native application');
  const recipe = !app.source_path && !base ? externalPackage(name) : null;
  if (!app.source_path) {
    assert.ok(base || recipe, 'Supply a prepared base image containing the external CLI and its required backend');
    assert.ok(!withTests, 'External images manage their own test packages');
  }
  assert.match(app.entry_point, executablePattern);
  assert.match(app.name, executablePattern);
  const baseImage = immutableBase(base ?? (recipe ? externalBase(recipe, defaultBases.python) : defaultBases[app.build_system]));
  const checkout = await sourceRoot(source);
  const selected = ['LICENSE', ...(app.source_path ? [app.source_path] : [])];
  if (name === previewHub.name) selected.push('cli-hub-matrix');
  return prepareContext(app, { checkout, output, baseImage, withTests, selected, desktop, recipe });
}

function immutableBase(base) {
  assert.match(base, /^[a-zA-Z0-9][a-zA-Z0-9._:/-]*@sha256:[a-f0-9]{64}$/,
    'Pass a Docker base image with an immutable digest');
  return base;
}

async function prepareContext(app, { checkout, output, baseImage, withTests, selected, desktop = false, recipe }) {
  const directory = await newDirectory(output);
  const revision = app.revision ?? pin;
  const source_archive = await archive(checkout, path.join(directory, 'source.tar'), selected, revision);
  const overlays = [];
  const overlay = app.name === 'videocaptioner' ? 'videocaptioner-review.py'
    : app.name === 'py4csr' && recipe ? 'tracecsr.py' : undefined;
  if (overlay) {
    const name = overlay;
    const target = path.join(directory, name);
    await copyFile(new URL('./app-overlays/' + name, import.meta.url), target);
    overlays.push({ name, sha256: sha(await readFile(target)) });
  }
  await writeFile(path.join(directory, 'Dockerfile'), dockerfile(app, baseImage, withTests, desktop, recipe), { flag: 'wx' });
  await writeFile(path.join(directory, '.dockerignore'),
    ['*', '!Dockerfile', '!source.tar', ...overlays.map(({ name }) => '!' + name), ''].join('\n'), { flag: 'wx' });
  return { app: app.name, directory, source_archive, overlays, revision, base: baseImage, with_tests: withTests,
    ...(recipe ? { package: recipe } : {}) };
}

export async function buildAppImage(name, { source, base, withTests = false, desktop = false, signal }) {
  return buildContext(output => prepareAppImage(name, { source, output, base, withTests, desktop }), signal);
}

export async function buildGeneratedApp(name, { source, entry, system, base, signal }) {
  assert.match(name, /^generated-[a-z0-9][a-z0-9-]{0,47}$/, 'Use generated-<name> for a local authored harness');
  assert.match(entry, executablePattern);
  assert.ok(Object.hasOwn(defaultBases, system), 'Set the generated package system to python or node');
  const checkout = await realpath(source);
  const gitRoot = await checked([...git, '-C', checkout, 'rev-parse', '--show-toplevel'], 'Inspect authored harness root');
  assert.equal(await realpath(gitRoot), checkout, 'Select the authored harness repository root');
  const revision = await checked([...git, '-C', checkout, 'rev-parse', 'HEAD'], 'Identify authored harness commit');
  assert.match(revision, /^[a-f0-9]{40}$/);
  const status = await checked([...git, '-C', checkout, 'status', '--porcelain=v1'], 'Verify authored checkout state');
  assert.equal(status, '', 'Commit the generated harness and clear unrelated untracked files from its isolated checkout');
  const expectedFiles = system === 'node' ? ['package.json'] : ['pyproject.toml', 'setup.py'];
  const present = await checked([...git, '-C', checkout, 'ls-tree', '--name-only', revision, '--', ...expectedFiles],
    'Find generated app package metadata');
  assert.ok(present, 'Generated harness must have a package manifest at the checkout root');
  const app = { name, entry_point: entry, source_path: '.', build_system: system, revision };
  return buildContext(output => prepareContext(app, {
    checkout, output, baseImage: immutableBase(base ?? defaultBases[system]), withTests: false, selected: [],
  }), signal);
}

async function buildContext(prepare, signal) {
  const root = await tempDirectory('build');
  try {
    const context = await prepare(path.join(root, 'context'));
    const iidfile = path.join(root, 'image-id');
    const buildNetwork = context.app.startsWith('generated-') ? ['--network', 'none'] : [];
    const platform = context.package?.platform ? ['--platform', context.package.platform] : [];
    await checked(['docker', 'build', '--pull=false', ...buildNetwork, ...platform, '--iidfile', iidfile, context.directory],
      'Build app image', { timeout: 600000, signal });
    const image = (await readFile(iidfile, 'utf8')).trim();
    const identity = await inspectAppImage(context.app, image);
    if (context.package) {
      assert.equal(identity.package_sha256, context.package.sha256, 'Image provider checksum mismatch');
      assert.equal(identity.package_version, context.package.version, 'Image provider version mismatch');
    }
    const { sha256, bytes } = context.source_archive;
    return { ...identity, base: context.base, source_artifact: { sha256, bytes }, overlays: context.overlays,
      ...(context.package ? { package: context.package } : {}) };
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

export async function inspectAppImage(name, image) {
  const generated = /^generated-[a-z0-9][a-z0-9-]{0,47}$/.test(name);
  const app = generated ? null : catalogEntry(name);
  assert.match(image, imagePattern, 'Use the exact local image ID returned by app build');
  const raw = await checked(['docker', 'image', 'inspect', '--format', '{{json .Config.Labels}}', image],
    'Inspect app image');
  const labels = JSON.parse(raw);
  assert.equal(labels?.['reclaimer.app'], name, 'Image app label does not match the selected app');
  const revision = labels['org.opencontainers.image.revision'];
  if (generated) {
    assert.match(revision, /^[a-f0-9]{40}$/, 'Generated app requires a source commit');
    assert.equal(labels['reclaimer.app.catalog_revision'], pin, 'Image catalog revision mismatch');
  } else {
    assert.equal(revision, pin, 'Image source revision mismatch');
  }
  const entry_point = app?.entry_point ?? labels['reclaimer.app.entry'];
  assert.match(entry_point, executablePattern);
  return { app: name, image, revision, entry_point, with_tests: labels['reclaimer.app.tests'] === 'true',
    desktop: labels['reclaimer.app.desktop'] === 'true',
    ...(labels['reclaimer.app.package_sha256'] ? { package_sha256: labels['reclaimer.app.package_sha256'],
      package_version: labels['reclaimer.app.package_version'] } : {}),
    ...(labels['reclaimer.app.base'] ? { base: immutableBase(labels['reclaimer.app.base']) } : {}) };
}

export async function removeAppImage(name, image) {
  const identity = await inspectAppImage(name, image);
  await checked(['docker', 'image', 'rm', image], 'Remove the selected app image');
  return { ...identity, removed: true };
}

export async function verifyAppCatalog({ source, output, smoke = false, signal }) {
  const checkout = await sourceRoot(source);
  const directory = await newDirectory(output);
  const scratch = await tempDirectory('verify');
  const apps = appCatalog().apps;
  const rows = [];
  const available = smoke ? (await installedAppImages()).installed : [];
  let offset = 0;
  async function checkNext() {
    for (;;) {
      signal?.throwIfAborted();
      const index = offset++;
      if (index >= apps.length) return;
      const app = apps[index];
      const context = path.join(scratch, 'package-' + index);
      const recipe = externalPackage(app.name);
      const canPrepare = app.source_path || recipe;
      const row = { app: app.name, requirements: app.requires ?? null, package: canPrepare ? 'pending' : 'external',
        runtime: smoke ? 'image-unavailable' : 'unexercised' };
      if (!canPrepare) row.provisioning = externalDisposition(app.name);
      if (canPrepare) {
        try {
          const prepared = await prepareAppImage(app.name, { source: checkout, output: context });
          row.package = 'prepared';
          row.archive_sha256 = prepared.source_archive.sha256;
          if (recipe) row.package_sha256 = recipe.sha256;
        } catch (error) {
          row.package = 'failed';
          row.error = error.message.slice(0, 2048);
        }
      }
      const image = available.find(item => item.app === app.name &&
        (!recipe || item.package_sha256 === recipe.sha256))?.image;
      if (image) {
        try {
          const result = await runApp(app.name, {
            image, output: path.join(scratch, 'help-' + index),
            args: app.name === 'wecom' ? ['--version'] : ['--help'], timeout: 15000, signal,
          });
          row.runtime = app.name === 'wecom' ? 'version-observed' : 'help-observed';
          row.image = image;
          row.cleanup = result.receipt.cleanup.completed;
        } catch (error) {
          if (signal?.aborted) throw error;
          row.runtime = 'failed';
          row.error = error.message.slice(0, 2048);
        }
      }
      rows[index] = row;
    }
  }
  try {
    const checkedRows = await Promise.allSettled(Array.from({ length: 3 }, checkNext));
    const rejected = checkedRows.find(result => result.status === 'rejected');
    if (rejected) throw rejected.reason;
    const { matrices } = appMatrices();
    const workflow = ['generate', 'refine', 'test', 'validate'].map(appWorkflow);
    const matrixChecks = matrices.map(matrix => {
      for (const capability of matrix.capabilities) {
        assert.equal(appMatrixPlan(matrix.name, { capability: capability.id }).capabilities.length, 1);
      }
      for (const recipe of matrix.recipes) {
        const seen = new Set(appMatrixPlan(matrix.name, { recipe: recipe.id }).capabilities.map(item => item.id));
        assert.ok(recipe.capabilities_used.every(id => seen.has(id)), 'Unknown capability in recipe ' + recipe.id);
      }
      return { name: matrix.name, capabilities: matrix.capabilities.length, recipes: matrix.recipes.length };
    });
    const result = { revision: pin, apps: rows, workflows: workflow, matrices: matrixChecks,
      totals: { catalog: apps.length, prepared: rows.filter(row => row.package === 'prepared').length,
        external: rows.filter(row => row.package === 'external').length,
        help_observed: rows.filter(row => row.runtime === 'help-observed').length,
        version_observed: rows.filter(row => row.runtime === 'version-observed').length,
        runtime_unavailable: rows.filter(row => row.runtime === 'image-unavailable').length,
        failures: rows.filter(row => row.package === 'failed' || row.runtime === 'failed').length } };
    const report = path.join(directory, 'catalog-verification.json');
    await writeFile(report, encode(result), { flag: 'wx' });
    return { report, revision: pin, ...result.totals, matrices: result.matrices.length, workflows: workflow.length,
      capabilities: matrixChecks.reduce((total, item) => total + item.capabilities, 0),
      recipes: matrixChecks.reduce((total, item) => total + item.recipes, 0) };
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
}

async function stageInputs(directory, inputs) {
  const seen = new Set();
  const rows = [];
  let bytes = 0;
  for (const input of inputs) {
    const filepath = path.resolve(input);
    const info = await lstat(filepath);
    assert.ok(info.isFile() && !info.isSymbolicLink(), 'Select a regular input file');
    const name = path.basename(filepath);
    assert.match(name, /^[a-zA-Z0-9][a-zA-Z0-9_. -]{0,127}$/);
    assert.ok(!seen.has(name.toLowerCase()), 'Input filenames must be unique');
    seen.add(name.toLowerCase());
    bytes += info.size;
    assert.ok(bytes <= maxArtifactBytes, 'Input size limit exceeded');
    const staged = path.join(directory, name);
    const data = await reader.read(filepath, { maxBytes: info.size });
    await writeFile(staged, data, { flag: 'wx', mode: 0o444 });
    assert.equal(data.length, info.size, 'Input changed during staging');
    const digest = sha(data);
    assert.equal(sha(await reader.read(filepath, { maxBytes: info.size })), digest, 'Input changed during staging');
    rows.push({ name, bytes: data.length, sha256: digest });
  }
  return rows;
}

async function artifacts(directory) {
  const rows = [];
  let bytes = 0;
  let entries = 0;
  async function scan(relative = '') {
    for (const item of await readdir(path.join(directory, relative), { withFileTypes: true })) {
      entries++;
      assert.ok(entries <= 512, 'App artifact count limit exceeded');
      const child = path.join(relative, item.name);
      const target = path.join(directory, child);
      if (item.isDirectory()) await scan(child);
      else {
        assert.ok(item.isFile(), 'App artifacts must be regular files');
        const size = (await lstat(target)).size;
        bytes += size;
        assert.ok(bytes <= maxArtifactBytes, 'App artifact size limit exceeded');
        rows.push({ path: child.split(path.sep).join('/'), bytes: size, sha256: sha(await reader.read(target, { maxBytes: size })) });
      }
    }
  }
  await scan();
  return rows;
}

export async function runApp(name, {
  image, output, inputs = [], args = [], timeout = 60000, tests = false, signal, bundle, editable = false, previewHtml = false, desktop = false, cloudModelSnapshot = false, hackerNewsSnapshot = false, backendSnapshot = false,
}) {
  assert.ok(Array.isArray(inputs) && inputs.length <= 32 && inputs.every(input => typeof input === 'string'));
  assert.ok(Array.isArray(args) && args.length <= 96 &&
    args.every(arg => typeof arg === 'string' && arg.length <= 4096 && !arg.includes('\0')), 'Use a JSON string argument array');
  assert.ok(Number.isSafeInteger(timeout) && timeout > 0 && timeout <= 120000);
  assert.ok(name !== 'clibrowser' || args.every(arg => !/^--stealth(?:=|$)/.test(arg)),
    'Clibrowser runs without browser evasion options');
  const identity = await inspectAppImage(name, image);
  const startsObsidian = name === 'obsidian-cli' && identity.package_sha256;
  const display = desktop || Boolean(startsObsidian);
  assert.ok(!display || identity.desktop, 'Build the selected app image with --desktop before desktop execution');
  assert.ok(!cloudModelSnapshot || name === 'ollama' && args.length === 0 && !desktop && !tests,
    'Cloud model snapshots are specific to the Ollama model listing operation');
  assert.ok(!hackerNewsSnapshot || name === 'hacker-feeds-cli' && !desktop && !tests &&
    identity.package_sha256 === externalPackage(name)?.sha256, 'Build the pinned Hacker Feeds package for live news');
  assert.ok(!backendSnapshot || isBackendCheck(name) && !desktop && !tests && args.length === 0 &&
    identity.package_sha256 === externalPackage(name)?.sha256, 'Build the pinned package for the backend check');
  const root = await tempDirectory('run');
  try {
    const project = await newDirectory(path.join(root, 'project'));
    const input_artifacts = await stageInputs(project, inputs);
    let presets_sha256;
    if (hackerNewsSnapshot) {
      const internal = await newDirectory(path.join(project, '.reclaimer'));
      await writeFile(path.join(internal, 'hacker-news.cjs'), hackerNewsPreload, { flag: 'wx' });
    }
    if (name === 'videocaptioner') {
      const internal = await newDirectory(path.join(project, '.reclaimer'));
      const presets = await readFile(new URL('./app-overlays/videocaptioner-presets.json', import.meta.url));
      presets_sha256 = sha(presets);
      await writeFile(path.join(internal, 'videocaptioner-presets.json'), presets, { flag: 'wx' });
    }
    if (bundle) {
      assert.equal(name, previewHub.name);
      const source = path.resolve(bundle);
      const info = await lstat(source);
      const staging = await newDirectory(path.join(project, 'bundle'));
      if (info.isDirectory()) await stagePreviewBundle(source, staging);
      else {
        assert.ok(info.isFile(), 'Select a preview bundle directory or regular manifest file');
        const data = await reader.read(source, { maxBytes: maxArtifactBytes });
        await writeFile(path.join(staging, 'manifest.json'), data, { flag: 'wx', mode: 0o444 });
      }
      input_artifacts.push(...(await artifacts(staging)).map(row => ({ ...row, path: 'bundle/' + row.path })));
    }
    const outputDir = await newDirectory(output);
    if (previewHtml) {
      const viewAssets = await newDirectory(path.join(outputDir, 'bundle'));
      await stagePreviewBundle(path.join(project, 'bundle'), viewAssets);
    }
    if (editable) {
      const work = await newDirectory(path.join(outputDir, 'work'));
      for (const input of input_artifacts) {
        assert.ok(input.name, 'Editable inputs must be individual files');
        const data = await reader.read(path.join(project, input.name), { maxBytes: input.bytes });
        await writeFile(path.join(work, input.name), data, { flag: 'wx', mode: 0o600 });
      }
    }
    const uid = process.getuid?.() || 1000;
    const gid = process.getgid?.() || 1000;
    let scratch = '/tmp:rw,nosuid,nodev,size=128m';
    const identityArgs = [];
    if (name === '1password-cli' && identity.package_sha256) {
      const passwd = path.join(root, 'passwd');
      await writeFile(passwd, 'root:x:0:0:root:/root:/bin/sh\nreclaimer:x:' + uid + ':' + gid +
        ':Reclaimer worker:/tmp:/bin/sh\n', { flag: 'wx', mode: 0o444 });
      scratch += ',uid=' + uid + ',gid=' + gid + ',mode=0700';
      identityArgs.push('--mount', 'type=bind,source=' + passwd + ',target=/etc/passwd,readonly',
        '--env', 'USER=reclaimer');
    }
    let command = [identity.entry_point, ...args];
    if (tests) {
      assert.ok(identity.with_tests, 'Build this app with test dependencies first');
      const app = catalogEntry(name);
      const source = '/opt/cli-anything/' + app.source_path;
      command = app.build_system === 'python' ? ['python', '-m', 'pytest', '-p', 'no:cacheprovider', source]
        : ['npm', '--prefix', source, 'test'];
    }
    const startsBrowser = name === 'browser-cdp' && identity.package_sha256 && args.length &&
      args.every(arg => !/^--(?:cdp|help)(?:=|$)/.test(arg));
    if (startsBrowser) {
      command = ['python', '-c', browserCdpRunner, ...command];
    }
    if (name === 'android-cli' && identity.package_sha256) {
      command = ['python', '-c', androidBundleRunner, ...command];
    }
    if (startsObsidian) command = ['python', '-c', obsidianRunner, ...(args.length ? args : ['help'])];
    if (cloudModelSnapshot) command = ['python', '-c', ollamaModelReplay];
    if (backendSnapshot) command = name === 'smithue-cli' ? ['node', '--input-type=module', '-e', smithBackendReplay]
      : ['python', '-c', pythonBackendReplay, name];
    if (presets_sha256) command = ['python', '-c', videoPresetRunner, ...command];
    if (display) command = ['python', '-c', desktopRunner, ...command];
    const [entry, ...rest] = command;
    assert.match(entry, executablePattern);
    const argv = ['docker', 'run', '--pull', 'never', '--network', 'none', '--read-only', '--cap-drop', 'ALL',
      ...(display || startsBrowser ? ['--init'] : []),
      '--security-opt', 'no-new-privileges', '--pids-limit', startsBrowser || startsObsidian ? '192' : '64',
      '--cpus', '1', '--memory', '768m',
      '--user', uid + ':' + gid, '--ulimit', 'fsize=67108864:67108864', '--tmpfs', scratch, '--env', 'HOME=/tmp', ...identityArgs,
      '--env', 'CLI_HUB_NO_ANALYTICS=1', '--env', 'PYTHONDONTWRITEBYTECODE=1',
      ...(hackerNewsSnapshot ? ['--env', 'NODE_OPTIONS=--require=/project/.reclaimer/hacker-news.cjs'] : []),
      ...(name === 'libreoffice' ? ['--env', 'MAX_CONCURRENCY=1'] : []),
      '--mount', 'type=bind,source=' + project + ',target=/project,readonly',
      '--mount', 'type=bind,source=' + outputDir + ',target=/artifacts',
      '--workdir', '/project', '--entrypoint', entry, image, ...rest];
    const receipt = await runOwnedContainer(argv, { image, timeout, maxCaptureBytes, signal });
    return { ...identity, input_artifacts, output: outputDir, artifacts: await artifacts(outputDir), receipt,
      ...(display ? { display: 'xvfb' } : {}), ...(presets_sha256 ? { presets_sha256 } : {}) };
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

async function stagePreviewBundle(source, staging) {
  let entries = 0;
  let remaining = maxArtifactBytes;
  async function copy(from, to) {
    for (const entry of await readdir(from, { withFileTypes: true })) {
      assert.ok(++entries <= 512, 'Preview bundle has too many entries');
      const input = path.join(from, entry.name);
      const output = path.join(to, entry.name);
      if (entry.isDirectory()) {
        await mkdir(output, { mode: 0o700 });
        await copy(input, output);
      } else {
        assert.ok(entry.isFile(), 'Preview bundle must use regular files');
        const data = await reader.read(input, { maxBytes: remaining });
        remaining -= data.length;
        await writeFile(output, data, { flag: 'wx', mode: 0o444 });
      }
    }
  }
  await copy(source, staging);
}

export async function previewApp(action, options) {
  assert.ok(action === 'inspect' || action === 'html', 'Pick preview inspect or html');
  const directory = action === 'html' ? '/artifacts/bundle' : '/project/bundle';
  const selected = (await lstat(path.resolve(options.bundle))).isDirectory()
    ? directory : directory + '/manifest.json';
  const result = await runApp(previewHub.name, {
    ...options,
    previewHtml: action === 'html',
    args: ['previews', action, selected, ...(action === 'inspect' ? ['--json'] : ['-o', '/artifacts/preview.html'])],
  });
  return { action, ...result };
}
