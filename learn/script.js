// SignCare frontend — talks to main.py (FastAPI). Start it with: uvicorn main:app --reload
// Find the SignCare lesson server (it must not clash with the port that serves this site).
let API = "http://127.0.0.1:8001";
const apiReady = (async () => {
  const saved = (() => { try { return localStorage.getItem("signcare_api"); } catch { return null; } })();
  const tries = [saved, "http://127.0.0.1:8001", "http://127.0.0.1:8000", "http://localhost:8001", location.protocol.startsWith("http") ? location.origin : null]
    .filter((x, i, a) => x && a.indexOf(x) === i);
  for (const base of tries) {
    try {
      const r = await fetch(base + "/", { cache: "no-store" });
      const j = await r.json();
      if (j && j.name === "SignCare API") { API = base; try { localStorage.setItem("signcare_api", base); } catch {} return true; }
    } catch {}
  }
  return false;
})();
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const src = (u) => (u && u.startsWith("/") ? API + u : u);
let token = localStorage.getItem("signcare_token");
let lessons = [], quiz = null, practice = null;

function toast(msg, bad) {
  document.querySelector(".toast")?.remove();
  const t = document.createElement("div");
  t.className = "toast" + (bad ? " error" : "");
  t.textContent = msg;
  document.body.appendChild(t);
  setTimeout(() => t.remove(), 4200);
}
function note(el, msg, bad) { el.textContent = msg; el.className = "notice" + (bad ? " error" : ""); }

async function api(path, body) {
  await apiReady;
  const headers = { "Content-Type": "application/json" };
  if (token) headers.Authorization = "Bearer " + token;
  let r;
  try { r = await fetch(API + path, { method: body ? "POST" : "GET", headers, body: body && JSON.stringify(body) }); }
  catch { throw new Error("Cannot reach the SignCare server. Open the learn folder in a terminal and run: python -m uvicorn main:app --port 8001"); }
  let d = {};
  try { d = await r.json(); } catch {}
  if (!r.ok) {
    if (r.status === 401 && token) { token = null; localStorage.removeItem("signcare_token"); showApp(false); }
    const det = d.detail;
    throw new Error(Array.isArray(det) ? det.map((x) => x.msg).join(" · ") : det || "Something went wrong.");
  }
  return d;
}

function showApp(on) {
  $("auth-view").classList.toggle("hidden", on);
  $("app-view").classList.toggle("hidden", !on);
  $("main-nav").classList.toggle("hidden", !on);
  $("user-pill").classList.toggle("hidden", !on);
  $("logout-button").classList.toggle("hidden", !on);
  $("auth-pill").classList.toggle("hidden", on);
}

async function login(user_id, password) {
  const res = await api("/login", { user_id, password });
  token = res.token;
  localStorage.setItem("signcare_token", token);
  await refresh();
}

async function refresh() {
  const [d, ls, bd, rev] = await Promise.all([api("/dashboard"), api("/lessons"), api("/badges"), api("/revision")]);
  lessons = ls;
  showApp(true);
  renderStats(d); renderLessons(); renderQuizDays(); renderBadges(bd.badges); renderRevision(rev); renderProgress(d);
}

function renderStats(d) {
  $("welcome-title").textContent = "Welcome back, " + d.name.split(" ")[0];
  $("user-label").textContent = d.name + " · " + d.total_xp + " XP";
  $("streak").textContent = d.current_streak + (d.current_streak === 1 ? " day" : " days");
  $("xp").textContent = d.total_xp;
  $("lessons-count").textContent = d.lessons_completed.length + " / 6";
  $("letters-count").textContent = d.learned_letters.length + " / 26";
  $("completion-bar").style.width = d.completion_percent + "%";
  $("completion-label").textContent = d.completion_percent + "%";
}

function renderLessons() {
  $("lesson-list").innerHTML = lessons.map((l) => `
    <article class="card">
      <div class="lesson-head"><h3>${esc(l.title)}</h3>
        <span class="pill ${l.completed ? "teal" : "amber"}">${l.completed ? "✓ Completed" : "In progress"}</span></div>
      <div class="letters">${l.letters.map((x) => `
        <div class="letter ${l.learned_letters.includes(x.letter) ? "ok" : ""}" data-letter="${x.letter}">
          <img src="${src(x.image_url)}" alt="Handshape sketch for ${x.letter}">
          <b>${x.letter}</b><p>${esc(x.explanation)}</p>
          <button class="btn indigo" data-act="avatar" data-letter="${x.letter}">▶ Watch avatar</button>
          <button class="btn ghost" data-act="practice-letter" data-letter="${x.letter}">Practice</button>
        </div>`).join("")}
      </div>
      <div class="actions">
        <button class="btn primary" data-act="complete" data-day="${l.day}" ${l.completed ? "disabled" : ""}>${l.completed ? "Lesson complete" : "Complete lesson"}</button>
        <button class="btn indigo" data-act="quiz-start" data-day="${l.day}" ${l.completed ? "" : "disabled"}>Take quiz</button>
      </div>
    </article>`).join("");
}

function renderQuizDays() {
  $("quiz-days").innerHTML = lessons.map((l) =>
    `<button class="step ${l.completed ? "done" : ""} ${quiz && quiz.day === l.day ? "on" : ""}" data-act="quiz-start" data-day="${l.day}" ${l.completed ? "" : "disabled"}>Day ${l.day}${l.completed ? "" : " 🔒"}</button>`).join("");
}

// ---- practice ----
async function loadPractice(letter) {
  try {
    practice = await api("/practice" + (letter ? "?letter=" + letter : ""));
    $("practice-area").innerHTML = `
      <div class="card-label" style="justify-content:center">Which letter is this?</div>
      <img class="qimg" src="${src(practice.image_url)}" alt="ASL handshape sketch">
      <p class="muted" style="margin:12px 0">${esc(practice.hint)}</p>
      <div class="opts">${practice.options.map((o) => `<button class="opt" data-act="answer" data-opt="${o}">${o}</button>`).join("")}</div>
      <div id="practice-fb"></div>`;
    if (letter) $("practice").scrollIntoView();
  } catch (e) { toast(e.message, true); }
}

async function answerPractice(opt, btn) {
  try {
    const r = await api("/practice/submit", { challenge_id: practice.challenge_id, answer: opt });
    document.querySelectorAll("#practice-area .opt").forEach((b) => {
      b.disabled = true;
      if (b.dataset.opt === r.correct_answer) b.classList.add("good");
    });
    if (!r.correct) btn.classList.add("bad");
    $("practice-fb").innerHTML = `<div class="fb ${r.correct ? "ok" : "no"}" style="margin:14px auto">${r.correct ? "✓ Correct" + (r.xp_earned ? " · +" + r.xp_earned + " XP" : "") : "✗ It was " + r.correct_answer}. ${esc(r.explanation)}</div>
      <button class="btn primary" data-act="next">Next sign</button>`;
    refresh();
  } catch (e) { toast(e.message, true); }
}

// ---- quiz ----
async function startQuiz(day) {
  try {
    const q = await api("/quiz/" + day);
    quiz = { day, qs: q.questions, pass: q.pass_mark, answers: [] };
    renderQuizDays(); renderQuiz();
    $("quiz").scrollIntoView();
  } catch (e) { toast(e.message, true); }
}
function renderQuiz() {
  $("quiz-area").innerHTML = `
    <div class="card-label"><span>Day ${quiz.day} quiz</span><span class="pill amber">Pass mark ${quiz.pass} / ${quiz.qs.length}</span></div>
    <div class="qs">${quiz.qs.map((q, i) => `
      <div class="q"><span class="pill">Question ${i + 1}</span><img class="qimg" src="${src(q.image_url)}" alt="ASL handshape sketch">
        <div class="opts">${q.options.map((o) => `<button class="opt ${quiz.answers[i] === o ? "on" : ""}" data-act="pick" data-q="${i}" data-opt="${o}">${o}</button>`).join("")}</div></div>`).join("")}
    </div>
    <button class="btn primary" data-act="quiz-submit">Submit quiz</button>`;
}
async function submitQuiz() {
  if (quiz.qs.some((_, i) => !quiz.answers[i])) return toast("Answer every question before submitting.", true);
  try {
    const r = await api("/quiz/submit", { day: quiz.day, answers: quiz.answers });
    $("quiz-area").innerHTML = `
      <div class="card-label"><span>${r.passed ? "Quiz passed" : "Keep practicing"}</span><span class="pill ${r.passed ? "teal" : "amber"}">${r.score} / ${r.total}${r.xp_earned ? " · +" + r.xp_earned + " XP" : ""}</span></div>
      ${r.answers.map((a) => `<div class="row"><div><b>${a.letter}</b> <span class="muted">you chose</span> <b style="color:${a.correct ? "var(--teal)" : "#fda4af"}">${a.your_answer}</b><div class="muted" style="font-size:12px">${esc(a.explanation)}</div></div><span class="pill ${a.correct ? "teal" : "coral"}">${a.correct ? "✓" : "✗"}</span></div>`).join("")}
      <button class="btn primary" style="margin-top:8px" data-act="quiz-start" data-day="${quiz.day}">Retake quiz</button>`;
    quiz = null;
    refresh();
  } catch (e) { toast(e.message, true); }
}

// ---- revision / badges / progress ----
function renderRevision(r) {
  const rows = [...r.weak_quiz_letters.map((w) => [w.letter, w.mistakes, "in quizzes"]), ...r.weak_practice_letters.map((w) => [w.letter, w.mistakes, "in practice"])];
  $("revision-content").innerHTML = `
    <div class="card-label"><span>Letters to revisit</span><span class="pill ${rows.length ? "amber" : "teal"}">${rows.length ? rows.length + " flagged" : "No mistakes yet"}</span></div>
    ${rows.length ? rows.map((x) => `<div class="row"><div><b>${x[0]}</b> <span class="muted">missed ${x[1]}× ${x[2]}</span></div><button class="btn ghost" data-act="practice-letter" data-letter="${x[0]}">Practice</button></div>`).join("") : '<p class="muted" style="margin-bottom:12px">Nothing to review right now. Keep practicing to stay sharp.</p>'}
    <div class="card-label" style="margin-top:16px"><span>Recommended next</span></div>
    <div class="tiles">${r.recommended_letters.map((l) => `<button class="tile btn ghost" data-act="practice-letter" data-letter="${l}">${l}</button>`).join("")}</div>`;
}
function renderBadges(list) {
  $("badge-list").innerHTML = list.map((b) => `<div class="badge ${b.earned ? "on" : ""}"><span>${b.icon}</span><b>${esc(b.name)}</b><p>${esc(b.description)}</p><span class="pill ${b.earned ? "teal" : ""}" style="font-size:12px">${b.earned ? "✓ Earned" : "Locked"}</span></div>`).join("");
}
function renderProgress(d) {
  $("progress-details").innerHTML = `
    <div class="card-label" style="margin-top:18px"><span>Letters</span><span>${d.learned_letters.length} of 26 learned</span></div>
    <div class="tiles">${"ABCDEFGHIJKLMNOPQRSTUVWXYZ".split("").map((l) => `<span class="tile ${d.learned_letters.includes(l) ? "full" : ""}">${l}</span>`).join("")}</div>
    <div class="card-label" style="margin-top:18px"><span>Lessons</span><span>Quizzes passed: ${d.quizzes_passed} of ${d.quizzes_attempted} attempts</span></div>
    <div class="folds">${[1, 2, 3, 4, 5, 6].map((n) => `<div class="fold ${d.lessons_completed.includes(n) ? "on" : ""}">Day ${n}<b>${d.lessons_completed.includes(n) ? "Done" : "—"}</b></div>`).join("")}</div>
    <div class="card-label" style="margin-top:18px"><span>Longest streak</span><span class="pill amber">${d.longest_streak} days</span></div>`;
}

// ---- events ----
document.addEventListener("click", async (e) => {
  const b = e.target.closest("[data-act]");
  if (!b || b.disabled) return;
  const { act, day, letter, opt, q } = b.dataset;
  if (act === "practice-letter") loadPractice(letter);
  else if (act === "avatar") watchAvatar(letter);
  else if (act === "answer") answerPractice(opt, b);
  else if (act === "next") loadPractice();
  else if (act === "quiz-start") startQuiz(+day);
  else if (act === "pick") { quiz.answers[+q] = opt; renderQuiz(); }
  else if (act === "quiz-submit") submitQuiz();
  else if (act === "complete") {
    try {
      const l = lessons.find((x) => x.day === +day);
      const r = await api("/lessons/complete", { day: +day, letters: l.letters.map((x) => x.letter) });
      toast(r.message + (r.xp_earned ? " +" + r.xp_earned + " XP" : ""));
      refresh();
    } catch (err) { toast(err.message, true); }
  } else if (b.dataset.auth) return;
});
$("practice-start").addEventListener("click", () => loadPractice());

document.querySelectorAll("[data-auth]").forEach((b) => b.addEventListener("click", () => {
  const reg = b.dataset.auth === "register";
  document.querySelectorAll("[data-auth]").forEach((x) => x.classList.toggle("on", x === b));
  $("login-form").classList.toggle("hidden", reg);
  $("register-form").classList.toggle("hidden", !reg);
  note($("auth-message"), "");
}));

$("login-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const f = new FormData(e.target);
  try { await login(f.get("user_id").trim(), f.get("password")); } catch (err) { note($("auth-message"), err.message, true); }
});
$("register-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const f = new FormData(e.target);
  if (f.get("password") !== f.get("confirm")) return note($("auth-message"), "Passwords do not match.", true);
  try {
    await api("/register", { name: f.get("name").trim(), user_id: f.get("user_id").trim(), password: f.get("password") });
    await login(f.get("user_id").trim(), f.get("password"));
  } catch (err) { note($("auth-message"), err.message, true); }
});
$("logout-button").addEventListener("click", async () => {
  try { await api("/logout", {}); } catch {}
  token = null; localStorage.removeItem("signcare_token"); showApp(false);
});

// highlight the nav pill for the section in view
const pills = [...document.querySelectorAll(".nav-pill")];
const spy = new IntersectionObserver((entries) => entries.forEach((en) => {
  if (en.isIntersecting) pills.forEach((p) => p.classList.toggle("active", p.getAttribute("href") === "#" + en.target.id));
}), { rootMargin: "-30% 0px -60% 0px" });
document.querySelectorAll("#app-view section").forEach((s) => spy.observe(s));

if (token) refresh().catch(() => showApp(false)); else showApp(false);

// ---- 3D avatar tutor ----
function letterInfo(L) {
  for (const l of lessons) { const x = l.letters.find((y) => y.letter === L); if (x) return x; }
  return null;
}
function watchAvatar(L) {
  $("avatar-studio").scrollIntoView({ behavior: "smooth", block: "center" });
  if (window.Avatar) window.Avatar.sign(L); else toast("The 3D avatar is still loading. Try again in a moment.", true);
}
document.addEventListener("avatar:letter", (e) => {
  const L = e.detail;
  if (L === " ") return;
  const info = letterInfo(L);
  $("av-now").textContent = "Now signing " + L;
  if (info) $("av-explain").textContent = info.explanation;
  $("av-practice").dataset.letter = L;
  document.querySelectorAll(".letter").forEach((c) => c.classList.toggle("playing", c.dataset.letter === L));
});
