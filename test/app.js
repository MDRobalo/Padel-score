// Padel Games Teller
// Meerdere spellen, elk met eigen spelers en teams. Zonder inloggen staat alles op dit apparaat
// (localStorage). Met Google-login (Firebase, zie firebase-config.js) kun je een spel online zetten
// en delen, zodat iedereen met de link live meescoort.

(() => {
"use strict";

// ---------- Hulpjes ----------
const $ = id => document.getElementById(id);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const rid = (n = 20) => { const a = "abcdefghijkmnopqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789"; let s = ""; const r = crypto.getRandomValues(new Uint8Array(n)); r.forEach(x => s += a[x % a.length]); return s; };
const clone = o => JSON.parse(JSON.stringify(o));
const LKEY = "padel-test-v1"; // testversie: eigen opslag, begint leeg
const OLD = { live: "padel-scores-v1", sessions: "padel-sessions-v1", adjust: "padel-adjust-v1" };

function arm(btn, label, armedLabel, action) {
  let armed = false, t = null;
  btn.textContent = label;
  btn.onclick = () => {
    if (!armed) { armed = true; btn.textContent = armedLabel; t = setTimeout(() => { armed = false; btn.textContent = label; }, 4000); return; }
    clearTimeout(t); armed = false; btn.textContent = label; action();
  };
}

// ---------- Spel-model ----------
// spel = { id, name, cloud, owner, members[], players:[{id,name}], teams:[{members:[pid,pid]}],
//          live:{scores:{pid:n}, teamScores:[a,b], history:[], locked}, sessions:[{id,date,scores,teamScores,locked}],
//          adjust:{players:{pid:n}, teams:[a,b]}, created, updated }
// duoIdx = [[i,j],[k,l]]: posities in names van de twee duo's van de eerste sessie
function makeGame(name, names, duoIdx, cloud) {
  const players = names.map((n, i) => ({ id: "p" + (i + 1), name: n.trim() }));
  const teams = duoIdx.map(pair => ({ members: pair.map(i => players[i].id) }));
  return {
    id: rid(), name: (name || "").trim() || "Padel", cloud: !!cloud, owner: null, members: [],
    players, teams,
    live: { scores: Object.fromEntries(players.map(p => [p.id, 0])), teamScores: [0, 0], history: [], locked: false, duos: clone(teams) },
    sessions: [], adjust: { players: {}, teams: [0, 0] }, created: Date.now(), updated: Date.now(),
  };
}
function normalize(g) {
  g.players = Array.isArray(g.players) ? g.players : [];
  g.teams = Array.isArray(g.teams) && g.teams.length === 2 ? g.teams : [{ members: [] }, { members: [] }];
  g.live = g.live || {};
  g.live.scores = g.live.scores || {};
  g.players.forEach(p => { g.live.scores[p.id] = Number(g.live.scores[p.id]) || 0; });
  g.live.teamScores = [0, 1].map(i => Number((g.live.teamScores || [])[i]) || 0);
  g.live.history = Array.isArray(g.live.history) ? g.live.history : [];
  g.live.locked = !!g.live.locked;
  g.sessions = (Array.isArray(g.sessions) ? g.sessions : []).filter(s => s && s.scores && Array.isArray(s.teamScores));
  const ids = new Set(g.players.map(p => p.id));
  const okDuos = d => Array.isArray(d) && d.length === 2 && d.every(x => x && Array.isArray(x.members) && x.members.length === 2 && x.members.every(id => ids.has(id)))
    && new Set(d.flatMap(x => x.members)).size === 4;
  if (!okDuos(g.teams)) g.teams = [{ members: g.players.slice(0, 2).map(p => p.id) }, { members: g.players.slice(2, 4).map(p => p.id) }];
  if (!okDuos(g.live.duos)) g.live.duos = clone(g.teams);
  g.sessions.forEach(s => { if (!s.id) s.id = rid(10); if (!okDuos(s.duos)) s.duos = clone(g.teams); });
  g.adjust = g.adjust || {}; g.adjust.players = g.adjust.players || {};
  g.adjust.teams = [0, 1].map(i => Number((g.adjust.teams || [])[i]) || 0);
  g.members = Array.isArray(g.members) ? g.members : [];
  return g;
}
const pname = (g, pid) => (g.players.find(p => p.id === pid) || {}).name || "?";
const duoName = (g, d) => d.members.map(pid => pname(g, pid)).join(" & ");
const tname = (g, i) => duoName(g, g.live.duos[i]);           // duo's van de lopende sessie
const sname = (g, s, i) => duoName(g, s.duos[i]);              // duo's van een opgeslagen sessie
const playing = g => g.live.duos.flatMap(d => d.members);
const duoKey = d => [...d.members].sort().join("+");

// Oude gegevens (versie met vaste namen) omzetten naar een spel
const OLD_NAMES = ["Elmer", "Johan", "John", "Michel"];
function fromV1(live, sessions, adjust) {
  const g = makeGame("Padel", OLD_NAMES, [[1, 0], [3, 2]], false);
  g.teams = [{ members: ["p2", "p1"] }, { members: ["p4", "p3"] }]; // Johan & Elmer, Michel & John
  const map = n => "p" + (OLD_NAMES.indexOf(n) + 1);
  const conv = sc => Object.fromEntries(OLD_NAMES.map(n => [map(n), Number((sc || {})[n]) || 0]));
  if (live) {
    g.live.scores = conv(live.scores);
    g.live.teamScores = (live.teamScores || [0, 0]).map(Number);
    g.live.history = (live.history || []).map(h => String(h).startsWith("team:") ? h : (OLD_NAMES.includes(h) ? map(h) : null)).filter(Boolean);
    g.live.locked = !!(live.liveLocked ?? live.locked);
  }
  g.sessions = (sessions || []).filter(s => s && s.scores).map(s => ({ id: rid(10), date: s.date, scores: conv(s.scores), teamScores: (s.teamScores || [0, 0]).map(Number), locked: !!s.locked }));
  const adj = adjust || {};
  OLD_NAMES.forEach(n => { if (adj["p" + n]) g.adjust.players[map(n)] = Number(adj["p" + n]) || 0; });
  g.adjust.teams = [Number(adj.t0) || 0, Number(adj.t1) || 0];
  return normalize(g);
}

// ---------- Opslag op dit apparaat ----------
let store = { currentId: null, games: {} };
function loadLocal() {
  try { const s = JSON.parse(localStorage.getItem(LKEY) || "null"); if (s && s.games) store = s; } catch (e) {}
  Object.values(store.games).forEach(normalize);
}
// Hoofdcompetitie: vaste id, standaardgegevens uit seed.js
const MAIN_ID = "PadelGamesMain01";
function seedMain() {
  const S = window.PADEL_SEED;
  if (!S || store.games[MAIN_ID] || store.mainSeeded) return;
  // Al eerder geïmporteerd? Dan dat spel als hoofdcompetitie gebruiken.
  const seedIds = new Set(S.sessions.map(x => x.id));
  const dup = Object.values(store.games).find(x => !x.cloud && x.sessions.some(y => seedIds.has(y.id)));
  let g;
  if (dup) { g = dup; delete store.games[dup.id]; if (store.currentId === dup.id) store.currentId = MAIN_ID; }
  else g = normalize(clone(S));
  g.id = MAIN_ID; g.cloud = false; g.members = []; g.owner = null; g.name = g.name === "Padel" ? S.name : g.name;
  g.updated = Date.now();
  store.games[MAIN_ID] = g;
  if (!store.currentId) store.currentId = MAIN_ID;
  store.mainSeeded = true; saveLocal();
}
// Bij inloggen: hoofdcompetitie online zetten, of meedoen als hij al online staat
async function ensureMainOnline() {
  try {
    const ref = gref(MAIN_ID);
    let snap = await ref.get();
    if (!snap.exists) {
      const loc = store.games[MAIN_ID] || normalize({ ...clone(window.PADEL_SEED), id: MAIN_ID });
      await putOnline(loc);
      snap = await ref.get();
    } else if (!(snap.data().members || []).includes(cloud.user.uid)) {
      await ref.update({ members: firebase.firestore.FieldValue.arrayUnion(cloud.user.uid) });
      snap = await ref.get();
    }
    store.games[MAIN_ID] = normalize({ ...snap.data(), id: MAIN_ID, cloud: true });
    if (!store.currentId || !store.games[store.currentId]) store.currentId = MAIN_ID;
    saveLocal(); watchCurrent(); render();
  } catch (e) { notice("De hoofdcompetitie kon niet online gezet worden: " + e.message); }
}
function saveLocal() { try { localStorage.setItem(LKEY, JSON.stringify(store)); } catch (e) {} }
const current = () => store.games[store.currentId] || null;

// ---------- Firebase (optioneel) ----------
const cloud = { on: false, auth: null, db: null, user: null, unsubGame: null, unsubList: null, pendingJoin: null };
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
    // online spellen waar ik aan meedoe in de lijst houden
    cloud.unsubList = cloud.db.collection("games").where("members", "array-contains", cloud.user.uid)
      .onSnapshot(qs => {
        qs.docs.forEach(d => { if (d.id !== store.currentId) store.games[d.id] = normalize({ ...d.data(), id: d.id, cloud: true }); });
        saveLocal(); renderGames();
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

// ---------- Weergave ----------
function needLogin(msg) {
  notice(msg + (isStart() ? " Gebruik de knop Inloggen met Google hieronder." : " De knop Inloggen met Google staat in het menu."));
  if (!isStart()) setMenu(true); else window.scrollTo({ top: 0, behavior: "smooth" });
  window.scrollTo({ top: 0, behavior: "smooth" });
}
function notice(msg) { const n = $("notice"); n.textContent = msg; n.hidden = !msg; }

const GOOGLE_G = `<svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true"><path fill="#4285F4" d="M45.1 24.5c0-1.6-.1-3.1-.4-4.5H24v8.5h11.8c-.5 2.8-2.1 5.1-4.4 6.7v5.6h7.2c4.2-3.9 6.5-9.6 6.5-16.3z"/><path fill="#34A853" d="M24 46c6 0 11-2 14.6-5.3l-7.2-5.6c-2 1.3-4.5 2.1-7.4 2.1-5.7 0-10.6-3.9-12.3-9.1H4.3v5.8C7.9 41.1 15.4 46 24 46z"/><path fill="#FBBC05" d="M11.7 28.1c-.4-1.3-.7-2.7-.7-4.1s.3-2.8.7-4.1v-5.8H4.3C2.8 17.1 2 20.4 2 24s.8 6.9 2.3 9.9l7.4-5.8z"/><path fill="#EA4335" d="M24 10.8c3.2 0 6.1 1.1 8.4 3.3l6.3-6.3C35 4.2 30 2 24 2 15.4 2 7.9 6.9 4.3 14.1l7.4 5.8c1.7-5.2 6.6-9.1 12.3-9.1z"/></svg>`;
function renderAccount() {
  const a = $("account");
  if (cloud.loading) {
    a.innerHTML = `<span>Log in om spellen online te delen en samen live te scoren.</span><button type="button" class="google big" disabled>${GOOGLE_G}Inloggen met Google</button>`;
    return;
  }
  if (!cloud.on) { a.innerHTML = ""; return; }
  if (cloud.user) {
    a.innerHTML = `<span class="who"><span>Ingelogd met Google als <b></b></span></span><button type="button" id="logoutBtn">Uitloggen</button>`;
    a.querySelector("b").textContent = cloud.user.displayName || cloud.user.email || "Google-account";
    $("logoutBtn").onclick = logout;
  } else {
    a.innerHTML = `<span>Log in om spellen online te delen en samen live te scoren.</span><button type="button" class="google big" id="loginBtn">${GOOGLE_G}Inloggen met Google</button>`;
    $("loginBtn").onclick = login;
  }
}

let menuOpen = false;
function setMenu(open) { menuOpen = !!open; route(); if (menuOpen) { renderGames(); window.scrollTo({ top: 0, behavior: "smooth" }); } }
function syncMenu() { $("openGames").setAttribute("aria-expanded", String(menuOpen && !isStart())); }
function renderGames() {
  syncMenu();
  const g = current();
  const list = Object.values(store.games).sort((a, b) => (b.updated || 0) - (a.updated || 0));
  const el = $("gameList");
  el.innerHTML = list.length ? list.map(x => `<button type="button" class="gitem${g && x.id === g.id ? " cur" : ""}" data-id="${esc(x.id)}">
      <span class="gn">${esc(x.name)}</span><span class="gcount"><b>${x.sessions.length}</b> ${x.sessions.length === 1 ? "sessie" : "sessies"}</span>
      <span class="gp">${x.players.length} spelers: ${esc(x.players.map(p => p.name).join(", "))}</span><span class="badge${x.cloud ? " on" : ""}">${x.cloud ? "Online" : "Dit apparaat"}</span></button>`).join("")
    : `<p class="hint">${cloud.user ? "Je hebt nog geen spellen. Start een nieuw spel, of open een deellink die je hebt gekregen." : "Nog geen spellen op dit apparaat. Start een nieuw spel, of log in om je opgeslagen spellen op te halen."}</p>`;
  el.querySelectorAll(".gitem").forEach(b => b.onclick = () => { openGame(b.dataset.id); });

  const canCloud = cloud.on && !!cloud.user;
  $("ngCloud").disabled = !canCloud; if (!canCloud) $("ngCloud").checked = false;
  $("ngCloudRow").classList.toggle("off", !canCloud);
  $("ngCloudRow").hidden = !cloud.on;

  $("thisGame").hidden = !g || isStart();
  if (!g) return;
  $("shareBtn").hidden = !g.cloud;
  $("goOnline").hidden = g.cloud || !cloud.on;
  $("goOnline").disabled = !canCloud;
  // alleen wie het spel heeft gemaakt kan het verwijderen
  const own = !g.cloud || (!!cloud.user && g.owner === cloud.user.uid);
  $("deleteGame").hidden = !own;
  const maker = g.ownerName ? g.ownerName : "degene die het heeft gemaakt";
  $("shareInfo").textContent = g.cloud
    ? "Dit spel staat online. Iedereen die de deellink opent en inlogt met Google kan meescoren. " + (own ? "Jij hebt dit spel gemaakt, dus alleen jij kunt het verwijderen." : "Alleen " + maker + " kan dit spel verwijderen.")
    : (cloud.on ? (canCloud ? "Dit spel staat alleen op dit apparaat. Zet het online om het te delen." : "Dit spel staat alleen op dit apparaat. Log in met Google om het online te zetten.") : "Dit spel staat alleen op dit apparaat.");
}

// ---------- Pagina's ----------
const VIEWS = { stand: "board", sessies: "viewMatches", ranglijst: "viewRank" };
function isStart() { const h = location.hash.slice(1); return !current() || !h || h === "start"; }
const VIEW_ALIAS = { wedstrijden: "sessies" };
function currentView() { let h = location.hash.slice(1); h = VIEW_ALIAS[h] || h; return VIEWS[h] ? h : "stand"; }
function route() {
  const v = currentView(), g = current(), start = isStart();
  Object.entries(VIEWS).forEach(([k, id]) => { $(id).hidden = start || k !== v; });
  document.querySelectorAll(".tabs a").forEach(a => { if (a.dataset.view === v) a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current"); });
  $("tabs").hidden = start;
  $("transfer").hidden = start || v !== "stand";
  const p = $("gamesPanel");
  p.classList.toggle("start", start);
  p.hidden = !(start || menuOpen);
  $("closeGames").hidden = start;
  $("startIntro").hidden = !start;
  $("gamesTitle").textContent = start ? "Spellen" : "Mijn spellen";
  $("thisGame").hidden = start || !g;
  syncMenu();
}
window.addEventListener("hashchange", () => { menuOpen = false; route(); window.scrollTo({ top: 0 }); });

function render() {
  const g = current();
  route();
  document.title = g ? g.name + " · Padel Games Teller" : "Padel Games Teller";
  renderGames();
  if (!g) return;
  const L = g.live, sc = L.scores, P = g.players.filter(p => playing(g).includes(p.id));
  const bench = g.players.filter(p => !playing(g).includes(p.id));
  $("benched").hidden = !bench.length;
  $("benched").textContent = bench.length ? "Speelt deze sessie niet mee: " + bench.map(p => p.name).join(", ") + ". Wissel via Duo's kiezen." : "";
  const fresh = !L.locked && L.teamScores.every(v => v === 0) && g.players.every(p => !(sc[p.id] > 0));
  $("pickDuos").hidden = !fresh;
  if (!fresh) $("duoForm").hidden = true;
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
      <div class="info"><div class="name">${esc(p.name)}</div><div class="tag">${lead ? (leaders.length > 1 ? "Gedeeld aan kop" : "Aan kop") : "games gewonnen"}</div></div>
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

// Uitslag van één sessie (= afgesloten sessie): het team met de meeste teamgames wint
function matchResult(s) {
  const a = Number(s.teamScores[0]) || 0, b = Number(s.teamScores[1]) || 0;
  return a > b ? 0 : b > a ? 1 : -1; // -1 = gelijkspel
}
const teamOf = (g, pid) => g.teams.findIndex(t => t.members.includes(pid));

function renderRank(g) {
  const w = $("wins"); w.innerHTML = "";
  const L = g.live;
  const live = g.players.some(p => L.scores[p.id] > 0) || L.teamScores.some(x => x > 0);
  const done = g.sessions;
  // alleen de eindscores van opgeslagen sessies (plus correcties); de lopende sessie telt pas mee na opslaan
  const gc = {}, pp = {}; g.players.forEach(p => { gc[p.id] = 0; pp[p.id] = 0; });
  const duos = {};
  let duoGames = 0;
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

  $("rankKpis").innerHTML = [
    [done.length, done.length === 1 ? "sessie" : "sessies"],
    [duoGames, "duo-games"],
    [totalGames, "individuele games"],
  ].map(([n, l]) => `<div class="kpi"><b>${n}</b><span>${l}</span></div>`).join("");

  // wdl: winst / gelijk / verlies per sessie tonen (alleen bij duo's)
  const board = (title, sub, label, rows, wdl, empty) => {
    rows.sort(wdl ? (a, b) => b.w - a.w || b.d - a.d || a.l - b.l || b.g - a.g : (a, b) => b.g - a.g);
    const key = r => wdl ? [r.w, r.d, r.l, r.g].join("|") : String(r.g);
    const best = rows[0]; let pos = 0, prev = null;
    const body = rows.length ? rows.map((r, k) => {
      if (!prev || key(r) !== key(prev)) pos = k + 1; prev = r;
      const top = (wdl ? best.w > 0 : best.g > 0) && key(r) === key(best);
      const tail = wdl
        ? `<td><span class="n w">${r.w}</span></td><td><span class="n">${r.d}</span></td><td><span class="n">${r.l}</span></td><td><span class="n">${r.g}</span></td>`
        : `<td><span class="n w">${r.g}</span></td>`;
      return `<tr class="${top ? "top" : ""}"><td><span class="pos">${pos}.</span><span class="who">${esc(r.name)}</span></td><td><span class="n">${r.p}</span></td>${tail}</tr>`;
    }).join("") : `<tr><td colspan="${wdl ? 6 : 3}" class="emptyrow">${empty}</td></tr>`;
    const el = document.createElement("div"); el.className = "board wide"; el.dataset.mode = wdl ? "duo" : "spelers";
    const htail = wdl
      ? `<th><abbr title="Gewonnen sessies">W</abbr></th><th><abbr title="Gelijke sessies">G</abbr></th><th><abbr title="Verloren sessies">V</abbr></th><th>Games</th>`
      : `<th>Wins</th>`;
    el.innerHTML = `<table><caption>${title}<small>${sub}</small></caption><thead><tr><th>${label}</th><th>Sessies</th>${htail}</tr></thead><tbody>${body}</tbody></table>`;
    w.appendChild(el);
  };
  board("Duo's", "W, G en V = gewonnen, gelijke en verloren sessies. Games = gewonnen games.", "Duo", Object.values(duos), true, "Nog geen opgeslagen sessies.");
  board("Individuele spelers", "Sessies = sessies die je meespeelde. Wins = games die je zelf won.", "Speler", g.players.map(p => ({ name: p.name, p: pp[p.id], g: gc[p.id] })), false, "");
  applyRankMode();
  $("winsHint").textContent = "De ranglijst telt de eindscores van opgeslagen sessies bij elkaar op. Elk duo dat samen speelde krijgt een eigen regel. Een duo wint een sessie met meer games dan het andere duo, bij evenveel is het gelijk. " + (live ? "De sessie die nu loopt telt mee zodra je hem opslaat." : "");
}

// Ranglijst: keuze tussen duo's en spelers
const RKEY = "padel-rank-mode";
function rankMode() { const r = document.querySelector('input[name="rankMode"]:checked'); return r ? r.value : "duo"; }
function applyRankMode() { const m = rankMode(); document.querySelectorAll("#wins .board").forEach(b => { b.hidden = b.dataset.mode !== m; }); }
try { const saved = localStorage.getItem(RKEY); const r = saved && document.querySelector(`input[name="rankMode"][value="${saved}"]`); if (r) r.checked = true; } catch (e) {}
document.querySelectorAll('input[name="rankMode"]').forEach(r => r.addEventListener("change", () => { applyRankMode(); try { localStorage.setItem(RKEY, rankMode()); } catch (e) {} }));

function winnersOf(g, s) {
  const inS = g.players.filter(p => s.duos.some(d => d.members.includes(p.id)));
  const ps = inS.map(p => Number(s.scores[p.id]) || 0), ts = [0, 1].map(i => Number(s.teamScores[i]) || 0);
  const pTop = Math.max(...ps), tTop = Math.max(...ts);
  return {
    players: pTop > 0 ? inS.filter((p, i) => ps[i] === pTop).map(p => p.name) : [],
    teams: tTop > 0 ? [0, 1].filter(i => ts[i] === tTop) : [],
    tTie: tTop > 0 && ts[0] === ts[1],
  };
}

function renderArchive(g) {
  const a = $("archive"); a.innerHTML = "";
  const n = g.sessions.length;
  $("matchesSum").textContent = n ? `${n} ${n === 1 ? "sessie" : "sessies"}, nieuwste bovenaan. Een sessie komt hier zodra je hem opslaat.` : "Nog geen sessies. Een sessie komt hier zodra je hem op de Stand-pagina opslaat met Sessie opslaan.";
  g.sessions.forEach(s => {
    const d = new Date(s.date);
    const day = d.toLocaleDateString("nl-NL", { weekday: "long", day: "numeric", month: "long", year: "numeric" });
    const time = d.toLocaleTimeString("nl-NL", { hour: "2-digit", minute: "2-digit" });
    const r = winnersOf(g, s);
    const winP = r.players.join(" & ") || "-";
    const sp = g.players.filter(p => s.duos.some(d => d.members.includes(p.id)));
    const el = document.createElement("div"); el.className = "past";
    el.innerHTML = `<div class="head"><div class="date">${esc(day)}<span>${esc(time)}</span></div>${s.locked
        ? `<span class="lock">🔒 Vastgezet</span>`
        : `<span class="acts"><button class="del edit" type="button">Bewerken</button><button class="del remove" type="button">Verwijderen</button></span>`}</div>
      <div class="winner"><span class="res">${matchResult(s) === -1 ? "Gelijkspel" : esc(sname(g, s, matchResult(s))) + " wint"}</span> · Meeste games: ${esc(winP)}</div>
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

// ---------- Spellen beheren ----------
function openGame(id) {
  if (!store.games[id]) return;
  store.currentId = id; saveLocal(); menuOpen = false;
  watchCurrent();
  if (location.hash !== "#stand") location.hash = "#stand"; // hashchange tekent opnieuw
  render();
}

// Duo-keuze: vier keuzelijsten (duo 1: a,b; duo 2: a,b) met dezelfde opties
function fillDuoSelects(ids, opts, values) {
  ids.forEach((id, k) => {
    const sel = $(id), want = values[k] != null ? String(values[k]) : sel.value;
    sel.innerHTML = opts.map(o => `<option value="${esc(o.value)}">${esc(o.label)}</option>`).join("");
    if (opts.some(o => String(o.value) === want)) sel.value = want; else if (opts[k]) sel.value = String(opts[k].value);
  });
}
const NG_SEL = ["ngD1a", "ngD1b", "ngD2a", "ngD2b"];
const ngInputs = () => [...$("ngPlayers").querySelectorAll("input")];
function ngAddInput(focus) {
  const n = ngInputs().length; if (n >= 12) { $("ngMsg").textContent = "Je kunt maximaal 12 spelers toevoegen."; return; }
  const l = document.createElement("label");
  l.innerHTML = `Speler ${n + 1}<input id="ngP${n + 1}" type="text" maxlength="24" autocomplete="off">`;
  $("ngPlayers").appendChild(l);
  const inp = l.querySelector("input");
  ["input", "change", "keyup"].forEach(ev => inp.addEventListener(ev, () => ngTeamsText()));
  ngTeamsText(); if (focus) inp.focus();
}
function ngTeamsText(reset) {
  const inputs = ngInputs();
  const opts = inputs.map((x, i) => ({ value: i, label: x.value.trim() || "Speler " + (i + 1) }));
  fillDuoSelects(NG_SEL, opts, reset === true ? [0, 1, 2, 3] : []);
  const v = NG_SEL.map(id => +$(id).value), lab = i => opts[i] ? opts[i].label : "?";
  $("ngTeams").textContent = `Eerste sessie: ${lab(v[0])} & ${lab(v[1])} tegen ${lab(v[2])} & ${lab(v[3])}.` + (inputs.length > 4 ? " De andere spelers kies je later bij Duo's kiezen." : "");
}
function showNewGame() {
  if (!isStart()) setMenu(true);
  const fresh = !ngInputs().length;
  if (fresh) for (let i = 0; i < 4; i++) ngAddInput(false);
  $("newGame").hidden = false; $("ngMsg").textContent = ""; ngTeamsText(fresh);
}
NG_SEL.forEach(id => $(id).addEventListener("change", () => ngTeamsText()));
$("ngAddPlayer").onclick = () => ngAddInput(true);
$("newGameBtn").onclick = () => { showNewGame(); $("ngName").focus(); };
$("ngCancel").onclick = () => { $("newGame").hidden = true; };
$("newGame").addEventListener("submit", async e => {
  e.preventDefault();
  const raw = ngInputs().map(x => x.value.trim());
  const picks = NG_SEL.map(id => +$(id).value);
  if (picks.some(i => !raw[i])) { $("ngMsg").textContent = "Vul de namen in van de vier spelers die je in de duo's hebt gekozen."; return; }
  if (new Set(picks).size < 4) { $("ngMsg").textContent = "Kies vier verschillende spelers voor de twee duo's."; return; }
  const keep = raw.map((n, i) => ({ n, i })).filter(x => x.n);
  if (new Set(keep.map(x => x.n.toLowerCase())).size < keep.length) { $("ngMsg").textContent = "Geef elke speler een andere naam."; return; }
  const pos = i => keep.findIndex(x => x.i === i);
  const g = makeGame($("ngName").value, keep.map(x => x.n), [[pos(picks[0]), pos(picks[1])], [pos(picks[2]), pos(picks[3])]], false);
  store.games[g.id] = g;
  if ($("ngCloud").checked && cloud.user) {
    try { await putOnline(g); } catch (err) { $("ngMsg").textContent = "Online zetten mislukt, het spel staat nu op dit apparaat: " + err.message; }
  }
  saveLocal(); $("newGame").reset(); $("ngPlayers").innerHTML = ""; $("newGame").hidden = true;
  openGame(g.id);
});

// Duo's kiezen voor de lopende sessie
const PD_SEL = ["pdD1a", "pdD1b", "pdD2a", "pdD2b"];
$("pickDuos").onclick = () => {
  const g = current(); if (!g) return;
  const f = $("duoForm");
  if (!f.hidden) { f.hidden = true; return; }
  fillDuoSelects(PD_SEL, g.players.map(p => ({ value: p.id, label: p.name })), g.live.duos.flatMap(d => d.members));
  $("pdMsg").textContent = ""; f.hidden = false;
};
$("pdCancel").onclick = () => { $("duoForm").hidden = true; };
$("duoForm").addEventListener("submit", e => {
  e.preventDefault();
  const v = PD_SEL.map(id => $(id).value);
  if (new Set(v).size < 4) { $("pdMsg").textContent = "Kies vier verschillende spelers."; return; }
  const duos = [{ members: [v[0], v[1]] }, { members: [v[2], v[3]] }];
  mutate(x => {
    if (x.live.locked || x.live.teamScores.some(n => n > 0) || x.players.some(p => x.live.scores[p.id] > 0)) return;
    x.live.duos = clone(duos); x.teams = clone(duos);
  });
  $("duoForm").hidden = true;
});

$("openGames").onclick = () => { if (isStart()) { window.scrollTo({ top: 0, behavior: "smooth" }); return; } setMenu(!menuOpen); };
$("closeGames").onclick = () => setMenu(false);

$("renameBtn").onclick = () => {
  const g = current(); if (!g) return;
  $("rnName").value = g.name;
  $("rnPlayers").innerHTML = g.players.map((p, i) => `<label>Speler ${i + 1}<input type="text" maxlength="24" data-pid="${esc(p.id)}" value="${esc(p.name)}"></label>`).join("");
  $("rnNew").value = "";
  $("renameForm").hidden = false; $("toolMsg").textContent = "";
};
$("rnCancel").onclick = () => { $("renameForm").hidden = true; };
$("renameForm").addEventListener("submit", e => {
  e.preventDefault();
  const name = $("rnName").value.trim();
  const names = {}; let empty = false;
  $("rnPlayers").querySelectorAll("input").forEach(i => { const v = i.value.trim(); if (!v) empty = true; names[i.dataset.pid] = v; });
  if (empty) { $("toolMsg").textContent = "Geef elke speler een naam."; return; }
  const extra = $("rnNew").value.trim();
  const all = [...Object.values(names), extra].filter(Boolean).map(n => n.toLowerCase());
  if (new Set(all).size < all.length) { $("toolMsg").textContent = "Geef elke speler een andere naam."; return; }
  mutate(x => {
    if (name) x.name = name;
    x.players.forEach(p => { if (names[p.id]) p.name = names[p.id]; });
    if (extra && !x.players.some(p => p.name.toLowerCase() === extra.toLowerCase())) {
      const n = Math.max(0, ...x.players.map(p => parseInt(String(p.id).slice(1), 10) || 0)) + 1;
      x.players.push({ id: "p" + n, name: extra }); x.live.scores["p" + n] = 0;
    }
  });
  $("renameForm").hidden = true; $("toolMsg").textContent = extra ? `Opgeslagen. ${extra} is toegevoegd.` : "Namen opgeslagen.";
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
  try { await putOnline(g); saveLocal(); openGame(g.id); $("toolMsg").textContent = "Het spel staat nu online. Kopieer de deellink om anderen te laten meedoen."; }
  catch (e) { $("toolMsg").textContent = "Online zetten mislukt: " + e.message; }
};
(() => {
  const btn = $("deleteGame"); let armed = false, t = null;
  btn.onclick = async () => {
    const g = current(); if (!g) return;
    if (!armed) {
      armed = true; btn.textContent = `"${g.name}" verwijderen? Tik nogmaals`;
      $("toolMsg").textContent = `Je staat op het punt het spel "${g.name}" met ${g.sessions.length} ${g.sessions.length === 1 ? "sessie" : "sessies"} te verwijderen. Dit kan niet ongedaan worden gemaakt.`;
      t = setTimeout(() => { armed = false; btn.textContent = "Spel verwijderen"; $("toolMsg").textContent = ""; }, 5000); return;
    }
    clearTimeout(t); armed = false; btn.textContent = "Spel verwijderen";
    if (g.cloud && (!cloud.user || g.owner !== cloud.user.uid)) { $("toolMsg").textContent = "Alleen degene die dit spel heeft gemaakt kan het verwijderen."; return; }
    try {
      if (g.cloud) await gref(g.id).delete();
    } catch (e) { $("toolMsg").textContent = "Verwijderen mislukt: " + e.message; return; }
    if (cloud.unsubGame) { cloud.unsubGame(); cloud.unsubGame = null; }
    delete store.games[g.id];
    const next = Object.values(store.games).sort((a, b) => (b.updated || 0) - (a.updated || 0))[0];
    store.currentId = next ? next.id : null; saveLocal();
    location.hash = "#start"; render();
    $("toolMsg").textContent = "";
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
  const out = clone(g); delete out.cloud; delete out.members; delete out.owner;
  trOut.value = JSON.stringify({ app: "padel-score", v: 2, spel: out });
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
  store.games[g.id] = g; saveLocal(); openGame(g.id);
  trIn.value = "";
  trMsg.textContent = `Geïmporteerd als nieuw spel "${g.name}" met ${g.sessions.length} ${g.sessions.length === 1 ? "sessie" : "sessies"}.` + (cloud.user ? " Zet het online via het menu om het te delen." : "");
});

// ---------- Start ----------
loadLocal();
const m = location.hash.match(/^#spel-([A-Za-z0-9]{10,40})$/);
if (m) {
  if (store.games[m[1]] && store.games[m[1]].cloud) store.currentId = m[1];
  else cloud.pendingJoin = m[1];
}
// altijd beginnen op het startscherm
try { history.replaceState(null, "", location.pathname + location.search + "#start"); } catch (e) {}
render();
initCloud().then(() => {
  if (cloud.pendingJoin && !cloud.on) notice("Dit is een link naar een gedeeld spel, maar online spellen zijn op deze website nog niet ingesteld.");
  else if (cloud.pendingJoin && !cloud.user) needLogin("Log in met Google om dit gedeelde spel te openen.");
});

window.addEventListener("storage", e => { if (e.key === LKEY) { loadLocal(); render(); } });
})();
