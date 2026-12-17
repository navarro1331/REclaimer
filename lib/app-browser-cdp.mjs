export const browserCdpRunner = String.raw`
from pathlib import Path
import subprocess
import sys
import tempfile
import time
import urllib.request

directory = tempfile.mkdtemp(prefix="reclaimer-chromium-")
profile = Path(directory) / "profile"
browser_log = Path(directory) / "chromium.log"
with browser_log.open("wb") as messages:
    browser = subprocess.Popen(
        ["chromium", "--headless", "--no-sandbox", "--disable-dev-shm-usage",
         "--disable-gpu", "--disable-extensions", "--disable-background-networking",
         "--no-zygote", "--renderer-process-limit=1", "--no-first-run",
         "--remote-debugging-address=127.0.0.1", "--remote-debugging-port=9222",
         "--remote-allow-origins=http://127.0.0.1:9222", "--user-data-dir=" + str(profile), "about:blank"],
        stdout=messages, stderr=messages,
    )
try:
    deadline = time.monotonic() + 12
    endpoint = "http://127.0.0.1:9222"
    while time.monotonic() < deadline and browser.poll() is None:
        try:
            with urllib.request.urlopen(endpoint + "/json/list", timeout=0.4):
                pass
            break
        except OSError:
            time.sleep(0.1)
    else:
        raise RuntimeError("Chromium CDP did not start: " + browser_log.read_text(errors="replace")[-2048:])
    execution = subprocess.run([sys.argv[1], "--cdp", endpoint, *sys.argv[2:]], check=False)
finally:
    if browser.poll() is None:
        browser.terminate()
        try:
            browser.wait(timeout=2)
        except subprocess.TimeoutExpired:
            browser.kill()
            browser.wait()
sys.exit(execution.returncode)
`;
