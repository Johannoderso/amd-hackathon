# StackPilot AI

Monitor. Analyze. Optimize.

## Start the dashboard

- **Windows:** Double-click `Start.cmd`. It runs setup on first launch.
- **macOS:** Double-click `Start StackPilot.command` in Finder. On a new Mac, install Python 3.12 or newer first.

The launcher opens StackPilot in your default browser. If it starts the controller, leave that terminal window open while you use the dashboard. Opening the launcher again reuses the running controller. You can create a desktop shortcut to `Start.cmd` or a Finder alias to `Start StackPilot.command`.

Theme, selected model, simulation mode and history range are saved in the current browser profile. Recorded telemetry is stored by the controller in `data/telemetry.sqlite3` and retained according to the configured retention period.

The dashboard starts in live mode. **Device capacity**, **History**, and the AI assistant use telemetry from the controller and connected agents. In **History**, select a time range, device and metric. Open a device for available measurements such as power. Expand **Technical details** for disk and network data. Network rates use the change in host byte counters between consecutive reports.

The **Devices** page summarizes the last 24 hours of measured activity. Energy is integrated between consecutive power samples and displayed separately for the whole system and GPU boards. Token totals come from runtime usage reports for StackPilot chat, summaries and benchmarks. Benchmark throughput uses output tokens per end-to-end second. The activity summary excludes simulated workloads and indicates when readings are missing.

## Bottlenecks, weekly report and model recommendations

Open **History** to see potential bottlenecks, run timings, and device and model recommendations. An episode requires at least 60 seconds of consecutive high readings. Missing samples break an episode. Thresholds indicate resource pressure. Measured and simulated findings are labeled separately.

Choose **Last 7 days** or **Last 15 minutes** and select **Generate AI summary** to run the local assistant on the measured report. The report displays the recorded time range. Start Lemonade and choose an installed assistant model in **Settings** first.

For a reproducible comparison, choose **Text**, get a recommendation, then select an installed controller model and click **Run text benchmark**. On a paired Windows PC with Lemonade running, start the same text benchmark from a second terminal:

```powershell
.\Start-Agent.cmd --controller http://CONTROLLER-IP:8080 --benchmark-model Qwen3.5-2B-Text-GGUF
```

Replace the model name with one installed on that PC. Keep the regular agent running to receive live recommendations. The benchmark records elapsed request time, including model loading when it occurs, and whether Lemonade returned text. StackPilot uses up to 30 days of results to rank compatible online devices, with current load and failures included. Image understanding recommendations come from reported model capabilities and current load. Apply a recommendation by selecting the suggested model on the chosen PC.

## AMD demo mode

For the projector, open **AMD Demo Mode → Start failover demo**. When the stage says **Your move**, choose **Trigger heat spike**. The Ryzen 7 enters a simulated thermal hold, and the Ryzen 9 finishes the reassigned festival task. **Replay** resets the stage. This prepared replay runs on the controller alone. Press **Full screen** in AMD Demo Mode before opening the stage to fill the display.

Open **AMD Demo Mode** to run the festival scenario. **Plan & run locally** sends the current brief to the configured local model, maps its tasks to the AMD profiles and executes each task at the controller. Task results appear as they complete. The AMD assignment is a simulation. The results are real model output. **Replay festival example** loads the prepared scenario without a model server. **Trigger heat spike** puts the simulated Ryzen 7 desktop on thermal hold and reroutes its assigned work. **Run tasks on controller** executes the active route. **Test virtual agents** sends each assignment as a synthetic 240-token workload to the connected agents and shows their state changes. **View measured history** opens the controller's recorded data.

## Connect simulated AMD devices

Start the controller. In a separate terminal in the project folder run `python simulate_amd.py`. The Ryzen 5 laptop, Ryzen 7 desktop and Ryzen 9 workstation join the live dashboard one by one. Use `--profile laptop`, `--profile desktop` or `--profile workstation` to connect one device on cue. Use `--stagger 8` to change the gap between joins. Stop an agent with Ctrl+C. Its device becomes offline after the controller's heartbeat timeout.

Select **Run simulated task** next to a connected simulated device to send it a 480-token workload. The device row shows when the test is queued, running and completed. The agent reports changing GPU telemetry during the test. Hardware, timing and token counts are synthetic. Test tasks are stored in memory and can only be started from the controller PC.

For integration, find simulated devices in `GET /api/devices` by their `simulation` field. Send `POST /api/simulation/tasks` with `{"device_id": "<device UUID>", "tokens": 480}` and read `GET /api/simulation/tasks` for queued, running and completed states. Each device handles one test task at a time.

Open **Device capacity** and select **Send task to N devices** to split one 960-token task across every free simulated device. Each device receives a share in proportion to its simulated throughput. For integration, send `POST /api/simulation/tasks/distributed` with `{"tokens": 960}`. Add `"device_ids": ["<UUID>", "<UUID>"]` to choose the targets. The request needs at least two free simulated devices. Jobs from one distributed task share a `group` value in `GET /api/simulation/tasks`.

## Local assistant

Start the existing Lemonade server with the required model already available. The default API base is `http://localhost:13305/api/v1`. Change it with `STACKPILOT_LEMONADE` if Lemonade runs on a separate machine. StackPilot uses the installed GAIA SDK's inference client when available. Set `STACKPILOT_AI_ENGINE=lemonade` to call Lemonade directly. Select a model in the dashboard settings. Chat is served only to browsers on the controller PC. Before answering, the assistant asks the model whether the question needs device measurements. Full telemetry is sent only for those questions, so greetings and general explanations return faster. If that check fails or is unclear, telemetry is sent.

For a different OpenAI-compatible local model server, set `STACKPILOT_AI_ENGINE=openai`, set `STACKPILOT_LEMONADE` to its `/v1` URL and set `STACKPILOT_MODEL_OVERRIDE` to the server's model identifier. The override applies to assistant chat and demo planning and execution. This mode sends a JSON schema when asking for a plan.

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

