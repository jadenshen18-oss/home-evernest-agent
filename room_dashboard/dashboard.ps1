# Start, stop or check the room dashboard and its local speech server (FastFlowLM
# with Whisper on the NPU). Works offline.
#   .\room_dashboard\dashboard.ps1 start [-Port 8765] [-Open] [-NoFlm] [-FlmPort 52625] [-FlmModel qwen3vl-flash:4b]
#   .\room_dashboard\dashboard.ps1 stop
#   .\room_dashboard\dashboard.ps1 status
# Prints lines starting with OK, WARN or ERROR; exit code 0 = success, 1 = failure.
param(
    [Parameter(Position = 0)][ValidateSet('start', 'stop', 'status')][string]$Action = 'status',
    [int]$Port = 8765,
    [switch]$Open,
    [switch]$NoFlm,
    [int]$FlmPort = 52625,
    [string]$FlmModel = 'qwen3vl-flash:4b',
    [string]$SnapshotDir = 'C:\Users\qiaos\VLM'
)
$script = Join-Path $PSScriptRoot 'dashboard.py'
$pyArgs = @($script, $Action, '--port', $Port, '--flm-port', $FlmPort, '--flm-model', $FlmModel, '--snapshot-dir', $SnapshotDir)
if ($Open) { $pyArgs += '--open' }
if ($NoFlm) { $pyArgs += '--no-flm' }
& python @pyArgs
exit $LASTEXITCODE
