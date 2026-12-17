"""Offline startup check for each Python package in a pinned app catalog."""

import concurrent.futures
import json
import os
import shutil
from pathlib import Path
import subprocess
import sys
import tarfile
import tempfile


def command(argv, env, cwd, timeout):
    try:
        result = subprocess.run(
            argv, cwd=cwd, env=env, shell=False, timeout=timeout, check=False,
            stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
        )
    except subprocess.TimeoutExpired:
        return {"timeout": True, "exit_code": None, "tail": ""}
    tail = (result.stderr or result.stdout)[-1800:].decode("utf-8", errors="replace")
    return {"timeout": False, "exit_code": result.returncode, "tail": tail}


def probe(app, source, scratch):
    row = {"app": app["name"], "package": app["source_path"], "entry": app["entry_point"]}
    package = source / app["source_path"]
    with tempfile.TemporaryDirectory(prefix="startup-", dir=scratch) as directory:
        root = Path(directory)
        target = root / "installed"
        env = {
            "PATH": os.environ["PATH"], "HOME": directory, "TMPDIR": directory,
            "PYTHONDONTWRITEBYTECODE": "1", "PIP_NO_INDEX": "1", "PIP_DISABLE_PIP_VERSION_CHECK": "1",
            "CLI_HUB_NO_ANALYTICS": "1",
        }
        install = command(
            [sys.executable, "-m", "pip", "install", "--no-deps", "--no-build-isolation", "--no-index",
             "--no-compile", "--target", str(target), "."], env, package, 30)
        if install["exit_code"] != 0:
            return {**row, "state": "package-build-blocked", **install}

        entry = target / "bin" / app["entry_point"]
        if not entry.is_file():
            return {**row, "state": "entrypoint-missing"}
        env["PYTHONPATH"] = str(target)
        help_result = command([sys.executable, str(entry), "--help"], env, root, 12)
        return {
            **row,
            "state": "help-observed" if help_result["exit_code"] == 0 else "startup-blocked",
            **help_result,
        }


def main():
    catalog = json.loads(Path("/project/catalog.json").read_text(encoding="utf-8"))
    python_apps = [app for app in catalog["apps"] if app.get("build_system") == "python"]
    with tempfile.TemporaryDirectory(prefix="reclaimer-package-smoke-") as directory:
        root = Path(directory)
        source = root / "source"
        with tarfile.open("/project/source.tar") as tar:
            members = tar.getmembers()
            assert all(member.isfile() or member.isdir() for member in members)
            assert sum(member.size for member in members) <= 128 * 1024 * 1024
            tar.extractall(source, members=members, filter="data")
        overlay = Path("/project/videocaptioner-review.py")
        if overlay.is_file():
            destination = source / "videocaptioner/agent-harness/cli_anything/videocaptioner/core/review.py"
            assert not destination.exists(), "The pinned upstream review module is now present"
            shutil.copyfile(overlay, destination)
        with concurrent.futures.ThreadPoolExecutor(max_workers=4) as pool:
            rows = list(pool.map(lambda app: probe(app, source, root), python_apps))
        review_tests = None
        if overlay.is_file():
            package = source / "videocaptioner/agent-harness"
            env = {"PATH": os.environ["PATH"], "HOME": str(root), "PYTHONDONTWRITEBYTECODE": "1",
                   "PYTHONPATH": str(package)}
            review_tests = command(
                [sys.executable, "-m", "pytest", "-p", "no:cacheprovider", "-q",
                 str(package / "cli_anything/videocaptioner/tests/test_core.py")], env, root, 40)
    report = {"revision": catalog["revision"], "tested": len(rows), "review_overlay_applied": overlay.is_file(),
              "review_tests": review_tests, "results": rows}
    Path("/artifacts/python-startup.json").write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    print(json.dumps({state: sum(row["state"] == state for row in rows) for state in sorted({row["state"] for row in rows})}))


if __name__ == "__main__":
    main()
