# Home EverNest Agent

A home-care dashboard for one person living at home, running on a Windows laptop with a
Ryzen AI NPU. It shows four room pictures, analyses the living-room camera for falls and
pain with Qwen on the NPU, raises spoken alerts through a talking avatar, and answers
typed questions through ChatGPT using the room-visit data and a private knowledge base.

| Part | What it does | Runs from |
|---|---|---|
| `dashboard.py` / `dashboard.ps1` | Web page server, and starts the Qwen model server (FastFlowLM) | this folder |
| `human_detect_analyze.py` | Camera frames from the board → Qwen → fall/pain alerts and live verdicts | `C:\Users\qiaos\VLM` (copy in `../vlm`) |
| `help_detect_alert.py` | "help" keyword from the board → urgent help alert | `C:\Users\qiaos\VLM` (copy in `../vlm`) |

## Before you start

- The **camera board (Uno Q)** is powered on and on your Wi-Fi at `192.168.1.219`.
- **FastFlowLM** is installed (`flm`) with the `qwen3vl-flash:4b` model.
- Your **OpenAI key** is in `C:\Users\qiaos\VLM\openai_key.txt` (for ChatGPT answers).
- `knowledge.md` (personal details for the assistant) is in this folder. It's kept out of git.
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

You should see `Connected to http://192.168.1.219:7000, waiting for detections...`.

**3. "Help" detection from the board.** In another new PowerShell window:

```powershell
cd C:\Users\qiaos\VLM; python help_detect_alert.py
```

You should see `Connected to … waiting for 'help' keyword detections...`.

**4. Open the page and turn the voice on.** Go to http://127.0.0.1:8765/room_dashboard/ in Chrome
(or use the tab step 1 opened) and **click anywhere on the page once**. Browsers keep a page silent
until it's clicked; the yellow "Voice alerts are OFF" bar disappears when the voice is on.

## Check it's working

- The four room pictures show, and the Living Room tile has a live **"Qwen: All Good · 3.x s"** line.
- Type `test medicine alert` and press Enter: the medicine picture shows and the avatar speaks.
  Type `go to main` to return.
- Server status:

```powershell
C:\Users\qiaos\claude\education_agent\room_dashboard\dashboard.ps1 status
```

## Stop it

Press **Ctrl+C** in the windows from steps 2 and 3, then:

```powershell
C:\Users\qiaos\claude\education_agent\room_dashboard\dashboard.ps1 stop
```

## Using it

- **Type** a question and press **Enter**; EverNest answers out loud (ChatGPT, with web search for general questions).
- **Commands:** `test medicine alert`, `test wellbeing alert`, `go to main`.
- **Clear** empties the text box; **🎙 Record** records your voice and plays it back (kept in the page only).
- **Silence** on the red banner stops the current alert.
- Camera alerts within 30 s of the previous spoken one are shown but not spoken; help alerts are always spoken.
- Voice input (speech-to-text) is off. To turn it back on, set `VOICE_INPUT = True` in `dashboard.py`
  (Whisper has to be downloaded again).

## Troubleshooting

| Problem | Fix |
|---|---|
| "running scripts is disabled" | Use `python C:\Users\qiaos\claude\education_agent\room_dashboard\dashboard.py start --open` (and `stop` / `status`) |
| Step 2 or 3 can't connect to 192.168.1.219 | The board is off or not on Wi-Fi; turn it on, then run the step again |
| Banner shows but no voice | Click the page once (yellow bar); check the Chrome tab isn't muted |
| No "Qwen:" line, or "no new result" | Step 2's window must be running; check it for errors |
| EverNest can't reach ChatGPT | Check the internet connection and `openai_key.txt` |
| Port 8765 is used by another program | `dashboard.ps1 start -Port 8766 -Open` |
