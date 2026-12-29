# Start the cooked UE5 dedicated server (Windows build) for OpenWorld RP.
# Build it first on a UE5.4 machine:
#   RunUAT.bat BuildCookRun -project=OpenWorldRP.uproject -platform=Win64 `
#     -serverconfig=Development -build -cook -pak -stage `
#     -archivedirectory=.\ServerBuild -map=/Game/Maps/MainCity
param(
    [string]$ServerBin = ".\ServerBuild\WindowsServer\OpenWorldRPServer.exe",
    [int]$Port = 7777
)

if (-not (Test-Path $ServerBin)) {
    Write-Error "Dedicated server binary not found: $ServerBin (build it first, see header of this script)."
    exit 1
}

# -nullrhi: headless server without rendering. Clients connect with: open <IP>:$Port
& $ServerBin /Game/Maps/MainCity "-port=$Port" -nullrhi -log
