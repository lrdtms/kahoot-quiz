// Host (admin) view. The host holds the answer key and does all scoring; players only ever
// receive question text and options.
(function () {
  const problem = configProblem();
  if (problem) { const b = $("#banner"); b.textContent = problem; b.hidden = false; }

  const MAX_POINTS = 1000;
  const GRACE_MS = 800; // accept answers slightly after the timer for network latency

  const S = {
    quizzes: [], quiz: null, code: null, ch: null,
    phase: "setup", // setup | lobby | question | reveal | final
    players: new Map(), // id -> { name, score }
    qi: -1, answers: new Map(), qStart: 0, qTimer: null, graceTimer: null,
    lastQuestion: null, lastReveal: null, lastFinal: null,
  };

  // ---------- passcode gate ----------
  function enter() { show("s-pick"); loadQuizzes(); }
  if (!CFG.ADMIN_PASSCODE || sessionStorage.getItem("kahoot-admin") === "1") enter();
  $("#gate-form").addEventListener("submit", (e) => {
    e.preventDefault();
    if ($("#pass").value === CFG.ADMIN_PASSCODE) { sessionStorage.setItem("kahoot-admin", "1"); enter(); }
    else $("#gate-error").hidden = false;
  });

  // ---------- quiz picker ----------
  function pickError(msg) { const e = $("#pick-error"); e.textContent = msg; e.hidden = !msg; }

  async function loadQuizzes() {
    try {
      const res = await fetch("quizzes/index.json", { cache: "no-store" });
      if (!res.ok) throw new Error("quizzes/index.json not found");
      S.quizzes = await res.json();
    } catch (e) { return pickError("Could not load quiz list: " + e.message); }
    const sel = $("#quiz-select");
    sel.innerHTML = "";
    S.quizzes.forEach((q, i) => {
      const o = document.createElement("option");
      o.value = i; o.textContent = `${q.topic ? q.topic + " — " : ""}${q.title}`;
      sel.appendChild(o);
    });
    sel.onchange = describe; describe();
  }
  function describe() {
    const q = S.quizzes[$("#quiz-select").value];
    $("#quiz-desc").textContent = q ? (q.description || "") : "";
  }

  function validateQuiz(q) {
    if (!q || !Array.isArray(q.questions) || !q.questions.length) throw new Error("quiz has no questions");
    q.questions.forEach((x, i) => {
      if (!x.text || !Array.isArray(x.options) || x.options.length < 2 || x.options.length > 4)
        throw new Error(`question ${i + 1} needs text and 2-4 options`);
      if (!Number.isInteger(x.correct) || x.correct < 0 || x.correct >= x.options.length)
        throw new Error(`question ${i + 1} has an invalid "correct" index`);
    });
  }

  $("#create-btn").addEventListener("click", async () => {
    if (problem) return;
    pickError("");
    const meta = S.quizzes[$("#quiz-select").value];
    if (!meta) return pickError("No quiz selected.");
    try {
      const res = await fetch("quizzes/" + meta.file, { cache: "no-store" });
      if (!res.ok) throw new Error(meta.file + " not found");
      S.quiz = await res.json();
      validateQuiz(S.quiz);
    } catch (e) { return pickError("Quiz problem: " + e.message); }

    S.code = String(100000 + (crypto.getRandomValues(new Uint32Array(1))[0] % 900000));
    try {
      S.ch = await openChannel(S.code, "host", {
        hello: onHello, answer: onAnswer,
      }, { onPresenceLeave });
    } catch (e) { return pickError(e.message); }
    S.players.clear(); S.phase = "lobby"; S.qi = -1;
    renderLobby();
    show("s-lobby");
  });

  // ---------- lobby ----------
  function renderLobby() {
    $("#l-title").textContent = S.quiz.title;
    $("#l-code").textContent = S.code;
    const joinUrl = new URL("index.html", location.href);
    joinUrl.search = "?code=" + S.code;
    $("#l-url").textContent = joinUrl.host + joinUrl.pathname.replace(/\/[^/]*$/, "/");
    const qr = $("#qr"); qr.innerHTML = "";
    try {
      const code = qrcode(0, "M"); // type 0 = auto-size
      code.addData(joinUrl.href);
      code.make();
      const img = document.createElement("img");
      img.alt = "QR code to join"; img.src = code.createDataURL(8, 2);
      qr.appendChild(img);
    } catch (e) { qr.textContent = "QR unavailable. Use the code."; }
    updatePlayers();
  }
  function updatePlayers() {
    $("#l-count").textContent = S.players.size;
    const box = $("#l-players"); box.innerHTML = "";
    S.players.forEach((p) => {
      const c = document.createElement("span"); c.className = "chip"; c.textContent = p.name; box.appendChild(c);
    });
    $("#start-btn").disabled = S.players.size === 0;
  }

  function onHello({ id, name }) {
    if (typeof id !== "string" || typeof name !== "string") return;
    name = name.trim().slice(0, 20);
    if (!name) return;
    const reply = (ok, extra = {}) => send(S.ch, "welcome", { to: id, ok, ...extra });
    const known = S.players.get(id);
    if (known) { // reload / reconnect: restore state
      known.name = name;
      reply(true);
      resendState(id);
      return;
    }
    if (S.phase !== "lobby") return reply(false, { reason: "That game has already started." });
    const taken = [...S.players.values()].some((p) => p.name.toLowerCase() === name.toLowerCase());
    if (taken) return reply(false, { reason: "That nickname is taken. Pick another." });
    S.players.set(id, { name, score: 0 });
    reply(true);
    updatePlayers();
  }

  function onPresenceLeave(key) {
    if (S.phase === "lobby" && key !== "host" && S.players.has(key)) {
      S.players.delete(key); updatePlayers();
    }
  }

  // Re-send whatever the reconnecting player should currently be looking at.
  function resendState(id) {
    if (S.phase === "question" && S.lastQuestion) {
      const left = Math.max(1, Math.ceil((S.qStart + S.lastQuestion.fullTime * 1000 - Date.now()) / 1000));
      send(S.ch, "question", { ...S.lastQuestion, to: id, time: left, alreadyAnswered: S.answers.has(id) });
    } else if (S.phase === "reveal" && S.lastReveal) send(S.ch, "reveal", { ...S.lastReveal, to: id });
    else if (S.phase === "final" && S.lastFinal) send(S.ch, "final", { ...S.lastFinal, to: id });
  }

  // ---------- running the game ----------
  $("#start-btn").addEventListener("click", nextQuestion);
  $("#next-btn").addEventListener("click", () => (S.qi + 1 >= S.quiz.questions.length ? finish() : nextQuestion()));
  $("#skip-btn").addEventListener("click", endQuestion);
  $("#end-btn-1").addEventListener("click", endGame);
  $("#again-btn").addEventListener("click", endGame);

  function nextQuestion() {
    S.qi++;
    const q = S.quiz.questions[S.qi];
    const secs = q.time || 20;
    S.answers.clear();
    S.phase = "question";
    S.lastQuestion = { index: S.qi, total: S.quiz.questions.length, text: q.text, options: q.options, time: secs, fullTime: secs };
    S.qStart = Date.now();
    send(S.ch, "question", S.lastQuestion);

    $("#q-progress").textContent = `Question ${S.qi + 1} of ${S.lastQuestion.total}`;
    $("#q-text").textContent = q.text;
    $("#q-options").innerHTML = q.options.map((o, i) =>
      `<div class="opt c${i}" style="background:var(--c${i})"><span class="shape">${SHAPES[i]}</span><span>${esc(o)}</span></div>`).join("");
    updateAnswered();
    show("s-question");

    const bar = $("#q-bar");
    bar.style.transition = "none"; bar.style.width = "100%";
    requestAnimationFrame(() => { bar.style.transition = `width ${secs}s linear`; bar.style.width = "0%"; });
    clearInterval(S.qTimer);
    const tick = () => {
      const left = Math.max(0, Math.ceil((S.qStart + secs * 1000 - Date.now()) / 1000));
      $("#q-timer").textContent = left;
      if (left <= 0) { clearInterval(S.qTimer); S.graceTimer = setTimeout(endQuestion, GRACE_MS); }
    };
    tick(); S.qTimer = setInterval(tick, 250);
  }

  function updateAnswered() { $("#q-answered").textContent = `${S.answers.size} / ${S.players.size} answered`; }

  function onAnswer({ id, index, choice }) {
    if (S.phase !== "question" || index !== S.qi) return;
    if (!S.players.has(id) || S.answers.has(id)) return;
    const opts = S.quiz.questions[S.qi].options.length;
    if (!Number.isInteger(choice) || choice < 0 || choice >= opts) return;
    S.answers.set(id, { choice, at: Date.now() });
    updateAnswered();
    if (S.answers.size >= S.players.size) endQuestion();
  }

  function endQuestion() {
    if (S.phase !== "question") return;
    clearInterval(S.qTimer); clearTimeout(S.graceTimer);
    S.phase = "reveal";
    const q = S.quiz.questions[S.qi];
    const full = (q.time || 20) * 1000;
    const maxPts = q.points || MAX_POINTS;
    const counts = q.options.map(() => 0);
    const results = {};

    S.players.forEach((p, id) => {
      const a = S.answers.get(id);
      let points = 0, correct = false;
      if (a) {
        counts[a.choice]++;
        correct = a.choice === q.correct;
        if (correct) {
          const elapsed = Math.min(Math.max(a.at - S.qStart, 0), full);
          points = Math.round(maxPts * (1 - (elapsed / full) / 2)); // 100% .. 50%
        }
      }
      p.score += points;
      results[id] = { answered: !!a, correct, points, score: p.score };
    });
    const ranked = rank();
    ranked.forEach((r, i) => { results[r.id].rank = i + 1; });

    S.lastReveal = { index: S.qi, correct: q.correct, counts, results, playerCount: S.players.size };
    send(S.ch, "reveal", S.lastReveal);

    $("#r-text").textContent = q.text;
    const max = Math.max(1, ...counts);
    $("#r-options").innerHTML = q.options.map((o, i) =>
      `<div class="opt c${i} ${i === q.correct ? "right" : "dim"}" style="background:var(--c${i})">` +
      `<div class="fill" style="width:${counts[i] / max * 100}%"></div>` +
      `<span class="shape">${SHAPES[i]}</span><span>${esc(o)}</span><span class="n">${counts[i]}</span></div>`).join("");
    $("#r-board").innerHTML = ranked.slice(0, 5).map((r, i) =>
      `<div class="row"><span>${i + 1}. ${esc(r.name)}</span><span>${r.score}</span></div>`).join("");
    $("#next-btn").textContent = S.qi + 1 >= S.quiz.questions.length ? "Final results" : "Next question";
    show("s-reveal");
  }

  function rank() {
    return [...S.players.entries()].map(([id, p]) => ({ id, name: p.name, score: p.score }))
      .sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
  }

  function finish() {
    S.phase = "final";
    const ranked = rank();
    const results = {};
    ranked.forEach((r, i) => { results[r.id] = { rank: i + 1, score: r.score }; });
    S.lastFinal = { results, playerCount: S.players.size };
    send(S.ch, "final", S.lastFinal);

    const top = ranked.slice(0, 3);
    const order = [1, 0, 2].filter((i) => top[i]); // 2nd, 1st, 3rd
    $("#f-podium").innerHTML = order.map((i) =>
      `<div class="step p${i + 1}"><div>${["🥇", "🥈", "🥉"][i]}</div><div class="nm">${esc(top[i].name)}</div><div>${top[i].score}</div></div>`).join("");
    $("#f-rest").innerHTML = ranked.slice(3, 10).map((r, i) =>
      `<div class="row"><span>${i + 4}. ${esc(r.name)}</span><span>${r.score}</span></div>`).join("");
    show("s-final");
  }

  async function endGame() {
    clearInterval(S.qTimer); clearTimeout(S.graceTimer);
    if (S.ch) {
      if (S.phase !== "final") await send(S.ch, "ended", {}).catch(() => {});
      await S.ch.unsubscribe();
      S.ch = null;
    }
    S.phase = "setup";
    show("s-pick");
  }
})();
