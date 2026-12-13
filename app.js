// Padel Games Teller: houdt gewonnen games per speler en per team bij.
// Alles wordt bewaard in localStorage op dit apparaat.

const NAMES = ["Elmer", "Johan", "John", "Michel"];
const TEAMS = [
  { name: "Johan & Elmer", members: ["Johan", "Elmer"] },
  { name: "Michel & John", members: ["Michel", "John"] },
];

const KEY = "padel-scores-v1";    // lopende sessie
const AKEY = "padel-sessions-v1"; // eerdere sessies
const XKEY = "padel-adjust-v1";   // handmatige correcties op de ranglijst

let scores = {};
let history = [];
let teamScores = [0, 0];
let liveLocked = false;
let needMigrate = false;
let sessions = [];
let adjust = {};

function loadAll() {
  try {
    const s = JSON.parse(localStorage.getItem(KEY) || "null");
    if (s) {
      scores = s.scores || {};
      history = s.history || [];
      if (Array.isArray(s.teamScores)) teamScores = s.teamScores.map(Number);
      liveLocked = !!s.liveLocked;
      if (!s.lockMigrated) { liveLocked = true; needMigrate = true; }
    }
  } catch (e) {}
  NAMES.forEach(n => { scores[n] = Number(scores[n]) || 0; });
  try {
    const x = JSON.parse(localStorage.getItem(XKEY) || "{}");
    adjust = (x && typeof x === "object") ? x : {};
  } catch (e) { adjust = {}; }
  try {
    const a = JSON.parse(localStorage.getItem(AKEY) || "[]");
    sessions = Array.isArray(a) ? a.filter(x => x && x.scores && Array.isArray(x.teamScores)) : [];
  } catch (e) { sessions = []; }
}

function save() {
  try {
    localStorage.setItem(KEY, JSON.stringify({
      scores, teamScores, history: history.slice(-200), liveLocked, lockMigrated: true,
    }));
  } catch (e) {}
}
function saveSessions() { try { localStorage.setItem(AKEY, JSON.stringify(sessions)); } catch (e) {} }

function winnersOf(s) {
  const ps = NAMES.map(n => Number(s.scores[n]) || 0);
  const ts = TEAMS.map((t, i) => Number(s.teamScores[i]) || 0);
  const pTop = Math.max(...ps), tTop = Math.max(...ts);
  const pLead = NAMES.filter((n, i) => ps[i] === pTop);
  const tLead = TEAMS.map((t, i) => i).filter(i => ts[i] === tTop);
  return {
    players: pTop > 0 ? pLead : [],
    teams: tTop > 0 ? tLead : [],
    tTie: tTop > 0 && tLead.length > 1,
  };
}

// ---------- Ranglijst (alle sessies opgeteld) ----------
function renderWins() {
  const w = document.getElementById("wins");
  w.innerHTML = "";
  const live = NAMES.some(n => scores[n] > 0) || teamScores.some(x => x > 0);
  const all = live ? [{ scores, teamScores }, ...sessions] : sessions;
  const show = all.length > 0 || Object.keys(adjust).length > 0;
  document.getElementById("winsTitle").hidden = !show;
  document.getElementById("winsHint").hidden = !show;
  if (!show) return;

  const gc = {}; NAMES.forEach(n => gc[n] = 0);
  const tg = [0, 0];
  all.forEach(s => {
    NAMES.forEach(n => gc[n] += Number(s.scores[n]) || 0);
    TEAMS.forEach((t, i) => tg[i] += Number(s.teamScores[i]) || 0);
  });

  document.getElementById("winsHint").textContent =
    `Gewonnen games = alle gewonnen games bij elkaar opgeteld. Gebaseerd op ${all.length} ${all.length === 1 ? "sessie" : "sessies"}${live ? ", inclusief de lopende sessie (telt mee met de stand van nu)" : ""}.`;

  const board = (title, label, rows) => {
    rows.sort((a, b) => b.g - a.g);
    const best = rows[0];
    let pos = 0, prev = null;
    const body = rows.map((r, k) => {
      if (!prev || r.g !== prev.g) pos = k + 1;
      prev = r;
      const top = best.g > 0 && r.g === best.g;
      return `<tr class="${top ? "top" : ""}"><td><span class="pos">${pos}.</span><span class="who">${r.name}</span></td><td><span class="num">${r.g}</span></td></tr>`;
    }).join("");
    const el = document.createElement("div");
    el.className = "board";
    el.innerHTML = `<table><caption>${title}</caption><thead><tr><th>${label}</th><th>Gewonnen games</th></tr></thead><tbody>${body}</tbody></table>`;
    w.appendChild(el);
  };
  board("Teams", "Team", TEAMS.map((t, i) => ({
    name: t.name, g: Math.max(0, tg[i] + (Number(adjust["t" + i]) || 0)),
  })));
  board("Spelers", "Speler", NAMES.map(n => ({
    name: n, g: Math.max(0, gc[n] + (Number(adjust["p" + n]) || 0)),
  })));
}

// ---------- Eerdere sessies ----------
function renderArchive() {
  renderWins();
  const a = document.getElementById("archive");
  a.innerHTML = "";
  document.getElementById("archiveTitle").hidden = sessions.length === 0;

  sessions.forEach((s, idx) => {
    const d = new Date(s.date);
    const day = d.toLocaleDateString("nl-NL", { weekday: "long", day: "numeric", month: "long", year: "numeric" });
    const time = d.toLocaleTimeString("nl-NL", { hour: "2-digit", minute: "2-digit" });
    const r = winnersOf(s);
    const winP = r.players.join(" & ") || "-";
    const winT = (r.teams.map(i => TEAMS[i].name).join(" / ") || "-") + (r.tTie ? " (gelijk)" : "");

    const el = document.createElement("div");
    el.className = "past";
    el.innerHTML = `<div class="head"><div class="date">${day}<span>${time}</span></div>${s.locked
        ? `<span class="lock">🔒 Vastgezet</span>`
        : `<span class="acts"><button class="del edit" type="button" aria-label="Sessie van ${day} bewerken">Bewerken</button><button class="del remove" type="button" aria-label="Sessie van ${day} verwijderen">Verwijderen</button></span>`}</div>
      <div class="winner">Winnaar: ${winP} · Team: ${winT}</div>
      <div class="row teamrow">${TEAMS.map((t, i) => `<span>${t.name}: <b>${s.teamScores[i]}</b></span>`).join("")}</div>
      <div class="row">${NAMES.map(n => `<span>${n} <b>${s.scores[n] || 0}</b></span>`).join("")}</div>
      <div class="ask" hidden><span>Deze sessie verwijderen?</span><button class="no" type="button">Annuleren</button><button class="danger yes" type="button">Verwijderen</button></div>
      <div class="editform" hidden>
        <div class="egrid">${TEAMS.map((t, i) => `<label>${t.name}<input type="number" min="0" inputmode="numeric" data-t="${i}" value="${Number(s.teamScores[i]) || 0}"></label>`).join("")}</div>
        <div class="egrid">${NAMES.map(n => `<label>${n}<input type="number" min="0" inputmode="numeric" data-p="${n}" value="${Number(s.scores[n]) || 0}"></label>`).join("")}</div>
        <p class="hint">Na opslaan wordt deze sessie vastgezet en kun je hem niet meer bewerken of verwijderen.</p>
        <div class="ebar"><button class="ecancel" type="button">Annuleren</button><button class="esave" type="button">Opslaan en vastzetten</button></div>
      </div>`;
    a.appendChild(el);
    if (s.locked) return;

    const ask = el.querySelector(".ask");
    const form = el.querySelector(".editform");
    el.querySelector(".remove").onclick = () => { form.hidden = true; ask.hidden = false; };
    el.querySelector(".no").onclick = () => { ask.hidden = true; };
    el.querySelector(".yes").onclick = () => {
      if (sessions[idx] && sessions[idx].locked) return;
      sessions.splice(idx, 1); saveSessions(); renderArchive();
    };
    el.querySelector(".edit").onclick = () => {
      ask.hidden = true; form.hidden = false;
      const f = form.querySelector("input"); if (f) f.focus();
    };
    el.querySelector(".ecancel").onclick = () => renderArchive();
    el.querySelector(".esave").onclick = () => {
      const val = i => Math.max(0, parseInt(i.value, 10) || 0);
      form.querySelectorAll("input[data-t]").forEach(i => { s.teamScores[+i.dataset.t] = val(i); });
      form.querySelectorAll("input[data-p]").forEach(i => { s.scores[i.dataset.p] = val(i); });
      s.locked = true;
      saveSessions(); renderArchive();
    };
  });
}

// ---------- Lopende sessie ----------
function render() {
  const list = document.getElementById("list");
  const sorted = [...NAMES].sort((a, b) => scores[b] - scores[a]);
  const top = scores[sorted[0]];
  const leaders = NAMES.filter(n => scores[n] === top && top > 0);
  document.getElementById("total").textContent = NAMES.reduce((s, n) => s + scores[n], 0);

  list.innerHTML = "";
  NAMES.forEach(n => {
    const rank = sorted.findIndex(x => scores[x] === scores[n]) + 1;
    const lead = leaders.includes(n);
    const el = document.createElement("div");
    el.className = "player" + (lead ? " lead" : "");
    el.innerHTML = `<div class="rank">${rank}.</div>
      <div class="info"><div class="name">${n}</div><div class="tag">${lead ? (leaders.length > 1 ? "Gedeeld aan kop" : "Aan kop") : "games gewonnen"}</div></div>
      <div class="ctrl">
        <button class="minus" type="button" aria-label="Game eraf bij ${n}" ${scores[n] === 0 ? "disabled" : ""}>−</button>
        <div class="score" aria-live="polite">${scores[n]}</div>
        <button class="plus" type="button" aria-label="Game erbij voor ${n}">+</button>
      </div>`;
    el.querySelector(".plus").onclick = () => { scores[n]++; history.push(n); save(); render(); };
    el.querySelector(".minus").onclick = () => {
      if (scores[n] > 0) {
        scores[n]--;
        const i = history.lastIndexOf(n); if (i > -1) history.splice(i, 1);
        save(); render();
      }
    };
    list.appendChild(el);
  });

  document.getElementById("undo").disabled = history.length === 0 || liveLocked;
  renderWins();

  const tot = teamScores;
  const tEl = document.getElementById("teams");
  tEl.innerHTML = "";
  TEAMS.forEach((t, i) => {
    const lead = tot[i] > tot[1 - i];
    const tie = tot[0] === tot[1] && tot[0] > 0;
    const d = document.createElement("div");
    d.className = "team" + (lead ? " lead" : "");
    d.innerHTML = `<div class="tname">${t.name}</div><div class="tscore" aria-live="polite">${tot[i]}</div><div class="tag">${lead ? "Voor met " + (tot[i] - tot[1 - i]) : tie ? "Gelijk" : "games"}</div><div class="ctrl"><button class="minus" type="button" aria-label="Game eraf bij ${t.name}" ${tot[i] === 0 ? "disabled" : ""}>−</button><button class="plus" type="button" aria-label="Game erbij voor ${t.name}">+</button></div>`;
    d.querySelector(".plus").onclick = () => { teamScores[i]++; history.push("team:" + i); save(); render(); };
    d.querySelector(".minus").onclick = () => {
      if (teamScores[i] > 0) {
        teamScores[i]--;
        const k = history.lastIndexOf("team:" + i); if (k > -1) history.splice(k, 1);
        save(); render();
      }
    };
    tEl.appendChild(d);
    if (i === 0) {
      const v = document.createElement("div");
      v.className = "vs"; v.textContent = "vs";
      tEl.appendChild(v);
    }
  });

  document.getElementById("liveLock").hidden = !liveLocked;
  document.getElementById("lockLive").hidden = liveLocked;
  if (liveLocked) {
    document.querySelectorAll("#list .ctrl button, #teams .ctrl button").forEach(b => { b.disabled = true; b.onclick = null; });
  }
}

// ---------- Knoppen ----------
document.getElementById("undo").onclick = () => {
  const n = history.pop();
  if (n && n.startsWith("team:")) {
    const i = +n.slice(5);
    if (teamScores[i] > 0) teamScores[i]--;
  } else if (n && scores[n] > 0) {
    scores[n]--;
  }
  save(); render();
};

const conf = document.getElementById("confirm");
document.getElementById("reset").onclick = () => { conf.hidden = false; };
document.getElementById("cancel").onclick = () => { conf.hidden = true; };
document.getElementById("startNew").onclick = () => {
  document.getElementById("doReset").click();
  window.scrollTo({ top: 0, behavior: "smooth" });
};
document.getElementById("doReset").onclick = () => {
  const any = NAMES.some(n => scores[n] > 0) || teamScores.some(x => x > 0);
  if (any) {
    sessions.unshift({ date: new Date().toISOString(), scores: { ...scores }, teamScores: [...teamScores], locked: liveLocked });
    saveSessions(); renderArchive();
  }
  NAMES.forEach(n => scores[n] = 0);
  teamScores = [0, 0]; history = []; liveLocked = false;
  save(); conf.hidden = true; render();
};

const lockBtn = document.getElementById("lockLive");
let lockArm = false;
lockBtn.onclick = () => {
  if (!lockArm) {
    lockArm = true;
    lockBtn.textContent = "Zeker? Tik nogmaals";
    setTimeout(() => { lockArm = false; lockBtn.textContent = "Stand vastzetten"; }, 4000);
    return;
  }
  lockArm = false;
  lockBtn.textContent = "Stand vastzetten";
  liveLocked = true; save(); render();
};

// ---------- Gegevens overzetten ----------
const trBox = document.getElementById("transfer");
const trOut = document.getElementById("exportBox");
const trIn = document.getElementById("importBox");
const trMsg = document.getElementById("transferMsg");
const trImp = document.getElementById("doImport");
let trArm = false;
function trExport() {
  return JSON.stringify({
    app: "padel-games", v: 1,
    live: { scores, teamScores, history: history.slice(-200), liveLocked },
    sessions, adjust,
  });
}
function trFill() { trOut.value = trExport(); }
trBox.addEventListener("toggle", () => { if (trBox.open) trFill(); });
document.getElementById("copyExport").onclick = () => {
  trFill();
  const done = () => { trMsg.textContent = "Code gekopieerd. Plak hem in het scorebord op het andere apparaat."; };
  const fallback = () => { trOut.focus(); trOut.select(); trMsg.textContent = "Kopiëren lukte niet automatisch. De code is geselecteerd: kopieer hem zelf."; };
  try { navigator.clipboard.writeText(trOut.value).then(done, fallback); } catch (e) { fallback(); }
};
trImp.onclick = () => {
  let d;
  try { d = JSON.parse(trIn.value.trim()); } catch (e) { d = null; }
  if (!d || d.app !== "padel-games" || !Array.isArray(d.sessions) || !d.live) {
    trMsg.textContent = "Deze code wordt niet herkend. Kopieer hem opnieuw via Code kopiëren op het andere apparaat.";
    return;
  }
  if (!trArm) {
    trArm = true;
    trImp.textContent = "Zeker? Tik nogmaals om te vervangen";
    setTimeout(() => { trArm = false; trImp.textContent = "Importeren"; }, 5000);
    return;
  }
  trArm = false; trImp.textContent = "Importeren";
  const L = d.live;
  scores = {}; NAMES.forEach(n => { scores[n] = Number(L.scores && L.scores[n]) || 0; });
  teamScores = TEAMS.map((t, i) => Number(L.teamScores && L.teamScores[i]) || 0);
  history = Array.isArray(L.history) ? L.history : [];
  liveLocked = !!L.liveLocked;
  sessions = d.sessions.filter(x => x && x.scores && Array.isArray(x.teamScores));
  adjust = (d.adjust && typeof d.adjust === "object") ? d.adjust : {};
  save(); saveSessions();
  try { localStorage.setItem(XKEY, JSON.stringify(adjust)); } catch (e) {}
  render(); renderArchive(); trFill();
  trIn.value = "";
  trMsg.textContent = `Geïmporteerd: ${sessions.length} ${sessions.length === 1 ? "sessie" : "sessies"} en de huidige stand.`;
};

// ---------- Start ----------
loadAll();
if (needMigrate) save();
render();
renderArchive();

function resync() { loadAll(); render(); renderArchive(); }
window.addEventListener("storage", e => { if (e.key === KEY || e.key === AKEY || e.key === XKEY) resync(); });
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") resync(); });
