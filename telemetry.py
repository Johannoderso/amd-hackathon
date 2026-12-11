import csv
import os
import platform
import shutil
import socket
import subprocess
import time

import psutil


def number(value):
    try:
        return float(value)
    except ValueError:
        return None


def nvidia():
    executable = shutil.which("nvidia-smi")
    if not executable:
        return []
    fields = "name,utilization.gpu,memory.used,memory.total,temperature.gpu,power.draw,clocks.gr,fan.speed"
    try:
        result = subprocess.check_output(
            [executable, "--query-gpu=" + fields, "--format=csv,noheader,nounits"],
            text=True, timeout=3, stderr=subprocess.DEVNULL,
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        )
    except (OSError, subprocess.SubprocessError):
        return []
    keys = ("gpu", "vram_used", "vram_total", "temperature", "gpu_watts", "clock", "fan")
    return [
        {"model": row[0].strip(), **dict(zip(keys, map(number, row[1:])))}
        for row in csv.reader(result.splitlines()) if len(row) == len(keys) + 1
    ]


def sample():
    cpu = psutil.cpu_percent(interval=0.25)
    ram = psutil.virtual_memory()
    disk = psutil.disk_usage(os.path.abspath(os.sep))
    network = psutil.net_io_counters()
    # The macOS provider returns a fixed frequency, so it cannot supply a live clock reading.
    frequency = psutil.cpu_freq() if platform.system() != "Darwin" else None
    try:
        uptime = int(time.time() - psutil.boot_time())
    except (OSError, psutil.AccessDenied):
        uptime = None
    gpus = nvidia()
    primary = gpus[0] if gpus else {}
    temperatures = [gpu["temperature"] for gpu in gpus if gpu["temperature"] is not None]
    return {
        "name": socket.gethostname(), "cpu": cpu, "cpu_model": os.getenv("PROCESSOR_IDENTIFIER") or platform.processor(),
        "cpu_clock": frequency.current if frequency else None, "cpu_logical": psutil.cpu_count(),
        "ram": ram.percent, "ram_used": (ram.total - ram.available) / 2**30, "ram_total": ram.total / 2**30,
        "disk": disk.percent, "os": platform.platform(), "uptime": uptime,
        "disk_free_bytes": disk.free, "disk_total_bytes": disk.total,
        "network_sent": network.bytes_sent if network else None,
        "network_received": network.bytes_recv if network else None,
        "gpus": gpus, "gpu": primary.get("gpu"), "vram_used": primary.get("vram_used"),
        "vram_total": primary.get("vram_total"), "temperature": max(temperatures, default=None),
        "gpu_watts": primary.get("gpu_watts"), "npu": None, "watts": None, "tokens": None,
    }

