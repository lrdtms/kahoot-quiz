// Student view.
(function () {
  const problem = configProblem();
  if (problem) { const b = $("#banner"); b.textContent = problem; b.hidden = false; }

  // Stable id so a reload rejoins with the same score.
  let myId = localStorage.getItem("kahoot-pid");
  if (!myId) { myId = crypto.randomUUID(); localStorage.setItem("kahoot-pid", myId); }

  let ch = null, myName = "", cur = null, timerId = null, answered = false;

  const params = new URLSearchParams(location.search);
  if (params.get("code")) $("#code").value = params.get("code").replace(/\D/g, "").slice(0, 6);
  $("#nick").value = sessionStorage.getItem("kahoot-nick") || "";

  function joinError(msg) { const e = $("#join-error"); e.textContent = msg; e.hidden = !msg; }

  $("#join-form").addEventListener("submit", async (ev) => {
    ev.preventDefault();
    if (problem) return;
    const code = $("#code").value.trim();
    myName = $("#nick").value.trim().slice(0, 20);
    if (!/^\d{6}$/.test(code)) return joinError("Game codes are 6 digits.");
    if (!myName) return joinError("Pick a nickname.");
    joinError("");
    sessionStorage.setItem("kahoot-nick", myName);
    try {
      ch = await openChannel(code, myId, {
        welcome: onWelcome, question: onQuestion, reveal: onReveal, final: onFinal, ended: onEnded,
      });
    } catch (e) { return joinError(e.message); }
    // No welcome means no host is listening on this code.
    const t = setTimeout(() => { if (show.current !== "joined") { joinError("No game found with that code."); ch.unsubscribe(); } }, 6000);
    window._helloTimeout = t;
    send(ch, "hello", { id: myId, name: myName });
  });

  function mine(p) { return !p.to || p.to === myId; }

  function onWelcome(p) {
    if (p.to !== myId) return;
    clearTimeout(window._helloTimeout);
    if (!p.ok) { joinError(p.reason || "Could not join."); ch.unsubscribe(); show("s-join"); return; }
    show.current = "joined";
    ch.track({ id: myId, name: myName });
    $("#wait-name").textContent = myName;
    show("s-wait");
  }

  function onQuestion(p) {
    if (!mine(p)) return;
    cur = p; answered = !!p.alreadyAnswered;
    $("#q-progress").textContent = `Question ${p.index + 1} of ${p.total}`;
    $("#q-text").textContent = p.text;
    const box = $("#q-answers");
    box.innerHTML = "";
    p.options.forEach((opt, i) => {
      const b = document.createElement("button");
      b.className = "c" + i;
      b.innerHTML = `<span class="shape">${SHAPES[i]}</span><span></span>`;
      b.lastChild.textContent = opt;
      b.addEventListener("click", () => choose(i));
      box.appendChild(b);
    });
    if (answered) return show("s-locked");
    show("s-question");
    startTimer(p.time, p.fullTime || p.time);
  }

  function startTimer(secs, full) {
    clearInterval(timerId);
    const end = Date.now() + secs * 1000;
    const bar = $("#q-bar");
    bar.style.transition = "none"; bar.style.width = (secs / full * 100) + "%";
    requestAnimationFrame(() => { bar.style.transition = `width ${secs}s linear`; bar.style.width = "0%"; });
    const tick = () => {
      const left = Math.max(0, Math.ceil((end - Date.now()) / 1000));
      $("#q-timer").textContent = left;
      if (left <= 0) clearInterval(timerId);
    };
    tick(); timerId = setInterval(tick, 250);
  }

  function choose(i) {
    if (answered) return;
    answered = true;
    send(ch, "answer", { id: myId, index: cur.index, choice: i });
    $("#locked-choice").innerHTML = `<span class="shape">${SHAPES[i]}</span> ` + esc(cur.options[i]);
    show("s-locked");
  }

  function onReveal(p) {
    if (!mine(p)) return;
    clearInterval(timerId);
    const r = (p.results || {})[myId];
    const v = $("#r-verdict");
    if (!r || !r.answered) { v.textContent = "Time's up!"; v.className = "verdict bad"; }
    else if (r.correct) { v.textContent = "Correct!"; v.className = "verdict good"; }
    else { v.textContent = "Not quite"; v.className = "verdict bad"; }
    $("#r-points").textContent = r && r.points ? `+${r.points} points` : "No points this round";
    $("#r-rank").textContent = r ? `#${r.rank} of ${p.playerCount}` : "–";
    $("#r-score").textContent = r ? r.score : 0;
    show("s-reveal");
  }

  function onFinal(p) {
    if (!mine(p)) return;
    clearInterval(timerId);
    const r = (p.results || {})[myId] || { rank: "–", score: 0 };
    $("#f-title").textContent = r.rank === 1 ? "🏆 You won!" : r.rank <= 3 ? "Top 3!" : "Game over";
    $("#f-rank").textContent = `#${r.rank} of ${p.playerCount}`;
    $("#f-score").textContent = r.score;
    show("s-final");
  }

  function onEnded() {
    clearInterval(timerId);
    $("#f-title").textContent = "The host ended the game";
    $("#f-rank").textContent = "–"; $("#f-score").textContent = "–";
    show("s-final");
  }
})();
