#!/bin/bash
set -e
cd -- "$(dirname -- "$0")"
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"

python="data/runtime/venv/bin/python"
if ! "$python" -c 'import sys; sys.exit(sys.version_info < (3, 12))' 2>/dev/null; then
    for candidate in python3.12 python3; do
        if command -v "$candidate" >/dev/null && "$candidate" -c 'import sys; sys.exit(sys.version_info < (3, 12))'; then
            "$candidate" -m venv data/runtime/venv
            break
        fi
    done
fi

if ! "$python" -c 'import sys; sys.exit(sys.version_info < (3, 12))' 2>/dev/null; then
    echo "StackPilot requires Python 3.12 or newer. Install Python and open this launcher again."
    exit 1
fi
if ! "$python" -c 'import psutil, fastapi, uvicorn' 2>/dev/null; then
    "$python" -m pip install -r requirements.txt
fi
exec "$python" launcher.py
