export const desktopRunner = String.raw`import os
import pathlib
import socket
import subprocess
import sys
import tempfile
import time

display = ':97'
sock_path = '/tmp/.X11-unix/X97'
env = os.environ.copy()
env['DISPLAY'] = display

with tempfile.TemporaryDirectory(prefix='reclaimer-desktop-', dir='/tmp') as runtime:
    env['XDG_RUNTIME_DIR'] = runtime
    server = subprocess.Popen(
        ['Xvfb', display, '-screen', '0', '1280x720x24', '-nolisten', 'tcp', '-ac', '-noreset'],
        stdin=subprocess.DEVNULL,
        shell=False,
        env=env,
    )
    try:
        deadline = time.monotonic() + 10
        while time.monotonic() < deadline and server.poll() is None:
            if pathlib.Path(sock_path).is_socket():
                with socket.socket(socket.AF_UNIX) as probe:
                    try:
                        probe.connect(sock_path)
                        break
                    except OSError:
                        pass
            time.sleep(0.05)
        else:
            raise RuntimeError('The isolated Xvfb socket did not become available')
        result = subprocess.run(sys.argv[1:], shell=False, env=env, stdin=subprocess.DEVNULL, check=False)
    finally:
        server.terminate()
        try:
            server.wait(timeout=3)
        except subprocess.TimeoutExpired:
            server.kill()
            server.wait(timeout=3)
    raise SystemExit(result.returncode)`;
