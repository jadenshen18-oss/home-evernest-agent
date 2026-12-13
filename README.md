# Home EverNest Agent

A local home-care dashboard for one person living at home: four room pictures, fall and
pain detection with Qwen on the laptop's NPU, spoken alerts from a talking avatar, and a
ChatGPT assistant that answers from the room-visit data and a private knowledge base.

- [room_dashboard/](room_dashboard/README.md): the dashboard (more detail on using it)
- [vlm/](vlm/README.md): the camera analysis and "help" detection scripts that feed it
- [data/](data/): room visit data and the scripts that generate it

## Run the app after the PC restarts

Nothing starts by itself after a restart.

**Quick start: one command.** In PowerShell, run:

```powershell
C:\Users\qiaos\claude\education_agent\start_all.ps1
```

There are **two camera boards**, each with its own IP address:

| Input | Board | Sends | Used by |
|---|---|---|---|
| `-home` | **Home EverNest board** (human detection) | its latest picture at `http://<ip>:7000/snapshot` (read every 3 s) | the Living Room picture and the fall/pain analysis |
| `-mmd` | **mmd pill-box camera board** | `pill-box` snapshots, "help" keyword | the pill-box watcher and the "help" detection |

**The mmd board is optional.** The mmd server, the pill-box watcher and the "help" detection
start only when you give an mmd address.

```powershell
C:\Users\qiaos\claude\education_agent\start_all.ps1 -home 192.168.1.3
```

starts the dashboard, Qwen and the fall/pain analysis only, and

```powershell
C:\Users\qiaos\claude\education_agent\start_all.ps1 -home 192.168.1.3 -mmd 192.168.1.4
```

also starts mmd and the "help" detection. With no addresses, `start_all.ps1` asks: first
the home board's address (**Enter** keeps the one in brackets, the last one used), then the
mmd board's (**Enter** means don't start mmd or the "help" detection).

The addresses are remembered for the next start and for `restart -Script …`. The mmd address
is only kept while mmd is in use: starting without `-mmd` forgets it, and there's no default
mmd address. If you start with a new address for one board while its scripts are running,
only that board's scripts are restarted.
To find a board's address, look it up in your router's list of connected devices, or in the
board's own Wi-Fi settings.

It starts the dashboard and Qwen (steps 1–3 below), with the two camera scripts and the mmd pill-box check
(`C:\Users\qiaos\MMD`: `server.py` and `watch_board.py`) in their own windows, and
opens the page. Then click the page once (step 4). To stop everything, run `start_all.ps1 stop`.

Stopping a script also closes its window, so windows don't pile up. If a script has crashed
and left its window open, the next `start_all.ps1` closes that window before opening a new one.
To restart just one script (and its window), e.g. after changing it:

```powershell
C:\Users\qiaos\claude\education_agent\start_all.ps1 restart -Script watch_board.py
```

`-Script` takes `human_detect_analyze.py`, `help_detect_alert.py`, `server.py` (mmd) or
`watch_board.py`; the dashboard and Qwen are left running. `stop -Script …` stops just that one.
If PowerShell says "running scripts is disabled", use
`powershell -ExecutionPolicy Bypass -File C:\Users\qiaos\claude\education_agent\start_all.ps1`.

The steps below do the same thing by hand, in order, in **PowerShell**.

### 0. Before you start

- Both **camera boards** (the Home EverNest board and the mmd pill-box board) are powered on
  and connected to your Wi-Fi. Note each one's IP address: `start_all.ps1` asks for them.
  Started by hand (steps 2 and 3), the scripts use `192.168.1.219` unless you first run
  `$env:BOARD_URL = "http://<Home EverNest board IP>:7000"` in that window.
- **FastFlowLM** is installed (the `flm` command) with the `qwen3vl-flash:4b` model.
- Your **OpenAI key** is in `C:\Users\qiaos\VLM\openai_key.txt` (used for ChatGPT answers).
- `room_dashboard\knowledge.md` (personal details for the assistant) is on this PC. It is kept out of git.
- Your speakers are on and not muted.

### 1. Start the dashboard and the Qwen model server

Open PowerShell and run:

```powershell
C:\Users\qiaos\claude\education_agent\room_dashboard\dashboard.ps1 start -Open
```

- This starts the dashboard web server and the Qwen model server on the NPU, then opens the page.
- Loading Qwen takes up to about a minute. Wait for both lines:
  - `OK dashboard started at http://127.0.0.1:8765/room_dashboard/`
  - `OK model server started at http://127.0.0.1:52625 (qwen3vl-flash:4b on the NPU, ...)`
- If PowerShell says "running scripts is disabled", run this instead:

```powershell
python C:\Users\qiaos\claude\education_agent\room_dashboard\dashboard.py start --open
```

### 2. Start the camera analysis (fall and pain detection)

Open a **new** PowerShell window, run the command below, and **leave the window open**:

```powershell
cd C:\Users\qiaos\VLM; python human_detect_analyze.py
```

- It should print `Getting snapshots from http://<board IP>:7000/snapshot`, then one line per analysed picture.
- Then one line every few seconds, for example `(3.2s) All Good | OK`.
- It needs step 1's model server, so always start step 1 first.

### 3. Start the "help" detection from the board

Open **another new** PowerShell window, run the command below, and leave it open:

```powershell
cd C:\Users\qiaos\VLM; python help_detect_alert.py
```

- It should print `Connected to http://<board IP>:7000, waiting for 'help' keyword detections...`

### 4. Open the dashboard and turn the voice on

1. In Chrome, use the tab that step 1 opened, or go to **http://127.0.0.1:8765/room_dashboard/**.
2. **Click anywhere on the page once.** Browsers keep a page silent until it has been clicked;
   the yellow "🔇 Voice alerts are OFF" bar disappears when the voice is on.

### 5. Check that everything works

- The four room pictures show (Living Room, Kitchen, Bedroom, Office).
- Under the Living Room picture, a live line like **"Qwen: All Good · 3.2 s · 08:36:36 PM"** updates every few seconds.
- Under the text box, click **💊 Check medicine again**: the result of the next pill-box check
  shows under the button within about 10 s. If today's dose is missed, the medicine view opens
  and the avatar speaks the warning. Click **Back to cameras** to return.
- To check the servers at any time:

```powershell
C:\Users\qiaos\claude\education_agent\room_dashboard\dashboard.ps1 status
```

### Stop everything

1. Press **Ctrl+C** in the windows from steps 2 and 3.
2. Then run:

```powershell
C:\Users\qiaos\claude\education_agent\room_dashboard\dashboard.ps1 stop
```

### If something goes wrong

| Problem | What to do |
|---|---|
| "running scripts is disabled" | Use the `python ...\dashboard.py start --open` command from step 1 (and `stop` / `status` the same way) |
| A script can't connect to its board | That board is off or not on Wi-Fi, or its IP address changed: turn it on, check its address, then run `start_all.ps1` and type the new address (or `-home` / `-mmd`) |
| The red banner shows but there's no voice | Click the page once (yellow bar); make sure the Chrome tab isn't muted |
| No "Qwen:" line, or "no new result" | Step 2's window must be running; look in it for errors |
| EverNest says it can't reach ChatGPT | Check the internet connection and `C:\Users\qiaos\VLM\openai_key.txt` |
| Port 8765 is already in use | Start with another port: `dashboard.ps1 start -Port 8766 -Open` |
