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


def submit_reading(opener, controller, key, payload, path="/api/agent"):
    request = Request(controller.rstrip("/") + path, json.dumps(payload).encode(),
                      {"Content-Type": "application/json", "Authorization": "Bearer " + key})
    with opener.open(request, timeout=5) as response:
        return json.load(response)


def main():
    from advisor import BASE
    from insights import lemonade_models, run_benchmark
    from telemetry import sample

    parser = argparse.ArgumentParser()
    parser.add_argument("--controller", help="Controller URL, for example http://192.168.1.10:8080")
    parser.add_argument("--discovery-port", type=int, default=8081)
    parser.add_argument("--interval", type=float, default=3)
    parser.add_argument("--benchmark-model", help="Run and report a text benchmark on this PC, then exit")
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
    if args.benchmark_model:
        try:
            controller = controller or discover(args.discovery_port)
            models = lemonade_models(BASE)
            if not any(model["id"] == args.benchmark_model for model in models):
                parser.exit(1, "The model is missing from this PC's Lemonade inventory.\n")
            submit_reading(opener, controller, key, {**sample(), "id": device_id, "models": models})
            result = run_benchmark(BASE, args.benchmark_model)
            report = {**result, "id": str(uuid4()), "device_id": device_id}
            submit_reading(opener, controller, key, report, path="/api/agent/benchmark")
        except (OSError, ValueError, KeyError, TypeError, AttributeError) as error:
            parser.exit(1, f"Could not report benchmark: {error}\n")
        status = "completed" if result["success"] else "failed"
        parser.exit(0 if result["success"] else 1, f"Benchmark {status} in {result['elapsed']:.2f} s and was recorded.\n")

    models = []
    next_inventory = 0
    while True:
        if time.monotonic() >= next_inventory:
            try:
                models = lemonade_models(BASE)
            except (OSError, ValueError, KeyError, TypeError, AttributeError):
                models = []
            next_inventory = time.monotonic() + 30
        try:
            controller = controller or discover(args.discovery_port)
            payload = {**sample(), "id": device_id, "models": models}
            submit_reading(opener, controller, key, payload)
            print(f"Reporting to {controller}", flush=True)
        except (OSError, ValueError) as error:
            print(f"Connection failed: {error}. Retrying.", flush=True)
            controller = args.controller
        time.sleep(max(args.interval, 1))


if __name__ == "__main__":
    main()

