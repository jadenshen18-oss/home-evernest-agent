// Communication aid ("communication aid" command): record yourself or someone else, then
// Repeat plays the recording again, and Mandarin shows what was said, its Mandarin
// translation, and speaks it. Translation goes through the dashboard server to OpenAI
// (/api/translate: speech-to-text, translation, Mandarin speech); the recording isn't kept.

(() => {
  const $ = id => document.getElementById(id);
  const ui = { rec: $("ca-record"), repeat: $("ca-repeat"), zh: $("ca-mandarin"), status: $("ca-status"),
               said: $("ca-said"), zhText: $("ca-zh") };
  let rec = null, stream = null, chunks = [], blob = null, url = null, player = null, startedAt = 0, timer = null;
  let translated = null;     // {text, mandarin, audioUrl} for the current recording

  const say = msg => { ui.status.textContent = msg; };
  const stopPlaying = () => { if (player) { player.pause(); player = null; } };
  const setButtons = () => {
    const recording = !!rec;
    ui.rec.textContent = recording ? "⏹ Stop" : "🎙 Record";
    ui.rec.classList.toggle("rec", recording);
    ui.repeat.disabled = ui.zh.disabled = recording || !blob;
  };

  async function start() {
    stopPlaying();
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
    } catch (e) {
      say("The microphone is blocked or missing: allow it for this page and try again.");
      return;
    }
    chunks = [];
    rec = new MediaRecorder(stream);
    rec.ondataavailable = e => { if (e.data.size) chunks.push(e.data); };
    rec.onstop = () => {
      const type = rec.mimeType || "audio/webm";
      rec = null; stream = null;
      const b = new Blob(chunks, { type });
      if (!b.size) { say("Nothing was recorded."); setButtons(); return; }
      forget();
      blob = b; url = URL.createObjectURL(b);
      say(`Recorded ${((Date.now() - startedAt) / 1000).toFixed(1)} s. Press Repeat to hear it, or Mandarin to translate it.`);
      setButtons();
    };
    rec.start();
    startedAt = Date.now();
    setButtons();
    timer = setInterval(() => say(`Recording… ${Math.round((Date.now() - startedAt) / 1000)} s. Press Stop when done.`), 250);
  }

  function stop() {
    clearInterval(timer);
    if (rec && rec.state !== "inactive") rec.stop();
    if (stream) stream.getTracks().forEach(t => t.stop());    // microphone off again
  }

  function play(src, done) {
    stopPlaying();
    if (window.avatar) window.avatar.stop();
    player = new Audio(src);
    player.onended = () => { player = null; say(done); };
    player.play().catch(() => say("Couldn't play the sound."));
  }

  function repeat() {
    if (!url) return;
    say("Playing the recording…");
    play(url, "Played the recording.");
  }

  async function mandarin() {
    if (!blob) return;
    stopPlaying();
    if (translated) { say("Speaking Mandarin…"); return play(translated.audioUrl, "Spoke the Mandarin translation."); }
    ui.zh.disabled = true;
    say("Translating into Mandarin…");
    const mine = blob;
    try {
      const res = await fetch("/api/translate", { method: "POST", headers: { "Content-Type": blob.type }, body: blob });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || `The dashboard server answered ${res.status}`);
      if (mine !== blob) return;                               // a new recording was made meanwhile
      if (!data.text) { say("No words were heard in the recording. Try recording again, closer to the microphone."); return; }
      const bytes = Uint8Array.from(atob(data.audio), c => c.charCodeAt(0));
      translated = { ...data, audioUrl: URL.createObjectURL(new Blob([bytes], { type: "audio/mpeg" })) };
      ui.said.textContent = data.text;
      ui.zhText.textContent = data.mandarin;
      say("Speaking Mandarin…");
      play(translated.audioUrl, "Spoke the Mandarin translation. Press Mandarin to hear it again.");
    } catch (e) {
      say("Couldn't translate: " + (e.message || e));
    } finally {
      setButtons();
    }
  }

  function forget() {                                          // drop the previous recording and translation
    if (url) URL.revokeObjectURL(url);
    if (translated) URL.revokeObjectURL(translated.audioUrl);
    blob = url = translated = null;
    ui.said.textContent = ui.zhText.textContent = "";
  }

  ui.rec.addEventListener("click", () => (rec ? stop() : start()));
  ui.repeat.addEventListener("click", repeat);
  ui.zh.addEventListener("click", mandarin);
  setButtons();

  window.commAid = {
    open() { say("Press Record, speak, then press Stop."); setButtons(); },
    close() { stop(); stopPlaying(); },
  };
})();
