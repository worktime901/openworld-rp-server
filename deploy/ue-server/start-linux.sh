#!/usr/bin/env bash
# Start the cooked UE5 dedicated server (Linux build) for OpenWorld RP.
# Build it first on a UE5.4 machine:
#   RunUAT BuildCookRun -project=OpenWorldRP.uproject -platform=Linux \
#     -serverconfig=Development -build -cook -pak -stage \
#     -archivedirectory=./ServerBuild -map=/Game/Maps/MainCity
set -euo pipefail

SERVER_BIN="${1:-./ServerBuild/LinuxServer/OpenWorldRPServer}"
PORT="${PORT:-7777}"

if [[ ! -x "$SERVER_BIN" ]]; then
  echo "ERROR: dedicated server binary not found: $SERVER_BIN" >&2
  echo "Build it first (see the comment at the top of this script)." >&2
  exit 1
fi

# -nullrhi: headless server without rendering (saves VPS resources).
# -port: UDP game port clients connect to (open <IP>:7777 in the game).
# -log: write a log file for debugging.
exec "$SERVER_BIN" /Game/Maps/MainCity -port="$PORT" -nullrhi -log
