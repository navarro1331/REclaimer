import json
import os
import subprocess
import sys
import threading
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path


GETS = {
    "/": {"status": "OK", "authenticated": True},
    "/api/version": {"version": "reclaimer-fixture-1"},
    "/users": {"iterable": [{"id": "fixture-user"}]},
    "/applications": {"iterable": [{"name": "Reclaimer Fixture"}]},
    "/models?limit=1": {"iterable": []},
    "/assets?limit=0": {"iterable": []},
    "/search?query=fixture": {"results": [{"title": "Reclaimer search fixture"}]},
    "/commands/": {"commands": [{"id": "fixture.read", "name": "Read fixture"}]},
}


class Fixture(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def send_json(self, status, value=None):
        payload = b"" if value is None else json.dumps(value).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(payload)))
        self.end_headers()
        self.wfile.write(payload)

    def do_GET(self):
        self.server.observed.append(("GET", self.path))
        if self.path == "/browser-fixture":
            payload = b"<!doctype html><title>Reclaimer Fixture</title><h1>Owned Browser Fixture</h1>"
            self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Content-Length", str(len(payload)))
            self.end_headers()
            self.wfile.write(payload)
            return
        if self.path == "/search?query=fixture" and self.headers.get("X-API-Key") != "fixture-key":
            return self.send_json(403, {"error": "fixture key missing"})
        if self.path == "/commands/" and self.headers.get("Authorization") != "Bearer fixture-key":
            return self.send_json(403, {"error": "fixture key missing"})
        if self.path not in GETS:
            return self.send_json(404, {"error": "unknown fixture endpoint"})
        self.send_json(200, GETS[self.path])

    def do_POST(self):
        if self.path != "/mcp":
            return self.send_json(404)
        size = int(self.headers["Content-Length"])
        if not 0 < size <= 65536:
            return self.send_json(413)
        request = json.loads(self.rfile.read(size))
        method = request["method"]
        self.server.observed.append(("MCP", method))
        if method == "notifications/initialized":
            return self.send_json(202)
        if method == "initialize":
            result = {
                "protocolVersion": request["params"]["protocolVersion"],
                "capabilities": {"tools": {}},
                "serverInfo": {"name": "Reclaimer Fixture", "version": "1"},
            }
        elif method == "tools/list":
            result = {"tools": [{"name": "fixture_info", "inputSchema": {"type": "object"}}]}
        else:
            return self.send_json(400)
        self.send_json(200, {"jsonrpc": "2.0", "id": request["id"], "result": result})


def main():
    app = sys.argv[1]
    with HTTPServer(("127.0.0.1", 0), Fixture) as server:
        server.observed = []
        url = f"http://127.0.0.1:{server.server_port}"
        if app == "openwebui":
            argv = ["cli-anything-openwebui", "--json", "--base-url", url, "server", "version"]
            expected = [("GET", "/api/version")]
            witness = "reclaimer-fixture-1"
        elif app == "clibrowser":
            argv = ["clibrowser", "get", url + "/browser-fixture"]
            expected = [("GET", "/browser-fixture")]
            witness = "200 OK"
        elif app == "palmier":
            argv = ["cli-anything-palmier", "--url", url + "/mcp", "tools", "--json"]
            expected = [("MCP", "initialize"), ("MCP", "notifications/initialized"), ("MCP", "tools/list")]
            witness = "fixture_info"
        elif app == "tinyfish":
            os.environ["TINYFISH_API_KEY"] = "fixture-key"
            os.environ["TINYFISH_SEARCH_URL"] = url + "/search"
            argv = ["cli-anything-tinyfish", "search", "fixture"]
            expected = [("GET", "/search?query=fixture")]
            witness = "Reclaimer search fixture"
        elif app == "obsidian-agent-cli":
            config = Path.home() / ".obsidian-cli"
            config.mkdir(mode=0o700)
            (config / "config.json").write_text(json.dumps({"api_url": url, "api_key": "fixture-key"}))
            argv = ["obsidian-agent", "commands", "list"]
            expected = [("GET", "/"), ("GET", "/commands/")]
            witness = "fixture.read"
        elif app == "pieces":
            os.environ["PIECES_API_BASE"] = url
            argv = ["cli-anything-pieces", "status"]
            expected = [("GET", key) for key in ("/users", "/applications", "/models?limit=1", "/assets?limit=0")]
            witness = "Reclaimer Fixture"
        else:
            raise ValueError("Unknown fixture application")

        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            result = subprocess.run(argv, capture_output=True, text=True, check=True, timeout=20)
            if server.observed != expected or witness not in result.stdout:
                raise RuntimeError(f"Unexpected CLI/backend exchange: {server.observed!r} {result.stdout!r}")
            print(json.dumps({"app": app, "requests": server.observed, "output": result.stdout}, sort_keys=True))
        finally:
            server.shutdown()
            thread.join()


if __name__ == "__main__":
    main()
