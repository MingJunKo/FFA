#!/usr/bin/env bash
# Pull latest Baltic data, then serve the dashboard on http://localhost:8765
cd "$(dirname "$0")"
python3 fetch_baltic.py "$@" && python3 -m http.server 8765
