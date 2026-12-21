import base64
import json
import os
import threading
import time
import urllib.request

import socketio

# The bedroom board (Uno Q), at a fixed address (start_all.ps1 passes the same one). It pushes two
# kinds of Socket.IO events: "help_detected" (it heard "help") and "camera_snapshot" (a picture,
# every 5 s).
BOARD_URL = os.environ.get("BOARD_URL", "http://192.168.1.19:7000")
# Each "camera_snapshot" ({"timestamp": ..., "image": base64 JPEG}) is saved as the Bedroom picture
# on the dashboard. It is only displayed: no fall / pain analysis.
SNAPSHOT_EVENT = "camera_snapshot"
SNAPSHOT_PATH = r"C:\Users\qiaos\VLM\bedroom.jpg"
NO_PICTURE_S = 30         # no picture for this long: tell the dashboard
ALERT_MESSAGE = "Alert, Mrs Janet Smith Needs help immediately in the bedroom, texted 18008764535 twice"
# Alerts go to the Home EverNest Agent dashboard, where the avatar speaks them.
DASHBOARD_ALERT_URL = "http://127.0.0.1:8765/api/alert"
# This board's state, shown as a chip on the dashboard (re-sent every REPORT_EVERY_S, so the page
# can tell when this script itself has stopped).
DASHBOARD_BOARD_URL = "http://127.0.0.1:8765/api/board"
REPORT_EVERY_S = 10
RETRY_EVERY_S = 10        # can't reach the board: try again this often, never give up
state = {"help": "starting", "bad_picture": None}   # what's wrong; None = working
last_picture_at = None    # when the last good picture came (time.monotonic)
# After an alert is spoken, the board's microphone can hear the avatar say "help" and report it
# again. So detections are dropped until 30 s after the spoken alert ends (the avatar takes
# about 8 s to say it).
SPEAK_S = 8
QUIET_AFTER_SPEECH_S = 30
last_alert_at = float("-inf")
# One detection alone can be a mistake: alert only on the second one within this many seconds.
CONFIRM_WITHIN_S = 10
first_heard_at = None     # an earlier detection still waiting for its second one

sio = socketio.Client()

# Talk to the local dashboard directly, never through a system proxy.
_local = urllib.request.build_opener(urllib.request.ProxyHandler({}))


def send_alert(message, speak=True):
    # The dashboard page shows the alert, flashes the help picture, and -- when speak is
    # True -- the avatar speaks it ("urgent": spoken even though the message text repeats).
    print(f"ALERT: {message}" if speak else "  (shown on the dashboard without speaking)")
    req = urllib.request.Request(
        DASHBOARD_ALERT_URL,
        data=json.dumps({"message": message, "urgent": True, "speak": speak}).encode(),
        headers={"Content-Type": "application/json"},
    )
    try:
        with _local.open(req, timeout=3) as r:
            r.read()
    except OSError as e:
        print(f"  (couldn't reach the dashboard to speak this alert: {e})")


def board_status():
    """(ok, message) for the Bedroom chip."""
    if state["help"]:            # not connected: neither "help" nor pictures can arrive
        return False, state["help"]
    if state["bad_picture"]:
        return False, f"listening for \"help\", but {state['bad_picture']}"
    if last_picture_at is None:
        return False, "listening for \"help\", but no picture yet"
    age = time.monotonic() - last_picture_at
    if age > NO_PICTURE_S:
        return False, f"listening for \"help\", but no picture for {age:.0f} s"
    return True, f"listening for \"help\", picture {age:.0f} s ago"


def report_board(**changes):
    """Tell the dashboard how this board is doing (shown as the Bedroom chip)."""
    state.update(changes)
    ok, message = board_status()
    req = urllib.request.Request(
        DASHBOARD_BOARD_URL,
        data=json.dumps({"board": "help", "url": BOARD_URL, "ok": ok, "message": message}).encode(),
        headers={"Content-Type": "application/json"},
    )
    try:
        with _local.open(req, timeout=3) as r:
            r.read()
    except OSError:
        pass   # dashboard not up yet; the next report will get through


def keep_reporting():
    while True:
        time.sleep(REPORT_EVERY_S)
        report_board()


def save_snapshot(image_bytes):
    # Written whole, then swapped in, so the dashboard never shows half a picture.
    tmp = SNAPSHOT_PATH + ".tmp"
    with open(tmp, "wb") as f:
        f.write(image_bytes)
    os.replace(tmp, SNAPSHOT_PATH)


@sio.on(SNAPSHOT_EVENT)
def on_camera_snapshot(data):
    # Trouble with a picture is reported, and never affects the "help" listening.
    global last_picture_at
    try:
        image = data["image"]
        if isinstance(image, str):
            image = base64.b64decode(image)
        if not image.startswith(b"\xff\xd8"):
            raise ValueError("not a JPEG")
        save_snapshot(image)
        problem = None
    except OSError as e:         # e.g. the file is being read at this moment; the next one is 5 s away
        problem, detail = "its picture couldn't be saved", e
    except Exception as e:
        problem, detail = "it isn't sending a usable picture", e
    now, changed = time.strftime("%H:%M:%S"), problem != state["bad_picture"]
    if problem:
        if changed:              # say it once, not every 5 s
            print(f"[{now}] Bedroom picture: {problem} ({detail})")
    else:
        if changed or last_picture_at is None or time.monotonic() - last_picture_at > NO_PICTURE_S:
            print(f"[{now}] Getting bedroom pictures from {BOARD_URL}")
            changed = True
        last_picture_at = time.monotonic()
    state["bad_picture"] = problem
    if changed:
        report_board()


@sio.event
def connect():
    print(f"Connected to {BOARD_URL}, waiting for 'help' keyword detections...")
    report_board(help=None)


@sio.event
def disconnect():
    print("Disconnected -- reconnecting...")
    report_board(help="connection lost, reconnecting")


@sio.on("help_detected")
def on_help_detected(data):
    # Two detections within CONFIRM_WITHIN_S raise the alert: the dashboard shows the banner,
    # flashes the Bedroom help picture and speaks it (Silence there stops the current one).
    global last_alert_at, first_heard_at
    timestamp = data.get("timestamp") if isinstance(data, dict) else None
    wait = last_alert_at + SPEAK_S + QUIET_AFTER_SPEECH_S - time.monotonic()
    if wait > 0:
        print(f"[{timestamp}] 'help' keyword detected -- dropped (within 30 s of the last spoken alert, {wait:.0f} s left)")
        return
    now = time.monotonic()
    if first_heard_at is None or now - first_heard_at > CONFIRM_WITHIN_S:
        first_heard_at = now
        print(f"[{timestamp}] 'help' keyword detected (1 of 2) -- alerting if heard again within {CONFIRM_WITHIN_S} s")
        return
    print(f"[{timestamp}] 'help' keyword detected (2 of 2, {now - first_heard_at:.1f} s after the first)")
    first_heard_at = None
    last_alert_at = now
    send_alert(ALERT_MESSAGE)


if __name__ == "__main__":
    threading.Thread(target=keep_reporting, daemon=True).start()
    # Never stop because the board is off or unreachable: keep trying, and say so on the dashboard.
    # (Once connected, the client reconnects by itself if the connection drops.)
    while True:
        try:
            sio.connect(BOARD_URL, wait_timeout=5)
            break
        except Exception as e:
            reason = str(e) or type(e).__name__
            print(f"Can't connect to {BOARD_URL}: {reason} -- retrying in {RETRY_EVERY_S} s")
            report_board(help=f"can't connect, retrying every {RETRY_EVERY_S} s")
            time.sleep(RETRY_EVERY_S)
    sio.wait()
