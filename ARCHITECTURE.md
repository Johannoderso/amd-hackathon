# StackPilot AI architecture

- The Windows controller serves a dependency-free browser dashboard, samples its own host and accepts validated device reports. An independent agent uses the same sampling module. A polling UI keeps rendering when inference is unavailable.
- Psutil provides CPU, RAM, disk, uptime and network counters. A separate NVIDIA provider queries each GPU. The overview shows the first GPU’s utilization and VRAM and the highest reported GPU temperature across the node. Detail views list each GPU’s readings.
- SQLite stores time-stamped readings and generates bucketed history for the selected range. A periodic retention pass deletes expired samples. Saved devices reappear as offline until they report again.
- Agents use a persistent UUID and a shared bearer pairing key over HTTP. Optional UDP broadcast discovery returns only the controller port. The controller binds to loopback by default. LAN mode serves the dashboard to all clients who can reach the port and is intended for a trusted private network.
- The advisor sends a question, recent measured context and GPU headroom candidates to a configured local inference endpoint. The app supplies no model tools through direct Lemonade chat. GPU headroom ranks online, non-alerting devices with known VRAM and utilization by free VRAM and then current load. Model compatibility remains unverified.

