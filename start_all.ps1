# Start (or stop) the whole Home EverNest Agent with one command:
#   C:\Users\qiaos\claude\education_agent\start_all.ps1          start everything, open the page
#   C:\Users\qiaos\claude\education_agent\start_all.ps1 stop     stop everything
#   C:\Users\qiaos\claude\education_agent\start_all.ps1 restart -Script watch_board.py
#                                                                restart one script (window too)
# The three boards have fixed addresses (change them below if a board's IP changes):
#   home: human detection board, 192.168.1.4 (its /snapshot picture): human_detect_analyze.py
#   mmd:  pill-box camera board, 192.168.1.219 ("pill-box" snapshots): watch_board.py
#   help: bedroom board, 192.168.1.19 (hears "help", sends pictures): help_detect_alert.py
# Starts the dashboard and the Qwen model server, then the camera analysis, the "help"
# detection, and the pill-box check (mmd server + watcher), each in its own PowerShell window
# (close a window to stop that script).
# Stopping a script also closes its window, and starting one first closes an old window whose
# script has ended (e.g. after a crash), so windows don't pile up.
# Anything already running is left as it is, so running this twice is harmless.
param([string]$Action = 'start',   # start, stop or restart
      [string]$Script = '')        # only this script (e.g. watch_board.py); the dashboard is left alone

if ($Action -notin 'start', 'stop', 'restart') {
    Write-Host "ERROR unknown command '$Action'; use start, stop or restart"; exit 1
}

# ---- the boards' addresses (port 7000) ------------------------------------------
$HomeUrl = 'http://192.168.1.4:7000'     # home: human detection board
$MmdUrl  = 'http://192.168.1.219:7000'   # mmd: pill-box camera board
$HelpUrl = 'http://192.168.1.19:7000'    # help: bedroom board ("help" keyword + picture)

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
# The scripts that connect to a board get its address as BOARD_URL.
$boardUrls = @{
    'human_detect_analyze.py' = $HomeUrl
    'watch_board.py'          = $MmdUrl
    'help_detect_alert.py'    = $HelpUrl
}
function Get-ScriptBoardUrl($name) { if ($boardUrls.Contains($name)) { $boardUrls[$name] } else { '' } }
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
    # Make sure it's really all gone before anything new starts: wait up to 5 s, then force
    # whatever is left (a window or process that didn't exit), and say so.
    $deadline = (Get-Date).AddSeconds(5)
    while ((@(Get-ScriptWindow $name) + @(Get-ScriptProcess $name)).Count -and (Get-Date) -lt $deadline) {
        Start-Sleep -Milliseconds 300
    }
    $left = @(Get-ScriptWindow $name) + @(Get-ScriptProcess $name)
    foreach ($p in $left) {
        taskkill /PID $p.ProcessId /T /F *> $null
        Write-Host "WARN $name`: pid $($p.ProcessId) hadn't exited after 5 s; forced it closed"
    }
}

function Show-ScriptWindows {
    # One window per running script is expected; anything else would show up here.
    $all = Get-CimInstance Win32_Process
    $wins = @($all | Where-Object { $_.Name -eq 'powershell.exe' -and $_.CommandLine -like "*-NoExit*WindowTitle = '*" })
    $titles = foreach ($w in $wins) { if ($w.CommandLine -match "WindowTitle = '([^']+)'") { $Matches[1] } }
    Write-Host "Script windows open: $($wins.Count)$(if ($titles) { ' (' + ($titles -join ', ') + ')' })"
    $dupes = @($titles | Group-Object | Where-Object { $_.Count -gt 1 } | ForEach-Object { $_.Name })
    if ($dupes) { Write-Host "WARN more than one window for: $($dupes -join ', ')" }
}

function Start-Script($name) {
    if (Get-ScriptProcess $name) { Write-Host "OK $name already running"; return }
    # An old window whose script has ended (e.g. it crashed): close it rather than open another.
    foreach ($w in @(Get-ScriptWindow $name)) {
        taskkill /PID $w.ProcessId /T /F *> $null
        Write-Host "OK closed an old $name window (its script had ended)"
    }
    $folder = $folders[$name]
    $target = if ($folder -eq $mmd) { "$mmd\$name" } else { $name }
    $title = Get-Title $name
    # BOARD_URL tells the script which camera board to connect to (only the board scripts use it).
    $url = Get-ScriptBoardUrl $name
    Start-Process powershell -WorkingDirectory $folder -ArgumentList '-NoExit', '-Command', "`$env:BOARD_URL = '$url'; `$host.UI.RawUI.WindowTitle = '$title'; python -u $target"
    $where = if ($url) { " (board $url)" } else { '' }
    Write-Host "OK started $title in a new window$where"
}

if ($Action -in 'stop', 'restart') {
    foreach ($s in $scripts) { Stop-Script $s }
    if (-not $Script -and $Action -eq 'stop') { python $dashboard stop; $code = $LASTEXITCODE; Show-ScriptWindows; exit $code }
    if ($Action -eq 'stop') { Show-ScriptWindows; exit 0 }
}

# 1. Dashboard + Qwen model server (waits until Qwen is loaded, up to about a minute).
if (-not $Script) {
    python $dashboard start --open
    if ($LASTEXITCODE -ne 0) { Write-Host 'ERROR dashboard did not start; see the lines above'; exit 1 }
}

# 2-5. Camera analysis, "help" detection, mmd server and pill-box watcher, each in a window left open.
foreach ($s in $scripts) { Start-Script $s }
Show-ScriptWindows
if (-not $Script) { Write-Host 'Click the dashboard page once to turn the voice on.' }
