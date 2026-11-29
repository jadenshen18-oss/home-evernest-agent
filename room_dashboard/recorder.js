// Record button: press once to record from the microphone, press again to stop; the
// recording then plays back right away. It stays in this page only (not saved, uploaded
// or transcribed). The microphone is only asked for when the button is pressed.

(() => {
  const btn = document.getElementById("record");
  const status = document.getElementById("record-status");
  let rec = null, stream = null, chunks = [], player = null, startedAt = 0, timer = null;

  const say = msg => { status.textContent = msg; };
  const setButton = recording => {
    btn.textContent = recording ? "⏹ Stop" : "🎙 Record";
    btn.classList.toggle("rec", recording);
    btn.title = recording ? "Stop recording and play it back" : "Record your voice, then press again to hear it";
  };

  async function startRecording() {
    if (player) { player.pause(); player = null; }
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
    } catch (e) {
      say("The microphone is blocked or missing: allow it for this page and try again.");
      return;
    }
    chunks = [];
    rec = new MediaRecorder(stream);
    rec.ondataavailable = e => { if (e.data.size) chunks.push(e.data); };
    rec.onstop = playBack;
    rec.start();
    startedAt = Date.now();
    setButton(true);
    timer = setInterval(() => say(`Recording… ${Math.round((Date.now() - startedAt) / 1000)} s`), 250);
  }

  function stopRecording() {
    clearInterval(timer);
    if (rec && rec.state !== "inactive") rec.stop();
    if (stream) stream.getTracks().forEach(t => t.stop());    // microphone off again
    setButton(false);
  }

  function playBack() {
    const secs = ((Date.now() - startedAt) / 1000).toFixed(1);
    const blob = new Blob(chunks, { type: rec.mimeType || "audio/webm" });
    rec = null; stream = null;
    if (!blob.size) { say("Nothing was recorded."); return; }
    const url = URL.createObjectURL(blob);
    player = new Audio(url);
    player.onended = () => { say(`Played back your ${secs} s recording.`); URL.revokeObjectURL(url); };
    say(`Playing back your ${secs} s recording…`);
    player.play().catch(() => say("Couldn't play the recording back."));
  }

  btn.addEventListener("click", () => (rec ? stopRecording() : startRecording()));
  setButton(false);
  // for testing
  window.recorder = { recording: () => !!rec, player: () => player };
})();
