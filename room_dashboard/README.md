# Home EverNest Agent

A home-care dashboard for one person living at home, running on a Windows laptop with a
Ryzen AI NPU. It shows four room pictures, analyses the living-room camera for falls and
pain with Qwen on the NPU, raises spoken alerts through a talking avatar, and answers
typed questions through ChatGPT using the room-visit data and a private knowledge base.

| Part | What it does | Runs from |
|---|---|---|
| `dashboard.py` / `dashboard.ps1` | Web page server, and starts the Qwen model server (FastFlowLM) | this folder |
| `human_detect_analyze.py` | Reads `http://192.168.1.4:7000/snapshot` every 3 s → saves it as `livingroom.jpg` (the Living Room picture) → Qwen → fall/pain alerts and live verdicts | `C:\Users\qiaos\VLM` (copy in `../vlm`) |
| `help_detect_alert.py` | "help" keyword from the **help board** (`192.168.1.19`) → urgent help alert; also gets its `camera_snapshot` pictures (every 5 s) → saves them as `bedroom.jpg` (shown in the Kitchen tile) | `C:\Users\qiaos\VLM` (copy in `../vlm`) |
| mmd `server.py` + `watch_board.py` | `"pill-box"` snapshots from the board, one every 10 s → mmd model → missed-medicine warning and medicine view | `C:\Users\qiaos\MMD` (see its README) |

## Before you start

- The **boards** are powered on and on your Wi-Fi: the **Home EverNest board** (its `/snapshot` picture, read every 3 s, for step 2), the **mmd pill-box board** (`pill-box` snapshots, for step 3b) and the **help board** (the "help" keyword and its `camera_snapshot` pictures, for step 3). Their addresses are fixed: 192.168.1.4, 192.168.1.219 and 192.168.1.19 (set in `start_all.ps1` and each script).
- **FastFlowLM** is installed (`flm`) with the `qwen3vl-flash:4b` model.
- Your **OpenAI key** is in `C:\Users\qiaos\VLM\openai_key.txt` (for ChatGPT answers).
- `knowledge.md` in this folder holds the made-up household details the assistant answers from. Edit it to match your own.
- Your speakers are on.

## Start it (after a restart)

Use PowerShell. Start the steps in this order: the camera script needs the model server.

**1. Dashboard and Qwen model server** (Qwen takes up to a minute to load; `-Open` opens the page):

```powershell
C:\Users\qiaos\claude\education_agent\room_dashboard\dashboard.ps1 start -Open
```

Wait for `OK dashboard started at http://127.0.0.1:8765/room_dashboard/` and `OK model server started …`.

**2. Camera analysis (fall / pain).** In a new PowerShell window, left open (it prints each Qwen result):

```powershell
cd C:\Users\qiaos\VLM; python human_detect_analyze.py
```

You should see `Getting snapshots from http://192.168.1.4:7000/snapshot`.

**3. "Help" detection from the board.** In another new PowerShell window:

```powershell
cd C:\Users\qiaos\VLM; python help_detect_alert.py
```

You should see `Connected to … waiting for 'help' keyword detections...`.

**3b. Pill-box check (mmd).** In two more new PowerShell windows, first the mmd model server
(wait for `mmd running at http://127.0.0.1:8000`, about 20 s), then the watcher:

```powershell
cd C:\Users\qiaos\MMD; python server.py
```

```powershell
cd C:\Users\qiaos\MMD; python watch_board.py
```

The watcher prints one line per checked snapshot, e.g.
`Tuesday 21:00: compartment 2 (top right) has 2 pills left. 12 markers, 12 pills -> missed`.
The mmd board sends each snapshot as `{"name", "timestamp", "image"}`; this watcher checks
those named `"pill-box"`. (Step 2 doesn't use these: it reads the home board's `/snapshot`.)
Snapshots without the pill box are skipped. On a missed dose today, the avatar speaks the
warning and the page switches to the medicine view: the checked photo with each compartment's
weekday and pill count, plus the totals. The medicine view stays up for one minute, then the
page goes back to the camera view by itself (**Back to cameras** returns sooner). While still
missed, it repeats every 30 minutes.
**💊 Check medicine again** on the home page (under Clear / Record) skips that wait. It waits
for the next pill-box snapshot (within about 10 s), checks it at once, and announces a
still-missed dose again. The result shows under the button, e.g. "✓ Medicine taken: no
missed dose".
`start_all.ps1` starts both of these too.

**4. Open the page and turn the voice on.** Go to http://127.0.0.1:8765/room_dashboard/ in Chrome
(or use the tab step 1 opened) and **click anywhere on the page once**. Browsers keep a page silent
until it's clicked; the yellow "Voice alerts are OFF" bar disappears when the voice is on.

## Check it's working

- The four room pictures show, and the Living Room tile has a live **"Qwen: All Good · 3.x s"** line.
- Click **💊 Check medicine again**: within about 10 s the button shows the result of the next
  pill-box check.
- Real pill-box warning without the board: with mmd's `server.py` running, run
  `cd C:\Users\qiaos\MMD; python watch_board.py --test-images med-images\img1.jpg --at 2026-12-01T21:00 --count 1`.
  The page switches to the medicine view with the checked photo, and the avatar says once that
  the morning and evening medicine were missed. Click **Back to cameras** to return.
- Server status:

```powershell
C:\Users\qiaos\claude\education_agent\room_dashboard\dashboard.ps1 status
```

## Stop it

Press **Ctrl+C** in the windows from steps 2, 3 and 3b, then:

```powershell
C:\Users\qiaos\claude\education_agent\room_dashboard\dashboard.ps1 stop
```

## Using it

- **Type** a question and press **Enter**; EverNest answers out loud (ChatGPT, with web search for general questions).
- **📊 Check wellbeing** (under Check medicine again): the bedroom and kitchen visit charts and a
  meal reminder replace the camera views, and the avatar reads it out.
- Every view has a **Back to cameras** button to return to the home page.
- **💊 Check medicine again** (under Clear / Record): checks the pill box on its next snapshot,
  without waiting for the 30-minute reminder.
- **`communication aid`:** press **Record**, let yourself or someone else speak, press **Stop**. **Repeat** plays it again;
  **中文 Mandarin** shows what was said with its Mandarin translation and speaks it (sent to OpenAI; nothing is kept).
- **Clear** empties the text box; **🎙 Record** records your voice and plays it back (kept in the page only).
- **Silence** on the red banner stops the current alert and mutes that fall, pain or medicine message for 1 minute (the banner says until when). A call for help is always spoken.
- Camera (fall / pain) alerts within 1 minute of the previous spoken one are shown but not spoken (the banner says until when); help alerts are always spoken.
- Voice input (speech-to-text) is off. To turn it back on, set `VOICE_INPUT = True` in `dashboard.py`
  (Whisper has to be downloaded again).

## Troubleshooting

| Problem | Fix |
|---|---|
| "running scripts is disabled" | Use `python C:\Users\qiaos\claude\education_agent\room_dashboard\dashboard.py start --open` (and `stop` / `status`) |
| A script can't connect to its board | That board is off or not on Wi-Fi, or its IP address changed: turn it on, check its address, and if it changed, update it in `start_all.ps1` and the board's script |
| Banner shows but no voice | Click the page once (yellow bar); check the Chrome tab isn't muted |
| No "Qwen:" line, or "no new result" | Step 2's window must be running; check it for errors |
| EverNest can't reach ChatGPT | Check the internet connection and `openai_key.txt` |
| Port 8765 is used by another program | `dashboard.ps1 start -Port 8766 -Open` |
