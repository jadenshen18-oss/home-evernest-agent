// Alerts from other programs (e.g. human_detect_analyze.py) arrive at the
// dashboard server (POST /api/alert). This page checks every second, shows the
// newest alert in a red banner, and has the avatar speak it.
//
// A camera alert (fall or pain) is shown every time, but spoken only if no camera alert
// was spoken in the last REPEAT_MS (1 minute, counted from the end of the speech); one within it is
// skipped. Nothing is ever replayed on a timer, so an event that stops is not repeated.
// Urgent alerts (a call for help) flash the Bedroom help picture every
// time, and are spoken every time the sender allows ("speak": false = don't), until
// someone presses Silence: then that alert is shown quietly (not spoken, no
// flashing) for SILENCE_MS (1 minute), and the banner says until when. Alerts from before the page opened are never
// replayed, and an alert being spoken is never cut off by the next one: an
// alert that arrives while one is being spoken waits and is said right after it.
// The browser blocks speech until the page is clicked once; alerts that come before
// that click wait and are said right after it (the 1-minute rule only counts alerts really said).

(() => {
  const POLL_MS = 1000, REPEAT_MS = 60 * 1000, SILENCE_MS = 60 * 1000, HELP_VIEW_MS = 30 * 1000;
  const silencedUntil = new Map();   // message -> time until which it stays quiet
  const banner = document.getElementById("alert-banner");
  const text = document.getElementById("alert-text");
  const when = document.getElementById("alert-time");
  const hint = document.getElementById("alert-hint");
  let lastId = null, speakingAlertUntil = 0;
  // With several dashboard pages open, only the most recently loaded one speaks alerts
  // and reports "help" (the server tells each page which one that is).
  const PAGE_ID = Math.random().toString(36).slice(2);
  let isSpeaker = true;
  const ownNonces = new Set();   // alerts this page raised itself and already handled
  let pageVersion = null;        // the server's code version when this page loaded
  let cameraSpokenAt = 0;         // when the avatar last finished saying a camera alert (estimated)

  const clock = t => new Date(t * 1000).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });

  // Browsers only allow speech after the user has interacted with the page once.
  const canSpeak = () => !navigator.userActivation || navigator.userActivation.hasBeenActive;
  let voiceProblem = "", retryOnClick = null;   // why the last alert wasn't heard, and that alert
  let speechLog = "";                           // sent with the next check, so .server.log shows if alerts were spoken
  const HINT = hint.textContent;
  function updateHint(e) {
    if (e instanceof Event && retryOnClick) { enqueue(retryOnClick); retryOnClick = null; voiceProblem = ""; }
    hint.textContent = voiceProblem ? `🔇 The last alert could not be spoken (${voiceProblem}): click anywhere on this page to hear it.` : HINT;
    hint.hidden = canSpeak() && !voiceProblem;
    // The first click lets the page speak: say what has been waiting (see "waiting" below).
    if (canSpeak()) setTimeout(sayNext, 0);
  }
  ["pointerdown", "keydown"].forEach(ev => window.addEventListener(ev, updateHint, { passive: true }));

  // Alerts waiting to be spoken: ones that came while another alert was being said, or before
  // the page was allowed to speak. Each is said in turn, never dropped. A camera alert keeps
  // only the newest one and still follows the 1-minute rule when its turn comes.
  let waiting = [];
  function enqueue(alert) {
    waiting = waiting.filter(a => a.message !== alert.message && !(isCamera(alert) && isCamera(a)));
    waiting.push(alert);
    if (waiting.length > 5) waiting.shift();
  }
  // An alert is still being said (a long one may run past the rough estimate). A chat answer
  // being spoken doesn't count: an alert interrupts it, as before.
  function busy() {
    const now = Date.now();
    return now < speakingAlertUntil || (now < speakingAlertUntil + 30 * 1000 && window.avatar.isTalking());
  }
  function sayNext() {
    if (!waiting.length || !isSpeaker || !window.avatar || !canSpeak() || busy()) return;
    const alert = waiting.shift();
    if (!alert.urgent && Date.now() < (silencedUntil.get(alert.message) || 0)) return sayNext();
    if (isCamera(alert) && Date.now() - cameraSpokenAt < REPEAT_MS) return sayNext();
    say(alert);
  }
  let helpTimer = null;
  const isCamera = a => !a.urgent && a.kind !== "medicine";

  function handle(alert) {
    const now = Date.now();
    // Silence quiets a camera alert for SILENCE_MS; a new call for help (urgent) is always spoken.
    const silenced = !alert.urgent && now < (silencedUntil.get(alert.message) || 0);
    banner.hidden = false;
    text.textContent = alert.message;
    // The later of the two reasons to stay quiet: Silence, or a camera alert said under a minute ago.
    const quietUntil = Math.max(silenced ? silencedUntil.get(alert.message) : 0, isCamera(alert) ? cameraSpokenAt + REPEAT_MS : 0);
    when.textContent = clock(alert.time) + (now < quietUntil ? ` · voice muted until ${clock(quietUntil / 1000)}` : "");
    banner.classList.remove("flash");
    if (!silenced) { void banner.offsetWidth; banner.classList.add("flash"); }
    window.dispatchEvent(new CustomEvent("dashboard-alert", { detail: alert }));

    // Every help detection flashes the Bedroom help picture, even when it isn't spoken.
    // The help warning clears by itself after HELP_VIEW_MS (a new call for help starts the time again);
    // the banner stays if it shows another alert by then.
    if (alert.urgent) {
      if (window.snapshots) window.snapshots.setHelp(true);
      clearTimeout(helpTimer);
      helpTimer = setTimeout(() => {
        if (window.snapshots) window.snapshots.setHelp(false);
        if (text.textContent === alert.message) banner.hidden = true;
      }, HELP_VIEW_MS);
    }
    if (silenced || alert.speak === false || !isSpeaker) return;   // acknowledged, told not to speak, or another page speaks
    // A missed-medicine warning (kind "medicine", from the pill-box watcher, at most hourly) is
    // always spoken; the 1-minute rule is only for the frequent camera (fall / pain) alerts.
    const tooSoon = isCamera(alert) && now - cameraSpokenAt < REPEAT_MS;   // a camera alert was said under a minute ago
    if (tooSoon || !window.avatar) return;
    // Not allowed to speak yet (no click since the page loaded), or something is being said:
    // keep it and say it as soon as possible.
    enqueue(alert);
    sayNext();
  }

  function say(alert) {
    const now = Date.now();
    // rough guard so the next alert doesn't cut this one off (about 15 characters a second)
    speakingAlertUntil = now + Math.max(2500, alert.message.length * 70);
    if (isCamera(alert)) cameraSpokenAt = speakingAlertUntil;   // only counted once it's really said
    window.avatar.speak(alert.message, problem => {
      speechLog = `${problem || "ok"} (alert at ${clock(alert.time)})`;
      if (!problem) { voiceProblem = ""; updateHint(); return; }
      // It was never heard: say so on the page, and keep the alert for the next click.
      speakingAlertUntil = 0;
      if (isCamera(alert)) cameraSpokenAt = 0;
      voiceProblem = problem; retryOnClick = alert;
      updateHint();
    });
  }

  // The camera analysis's latest result, live under the Living Room picture.
  function showVlm(v) {
    const el = document.getElementById("vlm-live");
    if (!el) return;
    if (!v) { el.innerHTML = '<span class="vlm-wait">Qwen: waiting for the first camera result…</span>'; return; }
    const age = Date.now() / 1000 - v.time;
    const cls = v.verdict === "All Good" ? "vlm-good" : (v.verdict === "In pain" || v.verdict === "Fall") ? "vlm-bad" : "vlm-wait";
    const esc = s => String(s).replace(/[&<>]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c]));
    el.innerHTML = `<b class="${cls}">Qwen: ${esc(v.verdict)}</b> · ${v.seconds.toFixed(1)} s · ${clock(v.time)}` +
      (age > 20 ? ` <span class="vlm-wait">(no new result for ${Math.round(age)} s)</span>` : "") +
      `<br><span class="vlm-reason">${esc(v.reason)}</span>`;
  }

  // The camera boards' state (each board's script reports it; dashboard /api/board): one chip
  // per board under the title. A script that hasn't reported for 30 s has stopped.
  const BOARDS = [
    { key: "home", label: "Home camera", url: "192.168.1.4" },
    { key: "mmd", label: "Pill box", url: "192.168.1.219" },
    { key: "help", label: "Kitchen / help", url: "192.168.1.19" },
  ];
  const STALE_S = 30;
  function showBoards(boards, now) {
    const el = document.getElementById("boards");
    if (!el) return;
    const esc = s => String(s).replace(/[&<>]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c]));
    el.innerHTML = BOARDS.map(b => {
      const r = (boards || {})[b.key];
      let cls = "", text = "waiting for its script";
      if (r) {
        const age = Math.max(0, Math.round((now || Date.now() / 1000) - r.time));
        if (age > STALE_S) { cls = "bad"; text = `its script isn't running (no report for ${age} s)`; }
        else { cls = r.ok ? "ok" : "bad"; text = r.message; }
      }
      return `<span class="board ${cls}" title="${esc(b.label)} board at ${esc(b.url)}"><span class="dot"></span>` +
             `<b>${esc(b.label)}</b> ${esc(b.url)}: ${esc(text)}</span>`;
    }).join("");
  }

  async function poll() {
    try {
      const spoken = speechLog ? `&speech=${encodeURIComponent(speechLog)}` : "";
      speechLog = "";
      const res = await fetch(`/api/alerts?after=${lastId ?? 0}&page=${PAGE_ID}${spoken}`, { cache: "no-store" });
      if (res.ok) {
        const data = await res.json();
        // The page's code changed on the server: reload, so an open page never runs old code
        // (not while the avatar is speaking an alert).
        if (data.version) {
          if (pageVersion === null) pageVersion = data.version;
          else if (data.version !== pageVersion && !(window.speechSynthesis && speechSynthesis.speaking)) location.reload();
        }
        isSpeaker = !data.speaker || data.speaker === PAGE_ID;
        showVlm(data.vlm);
        showBoards(data.boards, data.now);
        // The pill-box watcher's latest check (agent.js shows it after "Check medicine again").
        if (data.pillbox) window.dispatchEvent(new CustomEvent("pillbox-status", { detail: data.pillbox }));
        // First check, or the server restarted (its count starts over): don't replay old alerts.
        if (lastId === null || data.last < lastId) lastId = data.last;
        else if (data.alerts.length) {
          lastId = data.alerts[data.alerts.length - 1].id;
          // Several can arrive between two checks (e.g. a fall and a missed medicine): handle each,
          // so none is lost. The banner ends on the newest; "waiting" sorts out what is spoken.
          for (const a of data.alerts) {
            const raisedHere = a.nonce && ownNonces.delete(a.nonce);
            if (!raisedHere) handle(a);
          }
        }
      }
    } catch (e) { /* dashboard server restarting; try again next tick */ }
    sayNext();   // the alert being said has ended: say the next waiting one
    setTimeout(poll, POLL_MS);
  }

  // Silence: the alert on the banner is acknowledged; stop saying it and don't repeat it for SILENCE_MS.
  document.getElementById("alert-close").addEventListener("click", () => {
    const message = text.textContent;
    silencedUntil.set(message, Date.now() + SILENCE_MS);
    waiting = waiting.filter(a => a.message !== message);
    if (retryOnClick && retryOnClick.message === message) { retryOnClick = null; voiceProblem = ""; updateHint(); }
    if (Date.now() < speakingAlertUntil && window.avatar) { window.avatar.stop(); speakingAlertUntil = 0; }
    if (window.snapshots) window.snapshots.setHelp(false);   // back to the live Bedroom picture
    banner.hidden = true;
  });
  // ---------- "help" heard by this page's microphone (replaces the Uno Q's help_detect_alert.py) ----------
  // Every phrase Whisper hears (voice.js "voice-text") is checked for the word "help". Each
  // detection is sent as an urgent alert, like the Uno Q script did: it always flashes the
  // Bedroom help picture and is spoken, every time (Silence stops the current one only).
  // (The microphone is ignored while the avatar talks, so its own alert can't set this off.)
  const HELP_WORD = /\bhelp\b/i;
  const HELP_MESSAGE = "Alert, Mister Williams Smith Needs help immediately in the bedroom, texted 18008764535 twice";
  window.isHelpCall = text => HELP_WORD.test(text || "");
  // The alarm starts on this page at once (banner, flashing, speech), and the server is told so
  // other open pages show it too; the nonce lets this page skip it when its poll brings it back.
  function reportHelp() {
    if (!isSpeaker) return;                                  // one report per detection, from one page
    const speak = true;                                      // every detection is spoken
    const nonce = Math.random().toString(36).slice(2);
    ownNonces.add(nonce);
    handle({ message: HELP_MESSAGE, time: Date.now() / 1000, urgent: true, speak });
    fetch("/api/alert", { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ message: HELP_MESSAGE, urgent: true, speak, nonce }) }).catch(() => {});
  }
  // Heard while still being spoken (voice.js early check) ...
  window.addEventListener("voice-help", reportHelp);
  // ... or in the phrase's full transcription, unless the early check already raised it.
  window.addEventListener("voice-text", e => {
    if (window.isHelpCall(e.detail.text) && !e.detail.helpReported) reportHelp();
  });

  updateHint();
  // Every page load starts fresh: the server forgets past alerts before the first check.
  // This page also becomes the one that speaks alerts.
  fetch(`/api/alerts/clear?page=${PAGE_ID}`, { method: "POST" }).catch(() => {}).finally(poll);
})();
