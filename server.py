import asyncio
from contextlib import asynccontextmanager, contextmanager
import hmac
import json
import logging
import os
from pathlib import Path
import secrets
import socket
import sqlite3
import time
from typing import Literal
from uuid import UUID, uuid4

from fastapi import FastAPI, HTTPException, Request
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field
import uvicorn

from advisor import MODELS, ask
from agent import SIGNATURE
from telemetry import sample

ROOT = Path(__file__).resolve().parent
DATA = ROOT / "data"
PORT = int(os.getenv("STACKPILOT_PORT", "8080"))
INTERVAL = max(1, int(os.getenv("STACKPILOT_INTERVAL", "3")))
RETENTION = max(1, int(os.getenv("STACKPILOT_RETENTION_DAYS", "7")))
HOT_GPU = float(os.getenv("STACKPILOT_GPU_ALERT", "85"))
DISCOVERY = int(os.getenv("STACKPILOT_DISCOVERY_PORT", "0"))
HOST = os.getenv("STACKPILOT_HOST", "127.0.0.1")
KEY = ""
nodes = {}
simulation_jobs = {}
ai_lock = asyncio.Lock()
log = logging.getLogger("uvicorn.error")


@contextmanager
def database():
    connection = sqlite3.connect(DATA / "telemetry.sqlite3")
    try:
        with connection:
            yield connection
    finally:
        connection.close()


def record(device_id, values, ip):
    now = time.time()
    data = {**values, "id": device_id, "seen": now, "ip": ip}
    with database() as conn:
        conn.execute("INSERT INTO readings VALUES (?, ?, ?)", (device_id, now, json.dumps(data)))
    nodes[device_id] = data


async def collect():
    while True:
        try:
            record("local", await asyncio.to_thread(sample), "127.0.0.1")
        except Exception:
            log.exception("Local telemetry collection failed")
        await asyncio.sleep(INTERVAL)


async def discover():
    loop = asyncio.get_running_loop()
    try:
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as sock:
            sock.bind((HOST, DISCOVERY))
            sock.setblocking(False)
            while True:
                data, peer = await loop.sock_recvfrom(sock, 128)
                if data == SIGNATURE:
                    await loop.sock_sendto(sock, str(PORT).encode(), peer)
    except OSError:
        log.exception("Discovery unavailable. Manual agent connection remains available.")


async def prune():
    while True:
        with database() as conn:
            conn.execute("DELETE FROM readings WHERE seen < ?", (time.time() - RETENTION * 86400,))
        await asyncio.sleep(3600)


@asynccontextmanager
async def lifespan(app):
    global KEY
    DATA.mkdir(exist_ok=True)
    key_file = DATA / "pairing.key"
    if not key_file.exists():
        key_file.write_text(secrets.token_urlsafe(32), encoding="ascii")
    KEY = key_file.read_text(encoding="ascii").strip()
    with database() as conn:
        conn.execute("CREATE TABLE IF NOT EXISTS readings (device TEXT, seen REAL, data TEXT)")
        conn.execute("CREATE INDEX IF NOT EXISTS device_time ON readings(device, seen)")
        for device, raw in conn.execute(
            "SELECT r.device, r.data FROM readings r JOIN "
            "(SELECT device, MAX(seen) AS latest FROM readings GROUP BY device) m "
            "ON r.device = m.device AND r.seen = m.latest"
        ):
            nodes[device] = json.loads(raw)
    tasks = [asyncio.create_task(collect()), asyncio.create_task(prune())]
    if DISCOVERY and HOST != "127.0.0.1":
        tasks.append(asyncio.create_task(discover()))
    try:
        yield
    finally:
        for task in tasks:
            task.cancel()
        await asyncio.gather(*tasks, return_exceptions=True)


app = FastAPI(title="StackPilot AI", lifespan=lifespan)


@app.get("/api/devices")
def devices():
    result = []
    for node in nodes.copy().values():
        online = time.time() - node["seen"] < max(20, INTERVAL * 3)
        temperature = node.get("temperature")
        warning = "High GPU temperature" if online and temperature is not None and temperature >= HOT_GPU else None
        result.append({**node, "online": online, "warning": warning})
    return sorted(result, key=lambda node: (node["id"] != "local", node["name"]))


@app.get("/api/history/{device_id}")
def history(device_id: str, minutes: int = 60):
    cutoff = time.time() - min(max(minutes, 1), RETENTION * 1440) * 60
    with database() as conn:
        rows = conn.execute(
            "SELECT MAX(seen), AVG(json_extract(data, '$.cpu')), AVG(json_extract(data, '$.gpu')), "
            "MAX(json_extract(data, '$.temperature')) FROM readings WHERE device = ? AND seen >= ? "
            "GROUP BY CAST((seen - ?) / ? AS INTEGER) ORDER BY MAX(seen)",
            (device_id, cutoff, cutoff, max(1, (time.time() - cutoff) / 100)),
        )
        return [dict(zip(("seen", "cpu", "gpu", "temperature"), row)) for row in rows]


@app.get("/api/headroom")
def headroom():
    candidates = []
    for node in devices():
        if not node["online"] or node["warning"]:
            continue
        for gpu in node.get("gpus", []):
            used, total, load = gpu["vram_used"], gpu["vram_total"], gpu["gpu"]
            if used is None or total is None or load is None or total <= used:
                continue
            candidates.append({"device": node["name"], "gpu": gpu["model"],
                               "free_gib": round((total - used) / 1024, 2), "gpu_load": load,
                               "simulated": bool(node.get("simulation"))})
    return sorted(candidates, key=lambda row: (-row["free_gib"], row["gpu_load"]))


class GPU(BaseModel):
    model: str = Field(max_length=150)
    gpu: float | None = Field(default=None, ge=0, le=100)
    vram_used: float | None = Field(default=None, ge=0)
    vram_total: float | None = Field(default=None, ge=0)
    temperature: float | None = Field(default=None, ge=-100, le=200)
    gpu_watts: float | None = Field(default=None, ge=0)
    clock: float | None = Field(default=None, ge=0)
    fan: float | None = Field(default=None, ge=0, le=100)


class SimulationProgress(BaseModel):
    id: UUID
    state: Literal["running", "completed"]


class SimulationReading(BaseModel):
    profile: Literal["laptop", "desktop", "workstation"]
    tokens_per_second: int = Field(gt=0, le=1000)
    job: SimulationProgress | None = None


class AgentReading(GPU):
    model: str = ""
    id: UUID
    name: str = Field(min_length=1, max_length=100)
    os: str = Field(default="", max_length=150)
    cpu: float = Field(ge=0, le=100)
    cpu_model: str = Field(default="", max_length=150)
    cpu_clock: float | None = Field(default=None, ge=0)
    ram: float = Field(ge=0, le=100)
    ram_used: float = Field(ge=0)
    ram_total: float = Field(gt=0)
    disk: float | None = Field(default=None, ge=0, le=100)
    uptime: int | None = Field(default=None, ge=0)
    network_sent: int | None = Field(default=None, ge=0)
    network_received: int | None = Field(default=None, ge=0)
    gpus: list[GPU] = Field(default_factory=list, max_length=16)
    simulation: SimulationReading | None = None


@app.post("/api/agent")
async def report(request: Request):
    supplied = request.headers.get("authorization", "")
    if not hmac.compare_digest(supplied.encode(), ("Bearer " + KEY).encode()):
        raise HTTPException(401, "Pairing key rejected")
    body = bytearray()
    async for chunk in request.stream():
        if len(body) + len(chunk) > 32768:
            raise HTTPException(413, "Reading too large")
        body.extend(chunk)
    try:
        reading = AgentReading.model_validate_json(body)
    except ValueError:
        raise HTTPException(422, "Invalid telemetry reading") from None
    device_id = str(reading.id)
    record(device_id, reading.model_dump(exclude={"id": True, "model": True, "simulation": {"job"}}),
           request.client.host)
    if reading.simulation is None:
        return {"ok": True}
    job = simulation_jobs.get(device_id)
    progress = reading.simulation.job
    if job and job["state"] != "completed" and progress and str(progress.id) == job["id"]:
        job["state"] = progress.state
    return {"ok": True, "simulation_job": job if job and job["state"] != "completed" else None}


class SimulationTask(BaseModel):
    device_id: UUID
    tokens: int = Field(default=240, ge=120, le=1000)


@app.get("/api/simulation/tasks")
async def simulation_tasks():
    return list(simulation_jobs.values())


@app.post("/api/simulation/tasks", status_code=201)
async def queue_simulation_task(task: SimulationTask, request: Request):
    if request.client.host not in ("127.0.0.1", "::1"):
        raise HTTPException(403, "Start test tasks on the controller PC")
    device_id = str(task.device_id)
    node = next((node for node in devices() if node["id"] == device_id), None)
    if node is None or not node.get("simulation"):
        raise HTTPException(404, "Simulated device not found")
    if not node["online"]:
        raise HTTPException(409, "Simulated device is offline")
    current = simulation_jobs.get(device_id)
    if current and current["state"] != "completed":
        raise HTTPException(409, "This device already has a test task")
    job = {"id": str(uuid4()), "device_id": device_id, "tokens": task.tokens, "state": "queued"}
    simulation_jobs[device_id] = job
    return job


class Question(BaseModel):
    question: str = Field(min_length=1, max_length=1200)
    model: str = MODELS[0]


@app.post("/api/chat")
async def chat(question: Question, request: Request):
    if request.client.host not in ("127.0.0.1", "::1"):
        raise HTTPException(403, "Chat is available from the controller PC")
    if question.model not in MODELS:
        raise HTTPException(422, "Model unavailable")
    if ai_lock.locked():
        raise HTTPException(429, "The assistant is already answering a question")
    if not question.question.strip():
        raise HTTPException(422, "Enter a question")
    context = []
    for node in devices()[:12]:
        trend = history(node["id"], 60)
        context.append({**node, "recent_hour": trend[-8:]})
    async with ai_lock:
        try:
            answer, engine = await asyncio.to_thread(
                ask, question.question, question.model, {"devices": context, "gpu_headroom": headroom()}
            )
        except (OSError, ValueError, KeyError, IndexError, RuntimeError):
            log.exception("Local assistant request failed")
            raise HTTPException(503, "Local AI unavailable. Check that Lemonade is running and the model is installed.") from None
    return {"answer": answer, "engine": engine}


app.mount("/", StaticFiles(directory=ROOT / "web", html=True), name="dashboard")

if __name__ == "__main__":
    uvicorn.run(app, host=HOST, port=PORT)

