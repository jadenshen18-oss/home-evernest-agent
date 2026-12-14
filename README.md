# Home EverNest Agent

A local home-care dashboard for one person living at home. It shows four room pictures,
detects falls and pain with Qwen on the laptop's NPU, listens for calls for help, watches the
weekly pill box to catch missed medicine, and has a talking avatar that speaks every alert. A
ChatGPT assistant answers typed questions from the room-visit data, a private knowledge base
and the web.

- [room_dashboard/](room_dashboard/README.md): the dashboard (more detail on using it)
- [vlm/](vlm/): the camera analysis and "help" detection scripts that feed it
- [data/](data/): room visit data and the scripts that generate it
- [mmd/](mmd/README.md): the pill-box medicine monitor (marker and pill detection, missed-medicine
  check). The copies that run live in `C:\Users\qiaos\MMD`; `start_all.ps1` starts them
  together with the rest. The model weights and the Roboflow key are not in git: see the mmd README.

## What it does

| Part | What happens |
|---|---|
| **Room pictures** | Living Room, Kitchen, Bedroom and Office tiles. The Living Room picture is read from the home camera board every 3 s. |
| **Fall and pain detection** | Each Living Room picture goes to Qwen (on the NPU). A fall or pain raises a red banner and a spoken alert. The live verdict shows under the Living Room picture. |
| **Help detection** | Saying "help" near the mmd board's microphone raises an urgent alert, spoken every time, and flashes the Bedroom help picture. |
| **Medicine check (mmd)** | The pill-box camera's pictures are checked every 10 s by the mmd marker/pill model. It finds the 6 compartments (one per weekday; Monday and Sunday share compartment 1) and counts the pills. If today's dose is missed (morning: 2 pills left after 10:00; evening: any pill left after 20:00), the avatar says so once and the dashboard shows the medicine view with the checked photo for one minute, then goes back to the camera view by itself. While still missed, it repeats every 30 minutes. |
| **Home-page buttons** | **💊 Check medicine again** checks the next pill-box picture at once. **📊 Check wellbeing** shows the bedroom and kitchen visit charts with a meal reminder. |
| **Assistant** | Type a question and press Enter; EverNest answers out loud (ChatGPT `gpt-5.4-mini`, with web search). Voice input is off: questions are typed. |
| **Other** | `communication aid` (record speech, show and speak a Mandarin translation), `test memory games`, `test calendar`. |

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
| `-mmd` | **mmd pill-box camera board** | `pill-box` snapshots, "help" keyword | the medicine check and the "help" detection |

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
only that board's scripts are restarted. To find a board's address, look it up in your
router's list of connected devices, or in the board's own Wi-Fi settings.

`start_all.ps1` starts the dashboard and Qwen, then each script in its own PowerShell window,
and opens the page. Then **click the page once** to turn the voice on (browsers keep a page
silent until it has been clicked). To stop everything:

```powershell
C:\Users\qiaos\claude\education_agent\start_all.ps1 stop
```

Stopping a script also closes its window, and `start_all.ps1` waits until old windows have
really closed before starting new ones. After each start, restart or stop it prints how many
script windows are open. To restart just one script (and its window), e.g. after changing it:

```powershell
C:\Users\qiaos\claude\education_agent\start_all.ps1 restart -Script watch_board.py
```

`-Script` takes `human_detect_analyze.py`, `help_detect_alert.py`, `server.py` (mmd) or
`watch_board.py`; the dashboard and Qwen are left running. `stop -Script …` stops just that one.
If PowerShell says "running scripts is disabled", use
`powershell -ExecutionPolicy Bypass -File C:\Users\qiaos\claude\education_agent\start_all.ps1`.

## Start it by hand, step by step

The steps below do the same as `start_all.ps1`, in order, in **PowerShell**.

### 0. Before you start

- The **camera boards** are powered on and connected to your Wi-Fi: the Home EverNest board,
  and the mmd pill-box board if you use the medicine check and "help" detection. Note their
  IP addresses.
- **FastFlowLM** is installed (the `flm` command) with the `qwen3vl-flash:4b` model.
- Your **OpenAI key** is in `C:\Users\qiaos\VLM\openai_key.txt` (used for ChatGPT answers).
- `room_dashboard\knowledge.md` holds the made-up household details the assistant answers from (address, doctor, family). Edit it to match your own.
- For the medicine check: the mmd project is set up in `C:\Users\qiaos\MMD` (its README
  explains the model and the Roboflow key).
- Your speakers are on and not muted.

Started by hand, each board script reads its board's address from `BOARD_URL`. Set it in that
window first, e.g. `$env:BOARD_URL = "http://192.168.1.3:7000"`; otherwise `192.168.1.219` is used.

### 1. Start the dashboard and the Qwen model server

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

### 2. Fall and pain detection (home board)

In a **new** PowerShell window, left open:

```powershell
cd C:\Users\qiaos\VLM; $env:BOARD_URL = "http://<home board IP>:7000"; python human_detect_analyze.py
```

- It prints `Getting snapshots from http://<home board IP>:7000/snapshot`, then one line per
  analysed picture, for example `(3.2s) All Good | OK`.
- It needs step 1's model server, so always start step 1 first.

### 3. "Help" detection (mmd board)

In **another new** PowerShell window, left open:

```powershell
cd C:\Users\qiaos\VLM; $env:BOARD_URL = "http://<mmd board IP>:7000"; python help_detect_alert.py
```

- It prints `Connected to http://<mmd board IP>:7000, waiting for 'help' keyword detections...`

### 4. Medicine check (mmd board)

Two more windows: first the mmd model server (wait for `mmd running at http://127.0.0.1:8000`,
about 20 s), then the pill-box watcher:

```powershell
cd C:\Users\qiaos\MMD; python server.py
```

```powershell
cd C:\Users\qiaos\MMD; $env:BOARD_URL = "http://<mmd board IP>:7000"; python watch_board.py
```

The watcher prints one line per checked picture, e.g.
`Tuesday 21:00: compartment 2 (top right) has 2 pills left. 12 markers, 12 pills -> missed`.

### 5. Open the dashboard and turn the voice on

1. In Chrome, use the tab that step 1 opened, or go to **http://127.0.0.1:8765/room_dashboard/**.
2. **Click anywhere on the page once.** The yellow "🔇 Voice alerts are OFF" bar disappears
   when the voice is on.

### 6. Check that everything works

- The four room pictures show, and the Living Room tile says "Updated" with the current time.
- Under the Living Room picture, a live line like **"Qwen: All Good · 3.2 s · 08:36:36 PM"** updates every few seconds.
- With mmd running: click **💊 Check medicine again** under the text box. The result of the
  next pill-box check shows under the button within about 10 s. If today's dose is missed, the
  medicine view opens and the avatar speaks the warning. Click **Back to cameras** to return.
- To check the servers at any time:

```powershell
C:\Users\qiaos\claude\education_agent\room_dashboard\dashboard.ps1 status
```

### Stop everything

`start_all.ps1 stop` (see above). By hand: press **Ctrl+C** in the windows from steps 2–4, then:

```powershell
C:\Users\qiaos\claude\education_agent\room_dashboard\dashboard.ps1 stop
```

## If something goes wrong

| Problem | What to do |
|---|---|
| "running scripts is disabled" | Use the `python ...\dashboard.py start --open` command from step 1 (and `stop` / `status` the same way) |
| A script can't connect to its board | That board is off or not on Wi-Fi, or its IP address changed: turn it on, check its address, then run `start_all.ps1` and type the new address (or `-home` / `-mmd`) |
| The Living Room shows "No camera feed; showing the Kitchen picture" | The fall/pain window (step 2) must be running and reaching the home board's `/snapshot`; look in its window |
| No "help" or medicine alerts | Both need the mmd board: start with `-mmd <ip>` |
| The red banner shows but there's no voice | Click the page once (yellow bar); make sure the Chrome tab isn't muted |
| No "Qwen:" line, or "no new result" | Step 2's window must be running; look in it for errors |
| EverNest says it can't reach ChatGPT | Check the internet connection and `C:\Users\qiaos\VLM\openai_key.txt`. If OpenAI retires the chat model, set a current one in `DEFAULT_CHAT_MODEL` in `room_dashboard\dashboard.py` (or the `OPENAI_MODEL` environment variable) |
| Port 8765 is already in use | Start with another port: `dashboard.ps1 start -Port 8766 -Open` |
