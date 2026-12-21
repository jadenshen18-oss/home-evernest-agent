// Talking portrait avatar with lip sync, fully local.
// Speech: the browser's built-in speechSynthesis, restricted to voices installed
// on this computer (localService === true), so no text leaves the machine.
// Lip sync: each spoken word fires a "boundary" event; the word is turned into
// mouth shapes (visemes) from its spelling, spread over the word's estimated
// length. The speaking rate is measured live from the boundary events.

(() => {
  // ---------- mouth shapes ----------
  // w: half-width, open: how far apart the lips are, round: pucker,
  // tt/tb: upper/lower teeth showing, tongue: tongue raised, bite: upper teeth on lower lip
  const V = {
    rest: { w: 19, open: 0,  round: 0,   tt: 0,   tb: 0,   tongue: 0,  bite: 0 },
    mbp:  { w: 17, open: 0,  round: 0.1, tt: 0,   tb: 0,   tongue: 0,  bite: 0 },
    aa:   { w: 21, open: 15, round: 0,   tt: 1,   tb: 0,   tongue: 0,  bite: 0 },
    uh:   { w: 20, open: 9,  round: 0.1, tt: 0.6, tb: 0,   tongue: 0,  bite: 0 },
    eh:   { w: 22, open: 9,  round: 0,   tt: 1,   tb: 0.5, tongue: 0,  bite: 0 },
    ih:   { w: 22, open: 6,  round: 0,   tt: 1,   tb: 0.6, tongue: 0,  bite: 0 },
    ee:   { w: 24, open: 4,  round: 0,   tt: 1,   tb: 1,   tongue: 0,  bite: 0 },
    oh:   { w: 14, open: 12, round: 0.8, tt: 0.3, tb: 0,   tongue: 0,  bite: 0 },
    oo:   { w: 10, open: 6,  round: 1,   tt: 0,   tb: 0,   tongue: 0,  bite: 0 },
    fv:   { w: 20, open: 1,  round: 0,   tt: 0,   tb: 0,   tongue: 0,  bite: 1 },
    th:   { w: 20, open: 5,  round: 0,   tt: 1,   tb: 0,   tongue: 1,  bite: 0 },
    dd:   { w: 20, open: 5,  round: 0,   tt: 1,   tb: 0.3, tongue: 0.6, bite: 0 },
    ss:   { w: 22, open: 2.5,round: 0,   tt: 1,   tb: 1,   tongue: 0,  bite: 0 },
    sh:   { w: 14, open: 6,  round: 0.6, tt: 1,   tb: 1,   tongue: 0,  bite: 0 },
    r:    { w: 15, open: 5,  round: 0.5, tt: 0.4, tb: 0,   tongue: 0,  bite: 0 },
    kk:   { w: 20, open: 8,  round: 0,   tt: 0.7, tb: 0.2, tongue: 0.2, bite: 0 },
  };
  // close: lips pressed together. The cartoon draws that from open = 0; the photo
  // (which starts from a smile) needs it spelled out.
  for (const k in V) V[k].close = { mbp: 1, oo: 0.35, r: 0.2 }[k] || 0;

  // ---------- spelling -> mouth shapes ----------
  const DIGRAPHS = {
    th: "th", sh: "sh", ch: "sh", ph: "fv", wh: "oo", ck: "kk", ng: "kk", qu: "oo",
    oo: "oo", ee: "ee", ea: "ee", ie: "ee", ou: "oh", ow: "oh", oa: "oh", au: "oh",
    aw: "oh", ai: "eh", ay: "eh", ey: "eh", oi: "oh", oy: "oh",
    gh: null, kn: "dd", wr: "r",    // silent / reduced letters (through, know, write)
  };
  const SINGLE = {
    a: "aa", e: "eh", i: "ih", o: "oh", u: "uh", y: "ee",
    b: "mbp", m: "mbp", p: "mbp", f: "fv", v: "fv",
    t: "dd", d: "dd", n: "dd", l: "dd",
    s: "ss", z: "ss", x: "ss", c: "ss", j: "sh",
    g: "kk", k: "kk", q: "kk", h: "uh", w: "oo", r: "r",
  };
  const DIGITS = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine"];

  function toVisemes(word) {
    const text = word.toLowerCase().replace(/\d/g, d => " " + DIGITS[d] + " ").replace(/[^a-z ]/g, " ");
    const out = [];
    for (let t of text.split(/\s+/).filter(Boolean)) {
      if (t.length > 3 && t.endsWith("e") && !/[aeiouy]e$/.test(t)) t = t.slice(0, -1); // silent final e
      for (let i = 0; i < t.length; ) {
        const two = t.substr(i, 2);
        let v;
        if (two.length === 2 && two in DIGRAPHS) { v = DIGRAPHS[two]; i += 2; }
        else {
          const ch = t[i];
          v = ch === "c" && /[aou]/.test(t[i + 1] || "") ? "kk" : SINGLE[ch];
          i += 1;
        }
        if (v && out[out.length - 1] !== v) out.push(v);
      }
    }
    return out;
  }

  // ---------- portrait ----------
  const svg = document.getElementById("avatar");
  svg.innerHTML = `
    <defs>
      <clipPath id="mouth-clip"><path id="mouth-clip-path"/></clipPath>
      <radialGradient id="cheek" cx="50%" cy="50%" r="50%">
        <stop offset="0" stop-color="#e88a7a" stop-opacity=".45"/><stop offset="1" stop-color="#e88a7a" stop-opacity="0"/>
      </radialGradient>
    </defs>
    <!-- scrubs, neck, stethoscope -->
    <path d="M26,280 C30,238 68,222 120,222 C172,222 210,238 214,280 Z" fill="#3e9c97"/>
    <rect x="104" y="194" width="32" height="36" rx="12" fill="#ebbd9b"/>
    <path d="M100,223 L120,252 L140,223 Z" fill="#ebbd9b"/>
    <path d="M98,222 L120,254 L142,222" fill="none" stroke="#2c7a76" stroke-width="4" stroke-linejoin="round"/>
    <path d="M86,226 C84,250 92,264 106,268" fill="none" stroke="#2f3442" stroke-width="4" stroke-linecap="round"/>
    <path d="M154,226 C158,248 156,262 146,270" fill="none" stroke="#2f3442" stroke-width="4" stroke-linecap="round"/>
    <circle cx="146" cy="272" r="7" fill="#d5dae1" stroke="#2f3442" stroke-width="2.5"/>
    <g id="head">
      <!-- hair tied back, behind the face -->
      <path d="M50,150 C42,78 82,40 120,40 C158,40 198,78 190,150 C186,170 178,182 168,186 L72,186 C62,182 54,170 50,150 Z" fill="#4a2f22"/>
      <ellipse cx="56" cy="148" rx="8" ry="13" fill="#f0c6a6"/>
      <ellipse cx="184" cy="148" rx="8" ry="13" fill="#f0c6a6"/>
      <circle cx="56" cy="162" r="2.8" fill="#e6cf78"/>
      <circle cx="184" cy="162" r="2.8" fill="#e6cf78"/>
      <ellipse cx="120" cy="140" rx="64" ry="82" fill="#f6d2b8"/>
      <!-- fringe swept to the side -->
      <path d="M56,140 C50,82 88,48 122,48 C158,48 192,80 184,140 C180,114 168,98 150,92 C128,106 98,112 72,104 C64,114 59,126 56,140 Z" fill="#4a2f22"/>
      <!-- nurse cap -->
      <path d="M76,68 L164,68 L157,36 Q120,24 83,36 Z" fill="#fdfdfd" stroke="#d6dbe2" stroke-width="1.5" stroke-linejoin="round"/>
      <path d="M77.5,60 L162.5,60 L164,68 L76,68 Z" fill="#8fc1e3"/>
      <ellipse cx="84" cy="170" rx="15" ry="9" fill="url(#cheek)"/>
      <ellipse cx="156" cy="170" rx="15" ry="9" fill="url(#cheek)"/>
      <path id="brow-l" d="M80,113 Q92,105 105,110" fill="none" stroke="#4a2f22" stroke-width="3" stroke-linecap="round"/>
      <path id="brow-r" d="M135,110 Q148,105 160,113" fill="none" stroke="#4a2f22" stroke-width="3" stroke-linecap="round"/>
      <g id="eyes">
        <g><ellipse cx="92" cy="130" rx="11" ry="8" fill="#fff"/><circle cx="92" cy="130" r="5.5" fill="#5b3b25"/><circle cx="92" cy="130" r="2.6" fill="#111"/><circle cx="94" cy="128" r="1.4" fill="#fff"/></g>
        <g><ellipse cx="148" cy="130" rx="11" ry="8" fill="#fff"/><circle cx="148" cy="130" r="5.5" fill="#5b3b25"/><circle cx="148" cy="130" r="2.6" fill="#111"/><circle cx="150" cy="128" r="1.4" fill="#fff"/></g>
      </g>
      <g id="lids" fill="#f6d2b8">
        <rect id="lid-l" x="78" y="120" width="28" height="0"/>
        <rect id="lid-r" x="134" y="120" width="28" height="0"/>
      </g>
      <g fill="none" stroke="#2a1a14" stroke-width="2.4" stroke-linecap="round">
        <path d="M80,128 Q92,118 104,127 L107,124"/>
        <path d="M160,128 Q148,118 136,127 L133,124"/>
      </g>
      <path d="M120,142 Q117,157 114,162 Q120,166 126,162" fill="none" stroke="#d29b7a" stroke-width="2" stroke-linecap="round"/>
      <g id="mouth">
        <path id="lips" fill="#d0646f"/>
        <path id="opening" fill="#5a1f24"/>
        <g clip-path="url(#mouth-clip)">
          <ellipse id="tongue" fill="#d0706e"/>
          <rect id="teeth-top" fill="#fbfaf6"/>
          <rect id="teeth-bot" fill="#f1efe8"/>
        </g>
        <rect id="bite" fill="#fbfaf6" rx="1.5"/>
        <path id="seam" fill="none" stroke="#8f4544" stroke-width="2" stroke-linecap="round"/>
      </g>
    </g>`;

  const $ = id => document.getElementById(id);
  const parts = ["lips", "opening", "mouth-clip-path", "tongue", "teeth-top", "teeth-bot", "bite", "seam",
                 "head", "lid-l", "lid-r", "brow-l", "brow-r"].reduce((o, id) => (o[id] = $(id), o), {});
  const set = (node, attrs) => { for (const k in attrs) node.setAttribute(k, attrs[k]); };

  function drawMouth(p) {
    const cx = 120, cy = 188;
    const w = p.w, ot = p.open * 0.45, ob = p.open * 1.05, a = 0.55 + 0.45 * p.round;
    const lt = 5 + p.round * 2.5;
    const openD = `M${cx - w},${cy} C${cx - w * a},${cy - ot} ${cx + w * a},${cy - ot} ${cx + w},${cy}` +
                  ` C${cx + w * a},${cy + ob} ${cx - w * a},${cy + ob} ${cx - w},${cy}Z`;
    const lipsD = `M${cx - w - 3},${cy} C${cx - w * 0.7},${cy - ot - lt - 2} ${cx - 7},${cy - ot - lt - 3} ${cx},${cy - ot - lt + 0.5}` +
                  ` C${cx + 7},${cy - ot - lt - 3} ${cx + w * 0.7},${cy - ot - lt - 2} ${cx + w + 3},${cy}` +
                  ` C${cx + w * 0.7},${cy + ob + lt + 4 - p.bite * 3} ${cx - w * 0.7},${cy + ob + lt + 4 - p.bite * 3} ${cx - w - 3},${cy}Z`;
    set(parts.lips, { d: lipsD });
    set(parts.opening, { d: openD, opacity: Math.min(1, p.open / 1.2) });
    set(parts["mouth-clip-path"], { d: openD });
    const top = cy - ot * 0.75, bot = cy + ob * 0.75;
    set(parts["teeth-top"], { x: cx - w, y: top - 1, width: 2 * w, height: 5 * p.tt });
    set(parts["teeth-bot"], { x: cx - w, y: bot - 5 * p.tb + 1, width: 2 * w, height: 5 * p.tb });
    set(parts.tongue, { cx, cy: bot - p.tongue * (bot - top) * 0.45, rx: w * 0.55, ry: Math.max(1, (bot - top) * 0.35) });
    set(parts.bite, { x: cx - w * 0.65, y: cy - 1.5, width: w * 1.3, height: 4 * p.bite, opacity: p.bite > 0.05 ? 1 : 0 });
    set(parts.seam, { d: `M${cx - w - 1},${cy} Q${cx},${cy + 1.5} ${cx + w + 1},${cy}`,
                      opacity: Math.max(0, 1 - p.open / 2) * (1 - p.bite) });
  }

  // ---------- animation loop ----------
  const cur = { ...V.rest };
  let target = V.rest;
  let queue = [];               // [{t, v}] scheduled mouth shapes (performance.now() times)
  let talking = false;
  let nextBlink = performance.now() + 2000, blinkStart = -1;
  let last = performance.now();

  function frame(now) {
    const dt = Math.min(64, now - last); last = now;
    while (queue.length && queue[0].t <= now) target = V[queue.shift().v];
    const k = 1 - Math.exp(-dt / 40);            // ~40 ms easing between shapes
    for (const key in cur) cur[key] += (target[key] - cur[key]) * k;
    drawMouth(cur);

    // blink every 2.5–5.5 s
    if (now >= nextBlink && blinkStart < 0) blinkStart = now;
    let lid = 0;
    if (blinkStart >= 0) {
      const t = (now - blinkStart) / 160;
      lid = t < 1 ? Math.sin(t * Math.PI) : 0;
      if (t >= 1) { blinkStart = -1; nextBlink = now + 2500 + Math.random() * 3000; }
    }
    set(parts["lid-l"], { height: 19 * lid });
    set(parts["lid-r"], { height: 19 * lid });

    // gentle head motion and brows while speaking
    const s = now / 1000;
    const tilt = talking ? Math.sin(s * 1.7) * 1.6 + cur.open * 0.08 : Math.sin(s * 0.6) * 0.6;
    const nod = talking ? Math.sin(s * 2.3) * 1.2 + cur.open * 0.12 : 0;
    set(parts.head, { transform: `translate(0 ${nod.toFixed(2)}) rotate(${tilt.toFixed(2)} 120 200)` });
    const lift = talking ? Math.max(0, cur.open - 8) * 0.35 : 0;
    set(parts["brow-l"], { transform: `translate(0 ${-lift})` });
    set(parts["brow-r"], { transform: `translate(0 ${-lift})` });
    if (window.photoAvatar && window.photoAvatar.ready)
      window.photoAvatar.draw({ ...cur, blink: lid, tilt: talking ? tilt : 0, nod: talking ? nod : 0 });
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);

  // ---------- speech + sync ----------
  const synth = window.speechSynthesis;
  const ui = {
    text: $("say"), voice: $("voice"), rate: $("rate"), rateOut: $("rate-out"),
    caption: $("caption"), note: $("voice-note"),
  };
  let voices = [];
  let msPerChar = 75;           // live estimate of speaking speed
  let run = 0;                  // bumps on every new speak/stop so stale callbacks are ignored

  function loadVoices() {
    if (!synth) return;
    const all = synth.getVoices();
    voices = all.filter(v => v.localService);
    const lang = (navigator.language || "en").slice(0, 2);
    voices.sort((a, b) => (b.lang.startsWith(lang) - a.lang.startsWith(lang)) || a.name.localeCompare(b.name));
    const prevName = ui.voice.selectedOptions[0]?.textContent;
    ui.voice.innerHTML = voices.map((v, i) => `<option value="${i}">${v.name} (${v.lang})</option>`).join("");
    // Keep the user's pick; otherwise default to a female voice to match the avatar.
    const keep = [...ui.voice.options].findIndex(o => o.textContent === prevName);
    const female = voices.findIndex(v => /zira|hazel|susan|heera|catherine|aria|jenny|samantha|female/i.test(v.name));
    if (keep >= 0) ui.voice.value = keep; else if (female >= 0) ui.voice.value = female;
    const ok = voices.length > 0;
    // Only shown when something is wrong; online voices are always hidden so text stays local.
    ui.note.textContent = ok ? ""
      : all.length ? "Only online voices were found, so speech is turned off. Install a voice in Windows Settings → Time & language → Speech."
                   : "No voices found yet. If none appear, install one in Windows Settings → Time & language → Speech.";
  }
  if (synth) { loadVoices(); synth.addEventListener("voiceschanged", loadVoices); }
  else ui.note.textContent = "This browser has no speech support.";

  const esc = s => s.replace(/[&<>]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c]));
  function showCaption(sentence, at, len) {
    ui.caption.innerHTML = at < 0 ? esc(sentence)
      : esc(sentence.slice(0, at)) + "<mark>" + esc(sentence.slice(at, at + len)) + "</mark>" + esc(sentence.slice(at + len));
  }

  function scheduleWord(word, t0) {
    const vis = toVisemes(word);
    const letters = word.replace(/[^a-z0-9]/gi, "").length;
    if (!vis.length) return;
    const total = Math.max(130, letters * msPerChar * 0.85);
    const per = total / vis.length;
    queue = vis.map((v, i) => ({ t: t0 + i * per, v }));
    queue.push({ t: t0 + total, v: "rest" });
  }

  function stop() {
    run++;
    if (synth) synth.cancel();
    queue = [{ t: 0, v: "rest" }];
    talking = starting = false;
    ui.caption.textContent = "";
  }

  // Chrome sometimes drops speech without any error, mostly when it starts right after a cancel().
  // So: start a moment after the cancel, and if a sentence hasn't started within START_MS, try it
  // again (TRIES in all). onResult(problem) is called once: "" = the voice started, else what failed.
  const AFTER_CANCEL_MS = 100, START_MS = 3000, TRIES = 3;
  let starting = false;         // speech was asked for and hasn't started yet
  let current = null;           // keeps the utterance alive: Chrome loses the events of a collected one

  function speak(text, onResult = () => {}) {
    stop();
    text = text.trim();
    if (!text) return;
    if (!voices.length) { onResult("no voice found"); return; }
    let reported = false;
    const report = problem => { if (!reported) { reported = true; onResult(problem); } };
    starting = true;
    const me = run;
    const sentences = (text.match(/[^.!?\n]+[.!?]*/g) || [text]).map(s => s.trim()).filter(Boolean);
    const voice = voices[+ui.voice.value] || voices[0];
    const rate = +ui.rate.value;
    msPerChar = 75 / rate;
    let i = 0;
    const next = () => {
      if (me !== run) return;
      if (i >= sentences.length) { talking = false; queue = [{ t: 0, v: "rest" }]; ui.caption.textContent = ""; return; }
      say(sentences[i++], 1);
    };
    const say = (s, attempt) => {
      if (me !== run) return;
      const u = current = new SpeechSynthesisUtterance(s);
      let settled = false;      // this attempt has ended or was given up on
      const failed = reason => {
        if (settled || me !== run) return;
        settled = true; clearTimeout(fallback); clearTimeout(watchdog);
        if (reason !== "not-allowed" && attempt < TRIES) {
          synth.cancel(); synth.resume();
          setTimeout(() => say(s, attempt + 1), 250);
        } else { stop(); report(reason); }
      };
      const watchdog = setTimeout(() => failed("didn't start"), START_MS);
      u.voice = voice; u.lang = voice.lang; u.rate = rate;
      let lastT = null, lastIdx = 0, gotWord = false, fallback;
      u.onstart = () => {
        if (me !== run || settled) return;
        clearTimeout(watchdog); starting = false; report("");
        talking = true; showCaption(s, -1);
        // Voice without word events: animate the whole sentence on a timer instead.
        fallback = setTimeout(() => {
          if (gotWord || me !== run) return;
          let t = performance.now();
          queue = [];
          for (const m of s.matchAll(/\S+/g)) {
            const vis = toVisemes(m[0]); const dur = Math.max(130, m[0].length * msPerChar * 0.85);
            vis.forEach((v, k) => queue.push({ t: t + (k * dur) / vis.length, v }));
            queue.push({ t: t + dur, v: "rest" });
            t += dur + msPerChar;
          }
        }, 400);
      };
      u.onboundary = e => {
        if (me !== run || e.name !== "word") return;
        gotWord = true;
        const now = performance.now();
        if (lastT !== null && e.charIndex > lastIdx) {
          const sample = (now - lastT) / (e.charIndex - lastIdx);
          msPerChar = Math.min(160 / rate, Math.max(35 / rate, msPerChar * 0.7 + sample * 0.3));
        }
        lastT = now; lastIdx = e.charIndex;
        const word = e.charLength ? s.substr(e.charIndex, e.charLength) : (s.slice(e.charIndex).match(/^\S+/) || [""])[0];
        scheduleWord(word, now);
        showCaption(s, e.charIndex, word.length);
      };
      u.onend = () => {
        clearTimeout(fallback); clearTimeout(watchdog);
        if (settled || me !== run) return;
        settled = true; queue = [{ t: 0, v: "rest" }]; next();
      };
      u.onerror = e => failed(e.error || "error");
      synth.speak(u);
    };
    setTimeout(next, AFTER_CANCEL_MS);
  }

  ui.rate.addEventListener("input", () => { ui.rateOut.textContent = (+ui.rate.value).toFixed(1) + "×"; });
  window.addEventListener("beforeunload", () => synth && synth.cancel());

  // exposed for testing in the console
  window.avatar = { toVisemes, speak, stop, isTalking: () => talking || starting, show: v => { queue = [{ t: 0, v }]; } };
})();
