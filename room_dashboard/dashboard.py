"""Start, stop or check the room dashboard and its local speech server.

Everything runs locally except the assistant's conversation, which the server
sends to ChatGPT (OpenAI) using the OPENAI_API_KEY environment variable, or else
the key in C:\\Users\\qiaos\\VLM\\openai_key.txt (model: OPENAI_MODEL, default gpt-5.4-mini). Camera pictures are never sent.

Usage:
    python room_dashboard/dashboard.py start [--port 8765] [--open] [--no-flm]
                                             [--flm-port 52625] [--flm-model qwen3vl-flash:4b]
                                             [--snapshot-dir C:\\Users\\qiaos\\VLM]
    python room_dashboard/dashboard.py stop
    python room_dashboard/dashboard.py status

Two background servers, both bound to 127.0.0.1:
  * the dashboard web page (Python http.server), and
  * FastFlowLM (`flm serve <model> --asr 1`), which runs Whisper speech-to-text
    and the chat model on the Ryzen AI NPU. Skip it with --no-flm.
If an FLM server is already answering on the port, it is reused and left
running on `stop`.

Each command prints lines starting with OK, WARN or ERROR, and exits 0 on
success, 1 on failure, so another script or agent can check the result.
"""
import argparse
import base64
import json
import os
import re
import shutil
import signal
import subprocess
import sys
import time
import urllib.error
import urllib.request
import webbrowser
from pathlib import Path

APP_DIR = Path(__file__).resolve().parent


def page_version():
    """Changes whenever the page's own code changes, so an open page can reload itself."""
    try:
        return int(max(p.stat().st_mtime for p in APP_DIR.glob("*") if p.suffix in (".html", ".js")))
    except ValueError:
        return 0
ROOT = APP_DIR.parent                       # served folder: the app reads ../data/*.csv
STATE_FILE = APP_DIR / ".server.pid"        # what we started, so `stop` can end it
RUNTIME_FILE = APP_DIR / ".runtime.json"    # read by the page: where the speech server is
WEB_LOG = APP_DIR / ".server.log"
FLM_LOG = APP_DIR / ".flm.log"
HOST = "127.0.0.1"
ASR_MODEL = "whisper-v3:turbo"
# Voice input (Whisper speech-to-text) is off: the dashboard only speaks, it doesn't listen,
# and Qwen has the NPU to itself. Set to True to load Whisper and turn the microphone back on.
VOICE_INPUT = False
# Folder holding the latest room snapshots, shown on the page in this order.
DEFAULT_SNAPSHOT_DIR = r"C:\Users\qiaos\VLM"
SNAPSHOT_ROOMS = ("livingroom", "kitchen", "bedroom", "office")
EXTRA_IMAGES = ("mmd_check",                # latest pill-box check (C:\Users\qiaos\MMD\watch_board.py)
                "bedroom_help",             # shown in the Bedroom tile while a help alert is active
                "garden")                   # the page background

# Talk to localhost directly, never through a system proxy.
_opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))


def web_url(port):
    return f"http://{HOST}:{port}/room_dashboard/"


def flm_url(port):
    return f"http://{HOST}:{port}"


def answers(url, timeout=1.0):
    try:
        with _opener.open(url, timeout=timeout) as r:
            return r.status == 200
    except OSError:
        return False


def read_state():
    try:
        return json.loads(STATE_FILE.read_text())
    except (OSError, ValueError):
        return None


def spawn(cmd, log_path, cwd=None):
    kwargs = {}
    if os.name == "nt":
        kwargs["creationflags"] = (subprocess.CREATE_NEW_PROCESS_GROUP
                                   | subprocess.DETACHED_PROCESS | subprocess.CREATE_NO_WINDOW)
    else:
        kwargs["start_new_session"] = True
    log = open(log_path, "ab")
    return subprocess.Popen(cmd, stdin=subprocess.DEVNULL, stdout=log, stderr=log, cwd=cwd, **kwargs)


def kill(pid):
    if os.name == "nt":
        subprocess.run(["taskkill", "/PID", str(pid), "/T", "/F"],
                       stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    else:
        try:
            os.kill(pid, signal.SIGTERM)
        except ProcessLookupError:
            pass


def wait_for(url, proc, seconds):
    end = time.time() + seconds
    while time.time() < end:
        if answers(url, timeout=1.0):
            return True
        if proc is not None and proc.poll() is not None:
            return False
        time.sleep(0.3)
    return False


def say(kind, msg):
    print(f"{kind} {msg}", flush=True)


# ---------- ChatGPT for conversation (the local Qwen is left to the camera analysis) ----------
OPENAI_URL = "https://api.openai.com/v1/responses"
# gpt-5-mini was retired by OpenAI (2026-12: "has been deprecated", every chat failed with 502).
DEFAULT_CHAT_MODEL = "gpt-5.4-mini"
DEFAULT_KEY_FILE = r"C:\Users\qiaos\VLM\openai_key.txt"


def user_env(name):
    """A variable from this process, or else the user's saved environment, so a key set
    with setx works without restarting the dashboard."""
    value = os.environ.get(name)
    if value or os.name != "nt":
        return value
    import winreg
    try:
        with winreg.OpenKey(winreg.HKEY_CURRENT_USER, "Environment") as k:
            return winreg.QueryValueEx(k, name)[0]
    except OSError:
        return None


def openai_key():
    """The key from OPENAI_API_KEY, or else from the key file (OPENAI_API_KEY_FILE or the default)."""
    key = user_env("OPENAI_API_KEY")
    if key:
        return key.strip()
    try:
        return Path(user_env("OPENAI_API_KEY_FILE") or DEFAULT_KEY_FILE).read_text(encoding="utf-8-sig").strip() or None
    except OSError:
        return None


def openai_chat(messages):
    """Send the conversation to OpenAI. Returns (http status, {"answer", "model"} or {"error"})."""
    key = openai_key()
    if not key:
        return 503, {"error": f"No OpenAI key: set OPENAI_API_KEY or put it in {DEFAULT_KEY_FILE}."}
    model = user_env("OPENAI_MODEL") or DEFAULT_CHAT_MODEL
    # Responses API with OpenAI's web search, so general questions (weather, news) get live answers.
    payload = {"model": model, "input": messages, "tools": [{"type": "web_search"}],
               "max_output_tokens": 2000}
    if model.startswith(("gpt-5", "o")):
        payload["reasoning"] = {"effort": "low"}    # quick spoken replies, not long reasoning
    req = urllib.request.Request(OPENAI_URL, json.dumps(payload).encode(),
                                 {"Content-Type": "application/json", "Authorization": f"Bearer {key}"})
    try:
        with urllib.request.urlopen(req, timeout=60) as r:
            data = json.load(r)
    except urllib.error.HTTPError as e:
        try:
            why = json.load(e).get("error", {}).get("message", "")
        except ValueError:
            why = ""
        return 502, {"error": f"OpenAI answered {e.code}: {why[:300]}"}
    except OSError as e:
        return 502, {"error": f"Couldn't reach OpenAI ({e}). Is the internet connected?"}
    answer, searched = "", False
    for item in data.get("output") or []:
        searched |= item.get("type") == "web_search_call"
        if item.get("type") == "message":
            answer += "".join(c.get("text", "") for c in item.get("content") or [] if c.get("type") == "output_text")
    # The answer is spoken: drop citation links and bare URLs.
    answer = re.sub(r"\s*\(\[[^\]]*\]\([^)]*\)\)|\[([^\]]*)\]\([^)]*\)", lambda m: m.group(1) or "", answer)
    answer = re.sub(r"\s*\(?https?://\S+\)?", "", answer)
    return 200, {"answer": re.sub(r"\s+", " ", answer).strip(), "model": data.get("model", model), "searched": searched}


# ---------- communication aid: recording -> words -> Mandarin text and speech (OpenAI) ----------
TRANSCRIBE_MODEL = "gpt-4o-mini-transcribe"
TTS_MODEL = "gpt-4o-mini-tts"


def openai_post(path, body, content_type, key, timeout=60):
    """POST to the OpenAI API; returns the raw response bytes. Raises RuntimeError with a readable reason."""
    req = urllib.request.Request("https://api.openai.com/v1/" + path, body,
                                 {"Content-Type": content_type, "Authorization": f"Bearer {key}"})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return r.read()
    except urllib.error.HTTPError as e:
        try:
            why = json.load(e).get("error", {}).get("message", "")
        except ValueError:
            why = ""
        raise RuntimeError(f"OpenAI answered {e.code}: {why[:300]}")
    except OSError as e:
        raise RuntimeError(f"Couldn't reach OpenAI ({e}). Is the internet connected?")


def translate_recording(audio, mime):
    """Recording -> (what was said, its Mandarin translation, Mandarin speech as mp3 bytes)."""
    key = openai_key()
    if not key:
        raise RuntimeError(f"No OpenAI key: set OPENAI_API_KEY or put it in {DEFAULT_KEY_FILE}.")
    ext = {"audio/ogg": "ogg", "audio/mp4": "mp4", "audio/wav": "wav", "audio/mpeg": "mp3"}.get(mime.split(";")[0], "webm")
    boundary = "----evernest" + os.urandom(8).hex()
    form = (f"--{boundary}\r\nContent-Disposition: form-data; name=\"model\"\r\n\r\n{TRANSCRIBE_MODEL}\r\n"
            f"--{boundary}\r\nContent-Disposition: form-data; name=\"file\"; filename=\"speech.{ext}\"\r\n"
            f"Content-Type: {mime.split(';')[0] or 'audio/webm'}\r\n\r\n").encode() + audio + f"\r\n--{boundary}--\r\n".encode()
    said = json.loads(openai_post("audio/transcriptions", form, f"multipart/form-data; boundary={boundary}", key))
    said = (said.get("text") or "").strip()
    if not said:
        return "", "", b""
    code, reply = openai_chat_plain([
        {"role": "system", "content": "Translate the user's words into natural, spoken Mandarin Chinese (Simplified "
                                      "characters). Reply with the translation only, no notes or pinyin."},
        {"role": "user", "content": said}])
    if code != 200:
        raise RuntimeError(reply["error"])
    mandarin = reply["answer"]
    speech = openai_post("audio/speech", json.dumps({"model": TTS_MODEL, "voice": "coral", "input": mandarin,
                                                     "instructions": "Speak clearly and warmly in Mandarin, at a calm pace.",
                                                     "response_format": "mp3"}).encode(), "application/json", key)
    return said, mandarin, speech


def openai_chat_plain(messages):
    """Like openai_chat, without web search (for translation)."""
    key = openai_key()
    model = user_env("OPENAI_MODEL") or DEFAULT_CHAT_MODEL
    payload = {"model": model, "input": messages, "max_output_tokens": 2000}
    if model.startswith(("gpt-5", "o")):
        payload["reasoning"] = {"effort": "low"}
    try:
        data = json.loads(openai_post("responses", json.dumps(payload).encode(), "application/json", key))
    except RuntimeError as e:
        return 502, {"error": str(e)}
    answer = "".join(c.get("text", "") for item in data.get("output") or [] if item.get("type") == "message"
                     for c in item.get("content") or [] if c.get("type") == "output_text")
    return 200, {"answer": answer.strip()}


# ---------- the web server itself (runs in the background process) ----------
def serve(port, snapshot_dir):
    """Serve the project folder, room snapshots at /snapshots/<room>.jpg, and an alert inbox:
    POST /api/alert {"message": "...", "urgent": false, "speak": true}
                                        -> queued for the page (the avatar speaks it; repeats of a
                                           message are silent for 10 min unless urgent is true)
                                           optional "kind": "medicine" + "detail": {"title", "lines"}
                                           -> the page also switches to the medicine view
    GET  /api/alerts?after=<id>         -> alerts newer than id
    POST /api/vlm {"verdict", "reason", "seconds"}
                                        -> the camera analysis's latest result, shown on the page
    POST /api/alerts/clear?page=<id>    -> forget all past alerts (the page does this on load);
                                           that page becomes the one that speaks alerts
    POST /api/pillbox {"status", "summary", "recheck"}
                                        -> the pill-box watcher's latest check (C:\\Users\\qiaos\\MMD\\
                                           watch_board.py), shown on the page; replies with recheck_at
    GET  /api/pillbox                   -> {"recheck_at": t}: when "Check medicine again" was last clicked
    POST /api/pillbox/recheck           -> "Check medicine again" on the home page: check the pill box at once
    """
    import threading
    from email.utils import formatdate
    from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
    from urllib.parse import parse_qs, urlparse

    alerts, lock = [], threading.Lock()
    # Only one open dashboard page speaks alerts (the most recently loaded), so an alert
    # isn't heard twice when several pages are open.
    # If that page stops checking in for 5 s (closed), the next page that checks in takes over.
    speaker = {"page": None, "seen": 0.0}
    # The camera analysis's latest verdict (POST /api/vlm from human_detect_analyze.py), shown live.
    vlm = {"latest": None}
    # The pill-box watcher's latest check, and when the page last asked it to check again at once.
    pillbox = {"latest": None, "recheck_at": 0.0}
    # Each camera board's state, as its script last reported it (POST /api/board): board name ->
    # {"url", "ok", "message", "time"}. The page shows one chip per board; a report older than
    # 30 s means the script itself has stopped.
    boards = {}

    class Handler(SimpleHTTPRequestHandler):
        def __init__(self, *a, **k):
            super().__init__(*a, directory=str(ROOT), **k)

        def end_headers(self):
            # Always re-check files, so an updated page or script is picked up on reload.
            if not any(h.startswith(b"Cache-Control") for h in getattr(self, "_headers_buffer", [])):
                self.send_header("Cache-Control", "no-cache")
            super().end_headers()

        def send_json(self, code, obj):
            data = json.dumps(obj).encode()
            self.send_response(code)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(data)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(data)

        def do_GET(self):
            url = urlparse(self.path)
            if url.path.startswith("/snapshots/"):
                room = url.path[len("/snapshots/"):].removesuffix(".jpg")
                if room in SNAPSHOT_ROOMS + EXTRA_IMAGES:   # only these names, never other files
                    return self.send_snapshot(Path(snapshot_dir) / f"{room}.jpg")
                return self.send_error(404)
            if url.path.startswith("/family/"):        # memory-game face photos: VLM/family/<name>.jpg
                name = url.path[len("/family/"):]
                if re.fullmatch(r"[a-z]+\.(jpg|png|webp)", name):   # plain names only, never other folders
                    kind = {"jpg": "image/jpeg", "png": "image/png", "webp": "image/webp"}[name.rsplit(".", 1)[1]]
                    return self.send_snapshot(Path(snapshot_dir) / "family" / name, kind)
                return self.send_error(404)
            if url.path == "/background.webp":           # the page background
                return self.send_snapshot(Path(snapshot_dir) / "samples" / "background.webp", "image/webp")
            if url.path == "/api/alerts":
                query = parse_qs(url.query)
                after = int((query.get("after") or ["0"])[0] or 0)
                page = (query.get("page") or [None])[0]
                with lock:
                    now = time.time()
                    if page and (speaker["page"] is None or now - speaker["seen"] > 5):
                        speaker["page"] = page              # the speaking page is gone: take over
                    if page and page == speaker["page"]:
                        speaker["seen"] = now
                    newer = [a for a in alerts if a["id"] > after]
                    last = alerts[-1]["id"] if alerts else 0
                return self.send_json(200, {"alerts": newer, "last": last, "speaker": speaker["page"],
                                            "version": page_version(), "vlm": vlm["latest"],
                                            "pillbox": pillbox["latest"],
                                            "boards": boards, "now": time.time()})
            if url.path == "/api/pillbox":                # the watcher asks: was "Check medicine again" clicked?
                return self.send_json(200, {"recheck_at": pillbox["recheck_at"]})
            return super().do_GET()

        def do_POST(self):
            if urlparse(self.path).path == "/api/chat":
                return self.chat()
            if urlparse(self.path).path == "/api/translate":     # communication aid: recording -> Mandarin
                origin = self.headers.get("Origin")
                if origin and origin != f"http://{HOST}:{port}":
                    return self.send_json(403, {"error": "forbidden"})
                size = int(self.headers.get("Content-Length") or 0)
                if not 0 < size <= 20_000_000:
                    return self.send_json(400, {"error": "Send a recording (up to 20 MB)."})
                try:
                    said, mandarin, speech = translate_recording(self.rfile.read(size), self.headers.get("Content-Type") or "")
                except RuntimeError as e:
                    return self.send_json(502, {"error": str(e)})
                return self.send_json(200, {"text": said, "mandarin": mandarin,
                                            "audio": base64.b64encode(speech).decode()})
            if urlparse(self.path).path == "/api/vlm":            # latest camera verdict, for display
                try:
                    body = json.loads(self.rfile.read(min(int(self.headers.get("Content-Length") or 0), 10_000)) or b"{}")
                    vlm["latest"] = {"verdict": str(body.get("verdict", ""))[:40], "reason": str(body.get("reason", ""))[:400],
                                     "seconds": float(body.get("seconds") or 0), "time": time.time()}
                except (ValueError, TypeError, AttributeError):
                    return self.send_json(400, {"error": "bad verdict"})
                return self.send_json(200, {"ok": True})
            if urlparse(self.path).path == "/api/board":          # a board script: is its board feeding data?
                try:
                    body = json.loads(self.rfile.read(min(int(self.headers.get("Content-Length") or 0), 10_000)) or b"{}")
                    name = str(body.get("board", ""))
                    if name not in ("home", "mmd", "help"):
                        raise ValueError(name)
                    boards[name] = {"url": str(body.get("url", ""))[:100], "ok": body.get("ok") is True,
                                    "message": str(body.get("message", ""))[:200], "time": time.time()}
                except (ValueError, TypeError, AttributeError):
                    return self.send_json(400, {"error": "bad board status"})
                return self.send_json(200, {"ok": True})
            if urlparse(self.path).path == "/api/pillbox":        # the pill-box watcher's latest check
                try:
                    body = json.loads(self.rfile.read(min(int(self.headers.get("Content-Length") or 0), 10_000)) or b"{}")
                    pillbox["latest"] = {"status": str(body.get("status", ""))[:20],
                                         "summary": str(body.get("summary", ""))[:300],
                                         "recheck": body.get("recheck") is True, "time": time.time()}
                except (ValueError, TypeError, AttributeError):
                    return self.send_json(400, {"error": "bad pill-box status"})
                return self.send_json(200, {"ok": True, "recheck_at": pillbox["recheck_at"]})
            if urlparse(self.path).path == "/api/pillbox/recheck":  # "Check medicine again" on the home page
                origin = self.headers.get("Origin")
                if origin and origin != f"http://{HOST}:{port}":
                    return self.send_json(403, {"error": "forbidden"})
                pillbox["recheck_at"] = time.time()
                return self.send_json(200, {"ok": True, "at": pillbox["recheck_at"]})
            if urlparse(self.path).path == "/api/alerts/clear":   # page refresh: forget past alerts
                origin = self.headers.get("Origin")
                if origin and origin != f"http://{HOST}:{port}":
                    return self.send_json(403, {"error": "forbidden"})
                with lock:
                    alerts.clear()
                    speaker["page"] = (parse_qs(urlparse(self.path).query).get("page") or [None])[0]
                    speaker["seen"] = time.time()
                return self.send_json(200, {"ok": True})
            if urlparse(self.path).path != "/api/alert":
                return self.send_error(404)
            try:
                body = json.loads(self.rfile.read(int(self.headers.get("Content-Length") or 0)) or b"{}")
                message = str(body.get("message", "")).strip()[:500]
                urgent = body.get("urgent") is True     # spoken every time, even if repeated
                speak = body.get("speak") is not False  # false: shown (and flashed) but not spoken
                nonce = str(body.get("nonce") or "")[:40]  # lets the sending page recognise its own alert
                # "medicine" (from the mmd pill-box watcher): the page switches to the medicine view
                # and shows detail = {"title": "...", "lines": ["...", ...]} under the pill-box photo.
                kind = "medicine" if body.get("kind") == "medicine" else ""
                d = body.get("detail") if isinstance(body.get("detail"), dict) else {}
                detail = {"title": str(d.get("title", ""))[:120],
                          "lines": [str(x)[:300] for x in (d.get("lines") or [])[:6]]} if kind else None
            except (ValueError, AttributeError, TypeError):
                message, urgent, speak, nonce, kind, detail = "", False, True, "", "", None
            if not message:
                return self.send_json(400, {"error": "message is required"})
            with lock:
                alert = {"id": (alerts[-1]["id"] + 1) if alerts else 1, "message": message, "time": time.time(),
                         "urgent": urgent, "speak": speak, "nonce": nonce}
                if kind:
                    alert.update(kind=kind, detail=detail)
                alerts.append(alert)
                del alerts[:-50]
            return self.send_json(200, {"ok": True, "id": alert["id"]})

        def chat(self):
            # Only this dashboard's own page may spend the OpenAI key.
            origin = self.headers.get("Origin")
            if origin and origin != f"http://{HOST}:{port}":
                return self.send_json(403, {"error": "forbidden"})
            try:
                body = json.loads(self.rfile.read(min(int(self.headers.get("Content-Length") or 0), 200_000)) or b"{}")
                messages = body["messages"]
                assert isinstance(messages, list) and messages
            except (ValueError, KeyError, AssertionError):
                return self.send_json(400, {"error": "messages are required"})
            code, reply = openai_chat(messages)
            return self.send_json(code, reply)

        def send_snapshot(self, path, content_type="image/jpeg"):
            try:
                data = path.read_bytes()
                mtime = os.path.getmtime(path)
            except OSError:
                return self.send_error(404, "No snapshot yet")
            self.send_response(200)
            self.send_header("Content-Type", content_type)
            self.send_header("Content-Length", str(len(data)))
            self.send_header("Last-Modified", formatdate(mtime, usegmt=True))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(data)

    ThreadingHTTPServer((HOST, port), Handler).serve_forever()


# ---------- FLM speech server ----------
def asr_works(url):
    """Send half a second of silence to Whisper; a server without it returns no text field."""
    import io
    import uuid
    import wave
    buf = io.BytesIO()
    with wave.open(buf, "wb") as w:
        w.setnchannels(1); w.setsampwidth(2); w.setframerate(16000); w.writeframes(b"\0\0" * 8000)
    b = uuid.uuid4().hex
    body = (f'--{b}\r\nContent-Disposition: form-data; name="model"\r\n\r\n{ASR_MODEL}\r\n'
            f'--{b}\r\nContent-Disposition: form-data; name="file"; filename="s.wav"\r\n'
            f"Content-Type: audio/wav\r\n\r\n").encode() + buf.getvalue() + f"\r\n--{b}--\r\n".encode()
    req = urllib.request.Request(url + "/v1/audio/transcriptions", data=body,
                                 headers={"Content-Type": f"multipart/form-data; boundary={b}"})
    try:
        with _opener.open(req, timeout=60) as r:
            return json.loads(r.read() or b"{}").get("text") is not None
    except (OSError, ValueError):
        return False


def start_flm(port, model):
    """Returns (state dict or None, ok)."""
    url = flm_url(port)
    if answers(url + "/v1/models"):
        say("OK", f"model server already running at {url}; reusing it (left running on stop)")
        if VOICE_INPUT and not asr_works(url):
            say("WARN", f"the FLM server at {url} has no Whisper loaded, so voice input won't work. "
                        f"Stop that server and run start again, or start it with: flm serve {model} --asr 1")
        return {"url": url, "pid": None, "owned": False}, True
    exe = shutil.which("flm")
    if not exe:
        say("WARN", "FastFlowLM (flm) not found; the camera analysis model is unavailable")
        return None, True
    cmd = [exe, "serve", model] + (["--asr", "1"] if VOICE_INPUT else []) + ["--host", HOST, "--port", str(port), "--quiet"]
    proc = spawn(cmd, FLM_LOG)
    if wait_for(url + "/v1/models", proc, 180):
        loaded = f"{model} + {ASR_MODEL}" if VOICE_INPUT else model
        say("OK", f"model server started at {url} ({loaded} on the NPU, pid {proc.pid})")
        return {"url": url, "pid": proc.pid, "owned": True}, True
    kill(proc.pid)
    say("ERROR", f"speech server did not start; see {FLM_LOG}")
    return None, False


# ---------- commands ----------
def start(port, open_browser, use_flm, flm_port, flm_model, snapshot_dir):
    state = read_state() or {}
    ok = True

    web = state.get("web")
    if web and answers(web["url"]):
        say("OK", f"dashboard already running at {web['url']} (pid {web['pid']})")
    else:
        if answers(web_url(port)):
            say("ERROR", f"port {port} is used by another program; try --port {port + 1}")
            return 1
        proc = spawn([sys.executable, str(Path(__file__).resolve()), "serve",
                      "--port", str(port), "--snapshot-dir", snapshot_dir], WEB_LOG)
        if not wait_for(web_url(port), proc, 10):
            kill(proc.pid)
            say("ERROR", f"dashboard did not start; see {WEB_LOG}")
            return 1
        web = {"url": web_url(port), "pid": proc.pid, "snapshot_dir": snapshot_dir}
        say("OK", f"dashboard started at {web['url']} (pid {web['pid']})")
        missing = [r for r in SNAPSHOT_ROOMS if not (Path(snapshot_dir) / f"{r}.jpg").exists()]
        if missing:
            say("WARN", f"no snapshot yet for {', '.join(missing)} (looking in {snapshot_dir})")
    state["web"] = web

    flm = state.get("flm")
    if use_flm:
        if not (flm and answers(flm["url"] + "/v1/models")):
            flm, ok = start_flm(flm_port, flm_model)
        else:
            say("OK", f"speech server already running at {flm['url']}")
    state["flm"] = flm

    STATE_FILE.write_text(json.dumps(state))
    RUNTIME_FILE.write_text(json.dumps({"flm_url": flm["url"] if flm else None,
                                        "asr_model": ASR_MODEL if VOICE_INPUT else None}))
    if open_browser:
        webbrowser.open(web["url"])
    return 0 if ok else 1


def stop():
    state = read_state()
    if not state:
        say("OK", "not running")
        return 0
    ok = True
    for name, label in (("web", "dashboard"), ("flm", "speech server")):
        s = state.get(name)
        if not s:
            continue
        if not s.get("owned", True):
            say("OK", f"{label} at {s['url']} was not started by this script; left running")
            continue
        kill(s["pid"])
        check = s["url"] + ("/v1/models" if name == "flm" else "")
        for _ in range(25):
            if not answers(check, timeout=0.3):
                break
            time.sleep(0.2)
        if answers(check, timeout=0.3):
            say("ERROR", f"{label} at {s['url']} still answers")
            ok = False
        else:
            say("OK", f"{label} stopped (pid {s['pid']})")
    STATE_FILE.unlink(missing_ok=True)
    RUNTIME_FILE.unlink(missing_ok=True)
    return 0 if ok else 1


def status():
    state = read_state() or {}
    web, flm = state.get("web"), state.get("flm")
    web_up = bool(web and answers(web["url"]))
    flm_up = bool(flm and answers(flm["url"] + "/v1/models"))
    say("OK" if web_up else "ERROR", f"dashboard {'running at ' + web['url'] if web_up else 'not running'}")
    if flm:
        say("OK" if flm_up else "ERROR", f"speech server {'running at ' + flm['url'] if flm_up else 'not running'}")
    else:
        say("WARN" if web_up else "ERROR", "speech server not started")
    if not web_up and not flm_up:
        STATE_FILE.unlink(missing_ok=True)
        RUNTIME_FILE.unlink(missing_ok=True)
    return 0 if web_up and (flm_up or not flm) else 1


def main():
    p = argparse.ArgumentParser(description="Control the room dashboard and its local speech server.")
    p.add_argument("command", choices=["start", "stop", "status", "serve"],
                   help="serve = run the web server in this process (used internally by start)")
    p.add_argument("--port", type=int, default=8765, help="dashboard port")
    p.add_argument("--open", action="store_true", help="open the dashboard in the default browser")
    p.add_argument("--no-flm", action="store_true", help="don't start the FastFlowLM speech server")
    p.add_argument("--flm-port", type=int, default=52625)
    p.add_argument("--flm-model", default="qwen3vl-flash:4b", help="chat model served next to Whisper")
    p.add_argument("--snapshot-dir", default=DEFAULT_SNAPSHOT_DIR,
                   help="folder with livingroom/kitchen/bedroom/office .jpg snapshots")
    a = p.parse_args()
    if a.command == "serve":
        return serve(a.port, a.snapshot_dir)
    if a.command == "start":
        return start(a.port, a.open, not a.no_flm, a.flm_port, a.flm_model, a.snapshot_dir)
    return stop() if a.command == "stop" else status()


if __name__ == "__main__":
    sys.exit(main())
