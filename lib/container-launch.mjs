import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { execute } from './local-command.mjs';

const containerId = /^[a-f0-9]{64}$/;

export function requireComplete(result, label) {
  assert.ok(!result.cancelled, label + ' was cancelled');
  assert.equal(result.capture_limit_exceeded, false, label + ' exceeded its capture limit');
  assert.equal(result.timed_out, false, label + ' timed out');
  assert.equal(result.exit_code, 0, result.stderr || label + ' failed');
  assert.equal(result.signal, null);
}

export async function runOwnedContainer(argv, {
  image, executor = execute, timeout = 120000, maxCaptureBytes = 32 * 1024 * 1024, signal,
} = {}) {
  assert.equal(argv[1], 'run');
  const docker = argv[0];
  const runId = randomUUID();
  const name = 'reclaimer-owned-' + runId;
  const label = 'reclaimer.owned_run=' + runId;
  const receipt = { image, run_id: runId, container_name: name, container_id: null, status: 'failed',
    actions: [], cleanup: { completed: false } };
  let failure;
  const invoke = async (args, limit, cancellable = false) => {
    const result = await executor(args, { timeout: limit, maxCaptureBytes, ...(cancellable && signal ? { signal } : {}) });
    receipt.actions.push(result);
    return result;
  };
  try {
    const flags = argv[2] === '--rm' ? argv.slice(3) : argv.slice(2);
    const created = await invoke([docker, 'create', '--name', name, '--label', label, ...flags], 30000, true);
    receipt.create = created;
    requireComplete(created, 'Container creation');
    const id = created.stdout.trim();
    assert.match(id, containerId);
    receipt.container_id = id;
    const started = await invoke([docker, 'start', '--attach', id], timeout, true);
    receipt.execution = started;
    requireComplete(started, 'Container execution');
    receipt.status = 'pass';
  } catch (error) {
    failure = error;
    receipt.failure = { name: error.name, message: error.message };
  } finally {
    try {
      const inspected = await invoke([docker, 'inspect', name], 30000);
      receipt.cleanup.inspect = inspected;
      assert.equal(inspected.capture_limit_exceeded, false);
      assert.equal(inspected.timed_out, false);
      if (inspected.exit_code === 1 && /No such (?:object|container)/i.test(inspected.stderr)) {
        receipt.cleanup.completed = true;
        receipt.cleanup.disposition = 'already-absent';
      } else {
        requireComplete(inspected, 'Cleanup inspection');
        const records = JSON.parse(inspected.stdout);
        assert.equal(records.length, 1);
        const owned = records[0];
        assert.match(owned.Id, containerId);
        assert.equal(owned.Config.Labels['reclaimer.owned_run'], runId, 'Container ownership label mismatch');
        if (receipt.container_id) assert.equal(owned.Id, receipt.container_id);
        receipt.container_id = owned.Id;
        const removed = await invoke([docker, 'rm', '--force', owned.Id], 30000);
        receipt.cleanup.remove = removed;
        requireComplete(removed, 'Owned container cleanup');
        receipt.cleanup.completed = true;
        receipt.cleanup.disposition = 'removed-exact-owned-id';
      }
    } catch (error) {
      receipt.status = 'failed';
      receipt.cleanup.error = { name: error.name, message: error.message };
      failure ??= error;
    }
  }
  if (failure) {
    failure.receipt = receipt;
    throw failure;
  }
  return receipt;
}
