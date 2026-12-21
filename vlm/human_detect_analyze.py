import argparse
import os
import base64
import json
import threading
import time
import urllib.request

from openai import OpenAI

# The home (human detection) board, at a fixed address (start_all.ps1 passes the same one).
BOARD_URL = os.environ.get("BOARD_URL", "http://192.168.1.4:7000")
# Its latest camera picture (a JPEG). Read every READ_INTERVAL_SEC, saved as the Living Room
# picture on the dashboard, and checked by Qwen for fall / pain.
SNAPSHOT_URL = BOARD_URL + "/snapshot"
DOWNSCALED_PATH =r"C:\Users\qiaos\VLM\livingroom.jpg"
#DOWNSCALED_PATH = r"C:\Users\qiaos\VLM\senior-sit-on-ground.jpg"
DOWNSCALED_PATH_FALL = r"C:\Users\qiaos\VLM\livingroom.jpg"
#DOWNSCALED_PATH_FALL = r"C:\Users\qiaos\VLM\samples\senior-sit-on-ground.jpg"
READ_INTERVAL_SEC = 3.0  # read the board's latest snapshot this often
VLM_MODEL = "qwen3vl-flash:4b"
# Alerts go to the Home Ubicare Agent dashboard, where the avatar speaks them.
DASHBOARD_ALERT_URL = "http://127.0.0.1:8765/api/alert"
DASHBOARD_VLM_URL = "http://127.0.0.1:8765/api/vlm"   # every result, shown live on the dashboard
DASHBOARD_BOARD_URL = "http://127.0.0.1:8765/api/board"   # this board's state, a chip on the page
# Pain first; only if there's no pain, check for a fall. A short question with a one-word
# answer works best for this small model (21/21 sample pictures right, ~3.6 s each).
PROMPT = (
    "Check this person, using these rules in order.\n"
    "1. If the face shows pain (grimacing, wincing, crying out, eyes squeezed shut) or a hand is holding a "
    "body part in pain, answer PAIN.\n"
    "2. Otherwise, if the person is lying, kneeling or slumped on the floor or ground, or their upper body "
    "is bending over, and they are not exercising on a mat, answer FALL. Sitting upright is normal.\n"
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

# Guards against overlapping Qwen calls: if a new snapshot is read while the previous one
# is still being analyzed, it is saved (so the picture stays live) but not analyzed, so
# results stay close to real-time instead of backlogging further and further behind.
busy_lock = threading.Lock()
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


def analyze(raw_image_bytes, timestamp):
    try:
        vlm_start = time.time()
        result = ask_vlm(raw_image_bytes)
        vlm_delay = time.time() - vlm_start

        verdict = classify(result)
        print(f"[{timestamp}] ({vlm_delay:.2f}s) {verdict or 'No clear verdict'} | {' '.join(result.split())}")
        send_status(verdict or "No clear verdict", result, vlm_delay)

        if verdict == "In pain":
            send_alert("Alert, Mister Williams Smith is in pain. Texted 18008764535 with an image")
        elif verdict == "Fall":
            send_alert("Alert, Mister Williams Smith falls, Texted 18008764535 with an image")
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


# Talk to the board directly, never through a system proxy.
_board = urllib.request.build_opener(urllib.request.ProxyHandler({}))


def read_snapshot():
    """The board's latest picture (JPEG bytes)."""
    with _board.open(SNAPSHOT_URL, timeout=5) as r:
        data = r.read()
    if not data.startswith(b"\xff\xd8"):
        raise ValueError("the board's /snapshot didn't return a JPEG picture")
    return data


def save_snapshot(image_bytes):
    # Written whole, then swapped in, so the dashboard never shows half a picture.
    tmp = DOWNSCALED_PATH + ".tmp"
    with open(tmp, "wb") as f:
        f.write(image_bytes)
    os.replace(tmp, DOWNSCALED_PATH)


def report_board(ok, message):
    """Tell the dashboard whether the home board is feeding pictures (the Home camera chip)."""
    req = urllib.request.Request(
        DASHBOARD_BOARD_URL, headers={"Content-Type": "application/json"},
        data=json.dumps({"board": "home", "url": BOARD_URL, "ok": ok, "message": message}).encode())
    try:
        with _local.open(req, timeout=3) as r:
            r.read()
    except OSError:
        pass   # dashboard not up yet; the next report (3 s later) will get through


def watch_board():
    """Every READ_INTERVAL_SEC: read the board's latest snapshot, save it as the Living Room
    picture, and hand it to Qwen unless Qwen is still busy with the previous one."""
    global busy_notice_printed
    print(f"Reading {SNAPSHOT_URL} every {READ_INTERVAL_SEC:.0f} s...")
    reachable = None
    while True:
        started = time.time()
        timestamp = time.strftime("%H:%M:%S")
        try:
            image = read_snapshot()
            save_snapshot(image)
            report_board(True, "picture received")
            if reachable is not True:
                print(f"[{timestamp}] Getting snapshots from {SNAPSHOT_URL}")
                reachable = True
            if busy_lock.acquire(blocking=False):
                busy_notice_printed = False
                threading.Thread(target=analyze, args=(image, timestamp), daemon=True).start()
            elif not busy_notice_printed:
                print(f"[{timestamp}] Still analyzing previous snapshot -- skipping until done")
                busy_notice_printed = True
        except (OSError, ValueError) as e:
            bad = "isn't sending a picture" if isinstance(e, ValueError) else "can't connect"
            report_board(False, f"{bad}, retrying every {READ_INTERVAL_SEC:.0f} s")
            if reachable is not False:   # say it once per outage, not every 3 s
                print(f"[{timestamp}] Can't read {SNAPSHOT_URL}: {e} -- retrying every {READ_INTERVAL_SEC:.0f} s")
                reachable = False
        time.sleep(max(0.0, READ_INTERVAL_SEC - (time.time() - started)))


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument(
        "-n", action="store_true",
        help="Analyze the local image at DOWNSCALED_PATH_FALL instead of reading the board, then exit"
    )
    args = parser.parse_args()

    if args.n:
        analyze_from_file(DOWNSCALED_PATH_FALL)
    else:
        try:
            watch_board()
        except KeyboardInterrupt:
            pass
