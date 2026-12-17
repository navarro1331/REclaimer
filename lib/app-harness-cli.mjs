import { Cli, z } from 'incur';
import { errorResult } from './core.mjs';
import {
  appCatalog, appInfo, appMatrices, appMatrixPlan, appWorkflow, buildAppImage, buildAppMatrix, buildGeneratedApp, exportTooling, fetchAppSource,
  inspectAppImage, installedAppImages, prepareAppImage, previewApp, removeAppImage, runApp,
} from './app-harness.mjs';

const appArg = z.object({ name: z.string() });
const sourceOutput = z.object({ source: z.string(), output: z.string() });
const buildOptions = z.object({
  source: z.string(),
  base: z.string().optional(),
  withTests: z.boolean().optional(),
});
const imageOptions = z.object({ image: z.string() });
const workOptions = z.object({
  image: z.string(),
  output: z.string(),
  inputs: z.string().optional().describe('JSON array of local files staged read-only'),
  timeout: z.number().int().min(1).max(120000).optional(),
});
const jsonArray = value => value === undefined ? [] : JSON.parse(value);
const matrixOptions = z.object({
  recipe: z.string().optional(),
  capability: z.string().optional(),
  offline: z.boolean().optional(),
});
const workflowArg = z.object({ action: z.enum(['generate', 'refine', 'test', 'validate']) });

function local(action, handler) {
  return async ({ args, options }) => {
    const cancellation = new AbortController();
    const interrupt = () => cancellation.abort(new Error('Interrupted'));
    process.once('SIGINT', interrupt);
    process.once('SIGTERM', interrupt);
    try {
      return await handler(args, options, cancellation.signal);
    } catch (error) {
      process.exitCode = 1;
      const result = errorResult(error, 'app-' + action);
      return error.receipt ? { ...result, receipt: error.receipt } : result;
    } finally {
      process.removeListener('SIGINT', interrupt);
      process.removeListener('SIGTERM', interrupt);
    }
  };
}

export function appHarnessCli() {
  const app = Cli.create('app', { description: 'Discover, prepare and run pinned CLI-Anything app harnesses', sync: false });
  const command = (name, definition, handler) => app.command(name, { ...definition, mcp: false, run: local(name, handler) });
  command('catalog', {
    description: 'Search the offline app catalog',
    options: z.object({ query: z.string().optional(), category: z.string().optional() }),
  }, (_, options) => appCatalog(options));
  command('info', { description: 'Show one app and its backend requirements', args: appArg },
    ({ name }) => appInfo(name));
  command('matrix', {
    description: 'View capability matrices, providers, and recipes',
    args: z.object({ name: z.string().optional() }),
  }, ({ name }) => appMatrices(name));
  command('matrix-plan', {
    description: 'Resolve a recipe or capability and filter offline providers',
    args: appArg,
    options: matrixOptions,
  }, ({ name }, options) => appMatrixPlan(name, options));
  command('matrix-install', {
    description: 'Build the in-tree app packages selected by a matrix or recipe',
    args: appArg,
    options: matrixOptions.extend({ source: z.string() }),
  }, async ({ name }, options, signal) => {
    const result = await buildAppMatrix(name, { ...options, signal });
    if (result.failed.length) process.exitCode = 1;
    return result;
  });
  command('installed', { description: 'List local app images with this source revision' }, () => installedAppImages());
  command('workflow', { description: 'Show harness generation, refinement, test, or validation steps', args: workflowArg },
    ({ action }) => appWorkflow(action));
  command('source', {
    description: 'Fetch the pinned source to a new local depot',
    options: z.object({ output: z.string() }),
  }, (_, options) => fetchAppSource(options.output));
  command('tooling', {
    description: 'Export the complete pinned developer tooling for a harness workflow',
    args: workflowArg,
    options: sourceOutput.extend({ evidence: z.string().optional() }),
  }, ({ action }, options) => exportTooling({ ...options, action }));
  command('prepare', {
    description: 'Create a Docker build context for an app or preview-hub',
    args: appArg,
    options: buildOptions.extend({ output: z.string() }),
  }, ({ name }, options) => prepareAppImage(name, options));
  const build = ({ name }, options, signal) => buildAppImage(name, { ...options, signal });
  for (const name of ['build', 'install']) {
    command(name, {
      description: 'Build and install an app into a local Docker image',
      args: appArg,
      options: buildOptions,
    }, build);
  }
  command('build-generated', {
    description: 'Build a new authored harness from its committed package',
    args: appArg,
    options: z.object({ source: z.string(), entry: z.string(), system: z.enum(['python', 'node']), base: z.string().optional() }),
  }, ({ name }, options, signal) => buildGeneratedApp(name, { ...options, signal }));
  command('update', {
    description: 'Rebuild an app from the integration pin, retaining the previous image',
    args: appArg,
    options: buildOptions.extend({ previous: z.string() }),
  }, async ({ name }, { previous, ...options }, signal) => {
    await inspectAppImage(name, previous);
    return { ...await buildAppImage(name, { ...options, signal }), previous_image: previous };
  });
  command('status', { description: 'Verify an installed local app image', args: appArg, options: imageOptions },
    ({ name }, options) => inspectAppImage(name, options.image));
  command('uninstall', {
    description: 'Remove one exact local app image using Docker without force',
    args: appArg,
    options: imageOptions,
  }, ({ name }, options) => removeAppImage(name, options.image));
  command('run', {
    description: 'Run a harness in an offline worker',
    args: appArg,
    options: workOptions.extend({
      argv: z.string().optional().describe('JSON array of app arguments'),
      editable: z.boolean().optional().describe('Copy inputs into /artifacts/work for editing'),
    }),
  }, ({ name }, { argv, inputs, ...options }, signal) =>
    runApp(name, { ...options, inputs: jsonArray(inputs), args: jsonArray(argv), signal }));
  command('test', {
    description: 'Run the installed harness tests in an offline worker',
    args: appArg,
    options: workOptions,
  }, ({ name }, { inputs, ...options }, signal) =>
    runApp(name, { ...options, inputs: jsonArray(inputs), tests: true, signal }));
  command('preview', {
    description: 'Inspect an existing preview or generate its HTML offline',
    args: z.object({ action: z.enum(['inspect', 'html']) }),
    options: imageOptions.extend({ bundle: z.string(), output: z.string() }),
  }, ({ action }, options, signal) => previewApp(action, { ...options, signal }));
  return app;
}
