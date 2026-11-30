# Start (or stop) the whole Home EverNest Agent with one command:
#   C:\Users\qiaos\claude\education_agent\start_all.ps1          start everything, open the page
#   C:\Users\qiaos\claude\education_agent\start_all.ps1 stop     stop everything
#   C:\Users\qiaos\claude\education_agent\start_all.ps1 restart -Script watch_board.py
#                                                                restart one script (window too)
# Starts the dashboard and the Qwen model server, then the camera analysis, the "help"
# detection, and the pill-box check (mmd server + watcher), each in its own PowerShell window
# (close a window to stop that script).
# Stopping a script also closes its window, and starting one first closes an old window whose
# script has ended (e.g. after a crash), so windows don't pile up.
# Anything already running is left as it is, so running this twice is harmless.
param([ValidateSet('start', 'stop', 'restart')][string]$Action = 'start',
      [string]$Script = '')   # only this script (e.g. watch_board.py); the dashboard is left alone

$dashboard = Join-Path $PSScriptRoot 'room_dashboard\dashboard.py'
$vlm = 'C:\Users\qiaos\VLM'
$mmd = 'C:\Users\qiaos\MMD'
# script -> folder it runs in. The mmd watcher waits for the mmd server (about 20 s to load).
$folders = [ordered]@{
    'human_detect_analyze.py' = $vlm
    'help_detect_alert.py'    = $vlm
    'server.py'               = $mmd   # mmd marker/pill model, http://127.0.0.1:8000
    'watch_board.py'          = $mmd   # pill box: checks a board snapshot every 10 s
}
$scripts = @($folders.Keys)
if ($Script) {
    if (-not $folders.Contains($Script)) { Write-Host "ERROR unknown script '$Script'; use one of: $($scripts -join ', ')"; exit 1 }
    $scripts = @($Script)
}

function Get-Title($name) { if ($folders[$name] -eq $mmd) { "mmd $name" } else { $name } }

function Get-ScriptProcess($name) {
    # The mmd scripts are started by full path, so "server.py" never matches another program.
    $pattern = if ($folders[$name] -eq $mmd) { "*$mmd\$name*" } else { "*$name*" }
    Get-CimInstance Win32_Process -Filter "name='python.exe'" |
        Where-Object { $_.CommandLine -like $pattern }
}

function Get-ScriptWindow($name) {
    # Only the windows this script opened (titled after the script); never your own PowerShell windows.
    $title = Get-Title $name
    Get-CimInstance Win32_Process -Filter "name='powershell.exe'" |
        Where-Object { $_.CommandLine -like "*-NoExit*WindowTitle = '$title'*" }
}

function Stop-Script($name) {
    # The window and everything running in it (taskkill /T: the script and the processes it started).
    foreach ($w in @(Get-ScriptWindow $name)) {
        taskkill /PID $w.ProcessId /T /F *> $null
        Write-Host "OK stopped $name and closed its window (pid $($w.ProcessId))"
    }
    # A copy started by hand in another window: stop just the script, leave that window open.
    foreach ($p in @(Get-ScriptProcess $name)) {
        Stop-Process -Id $p.ProcessId -Force -ErrorAction SilentlyContinue
        Write-Host "OK stopped $name (pid $($p.ProcessId))"
    }
}

function Start-Script($name) {
    if (Get-ScriptProcess $name) { Write-Host "OK $name already running"; return }
    # An old window whose script has ended (e.g. it crashed): close it rather than open another.
    foreach ($w in @(Get-ScriptWindow $name)) {
        Stop-Process -Id $w.ProcessId -Force -ErrorAction SilentlyContinue
        Write-Host "OK closed an old $name window (its script had ended)"
    }
    $folder = $folders[$name]
    $target = if ($folder -eq $mmd) { "$mmd\$name" } else { $name }
    $title = Get-Title $name
    Start-Process powershell -WorkingDirectory $folder -ArgumentList '-NoExit', '-Command', "`$host.UI.RawUI.WindowTitle = '$title'; python -u $target"
    Write-Host "OK started $title in a new window"
}

if ($Action -in 'stop', 'restart') {
    foreach ($s in $scripts) { Stop-Script $s }
    if (-not $Script -and $Action -eq 'stop') { python $dashboard stop; exit $LASTEXITCODE }
    if ($Action -eq 'stop') { exit 0 }
    Start-Sleep -Seconds 1
}

# 1. Dashboard + Qwen model server (waits until Qwen is loaded, up to about a minute).
if (-not $Script) {
    python $dashboard start --open
    if ($LASTEXITCODE -ne 0) { Write-Host 'ERROR dashboard did not start; see the lines above'; exit 1 }
}

# 2-5. Camera analysis, "help" detection, mmd server and pill-box watcher, each in a window left open.
foreach ($s in $scripts) { Start-Script $s }
if (-not $Script) { Write-Host 'Click the dashboard page once to turn the voice on.' }
