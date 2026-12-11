import argparse
import getpass
import json
import os
from pathlib import Path
import socket
import time
from urllib.request import ProxyHandler, Request, build_opener
from uuid import uuid4

SIGNATURE = b"StackPilot discovery v1"


def discover(port):
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as sock:
        sock.setsockopt(socket.SOL_SOCKET, socket.SO_BROADCAST, 1)
        sock.settimeout(3)
        sock.sendto(SIGNATURE, ("255.255.255.255", port))
        response, peer = sock.recvfrom(128)
        return f"http://{peer[0]}:{int(response)}"


def submit_reading(opener, controller, key, payload):
    request = Request(controller.rstrip("/") + "/api/agent", json.dumps(payload).encode(),
                      {"Content-Type": "application/json", "Authorization": "Bearer " + key})
    with opener.open(request, timeout=5) as response:
        return json.load(response)


def main():
    from telemetry import sample

    parser = argparse.ArgumentParser()
    parser.add_argument("--controller", help="Controller URL, for example http://192.168.1.10:8080")
    parser.add_argument("--discovery-port", type=int, default=8081)
    parser.add_argument("--interval", type=float, default=3)
    args = parser.parse_args()
    key = os.getenv("STACKPILOT_AGENT_KEY") or getpass.getpass("Controller pairing key: ")
    cache = Path(os.getenv("LOCALAPPDATA", str(Path.home()))) / "StackPilot"
    cache.mkdir(exist_ok=True)
    identity = cache / "agent-id"
    if not identity.exists():
        identity.write_text(str(uuid4()), encoding="ascii")
    device_id = identity.read_text(encoding="ascii").strip()
    controller = args.controller
    opener = build_opener(ProxyHandler({}))
    while True:
        try:
            controller = controller or discover(args.discovery_port)
            payload = {**sample(), "id": device_id}
            submit_reading(opener, controller, key, payload)
            print(f"Reporting to {controller}", flush=True)
        except (OSError, ValueError) as error:
            print(f"Connection failed: {error}. Retrying.", flush=True)
            controller = args.controller
        time.sleep(max(args.interval, 1))


if __name__ == "__main__":
    main()

