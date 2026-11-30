// "test memory games": a simple memory game. A family member or friend is shown with a clue,
// and he picks who it is from four names. Five rounds, then a score. The avatar reads each
// question and says whether the answer was right.
// For now the family and friends are Harry Potter characters. Each one shows a face photo from
// C:\Users\qiaos\VLM\family\<first name>.jpg (or .png / .webp, e.g. harry.jpg); the photos there are
// of the actors, from Wikimedia Commons (see CREDITS.txt in that folder). A person without a photo
// shows a plain "?" circle. To use real people, change PEOPLE and put their photos in that folder.
(() => {
  const PEOPLE = [
    { name: "Harry",     full: "Harry Potter",       relation: "your grandson",
      clue: "He has round glasses and a lightning-shaped scar on his forehead." },
    { name: "Ginny",     full: "Ginny Potter",       relation: "Harry's wife",
      clue: "She has long red hair and loves to play sport on a broomstick." },
    { name: "Hermione",  full: "Hermione Granger",   relation: "Harry's best friend",
      clue: "She loves books and always knows the answer in class." },
    { name: "Ron",       full: "Ron Weasley",        relation: "Harry's best friend",
      clue: "He has bright red hair, many brothers, and he is very good at chess." },
    { name: "Molly",     full: "Molly Weasley",      relation: "your dear friend",
      clue: "She knits warm jumpers for everyone at Christmas and cooks big family dinners." },
    { name: "Albus",     full: "Albus Dumbledore",   relation: "your oldest friend",
      clue: "He has a very long silver beard, half-moon glasses, and loves sherbet lemons." },
    { name: "Hagrid",    full: "Rubeus Hagrid",      relation: "your neighbour",
      clue: "He is a very big man with a bushy beard, and he loves looking after animals." },
    { name: "Neville",   full: "Neville Longbottom", relation: "your friend from the garden club",
      clue: "He is shy and kind, and he grows the best plants in the garden." },
    { name: "Luna",      full: "Luna Lovegood",      relation: "your granddaughter's friend",
      clue: "She wears radish earrings and believes in strange, magical creatures." },
    { name: "Sirius",    full: "Sirius Black",       relation: "Harry's godfather",
      clue: "He rides a flying motorbike and can turn into a big black dog." },
  ];
  // The game never cuts the nurse off: an answer is spoken after the question has been read,
  // and the next question comes PAUSE_MS after the answer has been spoken.
  const ROUNDS = 5, PAUSE_MS = 1500;
  const $ = id => document.getElementById(id);
  const say = text => { if (window.avatar) window.avatar.speak(text); };
  const shuffle = a => { a = a.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };

  let order = [], round = 0, score = 0, answered = false, game = 0;

  // Runs then() once the avatar has finished talking (waits up to 3 s for speech to start,
  // e.g. if the browser blocks it, and 60 s at most). A new game or leaving the game cancels it.
  function afterSpeech(then, pause = 0) {
    const me = game, t0 = Date.now();
    let started = false;
    const timer = setInterval(() => {
      if (me !== game) return clearInterval(timer);
      const talking = (window.avatar && window.avatar.isTalking()) || speechSynthesis.speaking;
      if (talking) started = true;
      const waited = Date.now() - t0;
      if ((!talking && (started || waited > 3000)) || waited > 60000) {
        clearInterval(timer);
        setTimeout(() => { if (me === game) then(); }, pause);
      }
    }, 200);
  }

  function start() {
    game++;
    order = shuffle(PEOPLE).slice(0, ROUNDS); round = 0; score = 0;
    $("mg-again").hidden = true;
    ask(true);
  }

  function ask(first) {
    const person = order[round];
    answered = false;
    $("mg-progress").textContent = `Question ${round + 1} of ${ROUNDS} · ${score} right so far`;
    showFace(person);
    $("mg-clue").textContent = person.clue;
    $("mg-feedback").textContent = ""; $("mg-feedback").className = "mg-feedback";
    const others = shuffle(PEOPLE.filter(p => p !== person)).slice(0, 3);
    const box = $("mg-options"); box.innerHTML = "";
    for (const p of shuffle([person, ...others])) {
      const b = document.createElement("button");
      b.className = "mg-option"; b.textContent = p.name; b.dataset.name = p.name;
      b.addEventListener("click", () => choose(p, b));
      box.appendChild(b);
    }
    say((first ? "Let's play a memory game, Mister Smith. " : "") + "Who is this? " + person.clue);
  }

  // The face photo if there is one (jpg, png or webp), otherwise a plain "?" circle.
  function showFace(person) {
    const face = $("mg-face"), id = person.name.toLowerCase(), kinds = ["jpg", "png", "webp"];
    face.textContent = "?"; face.style.background = "#6b7280";
    const img = new Image();
    let k = 0;
    img.alt = "";
    img.onload = () => { if (order[round] === person) { face.textContent = ""; face.appendChild(img); } };
    img.onerror = () => { if (++k < kinds.length) img.src = `/family/${id}.${kinds[k]}`; };
    img.src = `/family/${id}.${kinds[0]}`;
  }

  function choose(picked, button) {
    if (answered) return;
    answered = true;
    const person = order[round], right = picked === person;
    if (right) score++;
    for (const b of $("mg-options").children) {
      b.disabled = true;
      if (b.dataset.name === person.name) b.classList.add("right");
    }
    if (!right) button.classList.add("wrong");
    const who = `${person.full}, ${person.relation}`;
    $("mg-feedback").textContent = right ? `✓ Yes! That's ${who}.` : `Not quite. That's ${who}.`;
    $("mg-feedback").className = "mg-feedback " + (right ? "good" : "miss");
    $("mg-progress").textContent = `Question ${round + 1} of ${ROUNDS} · ${score} right so far`;
    const reply = right ? `That's right! It's ${person.name}, ${person.relation}.` : `Not quite. This is ${person.name}, ${person.relation}.`;
    afterSpeech(() => {                       // let the question finish first
      say(reply);
      afterSpeech(next, PAUSE_MS);            // then the next question, once the reply is done
    });
  }

  function next() {
    round++;
    if (round < ROUNDS) return ask(false);
    $("mg-face").textContent = `${score}/${ROUNDS}`; $("mg-face").style.background = "#1f7a3a";
    $("mg-clue").textContent = `You remembered ${score} out of ${ROUNDS}.`;
    $("mg-options").innerHTML = ""; $("mg-feedback").textContent = "";
    $("mg-progress").textContent = "Game over";
    $("mg-again").hidden = false;
    say(`You remembered ${score} out of ${ROUNDS}. ` + (score >= 4 ? "Wonderful memory, well done!" : "Well done, let's play again soon!"));
  }

  function stop() { game++; }

  $("mg-again").addEventListener("click", start);
  window.memoryGame = { start, stop };
})();
