import assert from 'node:assert/strict';
import packages from './app-external-packages.json' with { type: 'json' };

const downloadHosts = new Set([
  'registry.npmjs.org', 'files.pythonhosted.org', 'codeload.github.com',
  'github.com', 'cache.agilebits.com', 'dl.google.com', 'lf3-static.bytednsdoc.com',
]);
const nodeBase = 'node:24-bookworm-slim@sha256:115c0283a4266dd3efe6c0cd3841738842d8fd66fb8b4fd2eebbaee2ff7d27b8';
const rustBase = 'rust:1-bookworm@sha256:e8e9a26557403bec5a37ba8b0c3f57ec0992f984ade7dee820071ab418a86b85';
const executable = /^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/;
const npmInstall = ['npm', 'install', '--global', '--ignore-scripts', '--no-audit', '--no-fund', '--omit=dev'];
const run = args => 'RUN ' + JSON.stringify(args);

export function externalPackage(name) {
  return Object.hasOwn(packages, name) ? packages[name] : null;
}

export function externalBase(recipe, pythonBase) {
  return recipe.kind === 'npm' ? nodeBase : pythonBase;
}

function artifact(recipe) {
  const url = new URL(recipe.url);
  assert.ok(url.protocol === 'https:' && downloadHosts.has(url.hostname) &&
    !url.username && !url.password && !url.port && !url.search && !url.hash &&
    /^[a-zA-Z0-9_./@%+-]+$/.test(url.pathname), 'Invalid external package URL');
  assert.match(recipe.sha256, /^[a-f0-9]{64}$/);
  assert.match(recipe.version, /^[A-Za-z0-9][A-Za-z0-9.+_-]*$/);
  return target => 'ADD --checksum=sha256:' + recipe.sha256 + ' ' + url.href + ' ' + target;
}

export function externalStages(recipe) {
  if (recipe.kind === 'rust-source') {
    return ['FROM ' + rustBase + ' AS provider-build', 'WORKDIR /opt/provider',
      artifact(recipe)('/tmp/provider.tar.gz'),
      run(['tar', '-xzf', '/tmp/provider.tar.gz', '--strip-components=1']),
      run(['cargo', 'build', '--locked', '--release'])];
  }
  if (recipe.node_dependency) {
    const download = artifact(recipe.node_dependency);
    return ['FROM ' + nodeBase + ' AS provider-node', download('/tmp/dependency.tgz'),
      run([...npmInstall, '/tmp/dependency.tgz'])];
  }
  return [];
}

export function externalInstructions(recipe, entry) {
  const provenance = 'LABEL reclaimer.app.package_version="' + recipe.version +
    '" reclaimer.app.package_sha256="' + recipe.sha256 + '"';
  const download = artifact(recipe);
  if (recipe.kind === 'rust-source') {
    return [provenance, 'COPY --from=provider-build /opt/provider/target/release/' + entry + ' /usr/local/bin/' + entry];
  }
  if (recipe.kind === 'binary') {
    const unpack = entry === 'android' ? [
      run(['env', 'HOME=/opt/android-cli', 'android', '--version']),
      run(['python', '-c', 'from pathlib import Path; import zipfile; root = Path("/opt/android-cli"); jar = zipfile.ZipFile(next(root.rglob("main.jar"))); (root / "libjnidispatch.so").write_bytes(jar.read("com/sun/jna/linux-x86-64/libjnidispatch.so"))']),
      run(['chmod', '-R', 'a+rX', '/opt/android-cli']),
    ] : [];
    return [provenance, download('/usr/local/bin/' + entry), run(['chmod', '755', '/usr/local/bin/' + entry]),
      ...unpack];
  }
  const systemPackages = recipe.system_packages ?? [];
  assert.ok(systemPackages.every(name => /^[a-z0-9][a-z0-9+.-]*$/.test(name)));
  const dependencies = systemPackages.length ? [run(['apt-get', 'update']),
    run(['apt-get', 'install', '-y', '--no-install-recommends', ...systemPackages])] : [];
  if (recipe.kind === 'debian') {
    const target = '/tmp/provider.deb';
    return [provenance, download(target), run(['apt-get', 'update']),
      run(['apt-get', 'install', '-y', '--no-install-recommends', target])];
  }
  const pip = target => run(['python', '-m', 'pip', 'install', '--no-cache-dir', target]);
  if (recipe.kind === 'npm') {
    const target = '/tmp/provider.tgz';
    const bin = recipe.bin ?? entry;
    assert.match(bin, executable);
    return [provenance, ...dependencies, download(target), run([...npmInstall, target]),
      ...(recipe.project_dependency ? [run(['ln', '-s', '/usr/local/lib/node_modules', '/node_modules'])] : []),
      ...(bin === entry ? [] : [run(['ln', '-s', '/usr/local/bin/' + bin, '/usr/local/bin/' + entry])])];
  }
  if (recipe.kind === 'wheel') {
    const filename = new URL(recipe.url).pathname.split('/').at(-1);
    assert.match(filename, /^[a-zA-Z0-9_.+-]+\.whl$/);
    const target = '/tmp/' + filename;
    return [provenance, download(target), pip(target)];
  }
  if (recipe.kind === 'python-source') {
    const source = '/opt/provider';
    const subdirectory = recipe.subdirectory ?? '.';
    assert.ok(subdirectory === '.' || subdirectory.split('/').every(part =>
      /^[a-zA-Z0-9_-][a-zA-Z0-9_.-]*$/.test(part)), 'Invalid package subdirectory');
    const deps = recipe.node_dependency;
    const node = [];
    if (deps) {
      node.push('COPY --from=provider-node /usr/local/bin/node /usr/local/bin/node',
        'COPY --from=provider-node /usr/local/lib/node_modules/ /usr/local/lib/node_modules/');
      assert.match(deps.name, /^(?:@[a-zA-Z0-9_-]+\/)?[a-zA-Z0-9_-]+$/);
      for (const [bin, file] of Object.entries(deps.bin)) {
        assert.match(bin, executable);
        assert.match(file, /^[a-zA-Z0-9_./-]+$/);
        assert.ok(!file.split('/').includes('..'));
        node.push(run(['ln', '-s', '/usr/local/lib/node_modules/' + deps.name + '/' + file, '/usr/local/bin/' + bin]));
      }
    }
    const compatibleBuild = recipe.setuptools_compat ? [
      run(['python', '-c', 'from pathlib import Path; p = Path("/opt/provider/pyproject.toml"); p.write_text("".join(line for line in p.read_text().splitlines(keepends=True) if "License :: OSI Approved :: MIT License" not in line))']),
    ] : [];
    return [provenance, ...dependencies, ...node, download('/tmp/provider.tar.gz'),
      run(['mkdir', source]),
      run(['tar', '-xzf', '/tmp/provider.tar.gz', '--strip-components=1', '-C', source]),
      ...compatibleBuild,
      ...(recipe.python_path === '.' ? ['ENV PYTHONPATH=/opt/provider'] : []),
      pip(source + '/' + subdirectory)];
  }
  assert.ok(recipe.kind === 'binary-tar' || recipe.kind === 'binary-zip', 'Unknown external package type');
  const member = recipe.member ?? entry;
  assert.match(member, /^(?:\.\/)?(?:[A-Za-z0-9_-][A-Za-z0-9._-]*\/)*[A-Za-z0-9_-][A-Za-z0-9._-]*$/);
  const target = '/tmp/provider.bundle';
  const destination = '/usr/local/bin/' + entry;
  const unpack = recipe.kind === 'binary-tar'
    ? 'import sys, tarfile; a, n, p = sys.argv[1:]; open(p, "wb").write(tarfile.open(a).extractfile(n).read())'
    : 'import sys, zipfile; a, n, p = sys.argv[1:]; open(p, "wb").write(zipfile.ZipFile(a).read(n))';
  return [provenance, download(target), run(['python', '-c', unpack, target, member, destination]),
    run(['chmod', '755', destination])];
}

export const androidBundleRunner = String.raw`
import os
from pathlib import Path
import sys

bundles = Path.home() / ".android/cli/bundles"
bundles.mkdir(parents=True, mode=0o700)
for installed in Path("/opt/android-cli/.android/cli/bundles").iterdir():
    if installed.is_dir():
        (bundles / installed.name).symlink_to(installed, target_is_directory=True)
os.environ["JAVA_TOOL_OPTIONS"] = "-Djna.boot.library.path=/opt/android-cli -Djna.nounpack=true"
os.execvp(sys.argv[1], sys.argv[1:])
`;
