# StackPilot AI requirements

Windows controller and agents with Python 3.12. The dashboard works in a modern browser. NVIDIA GPU telemetry optionally uses the installed driver’s nvidia-smi utility.

| Dependency | Purpose | License |
| --- | --- | --- |
| psutil | CPU, memory, uptime, disk and cumulative network counters | BSD-3-Clause |
| FastAPI | Controller HTTP routes and input validation | MIT |
| Uvicorn | ASGI server | BSD-3-Clause |
| SQLite | Local recording | Public domain |

The app uses the installed NVIDIA utility. It does not redistribute driver binaries. Lemonade and GAIA are existing installations. All-SMI, LibreHardwareMonitor, commercial model redistribution, dependencies for Windows installer packaging, and hardware compatibility outside the verified host require separate verification.

