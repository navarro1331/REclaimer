export const obsidianRunner = String.raw`
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile
import time

root = Path(tempfile.mkdtemp(prefix="reclaimer-obsidian-", dir="/tmp"))
profile = root / "config" / "obsidian"
profile.mkdir(parents=True)
vault = Path("/artifacts/work")
if not vault.is_dir():
    vault = Path("/artifacts/vault")
    vault.mkdir()
    for source in Path("/project").iterdir():
        if source.is_file():
            shutil.copyfile(source, vault / source.name)

# Enable the documented CLI setting only in the new worker profile.
(profile / "obsidian.json").write_text(json.dumps({
    "cli": True,
    "vaults": {"71c6ef46bffe1e0a": {"path": str(vault), "ts": int(time.time() * 1000), "open": True}},
}), encoding="utf-8")
env = {**os.environ, "XDG_CONFIG_HOME": str(profile.parent), "TERM": "dumb"}
binary = "/opt/Obsidian/obsidian"
launch = [binary, "--no-sandbox", "--disable-dev-shm-usage", "--disable-gpu",
          "--disable-background-networking", "--renderer-process-limit=1"]
cli = [binary, "--no-sandbox"]

with (root / "desktop.log").open("w+") as log:
    app = subprocess.Popen(launch, env=env, stdin=subprocess.DEVNULL, stdout=log, stderr=log)
    try:
        deadline = time.monotonic() + 15
        socket = profile / "SingletonSocket"
        while not socket.exists() and time.monotonic() < deadline and app.poll() is None:
            time.sleep(0.1)
        if not socket.exists() or app.poll() is not None:
            log.seek(0, os.SEEK_END)
            log.seek(max(0, log.tell() - 2048))
            raise RuntimeError("The isolated Obsidian desktop did not start: " + log.read())
        detail = ""
        while time.monotonic() < deadline and app.poll() is None:
            try:
                version = subprocess.run([*cli, "version"], env=env, capture_output=True,
                                         stdin=subprocess.DEVNULL, text=True, timeout=3, check=False)
                detail = (version.stdout + version.stderr)[-1024:]
                if version.returncode == 0 and re.search(r"^\d+\.\d+\.\d+\s+\(installer ", version.stdout):
                    break
            except subprocess.TimeoutExpired:
                detail = "The version probe timed out"
            time.sleep(0.25)
        else:
            raise RuntimeError("The isolated Obsidian CLI did not report its version: " + detail)

        requested = sys.argv[1:]
        if requested == ["--help"]:
            requested = ["help"]
        elif requested == ["--version"]:
            requested = ["version"]
        command = subprocess.run([*cli, *requested], env=env, stdin=subprocess.DEVNULL, check=False)
    finally:
        if app.poll() is None:
            app.terminate()
            try:
                app.wait(timeout=3)
            except subprocess.TimeoutExpired:
                app.kill()
                app.wait()

raise SystemExit(command.returncode)
`;
