import argparse
from dataclasses import dataclass
import getpass
import os
from pathlib import Path
import time
from urllib.request import ProxyHandler, build_opener
from uuid import NAMESPACE_URL, uuid5

from agent import submit_reading


@dataclass(frozen=True)
class Profile:
    name: str
    cpu: str
    gpu: str
    ram_gib: int
    vram_gib: int
    tokens_per_second: int
    idle_temp: int


PROFILES = {
    "laptop": Profile("AMD Ryzen Laptop", "AMD Ryzen mobile", "AMD Radeon integrated", 16, 4, 22, 52),
    "desktop": Profile("AMD Radeon Desktop", "AMD Ryzen desktop", "AMD Radeon discrete", 32, 12, 48, 57),
    "workstation": Profile("AMD Radeon Workstation", "AMD Ryzen workstation", "AMD Radeon high-end", 64, 24, 90, 62),
}


class SimulatedDevice:
    def __init__(self, tier, connects_at):
        self.tier = tier
        self.profile = PROFILES[tier]
        self.connects_at = connects_at
        self.id = str(uuid5(NAMESPACE_URL, f"stackpilot/demo/amd/{tier}"))
        self.connected = False
        self.job = None
        self.job_started = 0

    def report(self, now, opener, controller, key):
        profile = self.profile
        age = int(now - self.connects_at)
        job_id = self.job["id"] if self.job else None
        busy = bool(self.job and (now - self.job_started) * profile.tokens_per_second < self.job["tokens"])
        status = {"id": job_id, "state": "running" if busy else "completed"} if job_id else None
        gpu = {
            "model": profile.gpu, "gpu": (72 if busy else 12) + age % 7,
            "vram_used": profile.vram_gib * (640 if busy else 256),
            "vram_total": profile.vram_gib * 1024,
            "temperature": profile.idle_temp + (12 if busy else 0) + age % 3,
        }
        payload = {
            **gpu, "id": self.id, "name": profile.name, "os": "Simulated PC", "cpu_model": profile.cpu,
            "cpu": (44 if busy else 8) + age % 5, "ram": 50 if busy else 25,
            "ram_used": profile.ram_gib * (0.5 if busy else 0.25), "ram_total": profile.ram_gib,
            "uptime": age, "gpus": [gpu], "simulation": {"profile": self.tier,
                "tokens_per_second": profile.tokens_per_second, "job": status},
        }
        result = submit_reading(opener, controller, key, payload)
        if not self.connected:
            print(f"Connected: {profile.name} ({self.tier}, simulated)", flush=True)
            self.connected = True
        job = result.get("simulation_job")
        if job and job["id"] != job_id:
            self.job_started = time.monotonic()
            print(f"{profile.name}: started {job['tokens']}-token test", flush=True)
        if self.job and not job and not busy:
            print(f"{profile.name}: test completed", flush=True)
        self.job = job


def main():
    parser = argparse.ArgumentParser(description="Connect simulated AMD agents to StackPilot.")
    parser.add_argument("--controller", default="http://127.0.0.1:8080")
    parser.add_argument("--profile", choices=(*PROFILES, "all"), default="all")
    parser.add_argument("--stagger", type=float, default=3, help="Seconds between joins with --profile all")
    args = parser.parse_args()
    key = os.getenv("STACKPILOT_AGENT_KEY")
    if not key:
        local_key = Path(__file__).with_name("data") / "pairing.key"
        key = (local_key.read_text(encoding="ascii").strip()
               if args.controller == "http://127.0.0.1:8080" and local_key.exists()
               else getpass.getpass("Controller pairing key: "))
    opener = build_opener(ProxyHandler({}))
    start = time.monotonic()
    tiers = PROFILES if args.profile == "all" else (args.profile,)
    devices = [SimulatedDevice(tier, start + index * max(0, args.stagger)) for index, tier in enumerate(tiers)]
    try:
        while True:
            for device in devices:
                now = time.monotonic()
                if now >= device.connects_at:
                    try:
                        device.report(now, opener, args.controller, key)
                    except (OSError, ValueError) as error:
                        print(f"{device.profile.name}: {error}. Retrying.", flush=True)
            time.sleep(1)
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
