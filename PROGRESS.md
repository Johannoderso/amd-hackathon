# StackPilot AI prototype progress

## Implemented

- Windows controller and agent, shared telemetry providers, generated pairing key, persistent agent IDs, optional LAN discovery and retrying agent submissions.
- Reference-inspired dashboard with four stacked demo devices, responsive layout, light and dark themes, device details, history, alerts, energy and model selection.
- Live CPU, RAM, disk, uptime and cumulative network readings. NVIDIA cards report per-GPU utilization, memory, temperature and board power where supported.
- SQLite telemetry history, retention, current offline and high-temperature alerts, and a live GPU headroom ranking.
- Read-only local AI chat via the installed GAIA SDK or direct Lemonade HTTP adapter. The dashboard and rule-based alerts keep working during an inference outage.

## Remaining work

- Verify live model responses from the configured Lemonade endpoint and physical LAN operation across multiple Windows machines.
- Verify and integrate LibreHardwareMonitor, All-SMI, AMD/Intel GPU and NPU sensors, whole-system metering and runtime workload telemetry.
- Add benchmark runs, model compatibility checks, automatic routing, comparable energy analysis, and storage for recommendations, jobs and alert history.
- Package Windows installers and implement startup, upgrades, firewall configuration and the cleaner after target-hardware testing.

