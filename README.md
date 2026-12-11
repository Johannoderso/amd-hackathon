# StackPilot AI

Monitor. Analyze. Optimize.

## Start the dashboard

1. Run `Setup.cmd`.
2. Run `Start.cmd` and leave its window open.
3. Open http://127.0.0.1:8080/.

The dashboard starts in live mode. Open **Settings → Simulated demo** for four sample machines. The AI assistant uses live telemetry in either view. Open a device panel for details or use **Analytics** and the history selector. Whole-system power and unavailable readings display N/A. Check **Energy** for measured NVIDIA board power.

## Connect simulated AMD devices

Start the controller and leave **Simulated demo** unchecked. In a separate terminal in the project folder run `python simulate_amd.py`. The Ryzen laptop, Radeon desktop and Radeon workstation join the live dashboard one by one. Use `--profile laptop`, `--profile desktop` or `--profile workstation` to connect one device on cue. Use `--stagger 8` to change the gap between joins. Stop an agent with Ctrl+C. Its device becomes offline after the controller's heartbeat timeout.

Open a simulated device and select **Run test task** to send it a 480-token workload. The agent reports job progress and changing GPU telemetry until the task completes. Hardware, timing and token counts are synthetic. Test tasks are stored in memory and can only be started from the controller PC.

For integration, find simulated devices in `GET /api/devices` by their `simulation` field. Send `POST /api/simulation/tasks` with `{"device_id": "<device UUID>", "tokens": 480}` and read `GET /api/simulation/tasks` for queued, running and completed states. Each device handles one test task at a time.

## Local assistant

Start the existing Lemonade server with the required model already available. The default API base is `http://localhost:13305/api/v1`. Change it with `STACKPILOT_LEMONADE` if Lemonade runs on a separate machine. StackPilot uses the installed GAIA SDK's inference client when available. Set `STACKPILOT_AI_ENGINE=lemonade` to call Lemonade directly. Select a model in the dashboard settings. Chat is served only to browsers on the controller PC.

## Add a Windows agent

On the controller, run these commands from PowerShell in the project folder. Use a trusted private LAN. Any device that can reach the dashboard port can read its telemetry. Agent pairing keys travel over HTTP.

```powershell
$env:STACKPILOT_HOST = "0.0.0.0"
$env:STACKPILOT_DISCOVERY_PORT = "8081"
.\Start.cmd
```

Open TCP port 8080 and UDP port 8081 on the Windows private firewall profile if needed. Copy the project source and scripts to the agent machine and run `Setup.cmd`. Then run `Start-Agent.cmd --controller http://CONTROLLER-IP:8080`. Run `Start-Agent.cmd` without arguments for broadcast discovery. Enter the key from the controller’s `data\pairing.key` when prompted. Keep that key private. The agent retries after interruption.

## Controller environment variables

| Variable | Default | Purpose |
| --- | --- | --- |
| STACKPILOT_HOST | 127.0.0.1 | Listener address |
| STACKPILOT_PORT | 8080 | HTTP listener port |
| STACKPILOT_DISCOVERY_PORT | 0 | UDP discovery port. Zero disables discovery |
| STACKPILOT_INTERVAL | 3 | Local sampling interval in seconds |
| STACKPILOT_RETENTION_DAYS | 7 | Telemetry storage window |
| STACKPILOT_GPU_ALERT | 85 | GPU temperature alert threshold in °C |
| STACKPILOT_LEMONADE | http://localhost:13305/api/v1 | Local inference endpoint |

See PROGRESS.md for the prototype scope and TEST_RESULTS.md for verification.

