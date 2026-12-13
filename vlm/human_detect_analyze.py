import argparse
import os
import base64
import json
import threading
import time
import urllib.request

import socketio
from openai import OpenAI

# The camera board. start_all.ps1 -BoardIp sets BOARD_URL; run by hand, the default is used.
BOARD_URL = os.environ.get("BOARD_URL", "http://192.168.1.219:7000")
# Snapshots arrive as {"name": ..., "timestamp": ..., "image": ...}. Only the human detector's
# snapshots go to Qwen for fall / pain analysis; other devices' snapshots (e.g. a pill-box
# camera, checked by C:\Users\qiaos\MMD\watch_board.py) are ignored here.
HUMAN_DETECTOR = "human-detector"
DOWNSCALED_PATH =r"C:\Users\qiaos\VLM\livingroom.jpg"
#DOWNSCALED_PATH = r"C:\Users\qiaos\VLM\senior-sit-on-ground.jpg"
DOWNSCALED_PATH_FALL = r"C:\Users\qiaos\VLM\livingroom.jpg"
#DOWNSCALED_PATH_FALL = r"C:\Users\qiaos\VLM\samples\senior-sit-on-ground.jpg"
READ_INTERVAL_SEC = 3.0  # board pushes every ~3s; only act on one roughly every this many seconds
VLM_MODEL = "qwen3vl-flash:4b"
# Alerts go to the Home Ubicare Agent dashboard, where the avatar speaks them.
DASHBOARD_ALERT_URL = "http://127.0.0.1:8765/api/alert"
DASHBOARD_VLM_URL = "http://127.0.0.1:8765/api/vlm"   # every result, shown live on the dashboard
# Pain first; only if there's no pain, check for a fall. A short question with a one-word
# answer works best for this small model (21/21 sample pictures right, ~3.6 s each).
PROMPT = (
    "Check this person, using these rules in order.\n"
    "1. If the face shows pain (grimacing, wincing, crying out, eyes squeezed shut) or a hand is holding a "
    "body part in pain, answer PAIN.\n"
    "2. Otherwise, if the person is lying, sitting, kneeling or slumped on the floor or ground, and is not "
    "exercising on a mat, answer FALL.\n"
    "3. Otherwise answer OK.\n"
    "Reply with one word only: PAIN, FALL or OK."
)

LABELS = {"in pain": "In pain", "fall": "Fall", "all good": "All Good",
          "pain": "In pain", "ok": "All Good"}


def classify(answer):
    """Qwen's verdict, read only from its conclusion -- never from words like
    "not in pain" or "not falling" in its description. Returns "In pain", "Fall",
    "All Good", or None when the answer has no clear verdict (no alert is raised)."""
    import re
    lines = [l.strip() for l in answer.strip().splitlines() if l.strip()]
    # 1. The FINAL: line we asked for (the last one, if there are several).
    for line in reversed(lines):
        m = re.search(r"final\W*\s*(in pain|fall|all good)\b", line, re.I)
        if m:
            return LABELS[m.group(1).lower()]
    # 2. The one-word answer the prompt asks for (PAIN / FALL / OK), or a last line that is
    #    just a label, e.g. "Fall" or "**'In pain'**".
    if lines:
        bare = re.sub(r"[^a-z ]", "", lines[-1].lower()).strip()
        bare = re.sub(r"^(output|answer|classification|result|therefore)\s+", "", bare)
        if bare in LABELS:
            return LABELS[bare]
    return None

# FastFlowLM's local OpenAI-compatible endpoint
client = OpenAI(
    base_url="http://localhost:52625/v1",
    api_key="not-needed-for-local"
)

sio = socketio.Client()

# Guards against overlapping ollama.generate() calls: if a new snapshot
# arrives while the previous one is still being analyzed, it's skipped
# rather than queued, so results stay close to real-time instead of
# backlogging further and further behind.
busy_lock = threading.Lock()
last_accepted_at = 0.0
busy_notice_printed = False  # only print the "still analyzing" notice once per busy stretch, not per skipped frame

def ask_vlm(image_bytes):
    base64_image = base64.b64encode(image_bytes).decode("utf-8")
    response = client.chat.completions.create(
        model=VLM_MODEL,
        messages=[
            {
                "role": "user",
                "content": [
                    {"type": "text", "text": PROMPT},
                    {
                        "type": "image_url",
                        "image_url": {"url": f"data:image/jpeg;base64,{base64_image}"}
                    }
                ]
            }
        ],
        stream=False,
        temperature=0.0
    )
    return response.choices[0].message.content.strip()


# Talk to the local dashboard directly, never through a system proxy.
_local = urllib.request.build_opener(urllib.request.ProxyHandler({}))


def send_alert(message):
    # The dashboard page shows the alert and the avatar speaks it.
    print(f"ALERT: {message}")
    req = urllib.request.Request(
        DASHBOARD_ALERT_URL,
        data=json.dumps({"message": message}).encode(),
        headers={"Content-Type": "application/json"},
    )
    try:
        with _local.open(req, timeout=3) as r:
            r.read()
    except OSError as e:
        print(f"  (couldn't reach the dashboard to speak this alert: {e})")


def send_status(verdict, answer, seconds):
    # Every result (not only alerts) goes to the dashboard, which shows it live under the
    # Living Room picture. Qwen's reasoning without the FINAL line is the "reason".
    reason = " ".join(l for l in answer.strip().splitlines() if not l.strip().upper().startswith("FINAL"))
    req = urllib.request.Request(
        DASHBOARD_VLM_URL,
        data=json.dumps({"verdict": verdict, "reason": " ".join(reason.split()), "seconds": round(seconds, 1)}).encode(),
        headers={"Content-Type": "application/json"},
    )
    try:
        with _local.open(req, timeout=2) as r:
            r.read()
    except OSError:
        pass   # the dashboard isn't running; the result is still printed above


@sio.event
def connect():
    print(f"Connected to {BOARD_URL}, waiting for detections...")


@sio.event
def disconnect():
    print("Disconnected.")


def analyze(raw_image_bytes, timestamp):
    try:
        with open(DOWNSCALED_PATH, "wb") as f:
            f.write(raw_image_bytes)

        vlm_start = time.time()
        result = ask_vlm(raw_image_bytes)
        vlm_delay = time.time() - vlm_start

        verdict = classify(result)
        print(f"[{timestamp}] ({vlm_delay:.2f}s) {verdict or 'No clear verdict'} | {' '.join(result.split())}")
        send_status(verdict or "No clear verdict", result, vlm_delay)

        if verdict == "In pain":
            send_alert("Alert, Mister Williams Smith is in pain. Texted XXXXXXXXXX with an image")
        elif verdict == "Fall":
            send_alert("Alert, Mister Williams Smith falls, Texted XXXXXXXXXX with an image")
    except Exception as e:
        print(f"[{timestamp}] Analysis failed: {e!r}")
    finally:
        busy_lock.release()


def analyze_from_file(path):
    with open(path, "rb") as f:
        image_bytes = f.read()

    vlm_start = time.time()
    result = ask_vlm(image_bytes)
    vlm_delay = time.time() - vlm_start

    print(f"({vlm_delay:.2f}s) {classify(result) or 'No clear verdict'} | {' '.join(result.split())}")


@sio.on("snapshot")
def on_snapshot(data):
    global last_accepted_at, busy_notice_printed

    if not isinstance(data, dict) or data.get("name") != HUMAN_DETECTOR:
        return   # another device's snapshot: not for the fall / pain analysis

    # Throttle to roughly one read every READ_INTERVAL_SEC, even though the
    # board pushes more often -- snapshots arriving too soon are skipped
    # quietly, since this is routine pacing rather than a problem.
    now = time.time()
    if now - last_accepted_at < READ_INTERVAL_SEC:
        return

    # ollama.generate() can take well over the read interval (especially on
    # CPU) -- running it directly in this handler would block the same
    # thread that answers the websocket's ping/pong keepalives, risking a
    # dropped connection. start_background_task hands it off so this
    # handler returns immediately.
    if not busy_lock.acquire(blocking=False):
        if not busy_notice_printed:
            print(f"[{data.get('timestamp')}] Still analyzing previous snapshot -- skipping until done")
            busy_notice_printed = True
        return

    busy_notice_printed = False
    last_accepted_at = now
    sio.start_background_task(analyze, data["image"], data.get("timestamp"))


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument(
        "-n", action="store_true",
        help="Analyze the local image at DOWNSCALED_PATH_FALL instead of connecting to the board, then exit"
    )
    args = parser.parse_args()

    if args.n:
        analyze_from_file(DOWNSCALED_PATH_FALL)
    else:
        sio.connect(BOARD_URL)
        sio.wait()
