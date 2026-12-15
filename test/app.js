// Padel Games Teller (testversie)
// Pagina's: Start/profiel (#start), Mijn spellen (#spellen) en per spel Stand, Sessies en Ranglijst.
// Een spel heeft een groep spelers en vaste duo's (bij 6 spelers 3 duo's). Per sessie kies je welke
// twee duo's tegen elkaar spelen. Zonder inloggen staat alles op dit apparaat; met Google-login
// (Firebase) kun je spellen online zetten, delen en je eigen resultaten op je profiel zien.

(() => {
"use strict";

// ---------- Hulpjes ----------
const $ = id => document.getElementById(id);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const rid = (n = 20) => { const a = "abcdefghijkmnopqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789"; let s = ""; crypto.getRandomValues(new Uint8Array(n)).forEach(x => s += a[x % a.length]); return s; };
const clone = o => JSON.parse(JSON.stringify(o));
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const LKEY = "padel-test-v1"; // testversie: eigen opslag, begint leeg
const MAX_PLAYERS = 12;

function arm(btn, label, armedLabel, action) {
  let armed = false, t = null;
  btn.textContent = label;
  btn.onclick = () => {
    if (!armed) { armed = true; btn.textContent = armedLabel; t = setTimeout(() => { armed = false; btn.textContent = label; }, 4000); return; }
    clearTimeout(t); armed = false; btn.textContent = label; action();
  };
}

// ---------- Spel-model ----------
// spel = { id, name, cloud, owner, ownerName, members[],
//          players:[{id,name,uid?}], teams:[{members:[pid,pid]}...]  (alle vaste duo's),
//          live:{duos:[{members},{members}], scores:{pid:n}, teamScores:[a,b], history:[], locked},
//          sessions:[{id,date,duos,scores,teamScores,locked}], adjust:{players:{pid:n}}, created, updated }
function makeGame(name, names, duoIdx, meIdx) {
  const players = names.map((n, i) => ({ id: "p" + (i + 1), name: n.trim() }));
  if (meIdx != null && players[meIdx] && cloud.user) players[meIdx].uid = cloud.user.uid;
  const teams = duoIdx.map(pair => ({ members: pair.map(i => players[i].id) }));
  return {
    id: rid(), name: (name || "").trim() || "Padel", cloud: false, owner: null, members: [],
    players, teams,
    live: { duos: clone(teams.slice(0, 2)), scores: Object.fromEntries(players.map(p => [p.id, 0])), teamScores: [0, 0], history: [], locked: false },
    sessions: [], adjust: { players: {} }, created: Date.now(), updated: Date.now(),
  };
}
const pairOk = (d, ids) => d && Array.isArray(d.members) && d.members.length === 2 && d.members.every(id => ids.has(id)) && d.members[0] !== d.members[1];
function normalize(g) {
  g.players = Array.isArray(g.players) ? g.players : [];
  const ids = new Set(g.players.map(p => p.id));
  const distinct = list => new Set(list.flatMap(x => x.members)).size === list.length * 2;
  const twoOk = d => Array.isArray(d) && d.length === 2 && d.every(x => pairOk(x, ids)) && distinct(d);
  if (!(Array.isArray(g.teams) && g.teams.length >= 2 && g.teams.every(x => pairOk(x, ids)) && distinct(g.teams))) {
    const ps = g.players.map(p => p.id), t = [];
    for (let i = 0; i + 1 < ps.length; i += 2) t.push({ members: [ps[i], ps[i + 1]] });
    g.teams = t.length >= 2 ? t : [{ members: [] }, { members: [] }];
  }
  g.live = g.live || {};
  if (!twoOk(g.live.duos)) g.live.duos = clone(g.teams.slice(0, 2));
  g.live.scores = g.live.scores || {};
  g.players.forEach(p => { g.live.scores[p.id] = Number(g.live.scores[p.id]) || 0; });
  g.live.teamScores = [0, 1].map(i => Number((g.live.teamScores || [])[i]) || 0);
  g.live.history = Array.isArray(g.live.history) ? g.live.history : [];
  g.live.locked = !!g.live.locked;
  g.sessions = (Array.isArray(g.sessions) ? g.sessions : []).filter(s => s && s.scores && Array.isArray(s.teamScores));
  g.sessions.forEach(s => { if (!s.id) s.id = rid(10); if (!twoOk(s.duos)) s.duos = clone(g.teams.slice(0, 2)); });
  g.adjust = g.adjust || {}; g.adjust.players = g.adjust.players || {};
  g.members = Array.isArray(g.members) ? g.members : [];
  return g;
}
const pname = (g, pid) => (g.players.find(p => p.id === pid) || {}).name || "?";
const duoName = (g, d) => d.members.map(pid => pname(g, pid)).join(" & ");
const tname = (g, i) => duoName(g, g.live.duos[i]);       // duo's van de lopende sessie
const sname = (g, s, i) => duoName(g, s.duos[i]);          // duo's van een opgeslagen sessie
const playing = g => g.live.duos.flatMap(d => d.members);
const duoKey = d => [...d.members].sort().join("+");
const myPid = g => { const u = cloud.user && cloud.user.uid; const p = u && g.players.find(x => x.uid === u); return p ? p.id : null; };
// Uitslag van een sessie: het duo met de meeste games wint, bij evenveel is het gelijk
function matchResult(s) {
  const a = Number(s.teamScores[0]) || 0, b = Number(s.teamScores[1]) || 0;
  return a > b ? 0 : b > a ? 1 : -1;
}

// Oude gegevens (versie met vaste namen) omzetten naar een spel
const OLD_NAMES = ["Elmer", "Johan", "John", "Michel"];
function fromV1(live, sessions, adjust) {
  const g = makeGame("Padel", OLD_NAMES, [[1, 0], [3, 2]], null);
  const map = n => "p" + (OLD_NAMES.indexOf(n) + 1);
  const conv = sc => Object.fromEntries(OLD_NAMES.map(n => [map(n), Number((sc || {})[n]) || 0]));
  if (live) {
    g.live.scores = conv(live.scores);
    g.live.teamScores = (live.teamScores || [0, 0]).map(Number);
    g.live.history = (live.history || []).map(h => String(h).startsWith("team:") ? h : (OLD_NAMES.includes(h) ? map(h) : null)).filter(Boolean);
    g.live.locked = !!(live.liveLocked ?? live.locked);
  }
  g.sessions = (sessions || []).filter(s => s && s.scores).map(s => ({ id: rid(10), date: s.date, duos: clone(g.teams), scores: conv(s.scores), teamScores: (s.teamScores || [0, 0]).map(Number), locked: !!s.locked }));
  const adj = adjust || {};
  OLD_NAMES.forEach(n => { if (adj["p" + n]) g.adjust.players[map(n)] = Number(adj["p" + n]) || 0; });
  return normalize(g);
}

// ---------- Opslag op dit apparaat ----------
let store = { currentId: null, games: {} };
function loadLocal() {
  try { const s = JSON.parse(localStorage.getItem(LKEY) || "null"); if (s && s.games) store = s; } catch (e) {}
  Object.values(store.games).forEach(normalize);
}
function saveLocal() { try { localStorage.setItem(LKEY, JSON.stringify(store)); } catch (e) {} }
const current = () => store.games[store.currentId] || null;

// ---------- Firebase (optioneel) ----------
const cloud = { on: false, loading: false, auth: null, db: null, user: null, unsubGame: null, unsubList: null, pendingJoin: null };
const FB = "https://www.gstatic.com/firebasejs/10.12.2/";
function loadScript(src) { return new Promise((res, rej) => { const s = document.createElement("script"); s.src = src; s.onload = res; s.onerror = () => rej(new Error("laden mislukt: " + src)); document.head.appendChild(s); }); }
async function initCloud() {
  const cfg = window.PADEL_FIREBASE;
  if (!cfg || !cfg.apiKey) { renderAccount(); return; }
  cloud.loading = true; renderAccount();
  try {
    await loadScript(FB + "firebase-app-compat.js");
    await loadScript(FB + "firebase-auth-compat.js");
    await loadScript(FB + "firebase-firestore-compat.js");
    firebase.initializeApp(cfg);
    cloud.auth = firebase.auth();
    cloud.db = firebase.firestore();
    cloud.on = true; cloud.loading = false;
    cloud.auth.getRedirectResult().catch(e => notice("Inloggen mislukt: " + e.message));
    cloud.auth.onAuthStateChanged(u => { cloud.user = u; onAuth(); });
  } catch (e) {
    cloud.loading = false;
    notice("Online functies zijn nu niet bereikbaar. Je kunt gewoon op dit apparaat verder.");
  }
  renderAccount();
}
async function login() {
  const p = new firebase.auth.GoogleAuthProvider();
  try { await cloud.auth.signInWithPopup(p); }
  catch (e) {
    if (e && (e.code === "auth/popup-blocked" || e.code === "auth/operation-not-supported-in-this-environment")) await cloud.auth.signInWithRedirect(p);
    else if (e && e.code !== "auth/popup-closed-by-user" && e.code !== "auth/cancelled-popup-request") notice("Inloggen mislukt: " + e.message);
  }
}
function logout() { cloud.auth.signOut(); }
const gref = id => cloud.db.collection("games").doc(id);

function onAuth() {
  renderAccount();
  if (!cloud.user) {
    // na uitloggen: online spellen niet meer op dit apparaat tonen
    let changed = false;
    Object.keys(store.games).forEach(id => { if (store.games[id].cloud) { delete store.games[id]; changed = true; } });
    if (changed) { if (!store.games[store.currentId]) store.currentId = null; saveLocal(); }
  }
  if (cloud.unsubList) { cloud.unsubList(); cloud.unsubList = null; }
  if (cloud.user) {
    notice("");
    // online spellen waar ik aan meedoe: zelf gemaakt of via een deellink geopend
    cloud.unsubList = cloud.db.collection("games").where("members", "array-contains", cloud.user.uid)
      .onSnapshot(qs => {
        qs.docs.forEach(d => { if (d.id !== store.currentId) store.games[d.id] = normalize({ ...d.data(), id: d.id, cloud: true }); });
        saveLocal(); render();
      }, e => console.warn(e));
    if (cloud.pendingJoin) { const id = cloud.pendingJoin; cloud.pendingJoin = null; joinGame(id); }
  }
  watchCurrent();
  render();
}
function watchCurrent() {
  if (cloud.unsubGame) { cloud.unsubGame(); cloud.unsubGame = null; }
  const g = current();
  if (!g || !g.cloud || !cloud.on || !cloud.user) return;
  const id = g.id;
  cloud.unsubGame = gref(id).onSnapshot(snap => {
    if (!snap.exists) { notice("Dit online spel bestaat niet meer."); return; }
    store.games[id] = normalize({ ...snap.data(), id, cloud: true });
    saveLocal(); render();
  }, e => notice("Kan het online spel niet lezen: " + e.message));
}
async function joinGame(id) {
  if (!cloud.on) { notice("Online spellen zijn op deze website nog niet ingesteld."); return; }
  if (!cloud.user) { cloud.pendingJoin = id; needLogin("Log in met Google om dit gedeelde spel te openen."); return; }
  try {
    const ref = gref(id);
    const snap = await ref.get();
    if (!snap.exists) { notice("Dit gedeelde spel bestaat niet (meer)."); return; }
    if (!(snap.data().members || []).includes(cloud.user.uid)) await ref.update({ members: firebase.firestore.FieldValue.arrayUnion(cloud.user.uid) });
    store.games[id] = normalize({ ...snap.data(), id, cloud: true });
    openGame(id);
    notice("Je doet nu mee met " + store.games[id].name + ".");
  } catch (e) { notice("Meedoen lukte niet: " + e.message); }
}
async function putOnline(g) {
  const data = clone(g); delete data.cloud; delete data.id;
  data.owner = cloud.user.uid; data.ownerName = cloud.user.displayName || cloud.user.email || ""; data.members = [cloud.user.uid]; data.updated = Date.now();
  await gref(g.id).set(data);
  store.games[g.id] = normalize({ ...data, id: g.id, cloud: true });
}

// Elke wijziging loopt via mutate: lokaal direct, online via een transactie op de nieuwste versie
function mutate(fn) {
  const g = current(); if (!g) return;
  if (g.cloud) {
    if (!cloud.on || !cloud.user) { needLogin("Log in met Google om dit online spel te wijzigen."); return; }
    fn(g); render();
    const ref = gref(g.id);
    cloud.db.runTransaction(async t => {
      const s = await t.get(ref);
      if (!s.exists) throw new Error("spel niet gevonden");
      const d = normalize({ ...s.data(), id: g.id }); fn(d); d.updated = Date.now();
      const out = clone(d); delete out.cloud; delete out.id; t.set(ref, out);
    }).catch(e => notice("Opslaan mislukt: " + e.message));
  } else {
    fn(g); g.updated = Date.now(); saveLocal(); render();
  }
}

// ---------- Navigatie ----------
const GAME_VIEWS = { stand: "board", sessies: "viewMatches", ranglijst: "viewRank" };
const ALL_VIEWS = ["start", "spellen", ...Object.keys(GAME_VIEWS)];
function currentView() {
  let h = location.hash.slice(1); if (h === "wedstrijden") h = "sessies";
  if (!ALL_VIEWS.includes(h)) return "start";
  if (GAME_VIEWS[h] && !current()) return "spellen";
  return h;
}
const go = v => { if (location.hash !== "#" + v) location.hash = "#" + v; else route(); };
let menuOpen = false;
function setMenu(open) { menuOpen = !!open; route(); if (menuOpen) window.scrollTo({ top: 0, behavior: "smooth" }); }
function route() {
  const v = currentView(), g = current(), inGame = !!GAME_VIEWS[v];
  $("viewStart").hidden = v !== "start";
  $("viewGames").hidden = v !== "spellen";
  Object.entries(GAME_VIEWS).forEach(([k, id]) => { $(id).hidden = k !== v; });
  $("tabs").hidden = !inGame;
  $("gameName").hidden = !inGame;
  if (inGame && g) $("gameName").textContent = g.name;
  document.querySelectorAll(".tabs a").forEach(a => { if (a.dataset.view === v) a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current"); });
  $("transfer").hidden = v !== "stand";
  $("menuPanel").hidden = !menuOpen;
  $("thisGame").hidden = !(inGame && g);
  $("openMenu").setAttribute("aria-expanded", String(menuOpen));
}
window.addEventListener("hashchange", () => { menuOpen = false; render(); window.scrollTo({ top: 0 }); });
$("openMenu").onclick = () => setMenu(!menuOpen);
$("closeMenu").onclick = () => setMenu(false);
document.querySelectorAll(".menulinks a").forEach(a => a.addEventListener("click", () => { menuOpen = false; }));

// ---------- Meldingen en account ----------
function notice(msg) { const n = $("notice"); n.textContent = msg; n.hidden = !msg; }
function needLogin(msg) {
  notice(msg + " De knop Inloggen met Google staat op je profielpagina.");
  go("start"); window.scrollTo({ top: 0, behavior: "smooth" });
}
const GOOGLE_G = `<svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true"><path fill="#4285F4" d="M45.1 24.5c0-1.6-.1-3.1-.4-4.5H24v8.5h11.8c-.5 2.8-2.1 5.1-4.4 6.7v5.6h7.2c4.2-3.9 6.5-9.6 6.5-16.3z"/><path fill="#34A853" d="M24 46c6 0 11-2 14.6-5.3l-7.2-5.6c-2 1.3-4.5 2.1-7.4 2.1-5.7 0-10.6-3.9-12.3-9.1H4.3v5.8C7.9 41.1 15.4 46 24 46z"/><path fill="#FBBC05" d="M11.7 28.1c-.4-1.3-.7-2.7-.7-4.1s.3-2.8.7-4.1v-5.8H4.3C2.8 17.1 2 20.4 2 24s.8 6.9 2.3 9.9l7.4-5.8z"/><path fill="#EA4335" d="M24 10.8c3.2 0 6.1 1.1 8.4 3.3l6.3-6.3C35 4.2 30 2 24 2 15.4 2 7.9 6.9 4.3 14.1l7.4 5.8c1.7-5.2 6.6-9.1 12.3-9.1z"/></svg>`;
function renderAccount() {
  const a = $("account");
  $("viewStart").querySelector(".acct").hidden = !cloud.on && !cloud.loading;
  if (cloud.loading) { a.innerHTML = `<button type="button" class="google big" disabled>${GOOGLE_G}Inloggen met Google</button>`; return; }
  if (!cloud.on) { a.innerHTML = ""; return; }
  if (cloud.user) {
    a.innerHTML = `<span class="who">Ingelogd met Google als <b></b></span><button type="button" id="logoutBtn">Uitloggen</button>`;
    a.querySelector("b").textContent = cloud.user.email || cloud.user.displayName || "Google-account";
    $("logoutBtn").onclick = logout;
  } else {
    a.innerHTML = `<button type="button" class="google big" id="loginBtn">${GOOGLE_G}Inloggen met Google</button>`;
    $("loginBtn").onclick = login;
  }
}

// ---------- Start / profiel ----------
function myStats() {
  const t = { p: 0, w: 0, d: 0, l: 0, games: 0, spellen: 0, linked: 0 };
  Object.values(store.games).forEach(g => {
    const me = myPid(g); if (!me) return;
    t.linked++;
    g.sessions.forEach(s => {
      const i = s.duos.findIndex(d => d.members.includes(me)); if (i < 0) return;
      const r = matchResult(s);
      t.p++; t.games += Number(s.scores[me]) || 0;
      if (r === -1) t.d++; else if (r === i) t.w++; else t.l++;
    });
  });
  t.spellen = Object.keys(store.games).length;
  return t;
}
function renderStart() {
  const u = cloud.user;
  $("profileIn").hidden = !u; $("profileOut").hidden = !!u;
  if (!u) return;
  const name = u.displayName || (u.email || "").split("@")[0] || "speler";
  $("profName").textContent = name.split(" ")[0];
  $("profAvatar").textContent = name.trim().charAt(0).toUpperCase();
  const t = myStats();
  $("myKpis").innerHTML = [[t.w, "gewonnen"], [t.d, "gelijk"], [t.l, "verloren"], [t.p, "sessies gespeeld"]]
    .map(([n, l]) => `<div class="kpi"><b>${n}</b><span>${l}</span></div>`).join("");
  $("myNote").textContent = !t.spellen ? "Je hebt nog geen spellen. Ga naar Mijn spellen om er een te starten."
    : !t.linked ? "Kies in je spellen wie jij bent (bovenaan de Stand), dan tellen je resultaten hier mee."
    : `Over ${plural(t.linked, "spel", "spellen")}. Je won in totaal ${plural(t.games, "game", "games")}. Een sessie win je als jouw duo de meeste games heeft.`;
}

// ---------- Mijn spellen ----------
function renderGames() {
  const g = current();
  const list = Object.values(store.games).sort((a, b) => (b.updated || 0) - (a.updated || 0));
  $("gamesTitle").textContent = cloud.user ? "Mijn spellen" : "Spellen op dit apparaat";
  $("gameList").innerHTML = list.length ? list.map(x => `<button type="button" class="gitem${g && x.id === g.id ? " cur" : ""}" data-id="${esc(x.id)}">
      <span class="gn">${esc(x.name)}</span><span class="gcount"><b>${x.sessions.length}</b> ${x.sessions.length === 1 ? "sessie" : "sessies"}</span>
      <span class="gp">${x.players.length} spelers: ${esc(x.players.map(p => p.name).join(", "))}</span><span class="badge${x.cloud ? " on" : ""}">${x.cloud ? (cloud.user && x.owner === cloud.user.uid ? "Online, van jou" : "Online, gedeeld") : "Dit apparaat"}</span></button>`).join("")
    : `<p class="hint">${cloud.user ? "Je hebt nog geen spellen. Start een nieuw spel, of open een deellink die je hebt gekregen." : "Nog geen spellen op dit apparaat. Start een nieuw spel, of log in op je profielpagina om je opgeslagen spellen op te halen."}</p>`;
  $("gameList").querySelectorAll(".gitem").forEach(b => b.onclick = () => openGame(b.dataset.id));
  const canCloud = cloud.on && !!cloud.user;
  $("ngCloud").disabled = !canCloud; if (!canCloud) $("ngCloud").checked = false;
  $("ngCloudRow").classList.toggle("off", !canCloud);
  $("ngCloudRow").hidden = !cloud.on;
  $("ngMeRow").hidden = !cloud.user;
}
function openGame(id) {
  if (!store.games[id]) return;
  store.currentId = id; saveLocal(); menuOpen = false;
  watchCurrent(); go("stand"); render();
}

// Duo-rijen: een rij met twee keuzelijsten per duo, opties = spelers
function duoRows(container, opts, nDuos, want) {
  const prev = [...container.querySelectorAll("select")].map(s => s.value);
  const vals = want || prev;
  let html = "";
  for (let i = 0; i < nDuos; i++) html += `<div class="drow"><span>Duo ${i + 1}</span><select aria-label="Duo ${i + 1}, speler 1"></select><select aria-label="Duo ${i + 1}, speler 2"></select></div>`;
  container.innerHTML = html;
  const sels = [...container.querySelectorAll("select")];
  const used = new Set();
  sels.forEach((sel, k) => {
    sel.innerHTML = opts.map(o => `<option value="${esc(o.value)}">${esc(o.label)}</option>`).join("");
    let v = vals[k] != null && opts.some(o => String(o.value) === String(vals[k])) && !used.has(String(vals[k])) ? String(vals[k]) : null;
    if (v == null) { const free = opts.find(o => !used.has(String(o.value))); v = free ? String(free.value) : String(opts[0] ? opts[0].value : ""); }
    sel.value = v; used.add(v);
  });
  return sels;
}
const readDuos = container => { const v = [...container.querySelectorAll("select")].map(s => s.value); const out = []; for (let i = 0; i + 1 < v.length; i += 2) out.push([v[i], v[i + 1]]); return out; };

// Nieuw spel
const ngInputs = () => [...$("ngPlayers").querySelectorAll("input")];
function ngAddInput(focus) {
  const n = ngInputs().length; if (n >= MAX_PLAYERS) { $("ngMsg").textContent = `Je kunt maximaal ${MAX_PLAYERS} spelers toevoegen.`; return; }
  const l = document.createElement("label");
  l.innerHTML = `Speler ${n + 1}<input id="ngP${n + 1}" type="text" maxlength="24" autocomplete="off">`;
  $("ngPlayers").appendChild(l);
  const inp = l.querySelector("input");
  ["input", "change"].forEach(ev => inp.addEventListener(ev, () => ngRefresh()));
  ngRefresh(); if (focus) inp.focus();
}
function ngRefresh(reset) {
  const inputs = ngInputs();
  const opts = inputs.map((x, i) => ({ value: i, label: x.value.trim() || "Speler " + (i + 1) }));
  const nDuos = Math.floor(inputs.length / 2);
  duoRows($("ngDuos"), opts, nDuos, reset ? opts.map(o => o.value) : null);
  $("ngDuos").querySelectorAll("select").forEach(s => s.onchange = () => ngRefresh());
  const picks = readDuos($("ngDuos")).flat().map(Number);
  const left = opts.filter(o => !picks.includes(o.value));
  $("ngTeams").textContent = `${plural(nDuos, "duo", "duo's")}. De eerste sessie speelt Duo 1 tegen Duo 2, daarna kies je per sessie zelf.` + (left.length ? ` Nog zonder partner: ${left.map(o => o.label).join(", ")}.` : "");
  const me = $("ngMe"), was = me.value;
  me.innerHTML = opts.map(o => `<option value="${o.value}">${esc(o.label)}</option>`).join("");
  me.value = opts.some(o => String(o.value) === was) ? was : "0";
}
function showNewGame() {
  go("spellen");
  const fresh = !ngInputs().length;
  if (fresh) for (let i = 0; i < 4; i++) ngAddInput(false);
  $("newGame").hidden = false; $("ngMsg").textContent = ""; ngRefresh(fresh);
  $("newGame").scrollIntoView({ behavior: "smooth", block: "start" });
}
$("ngAddPlayer").onclick = () => ngAddInput(true);
$("newGameBtn").onclick = () => { showNewGame(); $("ngName").focus(); };
$("startNewLink").addEventListener("click", e => { e.preventDefault(); showNewGame(); });
$("ngCancel").onclick = () => { $("newGame").hidden = true; };
$("newGame").addEventListener("submit", async e => {
  e.preventDefault();
  const raw = ngInputs().map(x => x.value.trim());
  const duos = readDuos($("ngDuos")).map(p => p.map(Number));
  const picks = duos.flat();
  if (duos.length < 2) { $("ngMsg").textContent = "Je hebt minstens 4 spelers nodig voor 2 duo's."; return; }
  if (picks.some(i => !raw[i])) { $("ngMsg").textContent = "Vul de namen in van alle spelers die in een duo staan."; return; }
  if (new Set(picks).size < picks.length) { $("ngMsg").textContent = "Elke speler kan maar in één duo staan."; return; }
  const keep = raw.map((n, i) => ({ n, i })).filter(x => x.n);
  if (new Set(keep.map(x => x.n.toLowerCase())).size < keep.length) { $("ngMsg").textContent = "Geef elke speler een andere naam."; return; }
  const pos = i => keep.findIndex(x => x.i === i);
  const meRaw = cloud.user ? +$("ngMe").value : null;
  const g = makeGame($("ngName").value, keep.map(x => x.n), duos.map(p => p.map(pos)), meRaw != null && raw[meRaw] ? pos(meRaw) : null);
  store.games[g.id] = g;
  if ($("ngCloud").checked && cloud.user) {
    try { await putOnline(g); } catch (err) { $("ngMsg").textContent = "Online zetten mislukt, het spel staat nu op dit apparaat: " + err.message; }
  }
  saveLocal(); $("newGame").reset(); $("ngPlayers").innerHTML = ""; $("ngDuos").innerHTML = ""; $("newGame").hidden = true;
  openGame(g.id);
});

// ---------- Stand ----------
function render() {
  const g = current();
  route();
  document.title = g && GAME_VIEWS[currentView()] ? g.name + " · Padel Games" : "Padel Games Teller (test)";
  renderStart();
  renderGames();
  renderMenu(g);
  if (!g) return;
  const L = g.live, sc = L.scores, inPlay = playing(g), P = g.players.filter(p => inPlay.includes(p.id));
  const bench = g.players.filter(p => !inPlay.includes(p.id));
  $("benched").hidden = !bench.length;
  $("benched").textContent = bench.length ? "Speelt deze sessie niet mee: " + bench.map(p => p.name).join(", ") + "." : "";
  const fresh = !L.locked && L.teamScores.every(v => v === 0) && g.players.every(p => !(sc[p.id] > 0));
  $("pickDuos").hidden = !fresh || g.teams.length < 3;
  if (!fresh) $("duoForm").hidden = true;
  // wie ben ik?
  const free = g.players.filter(p => !p.uid);
  $("claimBox").hidden = !(cloud.user && !myPid(g) && free.length);
  if (!$("claimBox").hidden) $("claimSel").innerHTML = free.map(p => `<option value="${esc(p.id)}">${esc(p.name)}</option>`).join("");

  const sorted = [...P].sort((a, b) => sc[b.id] - sc[a.id]);
  const top = sorted.length ? sc[sorted[0].id] : 0;
  const leaders = P.filter(p => sc[p.id] === top && top > 0).map(p => p.id);
  $("whereHint").textContent = "Tik op + als een duo of speler een game wint. Klaar? Tik op Sessie opslaan: de eindstand komt bij Sessies en telt mee in de ranglijst. " + (g.cloud ? "Dit spel wordt live gedeeld met iedereen die meedoet." : "Scores blijven bewaard op dit apparaat.");

  const list = $("list"); list.innerHTML = "";
  P.forEach(p => {
    const rank = sorted.findIndex(x => sc[x.id] === sc[p.id]) + 1;
    const lead = leaders.includes(p.id);
    const el = document.createElement("div");
    el.className = "player" + (lead ? " lead" : "");
    el.innerHTML = `<div class="rank">${rank}.</div>
      <div class="info"><div class="name">${esc(p.name)}${p.id === myPid(g) ? ' <span class="me">jij</span>' : ""}</div><div class="tag">${lead ? (leaders.length > 1 ? "Gedeeld aan kop" : "Aan kop") : "games gewonnen"}</div></div>
      <div class="ctrl">
        <button class="minus" type="button" aria-label="Game eraf bij ${esc(p.name)}" ${sc[p.id] === 0 || L.locked ? "disabled" : ""}>−</button>
        <div class="score" aria-live="polite">${sc[p.id]}</div>
        <button class="plus" type="button" aria-label="Game erbij voor ${esc(p.name)}" ${L.locked ? "disabled" : ""}>+</button>
      </div>`;
    el.querySelector(".plus").onclick = () => mutate(d => { if (d.live.locked) return; d.live.scores[p.id] = (d.live.scores[p.id] || 0) + 1; d.live.history.push(p.id); });
    el.querySelector(".minus").onclick = () => mutate(d => {
      if (d.live.locked || !(d.live.scores[p.id] > 0)) return;
      d.live.scores[p.id]--; const i = d.live.history.lastIndexOf(p.id); if (i > -1) d.live.history.splice(i, 1);
    });
    list.appendChild(el);
  });

  const tot = L.teamScores, tEl = $("teams"); tEl.innerHTML = "";
  [0, 1].forEach(i => {
    const lead = tot[i] > tot[1 - i], tie = tot[0] === tot[1] && tot[0] > 0;
    const d = document.createElement("div");
    d.className = "team" + (lead ? " lead" : "");
    d.innerHTML = `<div class="tname">${esc(tname(g, i))}</div><div class="tscore" aria-live="polite">${tot[i]}</div><div class="tag">${lead ? "Voor met " + (tot[i] - tot[1 - i]) : tie ? "Gelijk" : "games"}</div><div class="ctrl"><button class="minus" type="button" aria-label="Game eraf bij ${esc(tname(g, i))}" ${tot[i] === 0 || L.locked ? "disabled" : ""}>−</button><button class="plus" type="button" aria-label="Game erbij voor ${esc(tname(g, i))}" ${L.locked ? "disabled" : ""}>+</button></div>`;
    d.querySelector(".plus").onclick = () => mutate(x => { if (x.live.locked) return; x.live.teamScores[i]++; x.live.history.push("team:" + i); });
    d.querySelector(".minus").onclick = () => mutate(x => {
      if (x.live.locked || !(x.live.teamScores[i] > 0)) return;
      x.live.teamScores[i]--; const k = x.live.history.lastIndexOf("team:" + i); if (k > -1) x.live.history.splice(k, 1);
    });
    tEl.appendChild(d);
    if (i === 0) { const v = document.createElement("div"); v.className = "vs"; v.textContent = "vs"; tEl.appendChild(v); }
  });

  $("undo").disabled = L.history.length === 0 || L.locked;
  $("liveLock").hidden = !L.locked;
  $("lockLive").hidden = L.locked;
  renderRank(g);
  renderArchive(g);
}

$("claimBox").addEventListener("submit", e => {
  e.preventDefault();
  const pid = $("claimSel").value, uid = cloud.user && cloud.user.uid; if (!uid) return;
  mutate(x => {
    if (x.players.some(p => p.uid === uid)) return;
    const p = x.players.find(q => q.id === pid); if (p && !p.uid) p.uid = uid;
  });
  notice("Opgeslagen. Je resultaten in dit spel tellen nu mee op je profiel.");
});

// Duo's kiezen voor de lopende sessie: twee van de vaste duo's
$("pickDuos").onclick = () => {
  const g = current(); if (!g) return;
  const f = $("duoForm"); if (!f.hidden) { f.hidden = true; return; }
  const opts = g.teams.map((d, i) => `<option value="${i}">${esc(duoName(g, d))}</option>`).join("");
  $("pdA").innerHTML = opts; $("pdB").innerHTML = opts;
  const idx = d => g.teams.findIndex(t => duoKey(t) === duoKey(d));
  const a = idx(g.live.duos[0]), b = idx(g.live.duos[1]);
  $("pdA").value = String(a >= 0 ? a : 0); $("pdB").value = String(b >= 0 ? b : 1);
  $("pdMsg").textContent = ""; f.hidden = false;
};
$("pdCancel").onclick = () => { $("duoForm").hidden = true; };
$("duoForm").addEventListener("submit", e => {
  e.preventDefault();
  const g = current(); if (!g) return;
  const a = g.teams[+$("pdA").value], b = g.teams[+$("pdB").value];
  if (!a || !b || a === b) { $("pdMsg").textContent = "Kies twee verschillende duo's."; return; }
  const duos = [clone(a), clone(b)];
  mutate(x => {
    if (x.live.locked || x.live.teamScores.some(n => n > 0) || x.players.some(p => x.live.scores[p.id] > 0)) return;
    x.live.duos = duos;
  });
  $("duoForm").hidden = true;
});

// ---------- Ranglijst ----------
function renderRank(g) {
  const w = $("wins"); w.innerHTML = "";
  const L = g.live;
  const live = g.players.some(p => L.scores[p.id] > 0) || L.teamScores.some(x => x > 0);
  const done = g.sessions;
  const gc = {}, pp = {}; g.players.forEach(p => { gc[p.id] = 0; pp[p.id] = 0; });
  const duos = {}; let duoGames = 0;
  g.teams.forEach(d => { duos[duoKey(d)] = { name: duoName(g, d), p: 0, w: 0, d: 0, l: 0, g: 0 }; });
  done.forEach(s => {
    const r = matchResult(s);
    s.duos.forEach((d, i) => {
      const k = duoKey(d);
      const e = duos[k] || (duos[k] = { name: duoName(g, d), p: 0, w: 0, d: 0, l: 0, g: 0 });
      const t = Number(s.teamScores[i]) || 0;
      e.p++; e.g += t; duoGames += t;
      if (r === -1) e.d++; else if (r === i) e.w++; else e.l++;
      d.members.forEach(pid => { pp[pid]++; gc[pid] += Number(s.scores[pid]) || 0; });
    });
  });
  g.players.forEach(p => gc[p.id] = Math.max(0, gc[p.id] + (Number(g.adjust.players[p.id]) || 0)));
  const totalGames = g.players.reduce((n, p) => n + gc[p.id], 0);
  $("rankKpis").innerHTML = [[done.length, done.length === 1 ? "sessie" : "sessies"], [duoGames, "duo-games"], [totalGames, "individuele games"]]
    .map(([n, l]) => `<div class="kpi"><b>${n}</b><span>${l}</span></div>`).join("");

  const board = (title, sub, label, rows, wdl) => {
    rows.sort(wdl ? (a, b) => b.w - a.w || b.d - a.d || a.l - b.l || b.g - a.g : (a, b) => b.g - a.g);
    const key = r => wdl ? [r.w, r.d, r.l, r.g].join("|") : String(r.g);
    const best = rows[0]; let pos = 0, prev = null;
    const body = rows.map((r, k) => {
      if (!prev || key(r) !== key(prev)) pos = k + 1; prev = r;
      const top = (wdl ? best.w > 0 : best.g > 0) && key(r) === key(best);
      const tail = wdl
        ? `<td><span class="n w">${r.w}</span></td><td><span class="n">${r.d}</span></td><td><span class="n">${r.l}</span></td><td><span class="n">${r.g}</span></td>`
        : `<td><span class="n w">${r.g}</span></td>`;
      return `<tr class="${top ? "top" : ""}"><td><span class="pos">${pos}.</span><span class="who">${esc(r.name)}</span></td><td><span class="n">${r.p}</span></td>${tail}</tr>`;
    }).join("");
    const el = document.createElement("div"); el.className = "board wide"; el.dataset.mode = wdl ? "duo" : "spelers";
    const htail = wdl ? `<th><abbr title="Gewonnen sessies">W</abbr></th><th><abbr title="Gelijke sessies">G</abbr></th><th><abbr title="Verloren sessies">V</abbr></th><th>Games</th>` : `<th>Wins</th>`;
    el.innerHTML = `<table><caption>${title}<small>${sub}</small></caption><thead><tr><th>${label}</th><th>Sessies</th>${htail}</tr></thead><tbody>${body}</tbody></table>`;
    w.appendChild(el);
  };
  board("Duo's", "W, G en V = gewonnen, gelijke en verloren sessies. Games = gewonnen games.", "Duo", Object.values(duos), true);
  board("Individuele spelers", "Sessies = sessies die je meespeelde. Wins = games die je zelf won.", "Speler", g.players.map(p => ({ name: p.name, p: pp[p.id], g: gc[p.id] })), false);
  applyRankMode();
  $("winsHint").textContent = "De ranglijst telt de eindscores van opgeslagen sessies bij elkaar op. Een duo wint een sessie met meer games dan het andere duo, bij evenveel is het gelijk." + (live ? " De sessie die nu loopt telt mee zodra je hem opslaat." : "");
}
const RKEY = "padel-rank-mode";
function rankMode() { const r = document.querySelector('input[name="rankMode"]:checked'); return r ? r.value : "duo"; }
function applyRankMode() { const m = rankMode(); document.querySelectorAll("#wins .board").forEach(b => { b.hidden = b.dataset.mode !== m; }); }
try { const saved = localStorage.getItem(RKEY); const r = saved && document.querySelector(`input[name="rankMode"][value="${saved}"]`); if (r) r.checked = true; } catch (e) {}
document.querySelectorAll('input[name="rankMode"]').forEach(r => r.addEventListener("change", () => { applyRankMode(); try { localStorage.setItem(RKEY, rankMode()); } catch (e) {} }));

// ---------- Sessies ----------
function winnersOf(g, s) {
  const inS = g.players.filter(p => s.duos.some(d => d.members.includes(p.id)));
  const ps = inS.map(p => Number(s.scores[p.id]) || 0), pTop = Math.max(0, ...ps);
  return pTop > 0 ? inS.filter((p, i) => ps[i] === pTop).map(p => p.name) : [];
}
function renderArchive(g) {
  const a = $("archive"); a.innerHTML = "";
  const n = g.sessions.length;
  $("matchesSum").textContent = n ? `${plural(n, "sessie", "sessies")}, nieuwste bovenaan.` : "Nog geen sessies. Een sessie komt hier zodra je hem op de Stand-pagina opslaat met Sessie opslaan.";
  g.sessions.forEach(s => {
    const d = new Date(s.date);
    const day = d.toLocaleDateString("nl-NL", { weekday: "long", day: "numeric", month: "long", year: "numeric" });
    const time = d.toLocaleTimeString("nl-NL", { hour: "2-digit", minute: "2-digit" });
    const winP = winnersOf(g, s).join(" & ") || "-";
    const sp = g.players.filter(p => s.duos.some(x => x.members.includes(p.id)));
    const r = matchResult(s);
    const el = document.createElement("div"); el.className = "past";
    el.innerHTML = `<div class="head"><div class="date">${esc(day)}<span>${esc(time)}</span></div>${s.locked
        ? `<span class="lock">🔒 Vastgezet</span>`
        : `<span class="acts"><button class="del edit" type="button">Bewerken</button><button class="del remove" type="button">Verwijderen</button></span>`}</div>
      <div class="winner"><span class="res">${r === -1 ? "Gelijkspel" : esc(sname(g, s, r)) + " wint"}</span> · Meeste games: ${esc(winP)}</div>
      <div class="row teamrow"><span class="rl">Duo's</span><span>${esc(sname(g, s, 0))} <b>${Number(s.teamScores[0]) || 0}</b> – <b>${Number(s.teamScores[1]) || 0}</b> ${esc(sname(g, s, 1))}</span></div>
      <div class="row"><span class="rl">Individueel</span>${sp.map(p => `<span>${esc(p.name)} <b>${Number(s.scores[p.id]) || 0}</b></span>`).join("")}</div>
      <div class="ask" hidden><span>Deze sessie verwijderen?</span><button class="no" type="button">Annuleren</button><button class="danger yes" type="button">Verwijderen</button></div>
      <div class="editform" hidden>
        <div class="egrid">${[0, 1].map(i => `<label>${esc(sname(g, s, i))}<input type="number" min="0" inputmode="numeric" data-t="${i}" value="${Number(s.teamScores[i]) || 0}"></label>`).join("")}</div>
        <div class="egrid">${sp.map(p => `<label>${esc(p.name)}<input type="number" min="0" inputmode="numeric" data-p="${esc(p.id)}" value="${Number(s.scores[p.id]) || 0}"></label>`).join("")}</div>
        <p class="hint">Na opslaan wordt deze sessie vastgezet en kun je hem niet meer bewerken of verwijderen.</p>
        <div class="ebar"><button class="ecancel" type="button">Annuleren</button><button class="esave" type="button">Opslaan en vastzetten</button></div>
      </div>`;
    a.appendChild(el);
    if (s.locked) return;
    const ask = el.querySelector(".ask"), form = el.querySelector(".editform");
    el.querySelector(".remove").onclick = () => { form.hidden = true; ask.hidden = false; };
    el.querySelector(".no").onclick = () => { ask.hidden = true; };
    el.querySelector(".yes").onclick = () => mutate(x => { const i = x.sessions.findIndex(y => y.id === s.id); if (i > -1 && !x.sessions[i].locked) x.sessions.splice(i, 1); });
    el.querySelector(".edit").onclick = () => { ask.hidden = true; form.hidden = false; const f = form.querySelector("input"); if (f) f.focus(); };
    el.querySelector(".ecancel").onclick = () => render();
    el.querySelector(".esave").onclick = () => {
      const val = i => Math.max(0, parseInt(i.value, 10) || 0);
      const ts = {}, ps = {};
      form.querySelectorAll("input[data-t]").forEach(i => { ts[i.dataset.t] = val(i); });
      form.querySelectorAll("input[data-p]").forEach(i => { ps[i.dataset.p] = val(i); });
      mutate(x => {
        const t = x.sessions.find(y => y.id === s.id); if (!t || t.locked) return;
        Object.entries(ts).forEach(([k, v]) => t.teamScores[+k] = v);
        Object.entries(ps).forEach(([k, v]) => t.scores[k] = v);
        t.locked = true;
      });
    };
  });
}

// ---------- Menu: dit spel ----------
function renderMenu(g) {
  if (!g) return;
  $("thisGameTitle").textContent = g.name;
  const canCloud = cloud.on && !!cloud.user;
  $("shareBtn").hidden = !g.cloud;
  $("goOnline").hidden = g.cloud || !cloud.on;
  $("goOnline").disabled = !canCloud;
  const own = !g.cloud || (!!cloud.user && g.owner === cloud.user.uid);
  $("deleteGame").hidden = !own;
  const maker = g.ownerName || "degene die het heeft gemaakt";
  $("shareInfo").textContent = g.cloud
    ? "Dit spel staat online. Iedereen die de deellink opent en inlogt met Google kan meescoren. " + (own ? "Jij hebt dit spel gemaakt, dus alleen jij kunt het verwijderen." : "Alleen " + maker + " kan dit spel verwijderen.")
    : (cloud.on ? (canCloud ? "Dit spel staat alleen op dit apparaat. Zet het online om het te delen." : "Dit spel staat alleen op dit apparaat. Log in op je profielpagina om het online te zetten.") : "Dit spel staat alleen op dit apparaat.");
}

// Spelers en duo's aanpassen, nieuwe spelers toevoegen
const rnInputs = () => [...$("rnPlayers").querySelectorAll("input")];
function rnAddInput(name, pid, focus) {
  const n = rnInputs().length; if (n >= MAX_PLAYERS) { $("toolMsg").textContent = `Je kunt maximaal ${MAX_PLAYERS} spelers hebben.`; return; }
  const l = document.createElement("label");
  l.innerHTML = `${pid ? "Speler " + (n + 1) : "Nieuwe speler"}<input type="text" maxlength="24" data-pid="${esc(pid || "")}" value="${esc(name || "")}" autocomplete="off">`;
  $("rnPlayers").appendChild(l);
  const inp = l.querySelector("input");
  ["input", "change"].forEach(ev => inp.addEventListener(ev, () => rnRefresh()));
  if (focus) { rnRefresh(); inp.focus(); }
}
function rnRefresh(want) {
  const inputs = rnInputs();
  const opts = inputs.map((x, i) => ({ value: i, label: x.value.trim() || (x.dataset.pid ? "Speler " + (i + 1) : "Nieuwe speler") }));
  duoRows($("rnDuos"), opts, Math.floor(inputs.length / 2), want);
  $("rnDuos").querySelectorAll("select").forEach(s => s.onchange = () => rnRefresh());
  const picks = readDuos($("rnDuos")).flat().map(Number);
  const left = opts.filter(o => !picks.includes(o.value));
  $("rnLeft").textContent = left.length ? "Nog zonder partner: " + left.map(o => o.label).join(", ") + "." : "";
  const me = $("rnMe"), was = me.value;
  me.innerHTML = `<option value="">Niemand</option>` + opts.map(o => `<option value="${o.value}">${esc(o.label)}</option>`).join("");
  me.value = [...me.options].some(o => o.value === was) ? was : "";
}
$("renameBtn").onclick = () => {
  const g = current(); if (!g) return;
  $("rnName").value = g.name; $("rnPlayers").innerHTML = "";
  g.players.forEach(p => rnAddInput(p.name, p.id, false));
  const idx = pid => g.players.findIndex(p => p.id === pid);
  const inTeams = g.teams.flatMap(d => d.members.map(idx));
  const rest = g.players.map((p, i) => i).filter(i => !inTeams.includes(i));
  rnRefresh([...inTeams, ...rest]);
  const me = myPid(g); $("rnMeRow").hidden = !cloud.user; $("rnMe").value = me ? String(idx(me)) : "";
  $("renameForm").hidden = false; $("toolMsg").textContent = "";
};
$("rnAdd").onclick = () => rnAddInput("", "", true);
$("rnCancel").onclick = () => { $("renameForm").hidden = true; };
$("renameForm").addEventListener("submit", e => {
  e.preventDefault();
  const g = current(); if (!g) return;
  const inputs = rnInputs();
  const rows = inputs.map((x, i) => ({ i, pid: x.dataset.pid, name: x.value.trim() }));
  if (rows.some(r => r.pid && !r.name)) { $("toolMsg").textContent = "Een bestaande speler heeft altijd een naam nodig."; return; }
  const named = rows.filter(r => r.name);
  if (new Set(named.map(r => r.name.toLowerCase())).size < named.length) { $("toolMsg").textContent = "Geef elke speler een andere naam."; return; }
  const duoIdx = readDuos($("rnDuos")).map(p => p.map(Number));
  const picks = duoIdx.flat();
  if (picks.some(i => !rows[i] || !rows[i].name)) { $("toolMsg").textContent = "Vul de namen in van alle spelers die in een duo staan."; return; }
  if (new Set(picks).size < picks.length) { $("toolMsg").textContent = "Elke speler kan maar in één duo staan."; return; }
  if (duoIdx.length < 2) { $("toolMsg").textContent = "Je hebt minstens 2 duo's nodig."; return; }
  const name = $("rnName").value.trim(), meSel = $("rnMe").value, uid = cloud.user && cloud.user.uid;
  const added = rows.filter(r => !r.pid && r.name).map(r => r.name);
  mutate(x => {
    if (name) x.name = name;
    let next = Math.max(0, ...x.players.map(p => parseInt(String(p.id).slice(1), 10) || 0)) + 1;
    const idToPid = {};
    rows.forEach(r => {
      if (r.pid) { const p = x.players.find(q => q.id === r.pid); if (p) { p.name = r.name; idToPid[r.i] = p.id; } }
      else if (r.name) {
        const ex = x.players.find(q => q.name.toLowerCase() === r.name.toLowerCase());
        if (ex) idToPid[r.i] = ex.id;
        else { const id = "p" + next++; x.players.push({ id, name: r.name }); x.live.scores[id] = 0; idToPid[r.i] = id; }
      }
    });
    x.teams = duoIdx.map(p => ({ members: p.map(i => idToPid[i]) })).filter(d => d.members.every(Boolean));
    if (uid) {
      x.players.forEach(p => { if (p.uid === uid) delete p.uid; });
      if (meSel !== "" && idToPid[+meSel]) { const p = x.players.find(q => q.id === idToPid[+meSel]); if (p && !p.uid) p.uid = uid; }
    }
  });
  $("renameForm").hidden = true;
  $("toolMsg").textContent = added.length ? `Opgeslagen. Toegevoegd: ${added.join(", ")}.` : "Opgeslagen.";
});

$("shareBtn").onclick = () => {
  const g = current(); if (!g || !g.cloud) return;
  const url = location.origin + location.pathname + "#spel-" + g.id;
  const box = $("shareLink"); box.value = url; box.hidden = false;
  const done = () => { $("toolMsg").textContent = "Link gekopieerd. Stuur hem naar je medespelers: ze openen hem en loggen in met Google."; };
  const fail = () => { box.focus(); box.select(); $("toolMsg").textContent = "Kopieer de link hierboven en stuur hem naar je medespelers."; };
  try { navigator.clipboard.writeText(url).then(done, fail); } catch (e) { fail(); }
};
$("goOnline").onclick = async () => {
  const g = current(); if (!g || g.cloud || !cloud.user) return;
  try { await putOnline(g); saveLocal(); watchCurrent(); render(); $("toolMsg").textContent = "Het spel staat nu online. Kopieer de deellink om anderen te laten meedoen."; }
  catch (e) { $("toolMsg").textContent = "Online zetten mislukt: " + e.message; }
};
(() => {
  const btn = $("deleteGame"); let armed = false, t = null;
  btn.onclick = async () => {
    const g = current(); if (!g) return;
    if (!armed) {
      armed = true; btn.textContent = `"${g.name}" verwijderen? Tik nogmaals`;
      $("toolMsg").textContent = `Je staat op het punt het spel "${g.name}" met ${plural(g.sessions.length, "sessie", "sessies")} te verwijderen. Dit kan niet ongedaan worden gemaakt.`;
      t = setTimeout(() => { armed = false; btn.textContent = "Spel verwijderen"; $("toolMsg").textContent = ""; }, 5000); return;
    }
    clearTimeout(t); armed = false; btn.textContent = "Spel verwijderen";
    if (g.cloud && (!cloud.user || g.owner !== cloud.user.uid)) { $("toolMsg").textContent = "Alleen degene die dit spel heeft gemaakt kan het verwijderen."; return; }
    try { if (g.cloud) await gref(g.id).delete(); }
    catch (e) { $("toolMsg").textContent = "Verwijderen mislukt: " + e.message; return; }
    if (cloud.unsubGame) { cloud.unsubGame(); cloud.unsubGame = null; }
    delete store.games[g.id];
    store.currentId = null; saveLocal(); menuOpen = false;
    $("toolMsg").textContent = "";
    go("spellen"); render();
    notice(`Het spel "${g.name}" is verwijderd.`);
  };
})();

// ---------- Knoppen van de stand ----------
$("undo").onclick = () => mutate(x => {
  if (x.live.locked) return;
  const n = x.live.history.pop();
  if (n && n.startsWith("team:")) { const i = +n.slice(5); if (x.live.teamScores[i] > 0) x.live.teamScores[i]--; }
  else if (n && x.live.scores[n] > 0) x.live.scores[n]--;
});
const conf = $("confirm");
$("reset").onclick = () => { conf.hidden = false; };
$("cancel").onclick = () => { conf.hidden = true; };
function newSession() {
  const g0 = current();
  const had = g0 && (g0.players.some(p => g0.live.scores[p.id] > 0) || g0.live.teamScores.some(v => v > 0));
  mutate(x => {
    const L = x.live;
    const any = x.players.some(p => L.scores[p.id] > 0) || L.teamScores.some(v => v > 0);
    if (any) x.sessions.unshift({ id: rid(10), date: new Date().toISOString(), duos: clone(L.duos), scores: { ...L.scores }, teamScores: [...L.teamScores], locked: L.locked });
    x.players.forEach(p => L.scores[p.id] = 0);
    L.teamScores = [0, 0]; L.history = []; L.locked = false;
  });
  conf.hidden = true;
  notice(had ? "Sessie opgeslagen. Je vindt hem bij Sessies en hij telt mee in de ranglijst." : "Er stond nog niets op de stand, dus er is niets opgeslagen.");
}
$("doReset").onclick = newSession;
$("startNew").onclick = () => { newSession(); window.scrollTo({ top: 0, behavior: "smooth" }); };
arm($("lockLive"), "Stand vastzetten", "Zeker? Tik nogmaals", () => mutate(x => { x.live.locked = true; }));

// ---------- Gegevens overzetten ----------
const trBox = $("transfer"), trOut = $("exportBox"), trIn = $("importBox"), trMsg = $("transferMsg");
function trFill() {
  const g = current();
  if (!g) { trOut.value = ""; return; }
  const out = clone(g); delete out.cloud; delete out.members; delete out.owner; delete out.ownerName;
  out.players.forEach(p => delete p.uid);
  trOut.value = JSON.stringify({ app: "padel-score", v: 3, spel: out });
}
trBox.addEventListener("toggle", () => { if (trBox.open) trFill(); });
$("copyExport").onclick = () => {
  trFill();
  if (!trOut.value) { trMsg.textContent = "Er is nog geen spel om over te zetten."; return; }
  const done = () => { trMsg.textContent = "Code gekopieerd. Plak hem in het scorebord op het andere apparaat."; };
  const fallback = () => { trOut.focus(); trOut.select(); trMsg.textContent = "Kopiëren lukte niet automatisch. De code is geselecteerd: kopieer hem zelf."; };
  try { navigator.clipboard.writeText(trOut.value).then(done, fallback); } catch (e) { fallback(); }
};
arm($("doImport"), "Importeren", "Zeker? Tik nogmaals", () => {
  let d; try { d = JSON.parse(trIn.value.trim()); } catch (e) { d = null; }
  let g = null;
  if (d && d.app === "padel-score" && d.spel) g = normalize(clone(d.spel));
  else if (d && d.app === "padel-games" && d.live) g = fromV1(d.live, d.sessions, d.adjust);
  if (!g || g.players.length < 4) { trMsg.textContent = "Deze code wordt niet herkend. Kopieer hem opnieuw via Code kopiëren op het andere apparaat."; return; }
  g.id = rid(); g.cloud = false; g.owner = null; g.members = []; g.updated = Date.now();
  g.players.forEach(p => delete p.uid);
  store.games[g.id] = g; saveLocal(); openGame(g.id);
  trIn.value = "";
  notice(`Geïmporteerd als nieuw spel "${g.name}" met ${plural(g.sessions.length, "sessie", "sessies")}.`);
});

// ---------- Start ----------
loadLocal();
const m = location.hash.match(/^#spel-([A-Za-z0-9]{10,40})$/);
if (m) {
  if (store.games[m[1]] && store.games[m[1]].cloud) store.currentId = m[1];
  else cloud.pendingJoin = m[1];
}
// altijd beginnen op het startscherm (of het spel uit de deellink)
try { history.replaceState(null, "", location.pathname + location.search + (m && store.currentId === m[1] ? "#stand" : "#start")); } catch (e) {}
render();
initCloud().then(() => {
  if (cloud.pendingJoin && !cloud.on) notice("Dit is een link naar een gedeeld spel, maar online spellen zijn op deze website nog niet ingesteld.");
  else if (cloud.pendingJoin && !cloud.user) notice("Log in met Google om dit gedeelde spel te openen.");
});

window.addEventListener("storage", e => { if (e.key === LKEY) { loadLocal(); render(); } });
})();
