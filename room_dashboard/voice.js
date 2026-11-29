// Always-on voice input, fully local: the microphone stays on, each phrase
// someone says is sent to the FastFlowLM server on this computer (Whisper on
// the Ryzen AI NPU), and the words are added to the text box.
//
// Each transcribed phrase is announced as "voice-text" and kept in
// window.lastTranscript. After 5 seconds with no speech, everything said since
// the last pause is announced as "voice-utterance" (and a new line starts in
// the text box):
//   window.addEventListener("voice-utterance", e => e.detail.text)

(() => {
  const $ = id => document.getElementById(id);
  const status = $("mic-status"), box = $("say");
  let flmUrl = "http://127.0.0.1:52625";
  let asrModel = "whisper-v3:turbo";
  const END_SILENCE_MS = 5000;          // quiet this long ends an utterance
  const BOX_MAX_CHARS = 4000;           // keep the text box from growing forever
  const RATE = 16000;

  // The microphone is only used when the server has voice input on (.runtime.json names a
  // speech-to-text model); with it off, the page never asks for the microphone.
  const config = fetch(".runtime.json", { cache: "no-store" })
    .then(r => (r.ok ? r.json() : null))
    .then(cfg => { if (cfg && cfg.flm_url) flmUrl = cfg.flm_url; asrModel = cfg ? cfg.asr_model : null; return asrModel; })
    .catch(() => null);

  const say = msg => { status.textContent = msg; };
  const listening = () => say("🎤 Listening…");

  // ---------- WAV encoding + transcription ----------
  function wavFromPcm(pcm, rate) {
    const buf = new ArrayBuffer(44 + pcm.length * 2), v = new DataView(buf);
    const str = (o, s) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
    str(0, "RIFF"); v.setUint32(4, 36 + pcm.length * 2, true); str(8, "WAVE");
    str(12, "fmt "); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
    v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
    str(36, "data"); v.setUint32(40, pcm.length * 2, true);
    for (let i = 0; i < pcm.length; i++) {
      const s = Math.max(-1, Math.min(1, pcm[i]));
      v.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
    }
    return new Blob([buf], { type: "audio/wav" });
  }

  async function transcribeWav(wav) {
    const form = new FormData();
    form.append("file", wav, "speech.wav");
    form.append("model", asrModel);
    form.append("language", "en");      // expect English (reduces drift into other languages)
    const res = await fetch(flmUrl + "/v1/audio/transcriptions", { method: "POST", body: form });
    if (!res.ok) throw new Error(`FLM answered ${res.status}`);
    return ((await res.json()).text || "").trim();
  }

  // ---------- trace log (window.mic.log()) ----------
  const traceLog = [], traceStart = performance.now();
  function trace(msg) {
    traceLog.push(`${((performance.now() - traceStart) / 1000).toFixed(1)}s ${msg}`);
    if (traceLog.length > 100) traceLog.shift();
  }

  // ---------- listening state ----------
  const st = {
    on: false, ctx: null, stream: null,
    noise: 0.004, speaking: false, speechMs: 0, quietMs: 0, seg: [], pre: [], preLen: 0,
    muteUntil: 0, lastSpeechAt: 0, pending: 0, queue: Promise.resolve(),
    utterance: [],        // phrases since the last long pause
    lastWav: null,
    // "help" is checked while someone is still talking (see earlyHelpCheck)
    segNo: 0, earlyAtMs: 0, earlyBusy: false, helpSegs: new Set(),
  };
  const EARLY_CHECK_MS = 1200;   // while speaking, check the audio so far for "help" this often

  function addToBox(text) {
    const sep = box.value && !/\s$/.test(box.value) ? " " : "";
    box.value = (box.value + sep + text).slice(-BOX_MAX_CHARS);
    box.scrollTop = box.scrollHeight;
  }

  function endUtterance() {
    const text = st.utterance.join(" ").replace(/\s+/g, " ").trim();
    st.utterance = [];
    box.value = box.value.replace(/\s*$/, "") + "\n";
    if (text) {
      trace(`utterance ended: "${text}"`);
      window.dispatchEvent(new CustomEvent("voice-utterance", { detail: { text } }));
    }
    listening();
  }

  // Whisper invents words for non-speech sound (hum, clicks, breathing, TV music):
  // "you", "sad", "Thank you.", "Obrigado", "*gunshot*", "[Music]", or text in another
  // script. Each sentence is checked on its own; real sentences that merely contain
  // these words are kept. (A real "thank you" said on its own is dropped too.)
  const PHANTOMS = new Set(["you", "sad", "so", "bye", "bye bye", "uh", "um", "hmm", "mm", "oh", "ah", "huh",
    "thank you", "thank you very much", "thanks", "thanks for watching", "thank you for watching",
    "please subscribe", "like and subscribe", "see you next time", "the end",
    "obrigado", "obrigada", "gracias", "merci", "danke", "grazie",
    "amen", "okay", "ok", "all right", "alright", "yeah", "yep", "mhm", "uh huh", "hey"]);
  const NON_LATIN = /[^\u0000-ɏ -⁯\s]/u;          // letters outside Latin script
  const PHANTOM_RE = new RegExp(`\\b(${[...PHANTOMS].sort((a, b) => b.length - a.length).join("|")})\\b`, "g");
  function cleanTranscript(text) {
    text = (text || "").replace(/\*[^*]*\*|\[[^\]]*\]|\([^)]*\)|♪+/g, " ");
    const kept = (text.match(/[^.!?]+[.!?]*/g) || []).map(s => s.trim()).filter(s => {
      const bare = s.toLowerCase().replace(/[^a-z' ]/g, " ");
      return bare.replace(PHANTOM_RE, " ").trim() && !NON_LATIN.test(s);   // not made only of phantoms
    });
    return kept.join(" ").replace(/\s+/g, " ").trim();
  }

  // Is there really a human voice in this audio? Whisper invents whole sentences from noise
  // (and this server gives no confidence score), so only voiced audio is sent to it. A voice
  // has a pitch (80-400 Hz, found by autocorrelation) and its loudness rises and falls with
  // the syllables; rustling, clicks, knocks and breathing have no pitch, and a fan's hum has
  // a pitch but a flat loudness. Returns true when there is at least MIN_VOICED_MS of voice.
  const MIN_VOICED_MS = 120;   // a short "Help!" has about 180 ms of voice; noise had under 100
  function hasVoice(pcm) {
    const N = 512, HOP = 256, thr = Math.max(0.012, st.noise * 3.5);
    let voiced = 0; const levels = [];
    for (let s = 0; s + N <= pcm.length; s += HOP) {
      let mean = 0; for (let i = 0; i < N; i++) mean += pcm[s + i];
      mean /= N;
      const f = new Float32Array(N); let e = 0;
      for (let i = 0; i < N; i++) { f[i] = pcm[s + i] - mean; e += f[i] * f[i]; }
      const rms = Math.sqrt(e / N);
      if (rms < thr) continue;
      levels.push(rms);
      let best = 0;
      for (let lag = 40; lag <= 200; lag += 2) {            // 400 Hz down to 80 Hz
        let c = 0, a = 0, b = 0;
        for (let i = 0; i + lag < N; i++) { c += f[i] * f[i + lag]; a += f[i] * f[i]; b += f[i + lag] * f[i + lag]; }
        const r = c / Math.sqrt(a * b + 1e-12);
        if (r > best) best = r;
      }
      if (best > 0.5) voiced++;
    }
    const voicedMs = voiced * HOP / RATE * 1000;
    const m = levels.reduce((x, y) => x + y, 0) / (levels.length || 1);
    const swing = levels.length > 1 ? Math.sqrt(levels.reduce((x, y) => x + (y - m) ** 2, 0) / levels.length) / m : 0;
    return { ok: voicedMs >= MIN_VOICED_MS && swing > 0.25, voicedMs: Math.round(voicedMs), swing: +swing.toFixed(2) };
  }

  // While a phrase is still being spoken, send the audio so far to Whisper (one check at a
  // time) and look only for "help" (window.isHelpCall, from alerts.js). The moment it's
  // heard, "voice-help" is announced, without waiting for the speaker to pause. The phrase's
  // full transcription later says helpReported, so the alarm isn't raised twice.
  async function earlyHelpCheck(no, blocks) {
    st.earlyBusy = true;
    try {
      const len = blocks.reduce((n, b) => n + b.length, 0), pcm = new Float32Array(len);
      let o = 0; for (const b of blocks) { pcm.set(b, o); o += b.length; }
      if (!hasVoice(pcm).ok) return;                          // no voice yet: nothing to check
      const text = cleanTranscript(await transcribeWav(wavFromPcm(pcm, RATE)));
      if (text && !st.helpSegs.has(no) && window.isHelpCall(text)) {
        st.helpSegs.add(no);
        trace(`"help" heard while still speaking: "${text}"`);
        window.dispatchEvent(new CustomEvent("voice-help", { detail: { text } }));
      }
    } catch (e) { /* the full phrase is still transcribed and checked when it ends */ }
    finally { st.earlyBusy = false; }
  }

  function handleSegment(pcm, no) {
    // Not a human voice (noise, knocks, rustling, a fan): never sent to Whisper, so it can't
    // invent words for it.
    const v = hasVoice(pcm);
    if (!v.ok) {
      trace(`skipped ${(pcm.length / RATE).toFixed(1)} s of sound with no voice (voiced ${v.voicedMs} ms, swing ${v.swing})`);
      if (!st.pending) listening();
      return;
    }
    // Phrases wait their turn (the NPU is shared); only a runaway backlog is dropped.
    if (st.pending >= 10) { trace("busy: dropped a phrase"); say("🎤 Too much to transcribe; some words were skipped."); return; }
    st.pending++;
    const secs = (pcm.length / RATE).toFixed(1);
    st.queue = st.queue.then(async () => {
      let text = "";
      say("🎤 Transcribing…");
      try {
        const t0 = performance.now();
        st.lastWav = wavFromPcm(pcm, RATE);
        const raw = await transcribeWav(st.lastWav);
        text = cleanTranscript(raw);
        trace(`transcribed ${secs} s in ${((performance.now() - t0) / 1000).toFixed(1)} s: "${raw}"${text === raw ? "" : ` -> kept "${text}"`}`);
      } catch (e) {
        say(`Couldn't reach the speech server at ${flmUrl}. Start it with: dashboard.ps1 start`);
        return;
      } finally { st.pending--; }
      if (text) {
        addToBox(text);
        st.utterance.push(text);
        window.lastTranscript = text;
        const helpReported = st.helpSegs.delete(no);          // already raised while it was being spoken
        window.dispatchEvent(new CustomEvent("voice-text", { detail: { text, helpReported } }));
      }
      if (!st.pending) listening();
    });
  }

  // Speech detection: find where each phrase starts and ends from the sound level.
  function onAudio(block) {
    const now = performance.now();
    const blockMs = (block.length / RATE) * 1000;
    // Ignore the avatar's own voice (and a moment after it stops).
    if (window.speechSynthesis && speechSynthesis.speaking) {
      st.muteUntil = now + 400;
      st.speaking = false; st.seg = []; st.speechMs = 0; st.quietMs = 0;
      st.lastSpeechAt = now;
      return;
    }
    if (now < st.muteUntil && !st.speaking) { st.speechMs = 0; return; }
    let sum = 0;
    for (let i = 0; i < block.length; i++) sum += block[i] * block[i];
    const rms = Math.sqrt(sum / block.length);
    const thr = Math.max(0.012, st.noise * 3.5);

    if (!st.speaking) {
      st.noise = st.noise * 0.995 + Math.min(rms, 0.05) * 0.005;   // track background level
      st.pre.push(block); st.preLen += block.length;               // keep ~0.4 s before speech starts
      while (st.preLen > RATE * 0.4) st.preLen -= st.pre.shift().length;
      st.speechMs = rms > thr ? st.speechMs + blockMs : 0;
      if (st.speechMs >= 60) {
        st.speaking = true; st.quietMs = 0;
        st.seg = [...st.pre]; st.pre = []; st.preLen = 0;
        st.segNo++; st.earlyAtMs = 0;
        say("🎤 Hearing…");
      }
    } else {
      st.seg.push(block);
      st.quietMs = rms < thr * 0.7 ? st.quietMs + blockMs : 0;
      const segMs = (st.seg.reduce((n, b) => n + b.length, 0) / RATE) * 1000;
      // Check for "help" without waiting for the pause at the end of the phrase.
      if (window.isHelpCall && !st.earlyBusy && segMs >= 700 && segMs - st.earlyAtMs >= EARLY_CHECK_MS) {
        st.earlyAtMs = segMs;
        earlyHelpCheck(st.segNo, st.seg.slice());
      }
      if (st.quietMs >= 800 || segMs >= 15000) {
        st.speaking = false;
        st.lastSpeechAt = now;
        const len = st.seg.reduce((n, b) => n + b.length, 0);
        const pcm = new Float32Array(len);
        let o = 0; for (const b of st.seg) { pcm.set(b, o); o += b.length; }
        st.seg = []; st.speechMs = 0;
        if (segMs - st.quietMs >= 300) handleSegment(pcm, st.segNo);   // skip clicks and bumps
        else if (!st.pending) listening();
      }
    }
    // 5 s of quiet (with every phrase transcribed) ends the utterance.
    if (st.utterance.length && !st.speaking && st.pending === 0 && now - st.lastSpeechAt > END_SILENCE_MS)
      endUtterance();
  }

  async function start() {
    if (!(await config)) { status.textContent = ""; return; }   // voice input is off
    try {
      st.stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
    } catch (e) {
      say("🎤 The microphone is blocked or missing. Allow microphone access for this page, then reload.");
      return;
    }
    st.ctx = new AudioContext({ sampleRate: RATE });
    const code = "class Tap extends AudioWorkletProcessor{process(i){const c=i[0]&&i[0][0];if(c)this.port.postMessage(c.slice(0));return true}}registerProcessor('tap',Tap)";
    await st.ctx.audioWorklet.addModule(URL.createObjectURL(new Blob([code], { type: "text/javascript" })));
    const node = new AudioWorkletNode(st.ctx, "tap");
    node.port.onmessage = e => onAudio(e.data);
    st.ctx.createMediaStreamSource(st.stream).connect(node);
    st.on = true; st.lastSpeechAt = performance.now();
    // Browsers keep audio paused until the page has been clicked once.
    const resume = () => st.ctx.resume().then(() => { if (st.ctx.state === "running") listening(); });
    if (st.ctx.state !== "running") {
      say("🎤 Click anywhere on this page once to start listening.");
      ["pointerdown", "keydown"].forEach(ev => window.addEventListener(ev, resume, { once: true }));
      resume();
    } else listening();
  }
  start();

  // for scripts and testing
  window.mic = { hasVoice, state: () => ({ on: st.on, running: st.ctx && st.ctx.state, pending: st.pending }),
                   log: () => traceLog.slice(), lastWav: () => st.lastWav, feed: onAudio };
})();
