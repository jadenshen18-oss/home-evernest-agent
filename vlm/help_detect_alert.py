import json
import os
import time
import urllib.request

import socketio

# The camera board. start_all.ps1 -BoardIp sets BOARD_URL; run by hand, the default is used.
BOARD_URL = os.environ.get("BOARD_URL", "http://192.168.1.219:7000")
ALERT_MESSAGE = "Alert, Mrs Janet Smith Needs help immediately in the bedroom, texted 18008764535 twice"
# Alerts go to the Home EverNest Agent dashboard, where the avatar speaks them.
DASHBOARD_ALERT_URL = "http://127.0.0.1:8765/api/alert"
# After an alert is spoken, the board's microphone can hear the avatar say "help" and report it
# again. So detections are dropped until 30 s after the spoken alert ends (the avatar takes
# about 8 s to say it).
SPEAK_S = 8
QUIET_AFTER_SPEECH_S = 30
last_alert_at = 0.0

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


@sio.event
def connect():
    print(f"Connected to {BOARD_URL}, waiting for 'help' keyword detections...")


@sio.event
def disconnect():
    print("Disconnected.")


@sio.on("help_detected")
def on_help_detected(data):
    # Every detection goes to the dashboard: it shows the banner, flashes the Bedroom help
    # picture and speaks the alert, every time (Silence on the dashboard stops the current one).
    global last_alert_at
    timestamp = data.get("timestamp") if isinstance(data, dict) else None
    wait = last_alert_at + SPEAK_S + QUIET_AFTER_SPEECH_S - time.monotonic()
    if wait > 0:
        print(f"[{timestamp}] 'help' keyword detected -- dropped (within 30 s of the last spoken alert, {wait:.0f} s left)")
        return
    print(f"[{timestamp}] 'help' keyword detected")
    last_alert_at = time.monotonic()
    send_alert(ALERT_MESSAGE)


if __name__ == "__main__":
    sio.connect(BOARD_URL)
    sio.wait()
