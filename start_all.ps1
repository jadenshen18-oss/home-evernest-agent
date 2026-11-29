# Start (or stop) the whole Home EverNest Agent with one command:
#   C:\Users\qiaos\claude\education_agent\start_all.ps1          start everything, open the page
#   C:\Users\qiaos\claude\education_agent\start_all.ps1 stop     stop everything
# Starts the dashboard and the Qwen model server, then the camera analysis and the "help"
# detection scripts, each in its own PowerShell window (close a window to stop that script).
# Anything already running is left as it is, so running this twice is harmless.
param([ValidateSet('start', 'stop')][string]$Action = 'start')

$dashboard = Join-Path $PSScriptRoot 'room_dashboard\dashboard.py'
$vlm = 'C:\Users\qiaos\VLM'
$scripts = 'human_detect_analyze.py', 'help_detect_alert.py'

function Get-ScriptProcess($name) {
    Get-CimInstance Win32_Process -Filter "name='python.exe'" |
        Where-Object { $_.CommandLine -like "*$name*" }
}

if ($Action -eq 'stop') {
    foreach ($s in $scripts) {
        Get-ScriptProcess $s | ForEach-Object {
            Stop-Process -Id $_.ProcessId -Force
            Write-Host "OK stopped $s (pid $($_.ProcessId))"
        }
    }
    python $dashboard stop
    exit $LASTEXITCODE
}

# 1. Dashboard + Qwen model server (waits until Qwen is loaded, up to about a minute).
python $dashboard start --open
if ($LASTEXITCODE -ne 0) { Write-Host 'ERROR dashboard did not start; see the lines above'; exit 1 }

# 2 and 3. Camera analysis and "help" detection, each in a window left open.
foreach ($s in $scripts) {
    if (Get-ScriptProcess $s) { Write-Host "OK $s already running"; continue }
    Start-Process powershell -WorkingDirectory $vlm -ArgumentList '-NoExit', '-Command', "`$host.UI.RawUI.WindowTitle = '$s'; python -u $s"
    Write-Host "OK started $s in a new window"
}
Write-Host 'Click the dashboard page once to turn the voice on.'
