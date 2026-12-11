# StackPilot AI prototype verification

| Check | Result |
| --- | --- |
| Python 3.12.10 environment and Setup.cmd | Passed |
| Python module compilation and JavaScript syntax | Passed |
| Dashboard and assets served through FastAPI | Passed |
| Dashboard and agent ingestion over a real loopback HTTP listener | Passed |
| Live CPU, RAM and NVIDIA RTX 3050 Laptop GPU readings | Passed |
| Whole-system power unavailable on the test host | Returned N/A independently of NVIDIA board power |
| Agent credential rejection, validation and accepted sample | Passed |
| SQLite history and current temperature alert | Passed |
| GPU headroom endpoint | Passed |
| Chat request context and response handling | Passed with a mocked inference backend |
| Chat when inference is unavailable | Passed with an injected outage |
| Live GAIA/Lemonade reply | Pending. Port 13305 did not respond during verification |
| Automatic discovery and separate physical agents | Pending physical LAN verification |
| Visual browser comparison with the reference | Pending |

