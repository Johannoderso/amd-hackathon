import json
import os
from pathlib import Path
import subprocess
import sys
import time
from urllib.request import ProxyHandler, build_opener
import webbrowser


def dashboard_ready(url):
    try:
        with build_opener(ProxyHandler({})).open(url + "openapi.json", timeout=0.5) as response:
            document = json.load(response)
            info = document.get("info") if isinstance(document, dict) else None
            return isinstance(info, dict) and info.get("title") == "StackPilot AI"
    except (OSError, ValueError):
        return False


def open_dashboard(url):
    print(f"StackPilot AI: {url}", flush=True)
    try:
        webbrowser.open(url)
    except webbrowser.Error:
        pass  # The URL above can also be opened manually.


def main():
    host = os.getenv("STACKPILOT_HOST", "127.0.0.1")
    host = {"0.0.0.0": "127.0.0.1", "::": "::1"}.get(host, host)
    if ":" in host:
        host = f"[{host}]"
    port = os.getenv("STACKPILOT_PORT", "8080")
    url = f"http://{host}:{port}/"
    if dashboard_ready(url):
        open_dashboard(url)
        return 0

    root = Path(__file__).resolve().parent
    process = subprocess.Popen([sys.executable, str(root / "server.py")], cwd=root)
    try:
        deadline = time.monotonic() + 15
        while time.monotonic() < deadline:
            if dashboard_ready(url):
                open_dashboard(url)
                return process.wait()
            if process.poll() is not None:
                return process.returncode
            time.sleep(0.25)
        print("StackPilot did not respond. Check the controller output above.", file=sys.stderr)
        return 1
    except KeyboardInterrupt:
        return 0
    finally:
        if process.poll() is None:
            process.terminate()
            try:
                process.wait(timeout=5)
            except subprocess.TimeoutExpired:
                process.kill()
                process.wait()


if __name__ == "__main__":
    sys.exit(main())
