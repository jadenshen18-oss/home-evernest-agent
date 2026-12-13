# Start (or stop) the whole Home EverNest Agent with one command:
#   C:\Users\qiaos\claude\education_agent\start_all.ps1          start everything, open the page
#                                                                (asks for both boards' IPs;
#                                                                 Enter keeps the last ones)
#   C:\Users\qiaos\claude\education_agent\start_all.ps1 -home 192.168.1.3
#                                                                start without mmd
#   C:\Users\qiaos\claude\education_agent\start_all.ps1 -home 192.168.1.3 -mmd 192.168.1.4
#                                                                start with mmd too
#                                                                (-home: human detection board,
#                                                                 -mmd: mmd pill-box camera board;
#                                                                 mmd starts only when -mmd is given)
#   C:\Users\qiaos\claude\education_agent\start_all.ps1 stop     stop everything
#   C:\Users\qiaos\claude\education_agent\start_all.ps1 restart -Script watch_board.py
#                                                                restart one script (window too)
# Two camera boards:
#   -home: human detection board ("human-detector" snapshots): human_detect_analyze.py
#   -mmd:  mmd pill-box camera board ("pill-box" snapshots, "help" keyword): watch_board.py,
#          help_detect_alert.py (with the mmd server, these start only when -mmd is given)
# Their IPs are remembered (.home_board_ip / .mmd_board_ip next to this script) for later
# starts and restarts.
# Starts the dashboard and the Qwen model server, then the camera analysis, the "help"
# detection, and the pill-box check (mmd server + watcher), each in its own PowerShell window
# (close a window to stop that script).
# Stopping a script also closes its window, and starting one first closes an old window whose
# script has ended (e.g. after a crash), so windows don't pile up.
# Anything already running is left as it is, so running this twice is harmless.
# -home / -mmd are short names for -HomeIp / -MmdIp ($HOME is taken by PowerShell itself).
# A port can be added (192.168.1.4:7000); otherwise 7000 is used.
param([string]$Action = 'start',   # start, stop or restart
      [string]$Script = '',        # only this script (e.g. watch_board.py); the dashboard is left alone
      [Alias('home')][string]$HomeIp = '',   # human detection board ("human-detector"), e.g. 192.168.1.3
      [Alias('mmd')][string]$MmdIp = '')     # mmd pill-box camera board ("pill-box"), e.g. 192.168.1.4

if ($Action -notin 'start', 'stop', 'restart') {
    Write-Host "ERROR unknown command '$Action'; use start, stop or restart (board IPs go in -home / -mmd)"; exit 1
}

# ---- the two camera boards' addresses ---------------------------------------------------
$ipPattern = '^(\d{1,3}\.){3}\d{1,3}(:\d{1,5})?$'
$askIps = $Action -eq 'start' -and -not $Script     # a full start asks; restarts reuse the saved IPs

function Get-BoardIp($label, $given, $file, $default) {
    # Returns @(ip, changed). Given > typed in > remembered > default; the result is remembered.
    $path = Join-Path $PSScriptRoot $file
    $saved = if (Test-Path $path) { (Get-Content $path -Raw).Trim() } else { '' }
    if (-not $saved) { $saved = $default }
    $ip = $given
    if (-not $ip -and $askIps) {
        try { $ip = (Read-Host "$label IP address [$saved]").Trim() } catch { }   # can't ask: use saved
    }
    if (-not $ip) { $ip = $saved }
    if ($ip -notmatch $ipPattern -or ($ip.Split(':')[0].Split('.') | Where-Object { [int]$_ -gt 255 })) {
        Write-Host "ERROR $label`: '$ip' isn't an IP address like 192.168.1.4"; exit 1
    }
    $ip = $ip -replace ':7000$', ''          # 7000 is the default port: same board either way
    Set-Content -Path $path -Value $ip -Encoding ascii
    return @($ip, ($ip -ne $saved))
}
function Get-Url($ip) { if ($ip -match ':\d+$') { "http://$ip" } else { "http://${ip}:7000" } }

$HomeIp, $homeChanged = Get-BoardIp 'home: human detection board' $HomeIp '.home_board_ip' '192.168.1.219'
$HomeUrl = Get-Url $HomeIp
Write-Host "home (human detection) board: $HomeUrl"

# mmd is optional: its server, watcher and "help" detection start only when an mmd board IP is
# given (-mmd, or typed at the question below). There's no default mmd IP. A full start without
# one forgets any saved mmd IP, so an old address is never reused; while mmd is in use, its IP is
# remembered for restarting one of its scripts.
$mmdFile = Join-Path $PSScriptRoot '.mmd_board_ip'
$savedMmd = if (Test-Path $mmdFile) { (Get-Content $mmdFile -Raw).Trim() } else { '' }
$fullStart = $Action -eq 'start' -and -not $Script
if (-not $MmdIp -and $askIps) {
    try { $MmdIp = (Read-Host 'mmd: pill-box camera board IP address (Enter = do not start mmd or help detection)').Trim() } catch { }
}
if (-not $MmdIp -and -not $fullStart) { $MmdIp = $savedMmd }   # stop / restart: the mmd IP in use, if any
$useMmd = [bool]$MmdIp
$mmdChanged = $false; $MmdUrl = ''
if ($useMmd) {
    $MmdIp, $mmdChanged = Get-BoardIp 'mmd: pill-box camera board' $MmdIp '.mmd_board_ip' ''
    $MmdUrl = Get-Url $MmdIp
    Write-Host "mmd (pill-box camera) board:  $MmdUrl"
} elseif ($fullStart) {
    Remove-Item $mmdFile -ErrorAction SilentlyContinue      # mmd not in use: forget its old IP
    Write-Host 'mmd and help detection: not started (no mmd board IP given)'
}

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
# The scripts that connect to a camera board, and which one (they get its address as BOARD_URL).
$homeScripts = @('human_detect_analyze.py')
$mmdScripts = 'help_detect_alert.py', 'watch_board.py'
# Started only when an mmd board IP is given (the mmd board's scripts and the mmd model server).
$mmdOnly = $mmdScripts + 'server.py'
function Get-ScriptBoardUrl($name) {
    if ($name -in $homeScripts) { $HomeUrl } elseif ($name -in $mmdScripts) { $MmdUrl } else { '' }
}
$scripts = @($folders.Keys)
if ($Script) {
    if (-not $folders.Contains($Script)) { Write-Host "ERROR unknown script '$Script'; use one of: $($scripts -join ', ')"; exit 1 }
    if ($Action -ne 'stop' -and $Script -in $mmdOnly -and -not $useMmd) {
        Write-Host "ERROR $Script needs the mmd board: add -mmd <ip>"; exit 1
    }
    $scripts = @($Script)
} elseif ($Action -eq 'start' -and -not $useMmd) {
    $scripts = @($scripts | Where-Object { $_ -notin $mmdOnly })   # no mmd server, watcher or help detection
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

# A board's IP changed since last time: its scripts already running still use the old
# address, so restart them with the new one (the other board's scripts are left alone).
if ($Action -eq 'start') {
    $moved = @()
    if ($homeChanged) { $moved += $homeScripts }
    if ($mmdChanged) { $moved += $mmdScripts }
    $stale = @($scripts | Where-Object { $_ -in $moved -and (Get-ScriptProcess $_) })
    if ($stale) {
        Write-Host "Board IP changed: restarting $($stale -join ', ')"
        foreach ($s in $stale) { Stop-Script $s }
    }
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
