import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';

export async function execute(argv, {
  cwd, env = process.env, timeout = 180000, maxCaptureBytes = 32 * 1024 * 1024, signal: cancellation,
} = {}) {
  assert.ok(Number.isSafeInteger(maxCaptureBytes) && maxCaptureBytes > 0);
  cancellation?.throwIfAborted();
  return new Promise((resolve, reject) => {
    const child = spawn(argv[0], argv.slice(1), {
      cwd, env, shell: false, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
    });
    const chunks = { stdout: [], stderr: [] };
    let observed = 0;
    let captured = 0;
    let timedOut = false;
    let overflow = false;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill();
    }, timeout);
    const abort = () => child.kill();
    cancellation?.addEventListener('abort', abort, { once: true });
    if (cancellation?.aborted) abort();
    const cleanup = () => {
      clearTimeout(timer);
      cancellation?.removeEventListener('abort', abort);
    };
    for (const [key, stream] of [['stdout', child.stdout], ['stderr', child.stderr]]) {
      stream.on('data', chunk => {
        observed += chunk.length;
        const remaining = maxCaptureBytes - captured;
        if (remaining > 0) {
          const retained = chunk.subarray(0, remaining);
          chunks[key].push(retained);
          captured += retained.length;
        }
        if (observed > maxCaptureBytes && !overflow) {
          overflow = true;
          child.kill();
        }
      });
    }
    child.once('error', error => {
      cleanup();
      reject(error);
    });
    child.once('close', (exitCode, signal) => {
      cleanup();
      resolve({
        argv, cwd, shell: false, exit_code: exitCode, signal, timed_out: timedOut,
        ...(cancellation?.aborted ? { cancelled: true } : {}),
        capture_limit_exceeded: overflow, capture_limit_bytes: maxCaptureBytes,
        captured_bytes: captured, observed_bytes: observed,
        stdout: Buffer.concat(chunks.stdout).toString('utf8'),
        stderr: Buffer.concat(chunks.stderr).toString('utf8'),
      });
    });
  });
}
