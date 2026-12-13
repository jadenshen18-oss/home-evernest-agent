// The assistant's "brain": sends the user's question to ChatGPT through the
// dashboard server (/api/chat, which holds the OpenAI key and lets ChatGPT search
// the web for general questions), with the room data and the latest alerts as context. Camera pictures are never sent; the local
// Qwen model is left to the camera analysis script. The answer is shown on the
// page and spoken by the avatar.
//
// Triggered after 5 s of silence following a spoken question, or by Enter in the
// text box. Other code can call window.agent.ask("...").

(() => {
  const $ = id => document.getElementById(id);
  const box = $("say"), out = $("answer");
  box.value = "";        // a refresh starts with an empty box (some browsers restore typed text)
  const HISTORY_TURNS = 6;               // earlier questions and answers kept for follow-ups
  const history = [];

  const today = () => new Date().toLocaleDateString("en-US", { weekday: "long", year: "numeric", month: "long", day: "numeric" });
  const STYLE =
    "You are EverNest, a friendly home-care assistant for Mister Williams Smith, who lives at home alone. " +
    "Your answers are spoken aloud, so reply in one to three short, plain sentences: " +
    "no lists, no markdown, no emojis. ";

  // Room data: totals per room (pre-ranked) plus the whole daily table.
  function dataContext() {
    const D = window.roomData;
    if (!D) return "No room visit data is loaded.";
    const { rooms, daily } = D, all = Object.keys(daily).sort();
    const row = d => `${d} | ` + rooms.map(r => (daily[d] && daily[d][r]) ? `${daily[d][r][0]} visits ${daily[d][r][1]} min` : "none").join(" | ");
    const stats = rooms.map(r => {
      let v = 0, m = 0, best = null;
      for (const d of all) { const c = daily[d][r]; if (!c) continue; v += c[0]; m += c[1]; if (!best || c[1] > daily[best][r][1]) best = d; }
      return { r, v, m, best, bestMin: best ? daily[best][r][1] : 0 };
    }).sort((a, b) => b.m - a.m);
    const totals = stats.map((s, i) =>
      `${i + 1}. ${s.r}: ${s.m} min total (about ${Math.round(s.m / 60)} h), ${s.v} visits, busiest day ${s.best} with ${s.bestMin} min`);
    return `Room visit data covers ${D.first} to ${D.last} only ("livingroom" is the living room).\n` +
           `Totals per room, ranked by time:\n${totals.join("\n")}\n` +
           `Daily (date | ${rooms.join(" | ")}):\n${all.map(row).join("\n")}`;
  }

  // The camera script reports problems as alerts; the latest ones stand in for "what's happening now".
  async function alertContext() {
    try {
      const res = await fetch("/api/alerts?after=0", { cache: "no-store" });
      // Only current alerts: older ones are not followed up.
      const list = (await res.json()).alerts.filter(a => Date.now() / 1000 - a.time < 120).slice(-3);
      if (!list.length) return "No camera alerts in the last two minutes.";
      return "Camera alerts in the last two minutes:\n" + list.map(a => `${new Date(a.time * 1000).toLocaleString()}: ${a.message}`).join("\n");
    } catch (e) { return "Camera alerts are unavailable."; }
  }

  // The knowledge base (knowledge.md): facts about him and his care, read fresh for every question.
  async function knowledge() {
    try {
      const res = await fetch("knowledge.md", { cache: "no-store" });
      return res.ok ? (await res.text()).trim() : "";
    } catch (e) { return ""; }
  }

  async function systemPrompt() {
    const kb = await knowledge();
    return STYLE + "For questions about the home, his room visits or his safety, answer only from the information below. " +
      "You cannot see the cameras; for questions about what is happening at home right now, use the camera alerts, " +
      "and say when there are none. If someone may have fallen or be in pain, say so clearly and suggest getting help. " +
      "For questions about him, his care team, health or routines, answer from the knowledge base below first. " +
      "When you give a phone number, write its digits in groups separated by commas (like 8 5 8, 9 9 7, 5 7 8 0) so it is read out digit by digit. " +
      "For anything else, such as weather, news or general questions, search the web and give a short, current answer " +
      "without links or source names. " +
      `Today is ${today()}.\n\n` +
      (kb ? `Knowledge base:\n${kb}\n\n` : "") +
      `${await alertContext()}\n\n${dataContext()}`;
  }

  const esc = s => s.replace(/[&<>]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c]));
  function show(question, answer, note) {
    out.hidden = false;
    out.innerHTML = `<div class="q"><span class="who">You</span>${esc(question)}</div>` +
      `<div class="a"><span class="who">EverNest</span>${answer === null ? '<span class="thinking">Thinking…</span>' : esc(answer)}</div>` +
      (note ? `<div class="note">${esc(note)}</div>` : "");
  }

  // ---------- commands (handled here, never sent to ChatGPT) ----------
  const grid = document.querySelector(".snap-grid"), med = $("med-alert"), well = $("well-alert"), game = $("mg"), aid = $("ca");

  function showPanel(panel) {
    grid.hidden = true; med.hidden = panel !== med; well.hidden = panel !== well; game.hidden = panel !== game; aid.hidden = panel !== aid;
    if (panel !== game && window.memoryGame) window.memoryGame.stop();
    if (panel !== aid && window.commAid) window.commAid.close();
  }
  function showCameras() { showPanel(null); grid.hidden = false; }

  // "test memory games": the memory game (memory_game.js) replaces the camera views.
  function showMemoryGame() {
    showPanel(game);
    setTimeout(() => { box.value = ""; }, 0);
    window.memoryGame.start();
  }
  $("mg-close").addEventListener("click", showCameras);

  // "communication aid": record someone talking, repeat it, or translate it into Mandarin (comm_aid.js).
  function showCommAid() {
    showPanel(aid);
    setTimeout(() => { box.value = ""; }, 0);
    window.commAid.open();
  }
  $("ca-close").addEventListener("click", showCameras);

  // The medicine view: shown only for a real missed dose from the pill-box watcher (below).
  const medTitle = med.querySelector(".med-text");
  const recheckBtn = $("pill-check"), recheckMsg = $("pill-check-msg");
  $("med-close").addEventListener("click", showCameras);

  // A real missed dose, found by the pill-box watcher (C:\Users\qiaos\MMD\watch_board.py):
  // the same medicine view, with the checked pill-box photo (each compartment tagged with its
  // weekday and pill count, plus the totals) and the watcher's summary lines. alerts.js shows
  // the banner and the avatar speaks the warning.
  const escHtml = s => String(s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  window.addEventListener("dashboard-alert", e => {
    const a = e.detail;
    if (!a || a.kind !== "medicine") return;
    const d = a.detail || {};
    medTitle.textContent = d.title || "Missed taking medicine!!";
    $("med-doses").innerHTML = (d.lines || []).map(l => `<li>${escHtml(l)}</li>`).join("");
    $("med-img").src = `/snapshots/mmd_check.jpg?t=${Date.now()}`;
    showPanel(med);
    // After MED_VIEW_MS, go back to the camera views by itself (a new warning starts the minute
    // again; "Back to cameras" still works any time). Only if the medicine view is still showing.
    clearTimeout(medViewTimer);
    medViewTimer = setTimeout(() => { if (!med.hidden) showCameras(); }, MED_VIEW_MS);
  });
  const MED_VIEW_MS = 60 * 1000;   // how long the missed-medicine view stays up: one minute
  let medViewTimer = null;
  $("med-close").addEventListener("click", () => clearTimeout(medViewTimer));

  // "Check medicine again" (home page, under Clear / Record): the pill-box watcher checks its
  // next snapshot at once instead of waiting up to 30 minutes; a still-missed dose is announced
  // again straight away (the alert above). The watcher's report (via alerts.js) shows under the button.
  const recheck = { clickedAt: 0, answeredAt: 0, timer: null };
  const clockOf = t => new Date(t * 1000).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
  function recheckDone(cls, text) {
    clearTimeout(recheck.timer);
    recheck.clickedAt = 0; recheck.answeredAt = Date.now();
    recheckBtn.disabled = false; recheckBtn.textContent = "💊 Check medicine again";
    recheckMsg.className = `pill-check-msg ${cls}`; recheckMsg.textContent = text; recheckMsg.hidden = false;
  }
  recheckBtn.addEventListener("click", async () => {
    recheckBtn.disabled = true; recheckBtn.textContent = "Checking…";
    recheckMsg.className = "pill-check-msg wait"; recheckMsg.textContent = "Checking the pill box now…"; recheckMsg.hidden = false;
    try {
      const res = await fetch("/api/pillbox/recheck", { method: "POST" });
      recheck.clickedAt = (await res.json()).at;
    } catch (e) {
      return recheckDone("error", "Couldn't reach the dashboard server. Try again.");
    }
    clearTimeout(recheck.timer);
    recheck.timer = setTimeout(() => recheckDone("error",
      "No answer from the pill-box check. Is watch_board.py running?"), 45000);
  });
  window.addEventListener("pillbox-status", e => {
    const s = e.detail;
    if (!recheck.clickedAt || !s.recheck || s.time < recheck.clickedAt) return;   // not the answer to this click
    const at = clockOf(s.time);
    if (s.status === "ok") recheckDone("ok", `✓ Medicine taken: no missed dose (checked ${at}).`);
    else if (s.status === "missed") recheckDone("missed", `Still missed (checked ${at}): reminder repeated.`);
    else recheckDone(s.status, `${s.summary} (${at})`);
  });

  // "test calendar" (or "calender"): the reminder replaces the typed command in the text box,
  // stays there, and the avatar reads it.
  const CALENDAR_SPEECH = "Mister William Smith, please take your medicine at 9 am";
  function showCalendarReminder() {
    setTimeout(() => { box.value = CALENDAR_SPEECH; }, 0);   // after Enter's own handling
    if (window.avatar) window.avatar.speak(CALENDAR_SPEECH);
  }

  // "Check wellbeing" button: bedroom and kitchen charts (minutes per day) replace the camera views,
  // a meal reminder shows below, and the avatar asks how he is.
  // Said at night (the demo is in the evening), so it ends by closing the day.
  const WELL_SPEECH = "Good evening, Mister Smith. Are you feeling ok? You have missed meals for a few days in a row, " +
    "and you have not been sleeping well for 3 days. Let me know if I should ask your caregiver " +
    "to pay you a visit tomorrow. Before bed, try a light snack and a glass of water. " +
    "Thank you for today, Mister Smith. Have a restful night, sleep well, and good night.";
  const tip = $("well-tip");
  const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const dayLabel = d => `${MON[+d.slice(5, 7) - 1]} ${+d.slice(8, 10)}`;
  // One colour per stay of the day, in time order: the dataviz palette's 8 categorical colours,
  // then 7 more so a day with up to 15 stays (the kitchen maximum) never repeats a colour.
  const STAY_COLORS = ["#2a78d6", "#eb6834", "#1baf7a", "#eda100", "#e87ba4", "#008300", "#6250d6", "#e34948",
                       "#8a5a2b", "#5f6b7a", "#0f8b8d", "#9b30a0", "#7a8b00", "#184f95", "#c9a27e"];
  const hhmm = s => s.slice(11, 16);
  const niceMax = v => { const p = 10 ** Math.floor(Math.log10(Math.max(v, 1)));
    return [1, 1.5, 2, 3, 4, 5, 6, 8, 10].map(m => m * p).find(m => m >= v); };
  function barChart(el, room, title) {
    const D = window.roomData;
    if (!D) { el.innerHTML = `<h3>${title}</h3><p class="sub">No room data is loaded.</p>`; return; }
    // Every day from this room's first to its last visit (rooms can cover different dates).
    const own = Object.keys(D.daily).filter(d => D.daily[d][room]).sort();
    if (!own.length) { el.innerHTML = `<h3>${title}</h3><p class="sub">No ${title.toLowerCase()} visits in the data.</p>`; return; }
    const days = [];
    for (let t = Date.parse(own[0] + "T00:00Z"); t <= Date.parse(own.at(-1) + "T00:00Z"); t += 864e5)
      days.push(new Date(t).toISOString().slice(0, 10));
    const vals = days.map(d => (D.daily[d] && D.daily[d][room]) || [0, 0]);
    const stays = days.map(d => (D.visits[room] || []).filter(v => v.in.startsWith(d)));   // a stay counts on its "in" day
    const most = Math.max(...stays.map(s => s.length));
    const W = 440, H = 230, L = 40, R = 6, T = 8, B = 24, pw = W - L - R, ph = H - T - B;
    const max = niceMax(Math.max(...vals.map(v => v[1])));
    const y = v => T + ph - (v / max) * ph, step = pw / days.length, bw = Math.max(1, step - 2);
    const avg = Math.round(vals.reduce((s, v) => s + v[1], 0) / days.length);
    let svg = "";
    for (const t of [0, max / 2, max])                                   // recessive grid + y labels
      svg += `<line class="${t ? "grid" : "base"}" x1="${L}" x2="${W - R}" y1="${y(t)}" y2="${y(t)}"/>` +
             `<text class="tick" x="${L - 6}" y="${y(t) + 4}" text-anchor="end">${t}</text>`;
    days.forEach((d, i) => {
      const x = L + i * step + 1;
      if (i % Math.ceil(days.length / 4) === 0)          // about 4 date labels, whatever the span
        svg += i === 0   // the first date starts at the axis, clear of the "0" label
          ? `<text class="tick" x="${x}" y="${H - 6}" text-anchor="start">${dayLabel(d)}</text>`
          : `<text class="tick" x="${x + bw / 2}" y="${H - 6}" text-anchor="middle">${dayLabel(d)}</text>`;
      // hover target is the whole column, wider than the thin bar
      svg += `<rect class="hit" data-i="${i}" x="${L + i * step}" y="${T}" width="${step}" height="${ph}" fill="transparent"/>`;
      // One segment per stay, stacked from the baseline in time order, with a 2 px gap between
      // segments; the top segment gets the rounded end.
      let cum = 0;
      stays[i].forEach((s, k) => {
        const yb = y(cum), yt = y(cum + s.min), last = k === stays[i].length - 1;
        cum += s.min;
        const top = yt, bottom = k ? yb - 2 : yb, hgt = Math.max(1, bottom - top);   // 2 px gap below each later stay
        const color = STAY_COLORS[k % STAY_COLORS.length], rr = last ? Math.min(2, bw / 2, hgt) : 0;
        svg += `<path class="seg" data-i="${i}" data-k="${k}" fill="${color}" d="M${x},${top + hgt}V${top + rr}` +
               (rr ? `Q${x},${top} ${x + rr},${top}H${x + bw - rr}Q${x + bw},${top} ${x + bw},${top + rr}` : `H${x + bw}`) +
               `V${top + hgt}Z"/>`;
      });
    });
    const key = STAY_COLORS.slice(0, most).map((c, k) =>
      `<span style="display:inline-flex;align-items:center;gap:3px;margin-right:8px"><i style="width:10px;height:10px;border-radius:2px;background:${c};display:inline-block"></i>${k + 1}</span>`).join("");
    el.innerHTML = `<h3>${title}</h3><p class="sub">Minutes per day, ${dayLabel(days[0])} – ${dayLabel(days.at(-1))} · average ${avg} min</p>` +
      `<p class="sub" style="font-size:12px">Each colour is one stay, in time order from the bottom: ${key}</p>` +
      `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${title}: minutes per day, one segment per stay">${svg}</svg>`;
    const showTip = (e, text) => {
      tip.textContent = text; tip.hidden = false;
      tip.style.left = e.clientX + 12 + "px"; tip.style.top = e.clientY - 34 + "px";
    };
    el.querySelectorAll(".hit").forEach(h => {
      const i = +h.dataset.i;
      h.addEventListener("mousemove", e => showTip(e, `${dayLabel(days[i])}: ${vals[i][1]} min, ${vals[i][0]} stay${vals[i][0] === 1 ? "" : "s"}`));
      h.addEventListener("mouseleave", () => { tip.hidden = true; });
    });
    el.querySelectorAll(".seg").forEach(p => {
      const i = +p.dataset.i, k = +p.dataset.k, s = stays[i][k];
      const out = s.out.slice(0, 10) === s.in.slice(0, 10) ? hhmm(s.out) : `${hhmm(s.out)} next day`;
      p.addEventListener("mousemove", e => showTip(e, `${dayLabel(days[i])}, stay ${k + 1}: ${hhmm(s.in)}–${out}, ${s.min} min`));
      p.addEventListener("mouseleave", () => { tip.hidden = true; });
    });
  }
  function showWellbeingAlert() {
    barChart($("well-bedroom"), "bedroom", "Bedroom");
    barChart($("well-kitchen"), "kitchen", "Kitchen");
    showPanel(well);
    if (window.avatar) window.avatar.speak(WELL_SPEECH);
  }
  $("well-close").addEventListener("click", showCameras);
  // "Check wellbeing" on the home page (under "Check medicine again") opens the wellbeing view.
  $("well-check").addEventListener("click", showWellbeingAlert);
  // Matched loosely: other words around the command don't stop it.
  // Spoken or typed the same way. "test" also matches Whisper's "text"/"tests".
  // (Each view has a "Back to cameras" button to return to the home page.)
  const TEST = "\\b(test|tests|text|texts)\\b.*";
  const COMMANDS = [
    ["memory", new RegExp(TEST + "\\bmemory\\b.*\\bgames?\\b"), showMemoryGame],
    ["calendar", new RegExp(TEST + "\\bcalend[ae]rs?\\b"), showCalendarReminder],
    ["aid", /\bcommunications? ?aids?\b/, showCommAid],
  ];
  const findCommand = text => {
    const words = (text || "").toLowerCase().replace(/[^a-z ]/g, " ").replace(/\s+/g, " ").trim();
    return COMMANDS.find(([, re]) => re.test(words));
  };
  function runCommand(text) {
    const hit = findCommand(text);
    if (hit) hit[2]();
    return !!hit;
  }

  // A spoken command acts as soon as its phrase is transcribed (voice.js "voice-text"),
  // like pressing Enter, instead of waiting for the 5 s pause; the same command in that
  // utterance isn't run again when the pause ends.
  let spokenCommand = { name: null, at: 0 };
  window.addEventListener("voice-text", e => {
    const hit = findCommand(e.detail.text);
    if (!hit) return;
    spokenCommand = { name: hit[0], at: Date.now() };
    hit[2]();
  });

  let busy = false, waiting = null;
  async function ask(question) {
    question = (question || "").trim();
    if (!question || runCommand(question) || busy) return;
    busy = true;
    show(question, null, "");
    const t0 = performance.now();
    try {
      const messages = [{ role: "system", content: await systemPrompt() }, ...history, { role: "user", content: question }];
      const res = await fetch("/api/chat", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ messages }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || `The dashboard server answered ${res.status}`);
      const answer = data.answer || "Sorry, I don't have an answer for that.";
      history.push({ role: "user", content: question }, { role: "assistant", content: answer });
      history.splice(0, Math.max(0, history.length - HISTORY_TURNS * 2));
      const secs = ((performance.now() - t0) / 1000).toFixed(1);
      show(question, answer, `Answered in ${secs} s by ChatGPT (${data.model})${data.searched ? " with a web search" : ""}.`);
      window.dispatchEvent(new CustomEvent("agent-answer", { detail: { question, answer, seconds: +secs } }));
      if (window.avatar) window.avatar.speak(answer);
    } catch (e) {
      show(question, "I couldn't reach ChatGPT just now.", String(e.message || e));
    } finally {
      busy = false;
      if (waiting) { const next = waiting; waiting = null; ask(next); }
    }
  }

  // Spoken questions are answered by themselves: voice.js announces "voice-utterance"
  // after 5 s of silence. Only something that looks like a question or request is sent
  // (a "?", a question word, or at least 4 words); short fragments are more likely
  // noise or a TV. A question asked while another is being answered goes next.
  const QUESTION_LIKE = /\?|^\s*(what|when|where|who|whom|whose|which|why|how|is|are|was|were|do|does|did|can|could|will|would|should|shall|may|has|have|had|tell|show|give|find|check|call|remind|please|evernest)\b/i;
  window.addEventListener("voice-utterance", e => {
    const text = (e.detail.text || "").trim();
    const hit = findCommand(text);
    if (hit) {                                               // already run when its phrase was heard?
      if (!(hit[0] === spokenCommand.name && Date.now() - spokenCommand.at < 60000)) hit[2]();
      return;
    }
    if (window.isHelpCall && window.isHelpCall(text)) return;   // a call for help is an alarm (alerts.js), not a question
    if (!QUESTION_LIKE.test(text) && text.split(/\s+/).length < 4) return;
    if (busy) waiting = text; else ask(text);
  });
  // A typed question: Enter asks the last line of the box (Shift+Enter starts a new line).
  box.addEventListener("keydown", e => {
    if (e.key !== "Enter" || e.shiftKey || e.isComposing) return;
    e.preventDefault();
    const lines = box.value.split("\n").map(l => l.trim()).filter(Boolean);
    box.value = box.value.replace(/\s*$/, "") + "\n";
    const line = lines[lines.length - 1] || "";
    if (runCommand(line)) return;                        // commands act at once, even mid-answer
    if (busy) waiting = line || null; else ask(line);
  });

  // Clear: empty the text box, hide the last answer, and bring the cameras back.
  $("clear").addEventListener("click", () => {
    box.value = ""; out.hidden = true; out.innerHTML = "";
    showCameras();
    box.focus();
  });

  window.agent = { ask, dataContext, history };
})();
