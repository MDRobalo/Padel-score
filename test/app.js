// Padel Games Teller (testversie)
// Pagina's: Start/profiel (#start), Mijn spellen (#spellen) en per spel Stand, Sessies en Ranglijst.
// Een spel heeft een groep spelers en vaste duo's (bij 6 spelers 3 duo's). Per sessie kies je op de
// Stand welke twee duo's tegen elkaar spelen. Opslaan gebeurt alleen online, na inloggen met Google
// (Firebase). Zonder inloggen kun je een tijdelijk spel spelen dat niet bewaard wordt.
// Alle teksten staan in i18n.js (Nederlands en Engels).

(() => {
"use strict";

// ---------- Taal ----------
const DICT = window.PADEL_I18N || { nl: {} };
let lang = "nl";
try { const l = localStorage.getItem("padel-lang"); if (l && DICT[l]) lang = l; else if (!/^nl/i.test(navigator.language || "nl")) lang = "en"; } catch (e) {}
const t = (key, vars) => {
  let s = (DICT[lang] && DICT[lang][key]) ?? DICT.nl[key] ?? key;
  if (vars) Object.entries(vars).forEach(([k, v]) => { s = s.split("{" + k + "}").join(String(v)); });
  return s;
};
const nn = (n, one, many) => t(n === 1 ? one : many, { n });
const locale = () => (lang === "en" ? "en-GB" : "nl-NL");
function applyStatic() {
  document.documentElement.lang = lang;
  document.querySelectorAll("[data-i18n]").forEach(el => { el.textContent = t(el.dataset.i18n); });
  document.querySelectorAll("[data-i18n-ph]").forEach(el => { el.placeholder = t(el.dataset.i18nPh); });
  document.querySelectorAll("[data-i18n-aria]").forEach(el => { el.setAttribute("aria-label", t(el.dataset.i18nAria)); });
  armLabels();
}

// ---------- Hulpjes ----------
const $ = id => document.getElementById(id);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
// Leesbare spel-id voor de deellink: naam van het spel + 4 tekens, bijv. "vrijdag-padel-k3f9"
const slug = s => (String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
  .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 24).replace(/-+$/, "")) || "spel";
const gameId = name => { const a = "abcdefghjkmnpqrstuvwxyz23456789"; let s = ""; crypto.getRandomValues(new Uint8Array(4)).forEach(x => s += a[x % a.length]); return slug(name) + "-" + s; };
const niceId = id => /^[a-z0-9-]{1,30}-[a-z0-9]{4}$/.test(id);
const isOwn = g => !!g && (!g.cloud || (!!cloud.user && g.owner === cloud.user.uid));
// iedereen die het spel heeft (eigenaar of medespeler) mag scoren en een sessie starten
const canEditGame = g => !!g;
const rid = (n = 20) => { const a = "abcdefghijkmnopqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789"; let s = ""; crypto.getRandomValues(new Uint8Array(n)).forEach(x => s += a[x % a.length]); return s; };
const clone = o => JSON.parse(JSON.stringify(o));
const LKEY = "padel-test-v1";
// De testversie bewaart alles in een eigen deel van de database (testenv/v1/...), los van de gewone app.
// Alleen de zoeklijst met spelers (directory) wordt gelezen uit de gewone app, nooit beschreven.
const IS_TEST = LKEY === "padel-test-v1";
const col = name => IS_TEST ? cloud.db.collection("testenv").doc("v1").collection(name) : cloud.db.collection(name);
const MAX_PLAYERS = 12;
const TRASH = `<svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>`;

// Knop die twee tikken vraagt
const armed = new Map();
function arm(btn, labelKey, armedKey, action) {
  const st = { on: false, t: null, labelKey }; armed.set(btn, st);
  btn.textContent = t(labelKey);
  btn.onclick = () => {
    if (!st.on) { st.on = true; btn.textContent = t(armedKey); st.t = setTimeout(() => { st.on = false; btn.textContent = t(labelKey); }, 4000); return; }
    clearTimeout(st.t); st.on = false; btn.textContent = t(labelKey); action();
  };
}
function armLabels() { armed.forEach((st, btn) => { if (!st.on) btn.textContent = t(st.labelKey); }); }

// ---------- Spel-model ----------
// spel = { id, name, cloud, owner, ownerName, members[],
//          players:[{id,name,uid?}], teams:[{members:[pid,pid]}...]  (alle vaste duo's),
//          live:{duos:[{members},{members}], scores:{pid:n}, teamScores:[a,b], history:[], locked},
//          sessions:[{id,date,duos,scores,teamScores,locked}], adjust:{players:{pid:n}}, created, updated }
function makeGame(name, names, duoIdx, meIdx) {
  const players = names.map((n, i) => ({ id: "p" + (i + 1), name: n.trim() }));
  if (meIdx != null && players[meIdx] && cloud.user) players[meIdx].uid = cloud.user.uid;
  const teams = duoIdx.map(pair => ({ members: pair.map(i => players[i].id) }));
  return normalize({
    id: gameId((name || "").trim() || t("default.game")), name: (name || "").trim() || t("default.game"), cloud: false, owner: null, members: [],
    players, teams,
    live: { duos: clone(teams.slice(0, 2)), scores: Object.fromEntries(players.map(p => [p.id, 0])), teamScores: [0, 0], history: [], locked: false },
    sessions: [], adjust: { players: {} }, created: Date.now(), updated: Date.now(),
  }); // normalize zet o.a. de extra wedstrijden klaar (ook zonder inloggen)
}
const pairOk = (d, ids) => d && Array.isArray(d.members) && (d.members.length === 1 || (d.members.length === 2 && d.members[0] !== d.members[1])) && d.members.every(id => ids.has(id));
// minder dan 4 spelers: enkelspel, iedere speler speelt voor zichzelf
const SINGLES_BELOW = 4;
function normalize(g) {
  g.players = Array.isArray(g.players) ? g.players : [];
  const ids = new Set(g.players.map(p => p.id));
  const distinct = list => { const all = list.flatMap(x => x.members); return new Set(all).size === all.length && new Set(list.map(x => x.members.length)).size === 1; };
  const twoOk = d => Array.isArray(d) && d.length === 2 && d.every(x => pairOk(x, ids)) && distinct(d);
  if (!(Array.isArray(g.teams) && g.teams.length >= 2 && g.teams.every(x => pairOk(x, ids)) && distinct(g.teams))) {
    const ps = g.players.map(p => p.id), tm = [];
    if (ps.length < SINGLES_BELOW) ps.forEach(id => tm.push({ members: [id] }));
    else for (let i = 0; i + 1 < ps.length; i += 2) tm.push({ members: [ps[i], ps[i + 1]] });
    g.teams = tm.length >= 2 ? tm : [{ members: [] }, { members: [] }];
  }
  g.live = g.live || {};
  if (!twoOk(g.live.duos)) g.live.duos = clone(g.teams.slice(0, 2));
  g.live.scores = g.live.scores || {};
  g.players.forEach(p => { g.live.scores[p.id] = Number(g.live.scores[p.id]) || 0; });
  g.live.teamScores = [0, 1].map(i => Number((g.live.teamScores || [])[i]) || 0);
  g.live.history = Array.isArray(g.live.history) ? g.live.history : [];
  g.live.locked = false; // vastzetten van de stand bestaat niet meer
  // Bij 4 of meer duo's spelen er meerdere wedstrijden tegelijk: live.extra = [{ duos:[a,b], teamScores:[x,y] }]
  {
    const usedP = new Set(g.live.duos.flatMap(d => d.members)), known = new Set(g.teams.map(duoKey)), ex = [];
    (Array.isArray(g.live.extra) ? g.live.extra : []).forEach(m => {
      if (!m || !twoOk(m.duos)) return;
      const ps = m.duos.flatMap(d => d.members);
      if (ps.some(p => usedP.has(p)) || (!g.mix && !m.duos.every(d => known.has(duoKey(d))))) return;
      ps.forEach(p => usedP.add(p));
      ex.push({ duos: clone(m.duos), teamScores: [0, 1].map(i => Number((m.teamScores || [])[i]) || 0) });
    });
    const free = g.mix ? [] : g.teams.filter(d => d.members.every(p => !usedP.has(p)));
    while (free.length >= 2 && ex.length < 3) ex.push({ duos: clone([free.shift(), free.shift()]), teamScores: [0, 0] });
    g.live.extra = ex;
  }
  padelState(g.live);
  g.sessions = (Array.isArray(g.sessions) ? g.sessions : []).filter(s => s && s.scores && Array.isArray(s.teamScores));
  g.sessions.forEach(s => { if (!s.id) s.id = rid(10); if (!twoOk(s.duos)) s.duos = clone(g.teams.slice(0, 2)); });
  g.adjust = g.adjust || {}; g.adjust.players = g.adjust.players || {};
  g.members = Array.isArray(g.members) ? g.members : [];
  return g;
}
const pname = (g, pid) => (g.players.find(p => p.id === pid) || {}).name || t("player.unknown");
const duoName = (g, d) => d.members.map(pid => pname(g, pid)).join(" & ");
const tname = (g, i) => duoName(g, g.live.duos[i]);
const sname = (g, s, i) => duoName(g, s.duos[i]);
const playing = g => [...g.live.duos, ...(g.live.extra || []).flatMap(m => m.duos)].flatMap(d => d.members);
const extraScore = L => (L.extra || []).some(m => m.teamScores.some(v => v > 0));
const duoKey = d => [...d.members].sort().join("+");
// ---------- Wie ben jij? Herkennen aan je naam en e-mailadres ----------
// Je Google-naam, voornaam, zoeknaam, het begin van je e-mailadres en de namen die je eerder in spellen had.
function myNames() {
  const u = cloud.user; if (!u) return [];
  const out = new Set(), add = v => { const n = norm(String(v || "")).trim(); if (n.length >= 2) out.add(n); };
  add(u.displayName); add((u.displayName || "").split(" ")[0]); add(cloud.searchName);
  const local = (u.email || "").split("@")[0]; add(local); add(local.split(/[._\-+0-9]/)[0]);
  Object.values(store.games).forEach(g => (g.players || []).forEach(p => { if (p.uid === u.uid) { add(p.name); add(String(p.name).split(" ")[0]); } }));
  return [...out];
}
const isMyName = name => { const n = norm(String(name || "")).trim(); if (!n) return false; const mine = myNames(); return mine.includes(n) || mine.includes(n.split(" ")[0]); };
const myPid = g => { const u = cloud.user && cloud.user.uid; const p = u && g.players.find(x => x.uid === u); return p ? p.id : null; };
const isFresh = g => !g.live.locked && g.live.teamScores.every(v => v === 0) && !extraScore(g.live) && g.players.every(p => !(g.live.scores[p.id] > 0))
  && !(g.live.pts && (g.live.pts.a || g.live.pts.b));

// ---------- Padeltelling (optioneel): punten, games en sets ----------
// Velden zijn alleen aanvullingen (scoring, golden, live.pts/set/sets), zodat oudere versies van de app blijven werken.
// De padeltelling (15-30-40, sets) is uitgezet: de app telt alleen games. De code blijft staan voor later.
const padelMode = g => false;
function padelState(L) {
  const two = o => ({ a: Number((o || {}).a) || 0, b: Number((o || {}).b) || 0 });
  L.pts = two(L.pts); L.set = two(L.set);
  L.sets = Array.isArray(L.sets) ? L.sets.map(two) : [];
}
const isTiebreak = L => L.set.a === 6 && L.set.b === 6;
function ptLabel(g, i) {
  const L = g.live, k = i ? "b" : "a", o = i ? "a" : "b";
  if (isTiebreak(L)) return String(L.pts[k]);
  if (L.pts[k] === 4) return "AD";
  return ["0", "15", "30", "40", "40"][Math.min(L.pts[k], 4)];
}
const setsWon = (L, i) => L.sets.filter(x => (i ? x.b > x.a : x.a > x.b)).length;
const vibrate = () => { try { if (navigator.vibrate) navigator.vibrate(25); } catch (e) {} };
// een game voor een duo telt ook voor beide spelers van dat duo
function duoGame(x, i) {
  x.live.teamScores[i]++;
  x.live.duos[i].members.forEach(pid => { x.live.scores[pid] = (Number(x.live.scores[pid]) || 0) + 1; });
}
function duoPoint(x, i) {
  const L = x.live; padelState(L);
  const k = i ? "b" : "a", o = i ? "a" : "b";
  const prev = JSON.parse(JSON.stringify({ pts: L.pts, set: L.set, sets: L.sets }));
  let game = false;
  if (isTiebreak(L)) { L.pts[k]++; game = L.pts[k] >= 7 && L.pts[k] - L.pts[o] >= 2; }
  else if (x.golden !== false) { if (L.pts[k] >= 3) game = true; else L.pts[k]++; }
  else {
    const p = L.pts[k], q = L.pts[o];
    if (p === 4 || (p === 3 && q < 3)) game = true;
    else if (p === 3 && q === 3) L.pts[k] = 4;
    else if (p === 3 && q === 4) L.pts[o] = 3;
    else L.pts[k]++;
  }
  if (game) {
    duoGame(x, i); L.pts = { a: 0, b: 0 }; L.set[k]++;
    if ((L.set[k] >= 6 && L.set[k] - L.set[o] >= 2) || L.set[k] === 7) { L.sets.push({ ...L.set }); L.set = { a: 0, b: 0 }; }
  }
  L.history.push("pt" + JSON.stringify({ i, g: game ? 1 : 0, p: prev }));
}
// + voor een duo: in padeltelling een punt, anders een game
function duoPlus(i) {
  mutate(x => {
    if (x.live.locked) return;
    if (padelMode(x)) duoPoint(x, i); else { duoGame(x, i); x.live.history.push("team:" + i); }
  });
  vibrate();
}
function undoLast(x) {
  if (x.live.locked) return;
  const L = x.live, n = L.history.pop();
  if (n && n.startsWith("pt{")) {
    const h = JSON.parse(n.slice(2));
    if (h.g) {
      if (L.teamScores[h.i] > 0) L.teamScores[h.i]--;
      L.duos[h.i].members.forEach(pid => { if (L.scores[pid] > 0) L.scores[pid]--; });
    }
    L.pts = h.p.pts; L.set = h.p.set; L.sets = h.p.sets;
  } else if (n && n.startsWith("x:")) { // game in een extra wedstrijd
    const [, j, i] = n.split(":").map(Number), m = (L.extra || [])[j];
    if (m && m.teamScores[i] > 0) { m.teamScores[i]--; m.duos[i].members.forEach(pid => { if (L.scores[pid] > 0) L.scores[pid]--; }); }
  } else if (n && n.startsWith("team:")) {
    const i = +n.slice(5);
    if (L.teamScores[i] > 0) L.teamScores[i]--;
    L.duos[i].members.forEach(pid => { if (L.scores[pid] > 0) L.scores[pid]--; });
  }
  else if (n && L.scores[n] > 0) L.scores[n]--;
}
const setsText = (sets, cur) => [...sets.map(x => x.a + "–" + x.b), ...(cur && (cur.a || cur.b) ? [t("pd.now", { a: cur.a, b: cur.b })] : [])].join(" · ");

// ---------- Foutmeldingen: fouten in de app worden (zonder persoonsgegevens) opgeslagen in Firebase ----------
// Alleen voor ingelogde gebruikers, hooguit 5 per bezoek. De beheerder leest ze in de Firebase-console (collectie "errors").
const APP_VERSION = "test-2026-12-16";
let errCount = 0;
function reportError(msg, stack) {
  try {
    if (errCount >= 5 || !cloud.on || !cloud.user || !cloud.db) return;
    errCount++;
    col("errors").add({
      msg: String(msg || "").slice(0, 400), stack: String(stack || "").slice(0, 1500),
      url: location.pathname + location.hash.replace(/#spel\/.*/, "#spel/…"), ua: navigator.userAgent.slice(0, 200),
      v: APP_VERSION, at: Date.now(),
    }).catch(() => {});
  } catch (e) {}
}
window.addEventListener("error", e => reportError(e.message, e.error && e.error.stack));
window.addEventListener("unhandledrejection", e => { const r = e.reason || {}; reportError(r.message || String(r), r.stack); });

// ---------- Foutmeldingen: altijd in de taal van de app (Nederlands, of Engels als dat is ingesteld) ----------
// Korte reden voor in een melding ("Inloggen mislukt: {reden}"); Firebase en Google geven zelf Engelse teksten.
function errText(e) {
  const c = String((e && (e.code || e.type || e.error)) || "").replace(/^(firestore|auth)\//, ""), m = String((e && e.message) || e || "");
  const map = {
    "permission-denied": "er.perm", unauthenticated: "er.login", unavailable: "er.offline", "network-request-failed": "er.offline",
    "not-found": "er.notFound", "deadline-exceeded": "er.slow", "resource-exhausted": "er.busy", "too-many-requests": "er.tooMany",
    aborted: "er.conflict", "failed-precondition": "er.conflict", "invalid-argument": "er.invalid",
    "popup-blocked": "er.popupBlocked", popup_failed_to_open: "er.popupBlocked", "popup-closed-by-user": "er.popupClosed", popup_closed: "er.popupClosed",
    "cancelled-popup-request": "er.popupClosed", access_denied: "er.denied", "user-disabled": "er.disabled", "unauthorized-domain": "er.domain",
    "requires-recent-login": "er.recent", "internal-error": "er.internal", "operation-not-allowed": "er.notAllowed",
    "account-exists-with-different-credential": "er.otherLogin", "user-token-expired": "er.login", "invalid-credential": "er.login",
  };
  let k = map[c];
  if (!k) k = !navigator.onLine || /network|offline|failed to fetch|load failed/i.test(m) ? "er.offline" : /insufficient permissions/i.test(m) ? "er.perm"
    : /timeout|timed out/i.test(m) ? "er.slow" : /not found/i.test(m) ? "er.notFound" : "";
  return k ? t(k) : t("er.unknown") + (c ? " (" + c + ")" : "");
}
// ---------- Opslaan mislukt: zeg waarom, in gewone taal ----------
function saveFail(e) {
  const c = String((e && e.code) || ""), m = String((e && e.message) || e || "");
  const key = c.includes("permission-denied") || /insufficient permissions/i.test(m) ? "sf.perm"
    : c.includes("unauthenticated") ? "sf.login"
    : c.includes("unavailable") || /offline|network/i.test(m) || !navigator.onLine ? "sf.offline"
    : c.includes("not-found") || m === "not found" ? "sf.gone"
    : c.includes("deadline-exceeded") ? "sf.slow"
    : c.includes("resource-exhausted") ? "sf.busy"
    : c.includes("invalid-argument") || /too large|exceeds the maximum/i.test(m) ? "sf.big"
    : c.includes("aborted") || c.includes("failed-precondition") ? "sf.conflict"
    : "sf.other";
  return t(key, { msg: errText(e) });
}
// ---------- Meldingen: iemand anders heeft een sessie opgeslagen ----------
function notifyNew(old, fresh) {
  if (!old || !fresh || !cloud.user) return;
  const had = new Set((old.sessions || []).map(x => x.id));
  (fresh.sessions || []).filter(x => x && x.id && !had.has(x.id) && x.by && x.by !== cloud.user.uid).slice(0, 1).forEach(x => {
    const msg = t("nt.saved", { name: x.byName || t("nt.someone"), game: fresh.name || "" });
    notice(msg);
    try {
      if (document.hidden && "Notification" in window && Notification.permission === "granted" && localStorage.getItem("padel-notify") === "1")
        new Notification("Padel Games", { body: msg, icon: "icon-192.png", tag: "sessie-" + x.id });
    } catch (e) {}
  });
}
function renderNotify() {}

// ---------- Eenmalig: wat is er nieuw ----------
// Na elke nieuwe build één keer een pop-up met wat er nieuw is (nieuwste build bovenaan).
// Bij elke build: een nieuw blok bovenaan BUILDS met eigen teksten in i18n.js.
const BUILDS = [
  { id: "2026-12-30a", items: ["wn.shot1", "wn.ss2", "wn.wt1"] },
  { id: "2026-12-29e", items: ["wn.mix1"] },
  { id: "2026-12-29d", items: ["wn.rk3", "wn.aj1"] },
  { id: "2026-12-22a", items: ["wn.ap1"] },
  { id: "2026-12-20b", items: ["wn.rn3"] },
  { id: "2026-12-20a", items: ["wn.pm2", "wn.rn2", "wn.try2"] },
  { id: "2026-12-19i", items: ["wn.pl1"] },
  { id: "2026-12-19h", items: ["wn.sh1", "wn.sg1", "wn.sgl1", "wn.sf1"] },
  { id: "2026-12-19f", items: ["wn.mt1", "wn.fol2"] },
  { id: "2026-12-19b", items: ["wn.id1", "wn.fn1", "wn.faq1"] },
  { id: "2026-12-19a", items: ["wn.inv3", "wn.inv4"] },
  { id: "2026-12-18g", items: ["wn.ss1"] },
  { id: "2026-12-18c", items: ["wn.adm2", "wn.priv2"] },
  { id: "2026-12-18b", items: ["wn.inv2"] },
  { id: "2026-12-17n", items: ["wn.n1", "wn.n2", "wn.n3", "wn.n4"] },
  { id: "2026-12-17m", items: ["wn.m1", "wn.m2", "wn.m3", "wn.m4"] },
  { id: "2026-12-17j", items: ["wn.j1"] },
  { id: "2026-12-17i", items: ["wn.i9a", "wn.i9b"] },
  { id: "2026-12-17h", items: ["wn.h1"] },
  { id: "2026-12-17g", items: ["wn.g1", "wn.g2", "wn.g3", "wn.g4", "wn.g5"] },
  { id: "2026-12-17f", items: ["wn.f1", "wn.f2", "wn.f3", "wn.f4"] },
  { id: "2026-12-17", items: ["wn.i1", "wn.i2", "wn.i3", "wn.i4", "wn.i5", "wn.i6", "wn.i7"] },
];
const WN_KEY = LKEY + "-build-gezien";
function maybeWhatsNew() {
  if (navigator.webdriver && !window.__showWhatsNew) return;
  let last = ""; try { last = localStorage.getItem(WN_KEY) || (localStorage.getItem(LKEY + "-nieuw-2026-12") === "1" ? "2026-12-17" : ""); } catch (e) {}
  const k = BUILDS.findIndex(b => b.id === last);
  const fresh = (k === -1 ? BUILDS : BUILDS.slice(0, k)).flatMap(b => b.items).slice(0, 10);
  if (!fresh.length) return;
  $("wnList").innerHTML = fresh.map(x => `<li>${esc(t(x))}</li>`).join("");
  $("whatsNew").hidden = false;
}
$("wnClose").onclick = () => { $("whatsNew").hidden = true; try { localStorage.setItem(WN_KEY, BUILDS[0].id); } catch (e) {} };
setTimeout(maybeWhatsNew, 1200);

// ---------- Installeren en offline ----------
// Nieuwe versie online? Bij openen en bij terugkeren naar de app de pagina vers ophalen (zonder cache)
// en herladen als de bestanden een nieuwer versienummer hebben. Je stand staat al bewaard, dus er gaat niets verloren.
const MY_V = ((document.querySelector('script[src*="app.js"]') || {}).src || "").split("v=")[1] || "";
async function checkUpdate() {
  if (!MY_V || !/^https?:/.test(location.protocol) || !navigator.onLine) return;
  try {
    const html = await (await fetch(location.pathname + "?check=" + Date.now(), { cache: "no-store" })).text();
    const v = (html.match(/app\.js\?v=(\d+)/) || [])[1];
    if (!v || v <= MY_V) return;
    if (sessionStorage.getItem("padel-herladen") === v) return; // nooit blijven herladen
    if (!$("newGame").hidden || document.activeElement && /INPUT|SELECT|TEXTAREA/.test(document.activeElement.tagName)) return; // niet midden in een formulier
    sessionStorage.setItem("padel-herladen", v); location.reload();
  } catch (e) {}
}
if (document.readyState === "complete") setTimeout(checkUpdate, 1500); else window.addEventListener("load", () => setTimeout(checkUpdate, 1500));
// GitHub Pages zet een nieuwe versie niet overal tegelijk klaar: zolang de app open staat elke 5 minuten opnieuw kijken
setInterval(() => { if (document.visibilityState === "visible") checkUpdate(); }, 5 * 60e3);
window.addEventListener("pageshow", e => { if (e.persisted) checkUpdate(); });
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") checkUpdate(); });
if ("serviceWorker" in navigator && (location.protocol === "https:" || location.hostname === "localhost")) {
  window.addEventListener("load", () => navigator.serviceWorker.register("sw.js", { updateViaCache: "none" }).then(r => r.update()).catch(() => {}));
}
let installEvt = null;
const standalone = () => window.matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
const isIOS = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
function renderInstall() {
  const box = $("installBox"); if (!box) return;
  if (standalone()) { box.hidden = true; return; }
  if (installEvt) { box.hidden = false; $("installText").textContent = t("inst.text"); $("installBtn").hidden = false; }
  else if (isIOS()) { box.hidden = false; $("installText").textContent = t("inst.ios"); $("installBtn").hidden = true; }
  else box.hidden = true;
}
window.addEventListener("beforeinstallprompt", e => { e.preventDefault(); installEvt = e; renderInstall(); });
window.addEventListener("appinstalled", () => { installEvt = null; renderInstall(); });
$("installBtn").onclick = async () => { if (!installEvt) return; installEvt.prompt(); try { await installEvt.userChoice; } catch (e) {} installEvt = null; renderInstall(); };
window.addEventListener("offline", () => notice(t("net.offline")));
window.addEventListener("online", () => notice(t("net.online")));

// ---------- Scherm aan houden tijdens het spelen ----------
let wakeLock = null;
async function syncWake() {
  const want = document.visibilityState === "visible" && !!current()
    && (currentView() === "stand" || !$("playMode").hidden);
  try {
    if (want && !wakeLock && "wakeLock" in navigator) {
      wakeLock = await navigator.wakeLock.request("screen");
      wakeLock.addEventListener("release", () => { wakeLock = null; });
    } else if (!want && wakeLock) { const w = wakeLock; wakeLock = null; await w.release(); }
  } catch (e) { wakeLock = null; }
}
document.addEventListener("visibilitychange", syncWake);
// Gespeelde games in een sessie: een duo-game is 1 game. Elke game levert in dubbelspel 2 spelerspunten op,
// dus bij oudere sessies (zonder duo-telling) is het de helft van alle spelerspunten. Het hoogste van de twee telt.
function gamesPlayed(s) {
  const duoGames = (Number(s.teamScores[0]) || 0) + (Number(s.teamScores[1]) || 0);
  const pts = s.duos.flatMap(d => d.members).reduce((n, pid) => n + (Number(s.scores[pid]) || 0), 0);
  return Math.max(duoGames, Math.ceil(pts / 2));
}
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

// ---------- Spellen in het geheugen ----------
// store.games: online spellen (en oude spellen van eerdere testversies die nog opgeslagen moeten worden).
// temp: een spel zonder inloggen; staat alleen in het geheugen en verdwijnt bij herladen.
let store = { currentId: null, games: {} };
let temp = null;
function loadLocal() {
  try { const s = JSON.parse(localStorage.getItem(LKEY) || "null"); if (s && s.games) store = s; } catch (e) {}
  Object.values(store.games).forEach(normalize);
}
function saveLocal() { try { localStorage.setItem(LKEY, JSON.stringify({ currentId: temp && store.currentId === temp.id ? null : store.currentId, games: store.games })); } catch (e) {} }
const allGames = () => [...Object.values(store.games), ...(temp ? [temp] : [])];
const current = () => (temp && store.currentId === temp.id ? temp : store.games[store.currentId]) || null;

// ---------- Firebase ----------
const cloud = { on: false, loading: false, auth: null, db: null, user: null, unsubGame: null, unsubList: null, pendingJoin: null };
const FB = "https://www.gstatic.com/firebasejs/10.12.2/";
function loadScript(src) { return new Promise((res, rej) => { const s = document.createElement("script"); s.src = src; s.onload = res; s.onerror = () => rej(new Error("load " + src)); document.head.appendChild(s); }); }
async function initCloud() {
  const cfg = window.PADEL_FIREBASE;
  if (!cfg || !cfg.apiKey) { renderAccount(); return; }
  cloud.loading = true; renderAccount();
  try {
    // eerst de basis, daarna inloggen en database tegelijk laden (scheelt een rondje wachten)
    await loadScript(FB + "firebase-app-compat.js");
    await Promise.all([loadScript(FB + "firebase-auth-compat.js"), loadScript(FB + "firebase-firestore-compat.js")]);
    firebase.initializeApp(cfg);
    cloud.auth = firebase.auth();
    cloud.db = firebase.firestore();
    // spellen ook op het apparaat bewaren, zodat ze na herladen meteen zichtbaar zijn
    cloud.db.enablePersistence({ synchronizeTabs: true }).catch(() => {});
    cloud.on = true; cloud.loading = false;
    try { if (sessionStorage.getItem(LKEY + "-redirect")) { cloud.justSignedIn = true; sessionStorage.removeItem(LKEY + "-redirect"); } } catch (e) {}
    cloud.auth.getRedirectResult().then(r => { if (r && r.user) cloud.justSignedIn = true; }).catch(e => notice(t("login.fail", { msg: errText(e) })));
    cloud.auth.onAuthStateChanged(u => { cloud.user = u; onAuth(); });
    if (cfg.googleClientId) initFastLogin(cfg.googleClientId);
  } catch (e) {
    cloud.loading = false;
    notice(t("cloud.down"));
  }
  renderAccount();
}
// Snel inloggen: Google's eigen inlogvenster geeft direct een sleutel terug, die we aan Firebase geven.
// Dat slaat de trage tussenpagina van Firebase in het popup-venster over.
// Werkt alleen als googleClientId in firebase-config.js staat; anders de gewone Firebase-popup.
function initFastLogin(clientId) {
  loadScript("https://accounts.google.com/gsi/client").then(() => {
    cloud.tokenClient = google.accounts.oauth2.initTokenClient({
      client_id: clientId, scope: "openid email profile",
      callback: async r => {
        const done = cloud.loginDone; cloud.loginDone = null; cloud.loginStarted = 0;
        try {
          if (r.error) throw new Error(r.error_description || r.error);
          cloud.justSignedIn = true;
          await cloud.auth.signInWithCredential(firebase.auth.GoogleAuthProvider.credential(null, r.access_token));
          cloud.loginFailed = "";
        } catch (e) { loginTrouble(t("login.fail", { msg: errText(e) }), e); }
        if (done) done();
      },
      // venster dicht, geblokkeerd of mislukt: melden en de andere manier aanbieden
      error_callback: err => {
        const done = cloud.loginDone; cloud.loginDone = null; cloud.loginStarted = 0;
        const type = err && err.type;
        loginTrouble(t(type === "popup_failed_to_open" ? "login.blocked" : type === "popup_closed" ? "login.closed" : "login.unknown"), err);
        if (done) done();
      },
    });
  }).catch(() => {});
}
// Inloggen bijhouden (zichtbaar in de Firebase-console, collectie "users"): aantal keer ingelogd,
// aantal bezoeken als ingelogde gebruiker, en wanneer voor het eerst en voor het laatst.
const dayKey = ms => { const d = new Date(ms); return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0"); };

// ---------- Vragen & hulp: verzoek indienen ----------
// Het formulier gaat naar FormSubmit: die mailt het verzoek naar de beheerder en stuurt de indiener meteen
// een bevestiging met een kopie van het verzoek. Een kopie komt ook in Firebase (requests) voor de beheerpagina.
const RQ_MIN = 10; // minimaal aantal tekens voor een verzoek
const RQ_TO = () => (window.PADEL_FIREBASE || {}).requestsTo || ""; // waar verzoeken binnenkomen (zonder EmailJS), staat in firebase-config.js
$("rqMsg").addEventListener("input", () => {
  const n = $("rqMsg").value.trim().length;
  $("rqCount").textContent = n < RQ_MIN ? t("rq.count", { n, min: RQ_MIN }) : "";
  if (n >= RQ_MIN && $("rqMsg").classList.contains("bad")) { $("rqMsg").classList.remove("bad"); $("rqStatus").textContent = ""; }
});
function prepRequest() {
  const u = cloud.user;
  if (u) { if (!$("rqName").value) $("rqName").value = (u.displayName || "").slice(0, 60); if (!$("rqEmail").value) $("rqEmail").value = u.email || ""; }
  $("rqStatus").textContent = ""; $("rqDone").hidden = true;
}
$("rqForm").addEventListener("submit", async e => {
  e.preventDefault();
  const name = $("rqName").value.trim(), email = $("rqEmail").value.trim(), msg = $("rqMsg").value.trim(), type = $("rqType").value;
  // per veld zeggen wat er mis is, en dat veld aanwijzen
  const bad = !name ? ["rqName", "rq.noName"] : !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) ? ["rqEmail", "rq.badEmail"]
    : !msg ? ["rqMsg", "rq.noMsg"] : msg.length < RQ_MIN ? ["rqMsg", "rq.short"] : null;
  ["rqName", "rqEmail", "rqMsg"].forEach(id => $(id).classList.remove("bad"));
  if (bad) { $(bad[0]).classList.add("bad"); $(bad[0]).focus(); $("rqStatus").textContent = t(bad[1], { min: RQ_MIN, n: msg.length }); return; }
  const btn = $("rqForm").querySelector(".rqsend"); btn.disabled = true; $("rqStatus").textContent = t("rq.busy");
  const reply = t("rq.auto", { name: name.split(" ")[0], type, msg }), subject = t("rq.subject", { type, name });
  if (cloud.user) {
    try { await col("requests").add({ uid: cloud.user.uid, name: name.slice(0, 60), email: email.slice(0, 120), type: type.slice(0, 40), msg: msg.slice(0, 2000), at: Date.now() }); } catch (err) {}
  }
  let autoSent = false;
  try {
    const ej = (window.PADEL_FIREBASE || {}).emailjs;
    if (ej && ej.publicKey && ej.serviceId && ej.adminTemplate) {
      // EmailJS: mail naar de beheerder en (met een tweede sjabloon) het automatische antwoord naar de indiener
      const params = { naam: name, email, soort: type, bericht: msg, onderwerp: subject, antwoord: reply, app_versie: APP_VERSION };
      const send = async tpl => {
        const r = await fetch("https://api.emailjs.com/api/v1.0/email/send", { method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ service_id: ej.serviceId, template_id: tpl, user_id: ej.publicKey, template_params: params }) });
        if (!r.ok) throw new Error((await r.text()) || r.status);
      };
      await send(ej.adminTemplate);
      if (ej.replyTemplate) { await new Promise(r => setTimeout(r, 1100)); await send(ej.replyTemplate); autoSent = true; } // max 1 verzoek per seconde
    } else {
      // FormSubmit op de achtergrond, zonder 'ik ben geen robot' (dan stuurt FormSubmit geen automatisch antwoord)
      if (!RQ_TO()) throw new Error("geen ontvanger ingesteld");
      const r = await fetch("https://formsubmit.co/ajax/" + RQ_TO(), { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ naam: name, email, soort: type, bericht: msg, app_versie: APP_VERSION, _subject: subject, _captcha: "false", _template: "table", _replyto: email }) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok || String(j.success) === "false") throw new Error(j.message || r.status);
    }
    $("rqMsg").value = ""; $("rqCount").textContent = "";
    $("rqStatus").textContent = "";
    $("rqDone").hidden = false;
    $("rqDone").innerHTML = `<b>${esc(t("rq.doneTitle"))}</b><span>${esc(t(autoSent ? "rq.doneMail" : "rq.doneNoMail", { email }))}</span><span class="rqtext">${esc(msg)}</span>`;
    $("rqDone").scrollIntoView({ behavior: "smooth", block: "center" });
  } catch (err) {
    $("rqStatus").textContent = t("rq.fail", { msg: errText(err) });
  }
  btn.disabled = false;
});
if (/[?&]verzoek=verstuurd/.test(location.search)) {
  history.replaceState(null, "", location.pathname + location.hash);
  setTimeout(() => notice(t("rq.done")), 600);
}

// ---------- Beheer: overzicht van gebruikers (alleen voor de maker) ----------
async function renderAdmin() {
  const box = $("adminBody"); box.innerHTML = `<p class="hint">${esc(t("ct.busy"))}</p>`;
  let users;
  try { users = (await col("users").get()).docs.map(d => ({ id: d.id, ...d.data() })); }
  catch (err) { box.innerHTML = `<p class="hint warnmsg">${esc(t("adm.fail", { msg: errText(err) }))}</p>`; return; }
  const now = Date.now(), DAY = 864e5, lc = lang === "en" ? "en-GB" : "nl-NL";
  const when = ms => {
    if (!ms) return "–";
    const d = new Date(ms), days = Math.floor((new Date(dayKey(now)) - new Date(dayKey(ms))) / DAY), hm = d.toLocaleTimeString(lc, { hour: "2-digit", minute: "2-digit" });
    return days === 0 ? t("adm.today", { t: hm }) : days === 1 ? t("adm.yesterday", { t: hm }) : days < 7 ? t("adm.daysAgo", { n: days }) : d.toLocaleDateString(lc, { day: "numeric", month: "short", year: "numeric" });
  };
  const active7 = users.filter(u => now - (u.lastVisit || 0) < 7 * DAY).length;
  const new30 = users.filter(u => now - (u.firstLogin || 0) < 30 * DAY).length;
  const logins = users.reduce((a, u) => a + (Number(u.logins) || 0), 0);
  const tiles = [[users.length, "adm.users"], [active7, "adm.active7"], [new30, "adm.new30"], [logins, "adm.logins"]];
  // actieve gebruikers per dag, laatste 30 dagen
  const keys = Array.from({ length: 30 }, (_, i) => dayKey(now - (29 - i) * DAY));
  const per = keys.map(k => users.filter(u => u.days && Number(u.days[k]) > 0).length);
  const max = Math.max(1, ...per), W = 340, H = 150, padL = 18, padB = 20, bw = (W - padL - 4) / 30;
  const yTicks = [...new Set([0, Math.ceil(max / 2), max])];
  const bars = per.map((n, i) => { const h = n / max * (H - padB - 10), x = padL + i * bw + bw * 0.18, w = bw * 0.64, y = H - padB - h;
    const lab = new Date(keys[i]).toLocaleDateString(lc, { weekday: "short", day: "numeric", month: "short" });
    return `<g class="abar"><rect class="hit" x="${padL + i * bw}" y="0" width="${bw}" height="${H - padB}" fill="transparent"><title>${esc(lab)}: ${n}</title></rect>${n ? `<path d="M${x},${H - padB} V${y + 4} q0,-4 4,-4 h${w - 8} q4,0 4,4 V${H - padB} Z"><title>${esc(lab)}: ${n}</title></path>` : ""}</g>`; }).join("");
  const grid = yTicks.map(v => { const y = H - padB - v / max * (H - padB - 10); return `<line x1="${padL}" x2="${W}" y1="${y}" y2="${y}" class="agrid"/><text x="${padL - 6}" y="${y + 4}" text-anchor="end">${v}</text>`; }).join("");
  const xl = [0, 10, 20, 29].map(i => `<text x="${padL + i * bw + bw / 2}" y="${H - 5}" text-anchor="${i === 29 ? "end" : i === 0 ? "start" : "middle"}">${esc(new Date(keys[i]).toLocaleDateString(lc, { day: "numeric", month: "short" }))}</text>`).join("");
  const hasDays = users.some(u => u.days);
  const rows = users.slice().sort((a, b) => (b.lastVisit || 0) - (a.lastVisit || 0)).map(u => `<li>
    <div class="auser"><b>${esc(u.name || t("adm.noName"))}${u.id === cloud.user.uid ? ` <small>(${esc(t("adm.you"))})</small>` : ""}</b>
      <span class="acount"><b>${Number(u.logins) || 0}</b> ${esc(t("adm.loginsShort"))} · <b>${Number(u.visits) || 0}</b> ${esc(t("adm.visitsShort"))}</span></div>
    <small>${esc(t("adm.lastVisit"))}: ${esc(when(u.lastVisit))} · ${esc(t("adm.lastLogin"))}: ${esc(when(u.lastLogin))}</small>
    <small>${esc(t("adm.since", { d: u.firstLogin ? new Date(u.firstLogin).toLocaleDateString(lc, { day: "numeric", month: "short", year: "numeric" }) : "–" }))} · ${esc(t(u.platform === "app" ? "adm.app" : "adm.browser"))}</small></li>`).join("");
  // problemen afgelopen 7 dagen (inlogproblemen en andere fouten), gegroepeerd per melding
  // verzoeken (laatste 30)
  let reqHtml;
  try {
    const rq = (await col("requests").orderBy("at", "desc").limit(30).get()).docs.map(d => d.data());
    reqHtml = rq.length ? `<ul class="alist">${rq.map(r => `<li><div class="auser"><b>${esc(r.type)} · ${esc(r.name)}</b><span class="acount">${esc(when(r.at))}</span></div><small>${esc(r.email)}</small><small class="rqtext">${esc(r.msg)}</small></li>`).join("")}</ul>` : `<p class="hint">${esc(t("adm.noRequests"))}</p>`;
  } catch (e) { reqHtml = `<p class="hint warnmsg">${esc(t("adm.errFail"))}</p>`; }
  // fouten ouder dan 90 dagen opruimen (zoals in de privacyverklaring staat)
  col("errors").where("at", "<", now - 90 * DAY).limit(100).get().then(q => q.docs.forEach(d => d.ref.delete().catch(() => {}))).catch(() => {});
  let errs = [], errFail = false;
  try { errs = (await col("errors").where("at", ">=", now - 7 * DAY).limit(300).get()).docs.map(d => d.data()); } catch (e) { errFail = true; }
  const dev = ua => /iPhone|iPad/.test(ua) ? "iPhone/iPad" : /Android/.test(ua) ? "Android" : t("adm.computer");
  const group = list => { const m = new Map(); list.forEach(e => { const k = String(e.msg).slice(0, 90); const g = m.get(k) || { msg: k, n: 0, last: 0, devs: new Set() }; g.n++; g.last = Math.max(g.last, e.at || 0); g.devs.add(dev(e.ua || "")); m.set(k, g); }); return [...m.values()].sort((a, b) => b.n - a.n).slice(0, 6); };
  const loginErrs = errs.filter(e => String(e.msg).startsWith("login: ")), appErrs = errs.filter(e => !String(e.msg).startsWith("login: "));
  const LOGIN_CODES = { popup_failed_to_open: "adm.lp.blocked", "auth/popup-blocked": "adm.lp.blocked", popup_closed: "adm.lp.closed", "auth/popup-closed-by-user": "adm.lp.closed",
    "auth/network-request-failed": "adm.lp.network", "auth/unauthorized-domain": "adm.lp.domain", "auth/internal-error": "adm.lp.internal", unknown: "adm.lp.unknown" };
  const label = m => { const c = m.replace(/^login: /, ""); return LOGIN_CODES[c] ? t(LOGIN_CODES[c]) + " (" + c + ")" : c; };
  const gl = list => list.length ? `<ul class="alist">${group(list).map(g => `<li><div class="auser"><b>${esc(label(g.msg))}</b><span class="acount"><b>${g.n}</b>×</span></div><small>${esc(t("adm.lastSeen"))}: ${esc(when(g.last))} · ${esc([...g.devs].join(", "))}</small></li>`).join("")}</ul>` : `<p class="hint">${esc(t("adm.noProblems"))}</p>`;
  const problems = errFail ? `<p class="hint warnmsg">${esc(t("adm.errFail"))}</p>`
    : `<h4 class="asub">${esc(t("adm.loginProblems"))} (${loginErrs.length})</h4>${gl(loginErrs)}<h4 class="asub">${esc(t("adm.appErrors"))} (${appErrs.length})</h4>${gl(appErrs)}`;
  box.innerHTML = `<div class="atiles">${tiles.map(([n, k]) => `<div class="atile"><b>${n}</b><span>${esc(t(k))}</span></div>`).join("")}</div>
    <div class="setsec"><h3>${esc(t("adm.chart"))}</h3>
      <svg class="achart" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(t("adm.chart"))}">${grid}${bars}${xl}</svg>
      ${hasDays ? "" : `<p class="hint">${esc(t("adm.chartFrom"))}</p>`}</div>
    <div class="setsec"><h3>${esc(t("adm.requests"))}</h3>${reqHtml}</div>
    <div class="setsec"><h3>${esc(t("adm.problems"))}</h3>${problems}</div>
    <div class="setsec"><h3>${esc(t("adm.list"))}</h3><ul class="alist">${rows}</ul></div>
    <button type="button" class="adminreload" id="adminReload">${esc(t("adm.reload"))}</button>`;
  $("adminReload").onclick = renderAdmin;
}

// Testversie: bij elke nieuwe testversie een verse kopie van je spellen en wie je volgt uit de gewone app
// (daar alleen lezen, schrijven in testenv). Spellen die alleen in de testversie bestaan blijven staan.
async function copyMainGames() {
  const u = cloud.user; if (!u) return;
  const key = LKEY + "-kopie-" + u.uid, build = BUILDS[0].id;
  try { if (localStorage.getItem(key) === build) return; } catch (e) {}
  let n = 0, failed = 0;
  try {
    const qs = await cloud.db.collection("games").where("members", "array-contains", u.uid).get();
    for (const d of qs.docs) {
      try { await col("games").doc(d.id).set({ ...d.data(), copiedFrom: d.id, copiedAt: Date.now() }); n++; }
      catch (e) { failed++; }
    }
    try { const f = await cloud.db.collection("follows").doc(u.uid).get(); if (f.exists) await col("follows").doc(u.uid).set(f.data()); } catch (e) {}
    if (!failed) try { localStorage.setItem(key, build); } catch (e) {}
    if (n) notice(t("test.copied", { n }));
  } catch (e) { notice(t("test.copyFail", { msg: errText(e) })); }
}
let lastTouch = 0;
function touchActive() {
  const u = cloud.user, now = Date.now();
  if (!u || cloud.tracked !== u.uid || now - lastTouch < 15 * 60 * 1000) return;
  lastTouch = now;
  col("users").doc(u.uid).update({ lastVisit: now }).catch(() => {});
}
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") touchActive(); });
async function trackLogin() {
  const u = cloud.user; if (!u || cloud.tracked === u.uid) return;
  cloud.tracked = u.uid;
  const signedIn = !!cloud.justSignedIn; cloud.justSignedIn = false;
  try {
    const ref = col("users").doc(u.uid), d = await ref.get(), o = d.exists ? d.data() : {}, now = Date.now();
    // per dag hoe vaak de app is geopend (laatste 60 dagen), voor de grafiek op de beheerpagina
    const days = { ...(o.days && typeof o.days === "object" ? o.days : {}) }, today = dayKey(now);
    days[today] = (Number(days[today]) || 0) + 1;
    Object.keys(days).sort().slice(0, -60).forEach(k => delete days[k]);
    const data = {
      days,
      name: (u.displayName || "").slice(0, 60),
      logins: (Number(o.logins) || 0) + (signedIn || !d.exists ? 1 : 0),
      visits: (Number(o.visits) || 0) + 1,
      firstLogin: Number(o.firstLogin) || now,
      lastLogin: signedIn || !d.exists ? now : (Number(o.lastLogin) || now),
      lastVisit: now,
      platform: standalone() ? "app" : "browser",
    };
    // oude Firebase-regels kennen het veld "days" nog niet: dan zonder opslaan
    try { await ref.set(data); } catch (e) { delete data.days; await ref.set(data); }
    lastTouch = now;
  } catch (e) {}
}
// Inlogproblemen kunnen pas na inloggen naar Firebase (alleen ingelogde gebruikers mogen schrijven):
// daarom eerst op dit apparaat bewaren en bij de volgende geslaagde login doorsturen.
const LP_KEY = LKEY + "-inlogproblemen";
function queueLoginProblem(msg, err) {
  try {
    const list = JSON.parse(localStorage.getItem(LP_KEY) || "[]");
    list.push({ msg: "login: " + ((err && (err.code || err.type)) || msg).toString().slice(0, 120), at: Date.now() });
    localStorage.setItem(LP_KEY, JSON.stringify(list.slice(-10)));
  } catch (e) {}
}
function flushLoginProblems() {
  let list = []; try { list = JSON.parse(localStorage.getItem(LP_KEY) || "[]"); localStorage.removeItem(LP_KEY); } catch (e) {}
  list.forEach(p => col("errors").add({
    msg: String(p.msg).slice(0, 400), stack: "", url: location.pathname, ua: navigator.userAgent.slice(0, 200), v: APP_VERSION, at: Number(p.at) || Date.now(),
  }).catch(() => {}));
}
function loginTrouble(msg, err) {
  if (cloud.user) return;
  queueLoginProblem(msg, err);
  cloud.loginFailed = msg; notice(msg); renderAccount();
  try { console.warn("login", err); } catch (e) {}
}
// Kwam je terug in de app zonder dat het inloggen is afgerond (bijv. venster wit of vastgelopen)? Dan alsnog melden.
window.addEventListener("focus", () => {
  if (!cloud.loginStarted || cloud.user) return;
  const started = cloud.loginStarted;
  setTimeout(() => { if (cloud.loginStarted === started && !cloud.user && Date.now() - started > 4000) { cloud.loginStarted = 0; loginTrouble(t("login.stuck")); } }, 5000);
});
async function login(useFirebase) {
  cloud.loginFailed = "";
  // in de geïnstalleerde app werkt het Google-venster niet altijd: daar meteen de Firebase-manier
  if (cloud.tokenClient && !useFirebase && !standalone()) {
    // altijd de accountkeuze van Google tonen, ook als er maar één account is
    return new Promise(res => { cloud.loginDone = res; cloud.loginStarted = Date.now(); cloud.tokenClient.requestAccessToken({ prompt: "select_account" }); });
  }
  const p = new firebase.auth.GoogleAuthProvider();
  p.setCustomParameters({ prompt: "select_account" });
  try { cloud.justSignedIn = true; await cloud.auth.signInWithPopup(p); }
  catch (e) {
    if (e && (e.code === "auth/popup-blocked" || e.code === "auth/operation-not-supported-in-this-environment")) {
      try { sessionStorage.setItem(LKEY + "-redirect", "1"); } catch (e2) {}
      await cloud.auth.signInWithRedirect(p);
      return;
    }
    cloud.justSignedIn = false; // venster dicht of mislukt: niet als inloggen tellen
    if (e && e.code === "auth/popup-closed-by-user") loginTrouble(t("login.closed"), e);
    else if (e && e.code !== "auth/cancelled-popup-request") loginTrouble(t("login.fail", { msg: errText(e) }), e);
  }
}
function logout() { cloud.auth.signOut(); }
// Account verwijderen: eerst opnieuw bevestigen bij Google, dan je eigen spellen weg,
// jezelf uit gedeelde spellen halen en tot slot het account zelf verwijderen.
async function deleteAccount() {
  const u = cloud.user; if (!u) return false;
  const msg = m => { if ($("acctMsg")) $("acctMsg").textContent = m; };
  try { await u.reauthenticateWithPopup(new firebase.auth.GoogleAuthProvider()); }
  catch (e) {
    if (e && (e.code === "auth/popup-closed-by-user" || e.code === "auth/cancelled-popup-request")) { msg(""); return false; }
    msg(t("acct.fail", { msg: errText(e) })); return false;
  }
  msg(t("acct.busy"));
  try {
    if (cloud.unsubList) { cloud.unsubList(); cloud.unsubList = null; }
    if (cloud.unsubGame) { cloud.unsubGame(); cloud.unsubGame = null; }
    const qs = await col("games").where("members", "array-contains", u.uid).get();
    for (const d of qs.docs) {
      const x = d.data();
      if (x.owner === u.uid) await gref(d.id).delete();
      else await gref(d.id).update({
        members: firebase.firestore.FieldValue.arrayRemove(u.uid),
        players: (x.players || []).map(p => { if (p.uid !== u.uid) return p; const c = { ...p }; delete c.uid; return c; }),
      });
    }
    clearTimeout(cloud.pubTimer);
    await col("profiles").doc(u.uid).delete().catch(() => {});
    await dirRef(u.uid).delete().catch(() => {}); await folRef(u.uid).delete().catch(() => {});
    await planRef(u.uid).delete().catch(() => {});
    await col("users").doc(u.uid).delete().catch(() => {});
    if (u.email) await emailRef(await mailKey(u.email)).delete().catch(() => {}); myPlans = []; try { localStorage.removeItem("padel-plans"); } catch (e) {}
    Object.keys(store.games).forEach(id => { if (store.games[id].cloud) delete store.games[id]; });
    if (!current()) store.currentId = null;
    saveLocal();
    await u.delete();
  } catch (e) { msg(t("acct.fail", { msg: errText(e) })); return false; }
  go("start"); render();
  notice(t("acct.done"));
  return true;
}
const gref = id => col("games").doc(id);

async function onAuth() {
  if (cloud.user) setTimeout(() => { loadInvites(); loadFollowNotes(); }, 800); else { invites = []; renderInvites(); followNotes = []; renderFollowNotes(); }
  if (cloud.user) flushLoginProblems();
  try { localStorage.setItem(LKEY + "-ingelogd", cloud.user ? "1" : "0"); } catch (e) {}
  // privacyverklaring is voorlopig alleen zichtbaar voor de beheerder (de maker van de app)
  $("privLink").hidden = !isAdmin();
  try { localStorage.setItem(LKEY + "-beheerder", isAdmin() ? "1" : "0"); } catch (e) {}
  renderAccount(); loadClubs();
  if (cloud.unsubList) { cloud.unsubList(); cloud.unsubList = null; }
  if (!cloud.user) {
    // na uitloggen: online spellen niet meer op dit apparaat tonen
    Object.keys(store.games).forEach(id => { if (store.games[id].cloud) delete store.games[id]; });
    if (!current()) store.currentId = null;
    saveLocal(); watchCurrent(); render();
    return;
  }
  notice(""); render();
  cloud.unsubList = col("games").where("members", "array-contains", cloud.user.uid)
    .onSnapshot(qs => {
      // online verwijderde spellen ook hier vergeten (het open spel regelt watchCurrent zelf)
      const live = new Set(qs.docs.map(d => d.id));
      Object.keys(store.games).forEach(id => { if (store.games[id].cloud && !live.has(id) && id !== store.currentId) delete store.games[id]; });
      qs.docs.forEach(d => {
        if (d.data().movedTo) { delete store.games[d.id]; return; }
        if (d.id !== store.currentId) store.games[d.id] = normalize({ ...d.data(), id: d.id, cloud: true });
      });
      saveLocal(); render(); schedulePublish();
    }, e => console.warn(e));
  loadOwnProfile(); loadSocial(); loadMyPlans(); trackLogin();
  if (IS_TEST) copyMainGames().then(() => setTimeout(autoJoinLinked, 1500)); else setTimeout(autoJoinLinked, 1500);
  if (currentView() === "speler") renderPlayer(location.hash.slice(8));
  await uploadPending();
  if (cloud.pendingJoin) { const id = cloud.pendingJoin; cloud.pendingJoin = null; joinGame(id); }
  watchCurrent(); render();
}
// Na inloggen: tijdelijke en nog niet opgeslagen spellen online zetten
async function uploadPending() {
  // Een open, niet-opgeslagen spel gaat alleen online als je zelf op "Inloggen en opslaan" tikte;
  // anders blijft het open staan en kies je zelf of je het opslaat of weggooit.
  const keepTemp = !cloud.saveTempOnLogin; cloud.saveTempOnLogin = false;
  const pending = allGames().filter(g => !g.cloud && !(keepTemp && temp && g.id === temp.id));
  const done = [];
  for (const g of pending) {
    try {
      // staat dit spel al online (bijv. de oude hoofdcompetitie)? Dan wint de online versie en uploaden we niets.
      const snap = await gref(g.id).get();
      if (snap.exists && snap.data().movedTo) { delete store.games[g.id]; if (temp && temp.id === g.id) temp = null; continue; }
      if (snap.exists) {
        if (!(snap.data().members || []).includes(cloud.user.uid)) await gref(g.id).update({ members: firebase.firestore.FieldValue.arrayUnion(cloud.user.uid) });
        store.games[g.id] = normalize({ ...(await gref(g.id).get()).data(), id: g.id, cloud: true });
        if (temp && temp.id === g.id) temp = null;
        continue;
      }
      const linked = await linkKnown(g);
      await putOnline(g); sendInvites(store.games[g.id], linked);
      if (temp && temp.id === g.id) temp = null;
      done.push(`"${g.name}"`);
    } catch (e) { notice(t("upload.fail", { name: g.name, msg: saveFail(e) })); }
  }
  saveLocal();
  if (done.length) notice(t("upload.done", { names: done.join(", ") }));
}
function watchCurrent() {
  if (cloud.unsubGame) { cloud.unsubGame(); cloud.unsubGame = null; }
  const g = current();
  if (!g || !g.cloud || !cloud.on || !cloud.user) return;
  const id = g.id;
  cloud.unsubGame = gref(id).onSnapshot(snap => {
    if (!snap.exists) {
      // spel is verwijderd: vergeten, en alleen melden als je in dat spel aan het kijken was
      const inGame = !!GAME_VIEWS[currentView()];
      delete store.games[id];
      if (store.currentId === id) { store.currentId = null; saveLocal(); }
      if (cloud.unsubGame) { cloud.unsubGame(); cloud.unsubGame = null; }
      if (inGame) { notice(t("cloud.gone")); go("spellen"); }
      render(); return;
    }
    const to = snap.data().movedTo;
    if (to) { delete store.games[id]; if (store.currentId === id) { store.currentId = null; saveLocal(); joinGame(to); } return; }
    notifyNew(store.games[id], snap.data());
    store.games[id] = normalize({ ...snap.data(), id, cloud: true });
    saveLocal(); render();
  }, e => notice(t("cloud.readFail", { msg: errText(e) })));
}
async function joinGame(id) {
  if (!cloud.on) { notice(t("cloud.off")); return; }
  if (!cloud.user) { cloud.pendingJoin = id; needLogin("login.toOpen"); return; }
  try {
    const ref = gref(id);
    const snap = await ref.get();
    if (!snap.exists) { notice(t("join.gone")); return; }
    if (snap.data().movedTo) { joinGame(snap.data().movedTo); return; }
    if (!(snap.data().members || []).includes(cloud.user.uid)) await ref.update({ members: firebase.firestore.FieldValue.arrayUnion(cloud.user.uid) });
    store.games[id] = normalize({ ...snap.data(), id, cloud: true });
    openGame(id);
    notice(t("join.done", { name: store.games[id].name }));
  } catch (e) { notice(t("join.fail", { msg: errText(e) })); }
}
// ---------- Uitnodigingen voor een spel ----------
// invites/<spel>_<uid>: de ontvanger ziet hem op zijn startpagina en kan accepteren (spel komt in Mijn spellen) of weigeren.
const invRef = id => col("invites").doc(id);
// In de testversie gaan er geen echte uitnodigingen uit, behalve naar de beheerder zelf
function sendInvites(g, linked) {
  if (!cloud.user || !linked.length) return;
  if (IS_TEST) {
    const skip = linked.filter(x => !ADMIN_UIDS.includes(x.uid));
    linked = linked.filter(x => ADMIN_UIDS.includes(x.uid));
    if (skip.length) notice(t("inv2.testSkip", { names: skip.map(x => (g.players.find(p => p.id === x.player) || {}).name).join(", ") }));
    if (!linked.length) return;
  }
  const from = cloud.user.displayName || (cloud.user.email || "").split("@")[0] || "";
  linked.forEach(x => invRef(g.id + "_" + x.uid).set({
    to: x.uid, from: cloud.user.uid, fromName: from.slice(0, 60), game: g.id, gameName: String(g.name || "").slice(0, 60), player: x.player, at: Date.now(),
  }).catch(e => notice(t("inv2.sendFail", { msg: errText(e) }))));
  notice(t("inv2.sent", { n: linked.length, names: linked.map(x => (g.players.find(p => p.id === x.player) || {}).name).join(", ") }));
}
let invites = [];
// Spellen waarin jij als speler met je account staat, maar waar je nog geen deelnemer van bent:
// automatisch toevoegen aan je lijst (zo tellen de scores ook mee in je profiel en ranglijst).
// Daarnaast: bij je eigen spellen de lijst met accounts (uids) bijwerken als die ontbreekt of niet klopt.
const uidsFixed = new Set();
async function autoJoinLinked() {
  const u = cloud.user; if (!u) return;
  const added = [];
  try {
    const qs = await col("games").where("uids", "array-contains", u.uid).limit(50).get();
    for (const d of qs.docs) {
      const x = d.data();
      if ((x.members || []).includes(u.uid) || x.movedTo) continue;
      try {
        await gref(d.id).update({ members: firebase.firestore.FieldValue.arrayUnion(u.uid) });
        store.games[d.id] = normalize({ ...x, members: [...(x.members || []), u.uid], id: d.id, cloud: true });
        added.push(x.name || "?");
        col("invites").doc(d.id + "_" + u.uid).delete().catch(() => {});
      } catch (e) {}
    }
  } catch (e) {}
  Object.values(store.games).forEach(g => {
    if (!g.cloud || uidsFixed.has(g.id)) return;
    uidsFixed.add(g.id);
    const want = playerUids(g);
    if (JSON.stringify(want) !== JSON.stringify(g.uids || [])) gref(g.id).update({ uids: want }).catch(() => {});
  });
  if (added.length) { saveLocal(); render(); loadInvites(); notice(t("aj.added", { names: added.map(n => `"${n}"`).join(", ") })); }
}
async function loadInvites() {
  invites = [];
  if (cloud.user) {
    try { invites = (await col("invites").where("to", "==", cloud.user.uid).limit(20).get()).docs.map(d => ({ id: d.id, ...d.data() })); } catch (e) {}
    invites = invites.filter(v => !store.games[v.game]); // al in je lijst? dan niet meer tonen
  }
  renderInvites();
}
function renderInvites() {
  const box = $("invBox"); box.hidden = !invites.length;
  box.innerHTML = invites.map(v => `<div class="invcard"><p><b>${esc(t("inv2.title", { name: v.fromName || "?" }))}</b><span>${esc(t("inv2.text", { game: v.gameName || "?" }))}</span></p>
    <div class="gbtns"><button type="button" class="no" data-id="${esc(v.id)}">${esc(t("inv2.no"))}</button><button type="button" class="primary yes" data-id="${esc(v.id)}">${esc(t("inv2.yes"))}</button></div></div>`).join("");
  box.querySelectorAll("button.yes").forEach(b => b.onclick = async () => {
    const v = invites.find(x => x.id === b.dataset.id); if (!v) return;
    b.disabled = true;
    await joinGame(v.game);
    invRef(v.id).delete().catch(() => {});
    invites = invites.filter(x => x.id !== v.id); renderInvites();
  });
  box.querySelectorAll("button.no").forEach(b => b.onclick = () => {
    invRef(b.dataset.id).delete().catch(() => {});
    invites = invites.filter(x => x.id !== b.dataset.id); renderInvites(); notice(t("inv2.declined"));
  });
}

// uids = de accounts van de spelers in het spel; zo vinden zij het spel en komt het vanzelf in hun lijst
const playerUids = d => [...new Set((d.players || []).map(p => p.uid).filter(Boolean))].sort();
async function putOnline(g) {
  const data = clone(g); delete data.cloud; delete data.id; data.uids = playerUids(data);
  data.owner = cloud.user.uid; data.ownerName = cloud.user.displayName || cloud.user.email || ""; data.members = [cloud.user.uid]; data.updated = Date.now();
  await gref(g.id).set(data);
  store.games[g.id] = normalize({ ...data, id: g.id, cloud: true });
}

// Elke wijziging loopt via mutate: online via een transactie op de nieuwste versie, anders in het geheugen
function mutate(fn) {
  touchActive(); // scoren of opslaan telt als actief
  const g = current(); if (!g) return;
  if (g.cloud) {
    if (!cloud.on || !cloud.user) { needLogin("login.toEdit"); return; }
    fn(g); render();
    const ref = gref(g.id);
    // zonder verbinding: de lokale stand wegschrijven; Firebase verstuurt hem zodra er weer bereik is
    const offlineSave = () => {
      const out = clone(g); delete out.cloud; delete out.id; out.updated = Date.now(); out.uids = playerUids(out);
      out.lockedN = Math.max(Number(g.lockedN) || 0, lockedTail(out.sessions));
      ref.set(out).catch(e => notice(saveFail(e)));
    };
    if (!navigator.onLine) { offlineSave(); return; }
    cloud.db.runTransaction(async tr => {
      const s = await tr.get(ref);
      if (!s.exists) throw new Error("not found");
      const raw = s.data();
      const d = normalize({ ...JSON.parse(JSON.stringify(raw)), id: g.id });
      const before = new Set(d.sessions.map(x => x.id));
      fn(d); d.updated = Date.now();
      const out = clone(d); delete out.cloud; delete out.id;
      // Niet de maker? Dan blijven bestaande sessies precies zoals ze online staan; alleen nieuwe sessies komen erbij.
      const old = Array.isArray(raw.sessions) ? raw.sessions : [];
      if (raw.owner !== cloud.user.uid) {
        out.sessions = [...out.sessions.filter(x => !before.has(x.id)), ...old];
      }
      // vastgezette sessies (de staart) precies laten zoals ze online staan
      const keep = Math.min(Number(raw.lockedN) || 0, old.length);
      if (keep) {
        const tail = old.slice(old.length - keep), ids = new Set(tail.map(x => x && x.id));
        out.sessions = [...out.sessions.filter(x => !ids.has(x.id)), ...tail];
      }
      out.lockedN = Math.max(keep, lockedTail(out.sessions));
      out.uids = playerUids(out);
      tr.set(ref, out);
    }).catch(e => { if (e && e.code === "unavailable") offlineSave(); else notice(saveFail(e)); });
  } else {
    fn(g); g.updated = Date.now(); if (g !== temp) saveLocal(); render();
  }
}

// ---------- Navigatie ----------
const GAME_VIEWS = { stand: "board", sessies: "viewMatches", ranglijst: "viewRank" };
const ALL_VIEWS = ["start", "spellen", "statistieken", "clubs", "vrienden", "instellingen", "faq", "beheer", ...Object.keys(GAME_VIEWS)];
// beheer: alleen voor de maker van de app (zelfde ID staat in de Firebase-regels)
const ADMIN_UIDS = ["FEgElvIL86RqnxvSyQQ1ZDyJNwn2"];
const isAdmin = () => !!(cloud.user && ADMIN_UIDS.includes(cloud.user.uid));
const LOGIN_VIEWS = ["statistieken", "clubs", "vrienden", "instellingen", "faq"]; // alleen voor ingelogde gebruikers
function currentView() {
  let h = location.hash.slice(1); if (h === "wedstrijden") h = "sessies";
  if (/^speler-[A-Za-z0-9_-]{1,128}$/.test(h)) return cloud.user ? "speler" : "start";
  if (!ALL_VIEWS.includes(h)) return "start";
  if (LOGIN_VIEWS.includes(h) && !cloud.user) return "start";
  if (h === "beheer" && !isAdmin()) return "start";
  if (GAME_VIEWS[h] && !current()) return "spellen";
  return h;
}
const go = v => { if (location.hash !== "#" + v) location.hash = "#" + v; else route(); };
let menuOpen = false;
function setMenu(open) { menuOpen = !!open; route(); if (menuOpen) window.scrollTo({ top: 0, behavior: "smooth" }); }
function route() {
  const v = currentView(), g = current(), inGame = !!GAME_VIEWS[v];
  if (!$("notice").hidden && v !== noticeView) { if (Date.now() - noticeAt < 150) noticeView = v; else notice(""); }
  $("viewStart").hidden = v !== "start";
  $("viewGames").hidden = v !== "spellen";
  $("viewPlayer").hidden = v !== "speler";
  $("viewClubs").hidden = v !== "clubs";
  $("viewFriends").hidden = v !== "vrienden";
  $("viewStats").hidden = v !== "statistieken";
  $("viewSettings").hidden = v !== "instellingen";
  const wasFaq = !$("viewFaq").hidden; $("viewFaq").hidden = v !== "faq";
  if (v === "faq" && !wasFaq) prepRequest();
  const wasAdmin = !$("viewAdmin").hidden; $("viewAdmin").hidden = v !== "beheer";
  if (v === "beheer" && !wasAdmin) renderAdmin();
  document.querySelectorAll(".menulinks a[data-view]").forEach(a => {
    if (a.dataset.view === v) a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current");
    a.hidden = (LOGIN_VIEWS.includes(a.dataset.view) && !cloud.user) || (a.dataset.view === "beheer" && !isAdmin());
  });
  if (v === "clubs") loadClubs();
  Object.entries(GAME_VIEWS).forEach(([k, id]) => { $(id).hidden = k !== v; });
  $("tabs").hidden = !inGame;
  // naam van het open spel bovenaan, boven Stand / Sessies / Ranglijst
  $("gameHead").hidden = !inGame || !current();
  if (current()) $("gameHeadName").textContent = current().name;
  $("unsavedBox").hidden = !(inGame && g && !g.cloud); // boven de tabs: dit spel wordt niet bewaard
  if (!$("unsavedBox").hidden) {
    // niet ingelogd: inloggen en opslaan; wel ingelogd (spel stond al open): zelf kiezen tussen opslaan en weggooien
    $("unsavedText").textContent = t(cloud.user ? "unsaved.bannerIn" : "unsaved.banner");
    $("unsavedLogin").textContent = t(cloud.user ? "unsaved.save" : "unsaved.login");
    $("unsavedDiscard").hidden = !cloud.user;
    if (!discardArmed) $("unsavedDiscard").textContent = t("unsaved.discard");
  }
  document.querySelectorAll(".tabs a").forEach(a => { if (a.dataset.view === v) a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current"); });
  // gegevens overzetten: alleen voor wie het spel heeft gemaakt
  $("transfer").hidden = v !== "stand" || !(g && g.cloud && cloud.user && g.owner === cloud.user.uid);
  $("menuPanel").hidden = !menuOpen;
  $("thisGame").hidden = true; // spelbeheer staat bij Mijn spellen
  // het menu is er alleen voor wie is ingelogd
  if (!cloud.user) menuOpen = false;
  $("openMenu").hidden = !cloud.user;
  $("menuPanel").hidden = !menuOpen;
  $("openMenu").setAttribute("aria-expanded", String(menuOpen));
  document.body.classList.toggle("menu-open", menuOpen);
  if (!GAME_VIEWS[v] && !$("playMode").hidden) closePlayMode();
  syncWake();
}
window.addEventListener("hashchange", () => { menuOpen = false; render(); if (currentView() === "speler") renderPlayer(location.hash.slice(8)); window.scrollTo({ top: 0 }); });
$("openMenu").onclick = () => setMenu(!menuOpen);
// de titel gaat altijd naar de startpagina
document.querySelector("h1 .home").addEventListener("click", e => {
  e.preventDefault(); menuOpen = false; notice("");
  if (location.hash !== "#start") location.hash = "#start"; else render();
  window.scrollTo({ top: 0, behavior: "smooth" });
});
$("closeMenu").onclick = () => setMenu(false);
document.querySelectorAll(".menulinks a").forEach(a => a.addEventListener("click", () => { menuOpen = false; setTimeout(render, 0); }));
$("langBtn").onclick = () => {
  lang = lang === "nl" ? "en" : "nl";
  try { localStorage.setItem("padel-lang", lang); } catch (e) {}
  notice(""); applyStatic(); renderAccount(); ngRelabel(); rnRelabel(); if (!$("newGame").hidden) ngRefresh(); render();
};

// ---------- Meldingen en account ----------
// een melding hoort bij de pagina waar hij verschijnt; ga je naar een andere pagina, dan verdwijnt hij
let noticeView = "", noticeAt = 0;
function notice(msg) { $("noticeText").textContent = msg || ""; $("notice").hidden = !msg; noticeView = currentView(); noticeAt = Date.now(); }
$("noticeClose").onclick = () => notice("");
function needLogin(whatKey) {
  notice(t("login.need", { what: t(whatKey) }));
  go("start"); window.scrollTo({ top: 0, behavior: "smooth" });
}
// account verwijderen staat bij Instellingen; eerste tik vraagt bevestiging
let delArmed = false;
function resetDel() { delArmed = false; $("delAcct").disabled = false; $("delAcct").textContent = t("acct.delete"); $("acctMsg").textContent = ""; }
$("delAcct").onclick = async () => {
  if (!cloud.user) return;
  if (!delArmed) {
    delArmed = true; $("delAcct").textContent = t("acct.ask");
    const n = allGames().filter(g => g.cloud && g.owner === cloud.user.uid).length;
    $("acctMsg").textContent = n ? t("acct.warn", { n: nn(n, "n.spel", "n.spellen") }) : t("acct.warn0");
    return;
  }
  $("delAcct").disabled = true;
  const ok = await deleteAccount();
  if (!ok) { delArmed = false; $("delAcct").disabled = false; $("delAcct").textContent = t("acct.delete"); }
};

// elk zoekveld krijgt een × om de tekst te wissen
["clubSearch", "acQuery", "playerSearch"].forEach(id => {
  const inp = $(id); if (!inp) return;
  const wrap = document.createElement("span"); wrap.className = "clrwrap" + (inp.classList.contains("psearch") ? " full" : "");
  inp.parentNode.insertBefore(wrap, inp); wrap.appendChild(inp);
  const x = document.createElement("button"); x.type = "button"; x.className = "clr"; x.textContent = "×"; x.hidden = true;
  x.setAttribute("aria-label", t("clr.label")); wrap.appendChild(x);
  const sync = () => { x.hidden = !inp.value; };
  inp.addEventListener("input", sync); inp.addEventListener("change", sync);
  x.onclick = () => { inp.value = ""; sync(); inp.dispatchEvent(new Event("input", { bubbles: true })); if (id === "acQuery") { $("acResults").innerHTML = ""; $("acSource").textContent = ""; } inp.focus(); };
});

// elke melding krijgt een × om hem weg te klikken
const MSG_SEL = "#toolMsg,#acMsg,#plMsg,#editMsg,#ngMsg,#saveMsg,#transferMsg,#acctMsg,.loginmsg";
function syncCloser(el) {
  const b = el.querySelector(":scope > .mclose");
  const txt = [...el.childNodes].filter(n => n !== b).map(n => n.textContent).join("").trim();
  if (txt && !b) {
    const x = document.createElement("button"); x.type = "button"; x.className = "mclose"; x.textContent = "×";
    x.setAttribute("aria-label", t("nt.close"));
    x.onclick = () => { el.textContent = ""; if (el.id === "acctMsg") resetDel(); };
    el.classList.add("hasclose"); el.append(x);
  } else if (!txt && b) { b.remove(); el.classList.remove("hasclose"); }
}
new MutationObserver(ms => {
  const seen = new Set();
  for (const m of ms) {
    const n = m.target.nodeType === 1 ? m.target : m.target.parentElement;
    const el = n && n.closest(MSG_SEL); if (el) seen.add(el);
    m.addedNodes.forEach(a => { if (a.nodeType === 1) { if (a.matches(MSG_SEL)) seen.add(a); a.querySelectorAll(MSG_SEL).forEach(e => seen.add(e)); } });
  }
  seen.forEach(syncCloser);
}).observe(document.body, { childList: true, subtree: true, characterData: true });
document.querySelectorAll(MSG_SEL).forEach(syncCloser);

const GOOGLE_G = `<svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true"><path fill="#4285F4" d="M45.1 24.5c0-1.6-.1-3.1-.4-4.5H24v8.5h11.8c-.5 2.8-2.1 5.1-4.4 6.7v5.6h7.2c4.2-3.9 6.5-9.6 6.5-16.3z"/><path fill="#34A853" d="M24 46c6 0 11-2 14.6-5.3l-7.2-5.6c-2 1.3-4.5 2.1-7.4 2.1-5.7 0-10.6-3.9-12.3-9.1H4.3v5.8C7.9 41.1 15.4 46 24 46z"/><path fill="#FBBC05" d="M11.7 28.1c-.4-1.3-.7-2.7-.7-4.1s.3-2.8.7-4.1v-5.8H4.3C2.8 17.1 2 20.4 2 24s.8 6.9 2.3 9.9l7.4-5.8z"/><path fill="#EA4335" d="M24 10.8c3.2 0 6.1 1.1 8.4 3.3l6.3-6.3C35 4.2 30 2 24 2 15.4 2 7.9 6.9 4.3 14.1l7.4 5.8c1.7-5.2 6.6-9.1 12.3-9.1z"/></svg>`;
function renderAccount() {
  const a = $("account");
  $("acctBox").hidden = !cloud.on && !cloud.loading;
  if (cloud.loading) { a.innerHTML = `<button type="button" class="google big" disabled>${GOOGLE_G}${esc(t("login"))}</button>`; return; }
  if (!cloud.on) { a.innerHTML = ""; return; }
  if (cloud.user) {
    a.innerHTML = `<span class="who">${esc(t("loggedInAs"))} <b></b></span><button type="button" id="logoutBtn">${esc(t("logout"))}</button>`;
    a.querySelector("b").textContent = cloud.user.email || cloud.user.displayName || "Google";
    $("logoutBtn").onclick = logout;
    $("setWho").textContent = t("loggedInAs") + " " + (cloud.user.email || cloud.user.displayName || "Google");
    resetDel();
  } else {
    // lukt het snelle inloggen niet, dan verschijnt een tweede knop met de andere (Firebase-)manier
    a.innerHTML = `<button type="button" class="google big" id="loginBtn">${GOOGLE_G}${esc(t("login"))}</button>`
      + (cloud.loginFailed ? `<p class="hint warnmsg loginmsg" role="status">${esc(cloud.loginFailed)}</p><button type="button" id="loginAlt">${esc(t("login.alt"))}</button>` : "");
    $("loginBtn").onclick = () => login();
    if ($("loginAlt")) $("loginAlt").onclick = () => login(true);
  }
}

// ---------- Start / profiel ----------
function myStats() {
  // zelfde telling als de spelers-ranglijst: p = gespeelde wedstrijden, w = zelf gescoorde punten (PV),
  // l = punten van het andere duo (PT); gp blijft voor het winstpercentage
  const s0 = { p: 0, gp: 0, w: 0, l: 0, total: 0, linked: 0 };
  allGames().forEach(g => {
    s0.total++;
    const me = myPid(g); if (!me) return;
    s0.linked++;
    g.sessions.forEach(s => {
      const i = s.duos.findIndex(d => d.members.includes(me)); if (i < 0) return;
      const own = Number(s.scores[me]) || 0;
      s0.p++; s0.gp += Math.max(gamesPlayed(s), own); s0.w += own; s0.l += Number(s.teamScores[1 - i]) || 0;
    });
  });
  return s0;
}
// Statistieken over tijd: per sessie het winstpercentage, beste partner, winstreeks en onderlinge resultaten
function myTimeline() {
  const rows = [];
  allGames().forEach(g => {
    const me = myPid(g); if (!me) return;
    g.sessions.forEach(s => {
      const i = s.duos.findIndex(d => d.members.includes(me)); if (i < 0) return;
      const own = Number(s.scores[me]) || 0, gp = Math.max(gamesPlayed(s), own), r = matchResult(s);
      const partner = s.duos[i].members.find(x => x !== me);
      rows.push({ date: s.date, game: g.name, w: own, gp, res: r === -1 ? "d" : r === i ? "w" : "l",
        partner: partner ? pname(g, partner) : "", opp: duoName(g, s.duos[1 - i]) });
    });
  });
  return rows.sort((a, b) => String(a.date).localeCompare(String(b.date)));
}
function statsOf(rows) {
  const trend = rows.slice(-12).map(r => ({ d: r.date, p: r.gp ? Math.round(100 * r.w / r.gp) : 0 }));
  const by = {};
  rows.forEach(r => { if (!r.partner) return; const e = by[r.partner] = by[r.partner] || { name: r.partner, n: 0, w: 0, gp: 0 }; e.n++; e.w += r.w; e.gp += r.gp; });
  const parts = Object.values(by).filter(e => e.gp > 0);
  const best = parts.filter(e => e.n >= 2).sort((a, b) => b.w / b.gp - a.w / a.gp || b.n - a.n)[0] || parts.sort((a, b) => b.n - a.n)[0];
  let cur = 0, top = 0, run = 0;
  rows.forEach(r => { run = r.res === "w" ? run + 1 : 0; top = Math.max(top, run); });
  for (let k = rows.length - 1; k >= 0 && rows[k].res === "w"; k--) cur++;
  const h = {};
  rows.forEach(r => { const e = h[r.opp] = h[r.opp] || { name: r.opp, w: 0, d: 0, l: 0 }; e[r.res]++; });
  const h2h = Object.values(h).sort((a, b) => (b.w + b.d + b.l) - (a.w + a.d + a.l)).slice(0, 4);
  return { trend, best: best ? { name: best.name, n: best.n, p: Math.round(100 * best.w / best.gp) } : null, streak: { cur, top }, h2h };
}
// lijngrafiek van het winstpercentage per sessie (één reeks, dus geen legenda)
const TC = { W: 320, H: 150, L: 34, R: 40, T: 14, B: 26 };
function trendChart(trend) {
  if (!trend || trend.length < 2) return `<p class="hint">${esc(t("st.fewData"))}</p>`;
  const { W, H, L, R, T, B } = TC, n = trend.length;
  const x = k => L + (W - L - R) * (k / (n - 1)), y = p => T + (H - T - B) * (1 - p / 100);
  const day = d => { const z = new Date(d); return isNaN(z) ? "" : z.toLocaleDateString(locale(), { day: "numeric", month: "short" }); };
  const pts = trend.map((r, k) => [x(k), y(r.p)]);
  const line = pts.map((q, k) => (k ? "L" : "M") + q[0].toFixed(1) + " " + q[1].toFixed(1)).join(" ");
  const area = line + ` L${pts[n - 1][0].toFixed(1)} ${y(0)} L${pts[0][0].toFixed(1)} ${y(0)} Z`;
  const grid = [0, 50, 100].map(v => `<line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}" class="tc-grid"/><text x="${L - 6}" y="${y(v) + 4}" class="tc-ax" text-anchor="end">${v}%</text>`).join("");
  const last = trend[n - 1], lp = pts[n - 1];
  const edge = k => k <= 0 ? L : k >= n ? W - R : (pts[k - 1][0] + pts[k][0]) / 2;
  const hits = trend.map((r, k) => `<rect class="tc-hit" x="${edge(k).toFixed(1)}" y="${T}" width="${(edge(k + 1) - edge(k)).toFixed(1)}" height="${H - T - B}" data-k="${k}"/>`).join("");
  const rows = trend.map(r => `<tr><td>${esc(day(r.d))}</td><td>${r.p}%</td></tr>`).join("");
  return `<div class="tchart"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(t("st.aria", { n, p: last.p }))}">
    ${grid}<path d="${area}" class="tc-area"/><path d="${line}" class="tc-line"/>
    <line class="tc-cross" x1="0" x2="0" y1="${T}" y2="${H - B}" visibility="hidden"/>
    <circle class="tc-dot tc-hov" r="4" cx="0" cy="0" visibility="hidden"/>
    <circle class="tc-dot" r="4" cx="${lp[0].toFixed(1)}" cy="${lp[1].toFixed(1)}"/>
    <text x="${(lp[0] + 8).toFixed(1)}" y="${(lp[1] + 4).toFixed(1)}" class="tc-end">${last.p}%</text>
    <text x="${L}" y="${H - 6}" class="tc-ax">${esc(day(trend[0].d))}</text><text x="${W - R}" y="${H - 6}" class="tc-ax" text-anchor="end">${esc(day(last.d))}</text>
    ${hits}</svg><div class="tc-tip" hidden></div>
    <table class="sr-only"><caption>${esc(t("st.chart"))}</caption><tr><th>${esc(t("st.date"))}</th><th>%</th></tr>${rows}</table></div>`;
}
function wireChart(box, trend) {
  const svg = box.querySelector(".tchart svg"); if (!svg) return;
  const tip = box.querySelector(".tc-tip"), cross = svg.querySelector(".tc-cross"), hov = svg.querySelector(".tc-hov");
  const day = d => { const z = new Date(d); return isNaN(z) ? "" : z.toLocaleDateString(locale(), { day: "numeric", month: "long" }); };
  const { W, H, L, R, T, B } = TC, n = trend.length;
  const show = k => {
    const px = L + (W - L - R) * (k / (n - 1)), py = T + (H - T - B) * (1 - trend[k].p / 100);
    cross.setAttribute("x1", px); cross.setAttribute("x2", px); cross.setAttribute("visibility", "visible");
    hov.setAttribute("cx", px); hov.setAttribute("cy", py); hov.setAttribute("visibility", "visible");
    tip.hidden = false; tip.textContent = t("st.tip", { d: day(trend[k].d), p: trend[k].p });
    const box = tip.parentElement.getBoundingClientRect(), want = box.width * px / W - tip.offsetWidth / 2;
    tip.style.left = Math.max(4, Math.min(box.width - tip.offsetWidth - 4, want)) + "px";
  };
  const hide = () => { cross.setAttribute("visibility", "hidden"); hov.setAttribute("visibility", "hidden"); tip.hidden = true; };
  svg.querySelectorAll(".tc-hit").forEach(r => { r.addEventListener("pointerenter", () => show(+r.dataset.k)); r.addEventListener("pointerdown", () => show(+r.dataset.k)); });
  svg.addEventListener("pointerleave", hide);
}
function statsHtml(st) {
  if (!st) return "";
  const h2h = (st.h2h || []).map(e => `<li><span>${esc(t("st.vs", { name: e.name }))}</span><b>${e.w}–${e.d}–${e.l}</b></li>`).join("");
  return trendChart(st.trend) + `<ul class="pllist stl">
    ${st.best ? `<li><span>${esc(t("st.best"))}<small>${esc(t("st.bestSub", { n: nn(st.best.n, "n.session", "n.sessions") }))}</small></span><b>${esc(st.best.name)} · ${st.best.p}%</b></li>` : ""}
    <li><span>${esc(t("st.streak"))}<small>${esc(t("st.streakSub", { n: st.streak ? st.streak.top : 0 }))}</small></span><b>${st.streak ? st.streak.cur : 0}</b></li>
    </ul>${h2h ? `<p class="hint sth">${esc(t("st.h2h"))}</p><ul class="pllist stl">${h2h}</ul>` : ""}`;
}

function renderStart() {
  const u = cloud.user;
  $("profileIn").hidden = !u; $("profileOut").hidden = !!u;
  $("tryBox").hidden = !!u; $("menuManual").hidden = !u;
  if (!u) return;
  const name = u.displayName || (u.email || "").split("@")[0] || "";
  $("startTitle").textContent = t("start.hello", { name: name.split(" ")[0] });
  $("profAvatar").textContent = name.trim().charAt(0).toUpperCase();
  const s = myStats();
  $("myKpis").innerHTML = [[s.p, s.p === 1 ? "kpi.mPlayed1" : "kpi.mPlayed"], [s.w, "kpi.gWon"], [s.l, "kpi.gLost"]]
    .map(([n, k]) => `<div class="kpi"><b>${n}</b><span>${esc(t(k))}</span></div>`).join("");
  $("myNote").textContent = !s.total ? t("note.noGames") : !s.linked ? t("note.noClaim") : "";
  $("myNote").hidden = !$("myNote").textContent;
  const st = statsOf(myTimeline());
  $("myStatsBox").hidden = !st.trend.length; $("myStatsEmpty").hidden = !!st.trend.length;
  $("myStats").innerHTML = statsHtml(st); wireChart($("myStats"), st.trend);
  renderMates();
  renderNotify();
  renderSocial();
}
$("tryBtn").onclick = () => showNewGame();

// ---------- Baan boeken: doorlinken naar het boekingsplatform van de club ----------
const CLUBS = [
  { id: "terbregge", name: "Padelclub Terbregge", city: "Rotterdam", via: "Padelclub Rotterdam", url: "https://player.padelos.co/club/216886" },
  { id: "lakeseven", name: "Lake Seven", city: "Rotterdam", via: "KNLTB Meet & Play", url: "https://meetandplay.nl/club/77405" },
  { id: "racketsport", name: "Racket Sport Schiedam", city: "Schiedam", via: "KNLTB Meet & Play", url: "https://meetandplay.nl/club/88000" },
  { id: "vanvliet", name: "T.V. Van Vliet", city: "Schiedam", via: "KNLTB Meet & Play", url: "https://www.meetandplay.nl/club/76240" },
  { id: "padelcity", name: "Padel City Fletcher Airport", city: "Rotterdam", via: "Playtomic", url: "https://playtomic.com/clubs/padel-city-rotterdam" },
  { id: "solidhealth", name: "Solid Health Club", city: "Rotterdam", via: "Playtomic", url: "https://playtomic.com/clubs/sportpark-blijdorp" },
];
const BOOK_TAB = "padel-boeken"; // altijd hetzelfde aparte tabblad voor het boeken
// clubs die spelers zelf toevoegen staan in de collectie "clubs" (id "c:<docId>")
let userClubs = [], clubsLoaded = 0;
// clubs die je uit je eigen lijst hebt gehaald (standaardclubs en clubs van anderen); bewaard op dit apparaat en in plans/<uid>
let hiddenClubs = [];
try { hiddenClubs = JSON.parse(localStorage.getItem(LKEY + "-clubs-weg") || "[]"); } catch (e) { hiddenClubs = []; }
function saveHiddenLocal() { try { localStorage.setItem(LKEY + "-clubs-weg", JSON.stringify(hiddenClubs)); } catch (e) {} }
function setHidden(list) {
  hiddenClubs = [...new Set(list)].slice(0, 300); saveHiddenLocal();
  if (cloud.user) planRef(cloud.user.uid).set({ hiddenClubs }, { merge: true }).catch(e => notice(saveFail(e)));
}
const everyClub = () => [...CLUBS, ...userClubs];
const allClubs = () => everyClub().filter(c => !hiddenClubs.includes(c.id));
const findClub = id => everyClub().find(c => c.id === id);
const hostOf = u => { try { return new URL(u).hostname.replace(/^www\./, ""); } catch (e) { return ""; } };
async function loadClubs(force) {
  if (!cloud.user || (!force && Date.now() - clubsLoaded < 60e3)) return;
  clubsLoaded = Date.now();
  try {
    const toClub = (d, own) => ({ id: "c:" + d.id, doc: d.id, name: d.data().name, city: d.data().city || "", url: d.data().url, via: hostOf(d.data().url), by: own ? d.data().by : "", user: true });
    const qs = await col("clubs").limit(500).get();
    userClubs = qs.docs.map(d => toClub(d, true));
    if (IS_TEST) { // clubs uit de gewone app: wel tonen, niet verwijderen (alleen verbergen)
      const have = new Set(userClubs.map(c => c.id));
      try { (await cloud.db.collection("clubs").limit(500).get()).docs.forEach(d => { if (!have.has("c:" + d.id)) userClubs.push(toClub(d, false)); }); } catch (e) {}
    }
    userClubs = userClubs.filter(c => /^https:\/\//.test(c.url || ""));
  } catch (e) { userClubs = []; }
  renderBooking();
  if (!$("saveClubRow").hidden) clubOptions($("saveClub"), $("saveClub").value);
  if (!$("newGame").hidden) ngClubOptions();
}
const clubLink = c => `<div class="clubrow"><a class="club" href="${esc(c.url)}" target="${BOOK_TAB}" data-club="${esc(c.id)}"><span>${esc(c.name)}<small>${esc([c.city, t("book.via", { via: c.via })].filter(Boolean).join(" · "))}${c.user ? " · " + esc(t("cl.byPlayers")) : ""}</small></span><b>${esc(t("cl.book"))} ↗</b></a>${cloud.user ? `<button type="button" class="cdel" data-id="${esc(c.id)}" aria-label="${esc(t("cl.remove", { name: c.name }))}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg></button>` : ""}</div>
  <div class="cask" hidden data-for="${esc(c.id)}"><span>${esc(t(c.user && cloud.user && c.by === cloud.user.uid ? "cl.askOwn" : "cl.askHide", { name: c.name }))}</span><span class="gbtns"><button type="button" class="no">${esc(t("cancel"))}</button><button type="button" class="danger yes">${esc(t("cl.del"))}</button></span></div>`;
function renderBooking() {
  const q = norm($("clubSearch").value).trim();
  const cx = $("clubSearch").parentNode.querySelector(".clr"); if (cx) cx.hidden = !$("clubSearch").value;
  const list = allClubs().filter(c => !q || norm(c.name + " " + c.city + " " + c.via).includes(q)).sort((a, b) => a.name.localeCompare(b.name));
  $("clubList").innerHTML = list.length ? list.map(clubLink).join("") : `<p class="hint">${esc(t("cl.none"))}</p>`;
  $("clubList").querySelectorAll("a[data-club]").forEach(a => a.onclick = () => startBooking(a.dataset.club));
  $("clubList").querySelectorAll("button.cdel").forEach(b => b.onclick = () => {
    const ask = $("clubList").querySelector(`.cask[data-for="${CSS.escape(b.dataset.id)}"]`);
    $("clubList").querySelectorAll(".cask").forEach(x => { if (x !== ask) x.hidden = true; });
    ask.hidden = !ask.hidden;
    ask.querySelector(".no").onclick = () => { ask.hidden = true; };
    ask.querySelector(".yes").onclick = async () => {
      const c = findClub(b.dataset.id); if (!c) return;
      if (c.user && cloud.user && c.by === cloud.user.uid) { // eigen toegevoegde club: echt verwijderen
        try { await col("clubs").doc(c.doc).delete(); } catch (e) { notice(saveFail(e)); return; }
        await loadClubs(true);
      } else setHidden([...hiddenClubs, c.id]); // standaardclub of club van een ander: alleen uit jouw lijst
      renderBooking(); notice(t("cl.removed", { name: c.name }));
    };
  });
  const nh = hiddenClubs.filter(id => everyClub().some(c => c.id === id)).length;
  $("clubRestore").hidden = !nh; $("clubRestore").textContent = t("cl.restoreAll", { n: nh });
  $("clubGoogle").hidden = q.length < 2;
  if (q.length >= 2) { $("clubGoogle").href = "https://www.google.com/search?q=" + encodeURIComponent("padel " + $("clubSearch").value.trim() + " baan reserveren"); $("clubGoogle").textContent = t("cl.google", { q: $("clubSearch").value.trim() }); }
  const g = current(), c = g && findClub(g.club);

}
$("clubSearch").oninput = () => renderBooking();
$("clubRestore").onclick = () => { setHidden([]); renderBooking(); notice(t("cl.restoredAll")); };
// Club zoeken bij "Club toevoegen": met Google (Places API, als googlePlacesKey in firebase-config.js staat),
// anders met OpenStreetMap. Kiezen vult naam, plaats en website in; de speler hoeft geen link te plakken.
const placesKey = () => (window.PADEL_FIREBASE || {}).googlePlacesKey || "";
async function searchPlaces(q) {
  if (placesKey()) try {
    const r = await fetch("https://places.googleapis.com/v1/places:searchText", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Goog-Api-Key": placesKey(),
        "X-Goog-FieldMask": "places.displayName,places.formattedAddress,places.websiteUri,places.googleMapsUri,places.addressComponents" },
      body: JSON.stringify({ textQuery: /padel/i.test(q) ? q : "padel " + q, languageCode: "nl", regionCode: "NL", maxResultCount: 8 }),
    });
    if (!r.ok) throw new Error("Google " + r.status);
    const j = await r.json();
    return { src: "Google", list: (j.places || []).map(p => {
      const city = ((p.addressComponents || []).find(c => (c.types || []).includes("locality")) || {}).longText || "";
      return { name: (p.displayName || {}).text || "", address: p.formattedAddress || "", city, url: p.websiteUri || p.googleMapsUri || "" };
    }) };  } catch (e) { console.warn("Google-zoeken mislukt, OpenStreetMap gebruikt", e); }
  const u = "https://nominatim.openstreetmap.org/search?format=jsonv2&addressdetails=1&extratags=1&limit=8&countrycodes=nl,be&q=" + encodeURIComponent(/padel/i.test(q) ? q : "padel " + q);
  const r = await fetch(u, { headers: { "Accept-Language": "nl" } });
  if (!r.ok) throw new Error("OpenStreetMap " + r.status);
  const j = await r.json();
  return { src: "OpenStreetMap", list: j.map(p => {
    const a = p.address || {}, x = p.extratags || {};
    const city = a.city || a.town || a.village || a.municipality || "";
    return { name: p.name || String(p.display_name || "").split(",")[0], address: [a.road && (a.road + (a.house_number ? " " + a.house_number : "")), city].filter(Boolean).join(", "),
      city, url: x.website || x["contact:website"] || x.url || "" };
  }).filter(p => p.name) };
}
let acFound = [];
// staat deze club al in de lijst? Vergelijkt de naam (zonder woorden als "padel" en "club" en zonder de plaats) en de website
const CLUB_WORDS = new Set(["padel", "padelclub", "padelcentrum", "club", "de", "het", "van", "the", "tv", "tennisvereniging", "tennis", "sport", "sports", "racket", "en", "and", "nl", "bv"]);
const clubKey = c => { const city = norm(c.city || "").trim(); return norm(c.name || "").split(/[^a-z0-9]+/).filter(w => w && !CLUB_WORDS.has(w) && w !== city); };
const clubUrlKey = u => { try { const x = new URL(u); return /google\./.test(x.hostname) ? "" : x.hostname.replace(/^www\./, "") + x.pathname.replace(/\/+$/, ""); } catch (e) { return ""; } };
function findDupClub(c, incHidden) {
  const a = clubKey(c), full = norm(c.name || "").replace(/[^a-z0-9]/g, ""), u = clubUrlKey(c.url || "");
  return (incHidden ? everyClub() : allClubs()).find(x => {
    if (u && clubUrlKey(x.url) === u) return true;
    if (full && norm(x.name).replace(/[^a-z0-9]/g, "") === full) return true;
    const b = clubKey(x); if (!a.length || !b.length) return false;
    return a.every(w => b.includes(w)) || b.every(w => a.includes(w));
  }) || null;
}
$("acSearchForm").onsubmit = async e => {
  e.preventDefault();
  const q = $("acQuery").value.trim(); if (q.length < 2) return;
  $("acResults").innerHTML = `<p class="hint">${esc(t("ct.busy"))}</p>`; $("acSource").textContent = "";
  try {
    const res = await searchPlaces(q); acFound = res.list;
    $("acSource").textContent = t("cl.src", { src: res.src });
    $("acResults").innerHTML = acFound.length ? acFound.map((p, k) => { const d = findDupClub(p); return `<div class="sres"><span><b>${esc(p.name)}</b><small>${esc(p.address)}</small></span>${d ? `<span class="sdup">${esc(t("cl.exists"))}</span>` : `<button type="button" class="primary" data-k="${k}">${esc(t("cl.pick"))}</button>`}</div>`; }).join("")
      : `<p class="hint">${esc(t("cl.noneFound"))}</p>`;
    $("acResults").querySelectorAll("button[data-k]").forEach(b => b.onclick = () => {
      const p = acFound[+b.dataset.k];
      $("acName").value = p.name.slice(0, 60); $("acCity").value = (p.city || "").slice(0, 40);
      $("acUrl").value = /^https?:\/\//.test(p.url) ? p.url.replace(/^http:/, "https:").slice(0, 300) : "";
      $("addClubForm").hidden = false; $("acResults").innerHTML = ""; $("acSource").textContent = "";
      $("acName").focus();
    });
  } catch (err) { $("acResults").innerHTML = `<p class="hint">${esc(t("cl.searchFail"))}</p>`; }
  $("addClubForm").hidden = false;
};
$("addClubForm").onsubmit = async e => {
  e.preventDefault();
  const name = $("acName").value.trim(), city = $("acCity").value.trim(), url = $("acUrl").value.trim();
  if (!name) { $("acMsg").textContent = t("cl.invalidName"); return; }
  let link = url.replace(/^http:/, "https:");
  if (link && !/^https:\/\/[^\s]+\.[^\s]+$/.test(link)) { $("acMsg").textContent = t("cl.invalid"); return; }
  if (!link) link = "https://www.google.com/search?q=" + encodeURIComponent(name + " " + city + " padel baan reserveren");
  if (!cloud.user) return;
  const dup = findDupClub({ name, city, url: link }, true);
  if (dup && hiddenClubs.includes(dup.id)) { // stond in de lijst maar was weggehaald: terugzetten in plaats van dubbel toevoegen
    setHidden(hiddenClubs.filter(x => x !== dup.id));
    $("acMsg").textContent = ""; $("addClubForm").reset(); $("addClubForm").hidden = true; $("acQuery").value = ""; $("addClubForm").closest("details").open = false;
    $("clubSearch").value = dup.name; renderBooking(); notice(t("cl.restored", { name: dup.name })); return;
  }
  if (dup) { $("acMsg").textContent = t("cl.dup", { name: dup.name }); return; }
  try {
    await col("clubs").add({ name: name.slice(0, 60), city: city.slice(0, 40), url: link.slice(0, 300), by: cloud.user.uid, at: Date.now() });
    $("acMsg").textContent = ""; $("addClubForm").reset(); $("addClubForm").hidden = true; $("acQuery").value = ""; $("addClubForm").closest("details").open = false;
    $("clubSearch").value = name; await loadClubs(true); notice(t("cl.added", { name }));
  } catch (err) { $("acMsg").textContent = saveFail(err); }
};

// Na het boeken: terug in de app vragen of er geboekt is, en dan een geplande sessie met club en datum aanmaken.
// (Een website kan niet zien wat er op de boekingssite gebeurt; daarom vraagt de app het bij terugkomst.)
function startBooking(clubId) {
  try { localStorage.setItem("padel-booking", JSON.stringify({ club: clubId, at: Date.now(), game: store.currentId || "" })); } catch (e) {}
}
function pendingBooking() {
  try { const b = JSON.parse(localStorage.getItem("padel-booking") || "null"); return b && Date.now() - b.at < 3 * 3600e3 ? b : null; } catch (e) { return null; }
}
const pad2 = n => String(n).padStart(2, "0");
function askBooking() {
  const b = pendingBooking(); if (!b || !$("bookAsk").hidden || !cloud.user) return;
  if (Date.now() - b.at < 4000) return; // net vertrokken, nog niet terug
  const club = findClub(b.club); if (!club) return;
  const games = allGames();
  $("bookAskText").textContent = t("bk.ask", { name: club.name });
  $("bkGame").innerHTML = `<option value="">${esc(t("bk.noGameOpt"))}</option>` + games.map(g => `<option value="${esc(g.id)}">${esc(g.name)}</option>`).join("")
    + `<option value="__new">${esc(t("bk.newGame"))}</option>`;
  const pick = games.find(g => g.id === b.game) || games.find(g => g.club === b.club);
  $("bkGame").value = pick ? pick.id : "";
  $("bkGameRow").hidden = false; $("bkNewHint").hidden = true;
  const d = new Date(); d.setMinutes(0, 0, 0); d.setHours(d.getHours() + 1);
  $("bkDate").value = `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
  $("bkTime").value = `${pad2(Math.max(d.getHours(), 9))}:00`;
  $("bkDur").value = "90";
  $("bookAsk").hidden = false; $("bkDate").focus();
}
const closeBookAsk = () => { $("bookAsk").hidden = true; try { localStorage.removeItem("padel-booking"); } catch (e) {} };
$("bkNo").onclick = closeBookAsk;
$("bkClose").onclick = closeBookAsk;
$("bkGame").onchange = () => { $("bkNewHint").hidden = $("bkGame").value !== "__new"; };
let pendingPlan = null; // boeking die wacht op een nieuw spel
$("bkYes").onclick = () => {
  const b = pendingBooking(), club = b && findClub(b.club), id = $("bkGame").value;
  if (!club || !$("bkDate").value) return;
  const when = new Date($("bkDate").value + "T" + ($("bkTime").value || "20:00"));
  if (isNaN(when)) return;
  const dur = [60, 90, 120].includes(+$("bkDur").value) ? +$("bkDur").value : 90;
  const entry = { id: rid(8), club: club.id, clubName: club.name, date: when.toISOString(), dur, by: cloud.user ? cloud.user.uid : "", byName: cloud.user ? (cloud.user.displayName || "").split(" ")[0] : "" };
  closeBookAsk();
  if (id === "__new") { // nieuw spel: eerst aanmaken, daarna de boeking erin zetten
    pendingPlan = entry;
    showNewGame();
    $("ngName").value = ""; $("ngPlanHint").hidden = false;
    $("ngPlanHint").textContent = t("bk.ngHint", { name: club.name, when: whenText(entry.date, entry.dur) });
    setTimeout(() => $("ngName").focus(), 50);
    return;
  }
  if (!id) { // geen spel: in je eigen planning
    myPlans = [...myPlans, entry].sort((p, q) => String(p.date).localeCompare(String(q.date)));
    saveMyPlans(); go("start"); render();
    notice(t("bk.done", { name: club.name, when: whenText(entry.date, entry.dur) }));
    return;
  }
  if (store.currentId !== id) openGame(id);
  mutate(x => {
    const keep = Array.isArray(x.planned) ? x.planned : [];
    x.planned = [...keep, entry].sort((p, q) => String(p.date).localeCompare(String(q.date)));
  });
  go("stand");
  notice(t("bk.done", { name: club.name, when: whenText(entry.date, entry.dur) }));
};
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") setTimeout(askBooking, 300); });
window.addEventListener("focus", () => setTimeout(askBooking, 300));
// datum en tijd, met eindtijd als de padelduur bekend is ("do 18 dec 19:00–20:30")
const whenText = (iso, dur) => {
  const d = new Date(iso); if (isNaN(d)) return "";
  const hm = x => x.toLocaleTimeString(locale(), { hour: "2-digit", minute: "2-digit" });
  return d.toLocaleDateString(locale(), { weekday: "short", day: "numeric", month: "short" }) + " " + hm(d) + (dur ? "–" + hm(new Date(d.getTime() + dur * 60e3)) : "");
};
// Eigen planning (zonder spel): ingelogd in plans/<uid>, anders alleen op dit apparaat
let myPlans = [];
try { myPlans = JSON.parse(localStorage.getItem("padel-plans") || "[]"); } catch (e) { myPlans = []; }
const planRef = uid => col("plans").doc(uid);
async function loadMyPlans() {
  if (!cloud.user) return;
  try {
    const d = await planRef(cloud.user.uid).get(), online = d.exists ? (d.data().list || []) : [];
    if (d.exists && Array.isArray(d.data().hiddenClubs)) { hiddenClubs = d.data().hiddenClubs; saveHiddenLocal(); renderBooking(); }
    const ids = new Set(online.map(p => p.id)), local = myPlans.filter(p => !ids.has(p.id)); // lokaal ingeplande boekingen meenemen
    myPlans = [...online, ...local].sort((p, q) => String(p.date).localeCompare(String(q.date)));
    if (local.length) saveMyPlans();
  } catch (e) {}
  renderMyPlans();
}
function saveMyPlans() {
  myPlans = myPlans.slice(0, 50);
  try { localStorage.setItem("padel-plans", JSON.stringify(myPlans)); } catch (e) {}
  if (cloud.user) planRef(cloud.user.uid).set({ list: myPlans, updated: Date.now() }, { merge: true }).catch(e => notice(saveFail(e)));
  renderMyPlans();
}
function renderMyPlans() {
  const list = myPlans, box = $("myPlanned");
  box.hidden = !cloud.user || !list.length;
  box.querySelector("ul").innerHTML = list.map(p => `<li><span><b>${esc(planLabel(p))}</b><small>${esc(whenText(p.date, p.dur))}</small></span><button type="button" class="pdel" data-id="${esc(p.id)}" aria-label="${esc(t("bk.remove"))}">×</button></li>`).join("");
  box.querySelectorAll(".pdel").forEach(b => b.onclick = () => { myPlans = myPlans.filter(p => p.id !== b.dataset.id); saveMyPlans(); });
}

// ---------- Sessie starten vanuit Sessies: optioneel met padelclub, datum, tijd en duur ----------
// zonder entry: nieuwe sessie; met entry: een open sessie bewerken (kan tot de stand is opgeslagen)
let ssEditId = "";
function openSsForm(entry) {
  const g = current(); if (!g) return;
  ssEditId = entry ? entry.id : "";
  let d = entry ? new Date(entry.date) : new Date(Date.now() + 15 * 60e3);
  if (!entry) d.setMinutes(Math.floor(d.getMinutes() / 15) * 15, 0, 0);
  $("ssDate").value = `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
  $("ssTime").value = `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  ssShowTime();
  $("ssDur").value = String(entry && [60, 90, 120].includes(+entry.dur) ? entry.dur : 90); $("ssMsg").textContent = "";
  $("ssForm").querySelector("h3").textContent = t(entry ? "ss.editTitle" : "ss.title");
  $("ssForm").querySelector("button[type=submit]").textContent = t(entry ? "ss.save" : "ss.go");
  const gc = entry ? (entry.clubName || "") : (g.clubName || (findClub(g.club) || {}).name || "");
  $("ssClub").innerHTML = `<option value="">${esc(t("ss.noClubOpt"))}</option>` + allClubs().slice().sort((a, b) => a.name.localeCompare(b.name))
    .map(c => `<option value="${esc(c.id)}"${c.name === gc ? " selected" : ""}>${esc(c.name)}${c.city ? " · " + esc(c.city) : ""}</option>`).join("");
  $("ssClub").closest(".field").hidden = !cloud.user; if (!cloud.user) $("ssClub").value = "";
  $("ssForm").hidden = false; $("ssBtn").hidden = true; loadClubs();
  $("ssForm").scrollIntoView({ behavior: "smooth", block: "start" });
}
$("ssBtn").onclick = () => openSsForm();
$("ssCancel").onclick = () => { $("ssForm").hidden = true; ssEditId = ""; render(); };
$("ssForm").onsubmit = e => {
  e.preventDefault();
  const g = current(); if (!g || !canEditGame(g)) return;
  const when = new Date($("ssDate").value + "T" + ($("ssTime").value || "20:00"));
  if (!$("ssDate").value || isNaN(when)) { $("ssMsg").textContent = t("ss.needDate"); return; }
  const club = findClub($("ssClub").value), dur = [60, 90, 120].includes(+$("ssDur").value) ? +$("ssDur").value : 90;
  const old = ssEditId && (g.planned || []).find(p => p.id === ssEditId);
  const entry = { id: old ? old.id : rid(8), club: club ? club.id : "", clubName: club ? club.name : "", date: when.toISOString(), dur,
    by: old ? old.by : (cloud.user ? cloud.user.uid : ""), byName: old ? old.byName : (cloud.user ? (cloud.user.displayName || "").split(" ")[0] : "") };
  $("ssForm").hidden = true; ssEditId = "";
  mutate(x => { x.planned = [...(Array.isArray(x.planned) ? x.planned : []).filter(p => planActive(p) && p.id !== entry.id), entry].sort((p, q) => String(p.date).localeCompare(String(q.date))); });
  notice(t(old ? "ss.updated" : "ss.done", { name: planLabel(entry), when: whenText(entry.date, entry.dur) }));
};

// geplande sessies tonen (stand en sessies) en weghalen
// de eerste ingeplande sessie die al begonnen is of binnen 12 uur begint; die wordt gesloten met de volgende opgeslagen stand
// een open sessie vervalt 48 uur na de eindtijd (zelfde termijn als het vastzetten van opgeslagen sessies)
const planActive = p => { const at = new Date(p.date).getTime(); return isNaN(at) || at + ((Number(p.dur) || 90) * 60e3) + LOCK_MS > Date.now(); };
const planLabel = p => p.clubName || p.club || t("ss.noClub");
function openFirst(list) {
  return [...list].filter(planActive).sort((p, q) => String(p.date).localeCompare(String(q.date))).find(p => new Date(p.date).getTime() < Date.now() + 12 * 3600e3) || null;
}
function renderPlanned(g) {
  const list = (Array.isArray(g.planned) ? g.planned : []).filter(planActive).sort((p, q) => String(p.date).localeCompare(String(q.date)));
  $("ssBtn").hidden = !canEditGame(g) || !$("ssForm").hidden;
  const canDel = p => isOwn(g) || (cloud.user && p.by === cloud.user.uid) || !g.cloud;
  const del = p => canDel(p) ? `<button type="button" class="pdel" data-id="${esc(p.id)}" aria-label="${esc(t("bk.remove"))}">×</button>` : "";
  const by = p => p.byName ? " · " + esc(t("bk.by", { name: p.byName })) : "";
  const box = $("standPlanned"); box.hidden = !list.length;
  box.querySelector("ul").innerHTML = list.map(p => `<li><span><b>${esc(planLabel(p))}</b><small>${esc(whenText(p.date, p.dur))}${by(p)}</small></span>${del(p)}</li>`).join("");
  const mb = $("matchPlanned"); mb.hidden = !list.length;
  mb.querySelector("ul").innerHTML = list.map(p => {
    const started = new Date(p.date).getTime() < Date.now();
    return `<li class="opencard"><div class="ohead"><span class="obadge">${esc(t("os.open"))}</span><span class="oacts"><button type="button" class="oedit" data-id="${esc(p.id)}">${esc(t("m.edit"))}</button>${del(p)}</span></div>
      <b>${esc(planLabel(p))}</b><span class="owhen">${esc(whenText(p.date, p.dur))}${by(p)}</span>
      <small>${esc(t(started ? "os.waiting" : "os.planned"))}</small></li>`;
  }).join("");
  mb.querySelectorAll(".oedit").forEach(x => x.onclick = () => openSsForm(list.find(p => p.id === x.dataset.id)));
  [box, mb].forEach(b => b.querySelectorAll(".pdel").forEach(x => x.onclick = () => mutate(y => { y.planned = (y.planned || []).filter(p => p.id !== x.dataset.id); })));
}

// ---------- Spelers zoeken en volgen ----------
// Iedere geregistreerde speler is standaard vindbaar: met zijn naam in directory/<uid> en (als hash) zijn e-mailadres
// in emails/<hash>. Wie dat niet wil, zet het uit bij Instellingen › Privacy; die keuze staat in plans/<uid> (noSearch).
const dirRef = uid => col("directory").doc(uid); // eigen vermelding (in de testversie apart)
const folRef = uid => col("follows").doc(uid);
const norm = s => String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
// Zoekcodes bij een naam: het begin van elk woord (vanaf 2 letters) en elk stukje van 3 letters,
// zodat je een speler ook vindt als je 3 letters uit het midden van zijn naam typt ("ich" vindt Michel).
function nameTokens(name) {
  const words = norm(name).split(/[^a-z0-9]+/).filter(Boolean), pre = new Set(), tri = new Set();
  words.forEach(w => {
    for (let k = 2; k <= Math.min(w.length, 12); k++) pre.add(w.slice(0, k));
    for (let i = 0; i + 3 <= Math.min(w.length, 20); i++) tri.add(w.slice(i, i + 3));
  });
  return [...new Set([...pre, ...tri])].slice(0, 80);
}
cloud.follows = [];
async function loadSocial() {
  const u = cloud.user; if (!u) return;
  try {
    const d = await dirRef(u.uid).get(); cloud.findable = d.exists; cloud.searchName = d.exists ? d.data().name : "";
    // oudere vermelding zonder de 3-letterstukjes: bijwerken, dan vinden anderen je ook op een deel van je naam
    if (d.exists && cloud.searchName && JSON.stringify(d.data().tokens || []) !== JSON.stringify(nameTokens(cloud.searchName)))
      dirRef(u.uid).set({ name: cloud.searchName, tokens: nameTokens(cloud.searchName), updated: Date.now() }).catch(() => {});
  } catch (e) { cloud.findable = false; }
  try { const p = await planRef(u.uid).get(); cloud.optOut = p.exists && p.data().noSearch === true; } catch (e) { cloud.optOut = false; }
  if (!cloud.findable && !cloud.optOut && (u.displayName || u.email)) { cloud.findable = true; await saveFindable(); }
  try { const d = await folRef(u.uid).get(); cloud.follows = d.exists ? (d.data().list || []) : []; } catch (e) { cloud.follows = []; }
  setTimeout(backfillFollowNotes, 2000);
  renderSocial();
}
function renderSocial() {
  if (!cloud.user) return;
  $("findable").checked = !!cloud.findable;
  $("searchNameRow").hidden = !cloud.findable;
  if (document.activeElement !== $("searchName")) $("searchName").value = cloud.searchName || cloud.user.displayName || "";
  $("followList").innerHTML = cloud.follows.length ? cloud.follows.map(f => `<a class="mate" href="#speler-${esc(f.uid)}"><span class="avatar" aria-hidden="true">${esc((f.name || "?").charAt(0).toUpperCase())}</span>${esc(f.name || "?")}</a>`).join("")
    : `<p class="hint">${esc(t("fol.none"))}</p>`;
  // wie volgt jou? met een knop om terug te volgen
  const fl = followers();
  $("followerList").innerHTML = fl.length ? fl.map(f => {
    const back = cloud.follows.some(x => x.uid === f.uid);
    return `<div class="mate folrow"><a href="#speler-${esc(f.uid)}"><span class="avatar" aria-hidden="true">${esc((f.name || "?").charAt(0).toUpperCase())}</span>${esc(f.name || "?")}</a>${back ? `<small class="mutual">${esc(t("fol.mutualShort"))}</small>` : `<button type="button" class="folback" data-uid="${esc(f.uid)}" data-name="${esc(f.name)}">${esc(t("fn.back"))}</button>`}</div>`;
  }).join("") : `<p class="hint">${esc(t("fol.noFollowers"))}</p>`;
  $("followerList").querySelectorAll(".folback").forEach(b => b.onclick = () => toggleFollow(b.dataset.uid, b.dataset.name));
}
// Volgrelaties van vóór de volgmeldingen: maak de melding alsnog aan, zodat de ander ziet dat (en door wie) hij gevolgd wordt.
async function backfillFollowNotes() {
  const me = cloud.user; if (!me || !(cloud.follows || []).length) return;
  const name = (cloud.searchName || me.displayName || "").slice(0, 60);
  for (const f of cloud.follows) {
    if (f.uid === me.uid) continue;
    const ref = col("follownotes").doc(f.uid + "_" + me.uid);
    try { const d = await ref.get(); if (!d.exists) await ref.set({ to: f.uid, from: me.uid, fromName: name, at: Date.now() }); } catch (e) {}
  }
}
async function saveFindable() {
  const u = cloud.user; if (!u) return;
  const name = ($("searchName").value || cloud.searchName || u.displayName || (u.email || "").split("@")[0] || "").trim().slice(0, 40);
  try {
    if (cloud.findable && name) { await dirRef(u.uid).set({ name, tokens: nameTokens(name), updated: Date.now() }); cloud.searchName = name; }
    else await dirRef(u.uid).delete();
    await syncEmailLookup(cloud.findable && !!name, name);
  } catch (e) { notice(saveFail(e)); }
  cloud.pubKey = null; publishProfile(); renderSocial();
}
$("findable").onchange = () => {
  cloud.findable = $("findable").checked; cloud.optOut = !cloud.findable; saveFindable();
  if (cloud.user) planRef(cloud.user.uid).set({ noSearch: cloud.optOut }, { merge: true }).catch(() => {});
};
$("searchName").onchange = () => { if (cloud.findable) saveFindable(); };
async function toggleFollow(uid, name) {
  const me = cloud.user; if (!me || uid === me.uid) return;
  const has = cloud.follows.some(f => f.uid === uid);
  cloud.follows = has ? cloud.follows.filter(f => f.uid !== uid) : [...cloud.follows, { uid, name: String(name || "").slice(0, 40) }].slice(0, 200);
  renderSocial(); runSearch(true);
  try { await folRef(me.uid).set({ list: cloud.follows, updated: Date.now() }); }
  catch (e) { notice(saveFail(e)); }
  // de ander krijgt een melding (met de vraag of hij terug wil volgen); ontvolgen haalt de melding weer weg
  const nref = col("follownotes").doc(uid + "_" + me.uid);
  if (has) nref.delete().catch(() => {});
  else nref.set({ to: uid, from: me.uid, fromName: (cloud.searchName || me.displayName || "").slice(0, 60), at: Date.now() }).catch(() => {});
}
// ---------- Meldingen: iemand volgt je ----------
// follownotes/<jij>_<volger> blijft bestaan zolang iemand je volgt: zo weet de app wie je volgers zijn.
// Na sluiten krijgt hij seen: true en verdwijnt de kaart.
let followNotes = [], followerList = [];
const followers = () => followerList;
async function loadFollowNotes() {
  followNotes = []; followerList = [];
  if (cloud.user) try {
    const all = (await col("follownotes").where("to", "==", cloud.user.uid).limit(200).get()).docs.map(d => ({ id: d.id, ...d.data() }));
    followerList = all.map(n => ({ uid: n.from, name: n.fromName || "?" }));
    followNotes = all.filter(n => !n.seen);
  } catch (e) {}
  renderFollowNotes(); renderSocial();
}
function renderFollowNotes() {
  const box = $("folBox"); box.hidden = !followNotes.length;
  box.innerHTML = followNotes.map(n => {
    const back = (cloud.follows || []).some(f => f.uid === n.from);
    return `<div class="invcard folcard"><p><b>${esc(t("fn.title", { name: n.fromName || "?" }))}</b><span>${esc(t(back ? "fn.mutual" : "fn.ask", { name: n.fromName || "?" }))}</span></p>
      <div class="gbtns">${back ? `<button type="button" class="primary ok" data-id="${esc(n.id)}">${esc(t("fn.ok"))}</button>`
        : `<button type="button" class="no" data-id="${esc(n.id)}">${esc(t("fn.later"))}</button><button type="button" class="primary yes" data-id="${esc(n.id)}">${esc(t("fn.back"))}</button>`}</div></div>`;
  }).join("");
  const done = id => { col("follownotes").doc(id).update({ seen: true }).catch(() => {}); followNotes = followNotes.filter(x => x.id !== id); renderFollowNotes(); };
  box.querySelectorAll(".no,.ok").forEach(b => b.onclick = () => done(b.dataset.id));
  box.querySelectorAll(".yes").forEach(b => b.onclick = async () => {
    const n = followNotes.find(x => x.id === b.dataset.id); if (!n) return;
    if (!(cloud.follows || []).some(f => f.uid === n.from)) await toggleFollow(n.from, n.fromName);
    notice(t("fn.done", { name: n.fromName })); done(n.id);
  });
}
// Zoeken via contacten: wie vindbaar is, staat (alleen als hash van zijn e-mailadres) in emails/<sha256>.
// Zo kan iemand die je e-mailadres al kent je vinden, zonder dat e-mailadressen leesbaar in de database staan.
const emailRef = h => cloud.db.collection("emails").doc(h);
async function sha256(txt) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(txt));
  return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, "0")).join("");
}
const mailKey = e => sha256(String(e || "").trim().toLowerCase());
// Zoeken op e-mailadres bestaat niet meer: de app bewaart geen code van je e-mailadres meer
// en ruimt een eventuele oude code van jezelf op.
async function syncEmailLookup() {
  const u = cloud.user; if (!u || !u.email) return;
  try { await emailRef(await mailKey(u.email)).delete(); } catch (e) {}
}
// Vrienden uitnodigen: een bericht met een link naar de startpagina van de app (daar kun je inloggen of uitproberen)
function inviteText() {
  const name = (cloud.user && (cloud.user.displayName || "").split(" ")[0]) || "";
  return t("sh.msg", { name, link: location.origin + location.pathname + "#start" });
}
$("shareWa").onclick = e => { e.currentTarget.href = "https://wa.me/?text=" + encodeURIComponent(inviteText()); };
$("shareOther").hidden = !navigator.share;
$("shareOther").onclick = () => { navigator.share({ text: inviteText() }).catch(() => {}); };

let searchTimer = null, lastQ = "";
async function runSearch(again) {
  const q = norm($("playerSearch").value).trim();
  if (!again && q === lastQ) return; lastQ = q;
  const box = $("searchResults");
  if (q.length < 2 || !cloud.user) { box.innerHTML = ""; return; }
  const words = q.split(/[^a-z0-9]+/).filter(Boolean), first = words[0] || q;
  // begin van een woord, of (vanaf 3 letters) een stukje uit het midden van de naam
  const keys = [...new Set([first.slice(0, 12), ...(first.length >= 3 ? [first.slice(0, 3)] : [])])];
  let rows = [];
  try {
    const qs = await cloud.db.collection("directory").where("tokens", "array-contains-any", keys).limit(50).get();
    rows = qs.docs.map(d => ({ uid: d.id, name: d.data().name })).filter(r => r.uid !== cloud.user.uid && words.every(w => norm(r.name).includes(w)));
  } catch (e) { box.innerHTML = `<p class="hint">${esc(t("srch.fail"))}</p>`; return; }
  if (norm($("playerSearch").value).trim() !== q) return;
  box.innerHTML = rows.length ? rows.map(r => {
    const on = cloud.follows.some(f => f.uid === r.uid);
    return `<div class="sres"><a href="#speler-${esc(r.uid)}">${esc(r.name)}</a><button type="button" class="${on ? "" : "primary"}" data-uid="${esc(r.uid)}" data-name="${esc(r.name)}">${esc(t(on ? "fol.following" : "fol.follow"))}</button></div>`;
  }).join("") : `<p class="hint">${esc(t("srch.none"))}</p>`;
  box.querySelectorAll("button[data-uid]").forEach(b => b.onclick = () => toggleFollow(b.dataset.uid, b.dataset.name));
}
// terug op de profielpagina: naar waar je vandaan kwam
document.querySelector("#viewPlayer .back").addEventListener("click", e => { if (history.length > 1) { e.preventDefault(); history.back(); } });
$("playerSearch").oninput = () => { clearTimeout(searchTimer); searchTimer = setTimeout(() => runSearch(false), 300); };

// ---------- Profielen van medespelers ----------
// Elke speler zet een samenvatting van zijn eigen resultaten in profiles/<uid>. Alleen medespelers
// (mensen met wie je een spel deelt, "peers") mogen die lezen, en alleen als het profiel niet verborgen is.
const profRef = uid => col("profiles").doc(uid);
function rankPos(g, pid) {
  // zelfde volgorde als de spelers-ranglijst: meeste gewonnen games, dan minste verloren
  const rows = g.players.map(p => {
    let w = 0, gp = 0;
    g.sessions.forEach(s => {
      if (!s.duos.some(d => d.members.includes(p.id))) return;
      const own = Number(s.scores[p.id]) || 0; w += own; gp += Math.max(gamesPlayed(s), own);
    });
    w = Math.max(0, w + (Number(g.adjust.players[p.id]) || 0));
    return { id: p.id, w, l: Math.max(0, gp - w) };
  }).sort((a, b) => b.w - a.w || a.l - b.l);
  const me = rows.find(r => r.id === pid);
  return { pos: rows.findIndex(r => r.w === me.w && r.l === me.l) + 1, of: rows.length };
}
function buildProfile() {
  const u = cloud.user, st = myStats(), peers = new Set(), games = [], recent = [];
  allGames().filter(g => g.cloud).forEach(g => {
    (g.members || []).forEach(m => { if (m !== u.uid) peers.add(m); });
    const me = myPid(g); if (!me) return;
    if (g.sessions.length) games.push({ name: g.name, ...rankPos(g, me), n: g.sessions.length });
    g.sessions.forEach(s => {
      const i = s.duos.findIndex(d => d.members.includes(me)); if (i < 0) return;
      const r = matchResult(s), sum = k => s.duos[k].members.reduce((n, pid) => n + (Number(s.scores[pid]) || 0), 0);
      const ts = s.teamScores.some(v => v > 0) ? [Number(s.teamScores[i]) || 0, Number(s.teamScores[1 - i]) || 0] : [sum(i), sum(1 - i)];
      recent.push({ date: s.date, game: g.name, duo: duoName(g, s.duos[i]), opp: duoName(g, s.duos[1 - i]), sc: ts[0] + "–" + ts[1],
        res: r === -1 ? (ts[0] > ts[1] ? "w" : ts[0] < ts[1] ? "l" : "d") : r === i ? "w" : "l" });
    });
  });
  recent.sort((a, b) => String(b.date).localeCompare(String(a.date)));
  return { name: (cloud.findable && cloud.searchName) || u.displayName || (u.email || "").split("@")[0] || "?", hidden: !!cloud.profileHidden,
    public: !!cloud.findable, peers: [...peers].sort(),
    stats: { p: st.p, gp: st.gp, w: st.w, l: st.l }, games: games.sort((a, b) => a.pos - b.pos), recent: recent.slice(0, 8),
    over: statsOf(myTimeline()) };
}
function schedulePublish() {
  if (!cloud.user || !cloud.profileLoaded) return;
  clearTimeout(cloud.pubTimer);
  cloud.pubTimer = setTimeout(publishProfile, 1200);
}
async function publishProfile() {
  if (!cloud.user) return;
  const p = buildProfile(), key = JSON.stringify(p);
  if (key === cloud.pubKey) return;
  try { await profRef(cloud.user.uid).set({ ...p, updated: Date.now() }); cloud.pubKey = key; }
  catch (e) { console.warn(e); }
}
async function loadOwnProfile() {
  const uid = cloud.user && cloud.user.uid; if (!uid) return;
  cloud.profileLoaded = false; cloud.pubKey = null;
  try { const d = await profRef(uid).get(); cloud.profileHidden = d.exists ? !!d.data().hidden : false; }
  catch (e) { cloud.profileHidden = false; }
  if (!cloud.user || cloud.user.uid !== uid) return;
  cloud.profileLoaded = true; $("profVisible").checked = !cloud.profileHidden;
  schedulePublish();
}
$("profVisible").onchange = () => { cloud.profileHidden = !$("profVisible").checked; clearTimeout(cloud.pubTimer); publishProfile(); };
function mates() {
  const me = cloud.user && cloud.user.uid, m = {};
  allGames().filter(g => g.cloud).forEach(g => g.players.forEach(p => {
    if (!p.uid || p.uid === me) return;
    (m[p.uid] = m[p.uid] || { uid: p.uid, name: p.name, games: 0 }).games++;
  }));
  return Object.values(m).sort((a, b) => b.games - a.games || a.name.localeCompare(b.name));
}
function renderMates() {
  if (!cloud.user) return;
  const list = mates();
  $("mateList").innerHTML = list.length ? list.map(x => `<a class="mate" href="#speler-${esc(x.uid)}"><span class="avatar" aria-hidden="true">${esc(x.name.charAt(0).toUpperCase())}</span>${esc(x.name)}</a>`).join("")
    : `<p class="hint">${esc(t("mates.empty"))}</p>`;
  $("profVisible").checked = !cloud.profileHidden;
}
// knop Volgen / Volgend op de profielpagina; werkt voor iedere speler met een account
function plFollowBtn(uid, name) {
  const fb = $("plFollow"); if (!cloud.user || uid === cloud.user.uid) { fb.hidden = true; return; }
  const on = cloud.follows.some(f => f.uid === uid);
  fb.hidden = false; fb.textContent = t(on ? "fol.following" : "fol.follow"); fb.className = (on ? "" : "primary") + " plfollow";
  fb.onclick = async () => { await toggleFollow(uid, name); plFollowBtn(uid, name); notice(t(on ? "fol.unfollowed" : "fol.followed", { name })); };
}
async function renderPlayer(uid) {
  const m = mates().find(x => x.uid === uid) || cloud.follows.find(x => x.uid === uid) || followers().find(x => x.uid === uid);
  let fallback = m ? m.name : (plHint.uid === uid ? plHint.name : "");
  $("plName").textContent = fallback; $("plAvatar").textContent = fallback.charAt(0).toUpperCase();
  $("plBody").hidden = true; $("plMsg").textContent = t("pl.loading"); $("plFollow").hidden = true;
  if (!cloud.user) return;
  let p = null;
  try { const d = await profRef(uid).get(); if (d.exists) p = d.data(); } catch (e) {}
  if (!p && !fallback) { try { const d = await dirRef(uid).get(); if (d.exists) fallback = d.data().name || ""; } catch (e) {} }
  if (location.hash !== "#speler-" + uid) return;
  if (!p) {
    $("plName").textContent = fallback || "?"; $("plAvatar").textContent = (fallback || "?").charAt(0).toUpperCase();
    plFollowBtn(uid, fallback); $("plMsg").textContent = t("pl.hiddenFollow"); return;
  }
  const name = fallback || p.name;
  $("plName").textContent = name; $("plAvatar").textContent = name.charAt(0).toUpperCase();
  const st = p.stats || {};
  $("plKpis").innerHTML = [[st.p || 0, st.p === 1 ? "kpi.mPlayed1" : "kpi.mPlayed"], [st.w || 0, "kpi.gWon"], [st.l || 0, "kpi.gLost"]]
    .map(([n, k]) => `<div class="kpi"><b>${n}</b><span>${esc(t(k))}</span></div>`).join("");
  $("plPct").textContent = st.gp ? t("pl.pct", { p: Math.round(100 * st.w / st.gp) }) : "";
  $("plGames").innerHTML = (p.games || []).length ? p.games.map(x => `<li><span>${esc(x.name)}<small>${esc(nn(x.n, "n.session", "n.sessions"))}</small></span><b>${esc(t("pl.pos", { pos: x.pos, of: x.of }))}</b></li>`).join("")
    : `<li>${esc(t("pl.none"))}</li>`;
  const day = d => { const x = new Date(d); return isNaN(x) ? "" : x.toLocaleDateString(locale(), { day: "numeric", month: "short", year: "numeric" }); };
  $("plRecent").innerHTML = (p.recent || []).length ? p.recent.map(x => `<li><span>${esc(t("pl.vs", { duo: x.duo, opp: x.opp }))}<small>${esc(day(x.date))} · ${esc(x.game)}</small></span><span class="res ${x.res}">${esc(t("pl." + x.res))} ${esc(x.sc)}</span></li>`).join("")
    : `<li>${esc(t("pl.none"))}</li>`;
  plFollowBtn(uid, name);
  $("plStatsBox").hidden = !(p.over && p.over.trend && p.over.trend.length);
  $("plStats").innerHTML = p.over ? statsHtml(p.over) : ""; if (p.over) wireChart($("plStats"), p.over.trend);
  $("plMsg").textContent = p.updated ? t("pl.updated", { d: day(p.updated) }) : "";
  $("plBody").hidden = false;
}

// ---------- Mijn spellen ----------
function renderGames() {
  const g = current();
  const list = allGames().sort((a, b) => (b.updated || 0) - (a.updated || 0));
  $("gamesTitle").textContent = t(cloud.user ? "games.title" : "games.titleOut");
  const badge = x => x.cloud ? (cloud.user && x.owner === cloud.user.uid ? t("badge.mine") : t("badge.shared")) : t("badge.unsaved");
  $("gameList").innerHTML = list.length ? list.map(x => `<div class="gwrap" data-id="${esc(x.id)}"><div class="grow"><button type="button" class="gitem${g && x.id === g.id ? " cur" : ""}" data-id="${esc(x.id)}">
      <span class="gn">${esc(x.name)}</span><span class="gcount">${esc(nn(x.sessions.length, "n.session", "n.sessions")).replace(/^(\d+)/, "<b>$1</b>")}</span>
      <span class="gp">${esc(t("games.players", { n: x.players.length, names: x.players.map(p => p.name).join(", ") }))}</span><span class="badge${x.cloud ? " on" : " warn"}">${esc(badge(x))}</span></button>${isOwn(x) ? `<button type="button" class="trash gdel" aria-label="${esc(t("trash", { name: x.name }))}">${TRASH}</button>` : ""}</div>
      <div class="gacts"><button type="button" data-act="edit">${esc(t("tools.players"))}</button>${x.cloud ? `<button type="button" data-act="share">${esc(t("ga.share"))}</button>` : ""}</div>
      <div class="gask" hidden><button type="button" class="mclose gx" aria-label="${esc(t("nt.close"))}">×</button><span>${esc(t("del.warn", { name: x.name, n: nn(x.sessions.length, "n.session", "n.sessions") }))}</span><span class="gbtns"><button class="no" type="button">${esc(t("cancel"))}</button><button class="danger yes" type="button">${esc(t("m.delete"))}</button></span></div></div>`).join("")
    : `<p class="hint">${esc(t(cloud.user ? "games.emptyIn" : "games.emptyOut"))}</p>`;
  $("gameList").querySelectorAll(".gitem").forEach(b => b.onclick = () => openGame(b.dataset.id));
  $("gameList").querySelectorAll(".gacts button").forEach(b => b.onclick = () => gameAction(b.closest(".gwrap").dataset.id, b.dataset.act));
  $("gameList").querySelectorAll(".gwrap").forEach(w => {
    const del = w.querySelector(".gdel"); if (!del) return;
    const ask = w.querySelector(".gask");
    del.onclick = () => { ask.hidden = !ask.hidden; };
    w.querySelector(".no").onclick = () => { ask.hidden = true; };
    w.querySelector(".gx").onclick = () => { ask.hidden = true; };
    w.querySelector(".yes").onclick = async () => {
      const x = store.games[w.dataset.id] || (temp && temp.id === w.dataset.id ? temp : null);
      if (x) await deleteGame(x, m => notice(m));
    };
  });
  $("ngMeRow").hidden = !cloud.user;
  $("ngBookRow").hidden = !cloud.user;
  $("ngClubRow").hidden = !cloud.user; // club kiezen alleen voor wie is ingelogd
  $("ngSaveInfo").textContent = cloud.user ? t("ng.savedOnline") : t("ng.loginWarn");
  $("ngSaveInfo").classList.toggle("warn", !cloud.user);
  $("ngSubmit").textContent = t(cloud.user ? "ng.start" : "ng.startUnsaved");
}
function openGame(id) {
  if (!(store.games[id] || (temp && temp.id === id))) return;
  if (store.currentId !== id && typeof saveDisarm === "function") saveDisarm();
  store.currentId = id; saveLocal(); menuOpen = false;
  watchCurrent(); go("stand"); render();
}

// Rij met naamveld en eventueel een prullenbak
function playerRow(container, { label, value = "", pid = "", trash = false, onInput, onTrash }) {
  const l = document.createElement("label");
  l.className = "prow";
  l.innerHTML = `<span class="lt"></span><span class="inrow"><input type="text" maxlength="24" autocomplete="off" data-pid="${esc(pid)}">${trash ? `<button type="button" class="trash">${TRASH}</button>` : ""}</span>`;
  l.querySelector(".lt").textContent = label;
  const inp = l.querySelector("input"); inp.value = value;
  ["input", "change"].forEach(ev => inp.addEventListener(ev, onInput));
  if (container.id === "ngPlayers" || container.id === "rnPlayers") attachSuggest(l, inp);
  const tb = l.querySelector(".trash");
  if (tb) { tb.setAttribute("aria-label", t("trash", { name: value || label })); tb.onclick = e => { e.preventDefault(); l.remove(); onTrash(); }; }
  container.appendChild(l);
  return inp;
}
// ---------- Suggesties bij spelersnamen: geregistreerde spelers die je volgt, je medespelers en spelers uit eerdere spellen ----------
// Kies je een suggestie, dan wordt die speler aan zijn account gekoppeld (data-uid) en krijgt hij een uitnodiging voor het spel.
// Suggesties: jijzelf, mensen die je volgt, je volgers en je medespelers (spelers met een account uit eerdere spellen).
function suggestPeople() {
  const u = cloud.user; if (!u) return [];
  const m = new Map();
  m.set(u.uid, { uid: u.uid, name: (cloud.searchName || (u.displayName || "").split(" ")[0] || (u.email || "").split("@")[0]).slice(0, 24), why: t("sg.me"), me: true });
  (cloud.follows || []).forEach(f => { if (f.uid !== u.uid && !m.has(f.uid)) m.set(f.uid, { uid: f.uid, name: f.name, why: t("sg.follow") }); });
  followers().forEach(f => { if (f.uid !== u.uid && !m.has(f.uid)) m.set(f.uid, { uid: f.uid, name: f.name, why: t("sg.follower") }); });
  mates().forEach(x => { if (x.uid !== u.uid && !m.has(x.uid)) m.set(x.uid, { uid: x.uid, name: x.name, why: "" }); }); // medespelers, zonder label
  // spelers uit eerdere spellen die (nog) niet aan een account hangen: alleen de naam invullen
  const have = new Set([...m.values()].map(p => norm(p.name).trim()));
  allGames().forEach(g => (g.players || []).forEach(p => {
    const n = norm(p.name).trim(); if (p.uid || !n || have.has(n) || isMyName(p.name)) return;
    have.add(n); m.set("n:" + n, { uid: "", name: p.name, why: t("sg.before") });
  }));
  return [...m.values()];
}
// geregistreerde spelers zoeken op naam (zelfde zoekcodes als bij Vrienden)
const dirCache = new Map();
async function searchDirectory(q) {
  q = norm(q).trim(); if (q.length < 2 || !cloud.user) return [];
  if (dirCache.has(q)) return dirCache.get(q);
  const words = q.split(/[^a-z0-9]+/).filter(Boolean), first = words[0] || q;
  let rows = [];
  try {
    const qs = await cloud.db.collection("directory").where("tokens", "array-contains-any", [first.slice(0, 12)]).limit(10).get();
    rows = qs.docs.map(d => ({ uid: d.id, name: d.data().name })).filter(r => r.uid !== cloud.user.uid && words.every(w => norm(r.name).includes(w)));
  } catch (e) {}
  dirCache.set(q, rows); return rows;
}
function attachSuggest(row, inp) {
  const box = document.createElement("div"); box.className = "sugg"; box.hidden = true; row.appendChild(box);
  const tag = document.createElement("span"); tag.className = "linked"; tag.hidden = true; row.querySelector(".lt").appendChild(tag);
  const setLink = (uid, name) => {
    const self = !!(uid && cloud.user && uid === cloud.user.uid);
    inp.dataset.uid = uid || ""; tag.hidden = !uid; tag.textContent = uid ? " " + t(self ? "sg.isMe" : "sg.linked") : "";
    if (uid) inp.dataset.linkName = name;
  };
  const show = async () => {
    if (inp.disabled || !cloud.user) { box.hidden = true; return; }
    const q = norm(inp.value).trim(), others = [...row.parentNode.querySelectorAll("input")].filter(x => x !== inp);
    const used = new Set(others.map(x => x.dataset.uid).filter(Boolean)), usedN = new Set(others.map(x => norm(x.value).trim()).filter(Boolean));
    const ok = p => (p.uid ? !used.has(p.uid) : !usedN.has(norm(p.name).trim())) && (!q || norm(p.name).includes(q));
    let list = suggestPeople().filter(p => ok(p) && (p.uid || norm(p.name).trim() !== q)).slice(0, 6); // niet precies wat er al staat
    if (q.length >= 2 && list.length < 6) { // ook andere geregistreerde spelers met die naam
      const found = await searchDirectory(q);
      if (norm(inp.value).trim() !== q) return;
      const seen = new Set(list.map(p => p.uid).filter(Boolean));
      found.forEach(r => { if (!seen.has(r.uid) && ok(r) && list.length < 6) { seen.add(r.uid); list.push({ ...r, why: t("sg.account") }); } });
    }
    if (!list.length || (inp.dataset.uid && inp.value === inp.dataset.linkName) || (list.length === 1 && !list[0].uid && norm(list[0].name).trim() === q)) { box.hidden = true; return; }
    box.innerHTML = list.map(p => `<button type="button" data-uid="${esc(p.uid)}" data-name="${esc(p.name)}"><span class="avatar" aria-hidden="true">${esc(p.name.charAt(0).toUpperCase())}</span><b>${esc(p.name)}</b>${p.why ? `<small>${esc(p.why)}</small>` : ""}</button>`).join("");
    box.querySelectorAll("button").forEach(b => b.onmousedown = e => {
      e.preventDefault(); inp.value = b.dataset.name.slice(0, 24); setLink(b.dataset.uid, inp.value); box.hidden = true;
      inp.dispatchEvent(new Event("input"));
    });
    box.hidden = false;
  };
  inp.addEventListener("input", () => { if (inp.dataset.uid && inp.value !== inp.dataset.linkName) setLink("", ""); show(); });
  inp.addEventListener("click", show); // alleen bij zelf tikken, niet bij automatische focus (die zou de lijst over de knoppen leggen)
  inp.addEventListener("blur", () => setTimeout(() => { box.hidden = true; }, 150));
}

// Duo-rijen: twee keuzelijsten per duo, opties = spelers
function duoRows(container, opts, nDuos, want) {
  const prev = [...container.querySelectorAll("select")].map(s => s.value);
  const vals = want || prev;
  let html = "";
  for (let i = 0; i < nDuos; i++) html += `<div class="drow"><span>${esc(t("duo", { n: i + 1 }))}</span><select aria-label="${esc(t("duo.p1", { n: i + 1 }))}"></select><select aria-label="${esc(t("duo.p2", { n: i + 1 }))}"></select></div>`;
  container.innerHTML = html;
  const used = new Set();
  [...container.querySelectorAll("select")].forEach((sel, k) => {
    sel.innerHTML = opts.map(o => `<option value="${esc(o.value)}">${esc(o.label)}</option>`).join("");
    let v = vals[k] != null && opts.some(o => String(o.value) === String(vals[k])) && !used.has(String(vals[k])) ? String(vals[k]) : null;
    if (v == null) { const free = opts.find(o => !used.has(String(o.value))); v = free ? String(free.value) : String(opts[0] ? opts[0].value : ""); }
    sel.value = v; used.add(v);
  });
}
const readDuos = container => { const v = [...container.querySelectorAll("select")].map(s => s.value); const out = []; for (let i = 0; i + 1 < v.length; i += 2) out.push([v[i], v[i + 1]]); return out; };

// Nieuw spel
const ngInputs = () => [...$("ngPlayers").querySelectorAll("input")];
function ngRelabel() {
  [...$("ngPlayers").querySelectorAll(".prow")].forEach((l, i) => {
    const lt = l.querySelector(".lt"), tag = lt.querySelector(".linked"); // het label "uitnodiging volgt" laten staan
    lt.textContent = t("ng.player", { n: i + 1 }); if (tag) lt.appendChild(tag);
    const inp = l.querySelector("input"); inp.id = "ngP" + (i + 1);
    const tb = l.querySelector(".trash"); if (tb) tb.setAttribute("aria-label", t("trash", { name: inp.value || t("ng.player", { n: i + 1 }) }));
  });
}
function ngAddInput(focus) {
  const n = ngInputs().length; if (n >= MAX_PLAYERS) { $("ngMsg").textContent = t("err.maxPlayers", { n: MAX_PLAYERS }); return; }
  // de eerste twee spelers zijn nodig (enkelspel), de rest kun je weghalen
  const inp = playerRow($("ngPlayers"), { label: t("ng.player", { n: n + 1 }), trash: n >= 2, onInput: () => ngRefresh(), onTrash: () => { ngRelabel(); ngRefresh(); } });
  ngRelabel(); ngRefresh(); if (focus) inp.focus();
}
// enkelspel als er minder dan 4 rijen zijn, of als er 2 of 3 namen zijn ingevuld en de andere rijen leeg zijn
function ngSingles() {
  const inputs = ngInputs(), filled = inputs.filter(x => x.value.trim()).length;
  return inputs.length < SINGLES_BELOW || (filled >= 2 && filled < SINGLES_BELOW);
}
function ngRefresh(reset) {
  const inputs = ngInputs();
  const opts = inputs.map((x, i) => ({ value: i, label: x.value.trim() || t("ng.player", { n: i + 1 }) }));
  const single = ngSingles();
  $("ngDuos").closest("fieldset").hidden = single;
  if (single) {
    const names = inputs.map(x => x.value.trim()).filter(Boolean);
    $("ngTeams").textContent = t("ng.singles", { names: names.join(", ") || "–" });
  } else {
    const nDuos = Math.floor(inputs.length / 2);
    duoRows($("ngDuos"), opts, nDuos, reset ? opts.map(o => o.value) : null);
    $("ngDuos").querySelectorAll("select").forEach(s => s.onchange = () => ngRefresh());
    const picks = readDuos($("ngDuos")).flat().map(Number);
    const left = opts.filter(o => !picks.includes(o.value));
    $("ngTeams").textContent = t("ng.info", { duos: nn(nDuos, "n.duo", "n.duos") }) + (left.length ? " " + t("ng.left", { names: left.map(o => o.label).join(", ") }) : "");
  }
  const me = $("ngMe"), was = me.value;
  me.innerHTML = opts.map(o => `<option value="${o.value}">${esc(o.label)}</option>`).join("");
  const selfIdx = cloud.user ? inputs.findIndex(x => x.dataset.uid === cloud.user.uid) : -1;
  if (selfIdx >= 0) { me.value = String(selfIdx); me.dataset.manual = ""; } // jezelf gekozen uit de suggesties
  else if (me.dataset.manual === "1" && opts.some(o => String(o.value) === was)) me.value = was;
  else { const hit = opts.find(o => inputs[o.value] && isMyName(inputs[o.value].value)); me.value = hit ? String(hit.value) : (opts.some(o => String(o.value) === was) ? was : "0"); }
  $("ngMeAuto").hidden = !(cloud.user && me.dataset.manual !== "1" && inputs[+me.value] && (selfIdx >= 0 || isMyName(inputs[+me.value].value)));
}
$("ngMe").addEventListener("change", () => { $("ngMe").dataset.manual = "1"; $("ngMeAuto").hidden = true; });

// optioneel: bij welke padelclub dit spel hoort (wordt voorgesteld bij Sessie opslaan)
function ngClubOptions() {
  const sel = $("ngClub"), cur = sel.value;
  sel.innerHTML = `<option value="">${esc(t("ng.clubNone"))}</option>` + allClubs().slice().sort((a, b) => a.name.localeCompare(b.name))
    .map(c => `<option value="${esc(c.id)}"${c.id === cur ? " selected" : ""}>${esc(c.name)}${c.city ? " · " + esc(c.city) : ""}</option>`).join("");
}
function showNewGame() {
  go("spellen");
  const fresh = !ngInputs().length;
  if (fresh) for (let i = 0; i < 4; i++) ngAddInput(false);
  $("newGame").hidden = false; $("newGameBtn").hidden = true; $("ngMsg").textContent = ""; ngRefresh(fresh);
  ngClubOptions(); loadClubs();
  setTimeout(() => $("newGame").scrollIntoView({ behavior: "smooth", block: "start" }), 0);
}
$("ngAddPlayer").onclick = () => ngAddInput(true);
$("newGameBtn").onclick = () => { showNewGame(); $("ngName").focus(); };
$("ngCancel").onclick = () => {
  // geannuleerd terwijl er een boeking wachtte: die gaat naar je eigen planning, zodat hij niet verloren gaat
  if (pendingPlan) { myPlans = [...myPlans, pendingPlan]; pendingPlan = null; saveMyPlans(); $("ngPlanHint").hidden = true; }
  $("newGame").hidden = true; $("newGameBtn").hidden = false; go("start"); window.scrollTo({ top: 0 }); };
$("newGame").addEventListener("submit", async e => {
  e.preventDefault();
  const raw = ngInputs().map(x => x.value.trim());
  const single = ngSingles();
  const duos = single ? raw.map((n, i) => n ? [i] : null).filter(Boolean) : readDuos($("ngDuos")).map(p => p.map(Number));
  const picks = duos.flat();
  if (duos.length < 2) { $("ngMsg").textContent = t(single ? "err.min2" : "err.minPlayers"); return; }
  if (picks.some(i => !raw[i])) { $("ngMsg").textContent = t("err.names"); return; }
  if (new Set(picks).size < picks.length) { $("ngMsg").textContent = t("err.oneDuo"); return; }
  const keep = raw.map((n, i) => ({ n, i })).filter(x => x.n);
  if (new Set(keep.map(x => x.n.toLowerCase())).size < keep.length) { $("ngMsg").textContent = t("err.unique"); return; }
  const pos = i => keep.findIndex(x => x.i === i);
  const meRaw = cloud.user ? +$("ngMe").value : null;
  const bookAfter = $("ngBook").checked && !!cloud.user;
  const club = findClub($("ngClub").value);
  const g = makeGame($("ngName").value, keep.map(x => x.n), duos.map(p => p.map(pos)), meRaw != null && raw[meRaw] ? pos(meRaw) : null);
  if (club) { g.club = club.id; g.clubName = club.name; }
  // gekoppelde spelers (gekozen uit de suggesties) krijgen hun account erbij en een uitnodiging
  const linked = [], people = suggestPeople();
  const taken = new Set();
  for (const [i, inp] of ngInputs().entries()) {
    let uid = inp.dataset.uid; const k = pos(i);
    if (!uid && inp.value.trim() && cloud.user && !(meRaw != null && i === meRaw) && !isMyName(inp.value)) uid = await findAccount(inp.value); // zelf getypt: koppelen als hij precies bij één speler met account past
    if (!uid || k < 0 || !g.players[k] || (cloud.user && uid === cloud.user.uid) || taken.has(uid)) continue;
    taken.add(uid); g.players[k].uid = uid; linked.push({ uid, player: g.players[k].id });
  }
  if (cloud.user) {
    try { await putOnline(g); sendInvites(g, linked); }
    catch (err) { $("ngMsg").textContent = saveFail(err); temp = g; }
  } else temp = g;
  saveLocal(); $("newGame").reset(); $("ngPlayers").innerHTML = ""; $("ngDuos").innerHTML = ""; $("newGame").hidden = true; $("newGameBtn").hidden = false;
  $("ngPlanHint").hidden = true;
  openGame(g.id);
  if (bookAfter && !pendingPlan) { $("clubSearch").value = club ? club.name : ""; go("clubs"); renderBooking(); notice(t("ng.bookNext", { name: g.name })); return; }
  if (pendingPlan) { const p = pendingPlan; pendingPlan = null; mutate(x => { x.planned = [...(Array.isArray(x.planned) ? x.planned : []), p]; }); go("stand"); notice(t("bk.done", { name: p.clubName, when: whenText(p.date, p.dur) })); }
});

// ---------- Stand ----------
function render() {
  const g = current();
  route();
  document.title = g && GAME_VIEWS[currentView()] ? g.name + " · Padel Games" : t("doc.title");
  renderStart();
  renderMyPlans();
  renderInstall();
  renderBooking();
  renderGames();
  renderMenu(g);
  if (!g) return;
  padelState(g.live);
  const L = g.live, sc = L.scores, inPlay = playing(g), P = g.players.filter(p => inPlay.includes(p.id));
  const bench = g.players.filter(p => !inPlay.includes(p.id));
  $("benched").hidden = !bench.length;
  $("benched").textContent = bench.length ? t("stand.bench", { names: bench.map(p => p.name).join(", ") }) : "";
  const canPick = isFresh(g) && g.teams.length > 2 && !g.mix; // keuzelijst met vaste duo's
  $("pickHint").hidden = !canPick;
  const showAp = isFresh(g) && (g.teams.length > 2 || canMix(g));
  $("autoPickBox").hidden = !showAp;
  $("apMixRow").hidden = !(showAp && canMix(g) && g.teams.length > 2); // bij 4 spelers altijd mixen
  $("apMix").checked = !!g.mix;
  renderMixPick(g);
  const free = g.players.filter(p => !p.uid);
  if (cloud.user && g.cloud && !myPid(g) && free.length && !autoClaimed.has(g.id)) { // herkend aan je naam? dan niet vragen
    autoClaimed.add(g.id);
    const hits = free.filter(p => isMyName(p.name));
    if (hits.length === 1) {
      const pid = hits[0].id, uid = cloud.user.uid;
      mutate(x => { if (x.players.some(p => p.uid === uid)) return; const p = x.players.find(q => q.id === pid); if (p && !p.uid) p.uid = uid; });
      notice(t("claim.auto", { name: hits[0].name })); free.splice(0, free.length);
    }
  }
  $("claimBox").hidden = !(cloud.user && g.cloud && !myPid(g) && free.length);
  if (!$("claimBox").hidden) $("claimSel").innerHTML = free.map(p => `<option value="${esc(p.id)}">${esc(p.name)}</option>`).join("");

  const sorted = [...P].sort((a, b) => sc[b.id] - sc[a.id]);
  const top = sorted.length ? sc[sorted[0].id] : 0;
  const leaders = P.filter(p => sc[p.id] === top && top > 0).map(p => p.id);
  $("whereHint").textContent = t("stand.hint") + " " + t(g.cloud ? "stand.hintCloud" : "stand.hintTemp");

  const list = $("list"); list.innerHTML = "";
  P.forEach(p => {
    const rank = sorted.findIndex(x => sc[x.id] === sc[p.id]) + 1;
    const lead = leaders.includes(p.id);
    const el = document.createElement("div");
    el.className = "player" + (lead ? " lead" : "");
    el.innerHTML = `<div class="rank">${rank}.</div>
      <div class="info"><div class="name">${esc(p.name)}${p.id === myPid(g) ? ` <span class="me">${esc(t("stand.me"))}</span>` : ""}</div><div class="tag">${esc(lead ? t(leaders.length > 1 ? "stand.leadShared" : "stand.leadOne") : t("stand.gamesWon"))}</div></div>
      <div class="ctrl">
        <button class="minus" type="button" aria-label="${esc(t("aria.minus", { name: p.name }))}" ${sc[p.id] === 0 || L.locked ? "disabled" : ""}>−</button>
        <div class="score" aria-live="polite">${sc[p.id]}</div>
        <button class="plus" type="button" aria-label="${esc(t("aria.plus", { name: p.name }))}" ${L.locked ? "disabled" : ""}>+</button>
      </div>`;
    el.querySelector(".plus").onclick = () => mutate(d => { if (d.live.locked) return; d.live.scores[p.id] = (d.live.scores[p.id] || 0) + 1; d.live.history.push(p.id); });
    el.querySelector(".minus").onclick = () => mutate(d => {
      if (d.live.locked || !(d.live.scores[p.id] > 0)) return;
      d.live.scores[p.id]--; const i = d.live.history.lastIndexOf(p.id); if (i > -1) d.live.history.splice(i, 1);
    });
    list.appendChild(el);
  });

  // Duo-kaarten. Zolang er niet gescoord is en er meer dan twee duo's zijn, kies je het duo op de kaart zelf.
  const tot = L.teamScores, tEl = $("teams"); tEl.innerHTML = "";
  [0, 1].forEach(i => {
    const lead = tot[i] > tot[1 - i], tie = tot[0] === tot[1] && tot[0] > 0;
    const d = document.createElement("div");
    d.className = "team" + (lead ? " lead" : "");
    let head = `<div class="tname">${esc(tname(g, i))}</div>`;
    if (canPick) {
      const other = duoKey(L.duos[1 - i]);
      const opts = g.teams.filter(x => (L.extra || []).length || duoKey(x) !== other)
        .map(x => `<option value="${esc(duoKey(x))}"${duoKey(x) === duoKey(L.duos[i]) ? " selected" : ""}>${esc(duoName(g, x))}</option>`).join("");
      // naam blijft leesbaar (mag over twee regels); een onzichtbare keuzelijst ligt erover
      head = `${i === 1 && !(L.extra || []).length ? `<span class="tpick">${esc(t("stand.opponent"))}</span>` : ""}<div class="tpickwrap"><div class="tname">${esc(tname(g, i))} <span class="caret" aria-hidden="true">▾</span></div><select class="duosel" aria-label="${esc(i === 1 ? t("stand.opponent") : t("aria.pickDuo", { n: i + 1 }))}">${opts}</select></div>`;
    }
    const pm = padelMode(g), k = i ? "b" : "a";
    const score = pm ? ptLabel(g, i) : tot[i];
    const tag = pm ? t("pd.sub", { g: L.set[k], s: setsWon(L, i), t: tot[i] })
      : lead ? t("stand.ahead", { n: tot[i] - tot[1 - i] }) : tie ? t("stand.tie") : t("stand.games");
    d.innerHTML = `${head}<div class="tscore" aria-live="polite">${score}</div><div class="tag">${esc(tag)}</div><div class="ctrl${pm ? " one" : ""}">${pm ? "" : `<button class="minus" type="button" aria-label="${esc(t("aria.minus", { name: tname(g, i) }))}" ${tot[i] === 0 || L.locked ? "disabled" : ""}>−</button>`}<button class="plus" type="button" aria-label="${esc(t(pm ? "aria.point" : "aria.plus", { name: tname(g, i) }))}" ${L.locked ? "disabled" : ""}>+</button></div>`;
    const sel = d.querySelector(".duosel");
    if (sel) sel.onchange = () => {
      const key = sel.value;
      if ((L.extra || []).length) { swapDuo(g, duoKey(L.duos[i]), key); return; } // meerdere wedstrijden: ruilen
      mutate(x => {
        if (!isFresh(x)) return;
        const pick = x.teams.find(y => duoKey(y) === key);
        if (pick && duoKey(x.live.duos[1 - i]) !== key) x.live.duos[i] = clone(pick);
      });
    };
    // een game voor het duo telt ook voor beide spelers van dat duo
    d.querySelector(".plus").onclick = () => duoPlus(i);
    if (d.querySelector(".minus")) d.querySelector(".minus").onclick = () => mutate(x => {
      if (x.live.locked || !(x.live.teamScores[i] > 0)) return;
      x.live.teamScores[i]--; const k = x.live.history.lastIndexOf("team:" + i); if (k > -1) x.live.history.splice(k, 1);
      x.live.duos[i].members.forEach(pid => { if (x.live.scores[pid] > 0) x.live.scores[pid]--; });
    });
    tEl.appendChild(d);
    if (i === 0) { const v = document.createElement("div"); v.className = "vs"; v.textContent = "vs"; tEl.appendChild(v); }
  });

  renderExtraMatches(g);
  $("undo").disabled = L.history.length === 0;
  renderScoring(g, canPick);
  renderPlanned(g);

  const lastS = g.sessions[0];
  $("shareLast").hidden = !(lastS && isFresh(g) && Date.now() - new Date(lastS.date).getTime() < 3 * 3600e3);
  renderPlayMode(g);
  saveRefresh(g);
  renderRank(g);
  renderArchive(g);
}

// ---------- Meerdere wedstrijden tegelijk (bij 4 of meer duo's) ----------
function renderExtraMatches(g) {
  const L = g.live, ex = L.extra || [], box = $("teams2"), fresh = isFresh(g);
  $("match1Title").hidden = !ex.length; box.hidden = !ex.length; box.innerHTML = "";
  $("roundHint").hidden = !(ex.length && fresh && g.sessions.length);
  // welke duo's staan al ergens? (voor de keuzelijsten)
  const slots = [L.duos[0], L.duos[1], ...ex.flatMap(m => m.duos)].map(duoKey);
  ex.forEach((m, j) => {
    const wrap = document.createElement("div"); wrap.className = "match";
    wrap.innerHTML = `<h3 class="mtitle">${esc(t("mt.match", { n: j + 2 }))}</h3><div class="teams"></div>`;
    const tEl = wrap.querySelector(".teams");
    [0, 1].forEach(i => {
      const tot = m.teamScores, lead = tot[i] > tot[1 - i], tie = tot[0] === tot[1] && tot[0] > 0, nm = duoName(g, m.duos[i]);
      const d = document.createElement("div"); d.className = "team" + (lead ? " lead" : "");
      let head = `<div class="tname">${esc(nm)}</div>`;
      if (fresh && !g.mix) { // bij wisselende duo's geen keuzelijst met vaste duo's
        const mine = duoKey(m.duos[i]);
        const opts = g.teams.map(x => `<option value="${esc(duoKey(x))}"${duoKey(x) === mine ? " selected" : ""}>${esc(duoName(g, x))}</option>`).join("");
        head = `<div class="tpickwrap"><div class="tname">${esc(nm)} <span class="caret" aria-hidden="true">▾</span></div><select class="duosel" aria-label="${esc(t("aria.pickDuo", { n: i + 1 }))}">${opts}</select></div>`;
      }
      const tag = lead ? t("stand.ahead", { n: tot[i] - tot[1 - i] }) : tie ? t("stand.tie") : t("stand.games");
      d.innerHTML = `${head}<div class="tscore" aria-live="polite">${tot[i]}</div><div class="tag">${esc(tag)}</div><div class="ctrl"><button class="minus" type="button" aria-label="${esc(t("aria.minus", { name: nm }))}" ${tot[i] === 0 ? "disabled" : ""}>−</button><button class="plus" type="button" aria-label="${esc(t("aria.plus", { name: nm }))}">+</button></div>`;
      d.querySelector(".plus").onclick = () => extraPlus(j, i);
      d.querySelector(".minus").onclick = () => mutate(x => {
        const mm = x.live.extra[j]; if (!mm || !(mm.teamScores[i] > 0)) return;
        mm.teamScores[i]--; mm.duos[i].members.forEach(pid => { if (x.live.scores[pid] > 0) x.live.scores[pid]--; });
        const k = x.live.history.lastIndexOf("x:" + j + ":" + i); if (k > -1) x.live.history.splice(k, 1);
      });
      const sel = d.querySelector(".duosel");
      if (sel) sel.onchange = () => swapDuo(g, duoKey(m.duos[i]), sel.value);
      tEl.appendChild(d);
      if (i === 0) { const v = document.createElement("div"); v.className = "vs"; v.textContent = "vs"; tEl.appendChild(v); }
    });
    box.appendChild(wrap);
  });
}
// een duo op een plek zetten: staat het nieuwe duo al op een andere plek, dan ruilen ze van plek
function swapDuo(g, fromKey, toKey) {
  if (fromKey === toKey) return;
  mutate(x => {
    if (!isFresh(x)) return;
    const slots = [x.live.duos, ...(x.live.extra || []).map(m => m.duos)];
    const find = k => { for (const arr of slots) for (let i = 0; i < 2; i++) if (duoKey(arr[i]) === k) return [arr, i]; return null; };
    const a = find(fromKey), b = find(toKey), pick = x.teams.find(y => duoKey(y) === toKey); if (!a || !pick) return;
    if (b) { const tmp = a[0][a[1]]; a[0][a[1]] = b[0][b[1]]; b[0][b[1]] = tmp; }
    else a[0][a[1]] = clone(pick);
  });
}
// volgende ronde: alle duo's die nu spelen opnieuw indelen, zo dat duo's die het minst tegen elkaar speelden elkaar treffen
function nextRound(x) {
  const L = x.live, ds = [...L.duos, ...(L.extra || []).flatMap(m => m.duos)];
  if (ds.length < 4) return null;
  const pk = (a, b) => [duoKey(a), duoKey(b)].sort().join("|"), cnt = {};
  x.sessions.forEach(s => { const k = pk(s.duos[0], s.duos[1]); cnt[k] = (cnt[k] || 0) + 1; });
  const cur = new Set([pk(L.duos[0], L.duos[1]), ...(L.extra || []).map(m => pk(m.duos[0], m.duos[1]))]);
  let best = null;
  const walk = (rest, acc) => {
    if (!rest.length) {
      const c = acc.reduce((n, p) => n + (cnt[pk(p[0], p[1])] || 0) * 10 + (cur.has(pk(p[0], p[1])) ? 5 : 0), 0);
      if (!best || c < best.c) best = { c, pairs: acc.map(p => [clone(p[0]), clone(p[1])]) };
      return;
    }
    const [a, ...others] = rest;
    others.forEach((b, i) => walk(others.filter((_, k) => k !== i), [...acc, [a, b]]));
  };
  walk(ds.slice(0, ds.length - (ds.length % 2)), []);
  if (!best) return null;
  L.duos = best.pairs[0];
  L.extra = best.pairs.slice(1).map(p => ({ duos: p, teamScores: [0, 0] }));
  return best.pairs;
}

// ---------- De app kiest wie tegen wie speelt ----------
// Vaste duo's: zo min mogelijk dezelfde duo's tegen elkaar. Wisselende duo's (mixen): ook de partners wisselen,
// zo min mogelijk dezelfde partner en tegenstanders. Wie het minst heeft gespeeld, speelt eerst.
// Nooit de indeling die er nu al staat (tenzij het niet anders kan). Toeval met een vaste start (seed),
// zodat de berekening lokaal en online precies hetzelfde uitkomt.
function rng(seed) { let a = (seed >>> 0) || 1; return () => { a = (a + 0x6D2B79F5) | 0; let r = Math.imul(a ^ (a >>> 15), 1 | a); r = (r + Math.imul(r ^ (r >>> 7), 61 | r)) ^ r; return ((r ^ (r >>> 14)) >>> 0) / 4294967296; }; }
const hashStr = v => { let h = 2166136261; for (const c of String(v)) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return h >>> 0; };
const canMix = g => g.players.length >= 4 && g.teams.every(d => d.members.length === 2);
// Alleen de wedstrijden van vandaag tellen mee (rotatie per speeldag); eerder getoonde indelingen van deze
// sessie (recent) krijgen een kleine straf, zodat 'Laat de app kiezen' alle mogelijkheden langsgaat.
const recentPicks = {};
const roundKey = m => m.map(p => [duoKey(p[0]), duoKey(p[1])].sort().join("|")).sort().join("#");
function planRound(x, mix, seed, recent) {
  const today = new Date().toLocaleDateString("sv");
  x = { ...x, sessions: x.sessions.filter(s => { const d = new Date(s.date); return !isNaN(d) && d.toLocaleDateString("sv") === today; }) };
  const rec = recent || [];
  const R = rng(seed), shuf = a => { a = a.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(R() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
  const pp = (a, b) => [a, b].sort().join("|");
  const partner = {}, opp = {}, duoVs = {}, playedP = {}, playedD = {};
  x.sessions.forEach(s => {
    s.duos.forEach(d => {
      playedD[duoKey(d)] = (playedD[duoKey(d)] || 0) + 1;
      d.members.forEach(m => { playedP[m] = (playedP[m] || 0) + 1; });
      if (d.members.length === 2) { const k = pp(d.members[0], d.members[1]); partner[k] = (partner[k] || 0) + 1; }
    });
    const [a, b] = s.duos; if (!a || !b) return;
    a.members.forEach(m => b.members.forEach(n => { const k = pp(m, n); opp[k] = (opp[k] || 0) + 1; }));
    const k = pp(duoKey(a), duoKey(b)); duoVs[k] = (duoVs[k] || 0) + 1;
  });
  const L = x.live, cur = new Set([L.duos, ...(L.extra || []).map(m => m.duos)].map(m => pp(duoKey(m[0]), duoKey(m[1]))));
  let best = null;
  if (mix) {
    const ids = x.players.map(p => p.id), n = Math.min(Math.floor(ids.length / 4) * 4, 16);
    if (n < 4) return null;
    for (let it = 0; it < 400; it++) {
      const pool = shuf(shuf(ids).sort((a, b) => (playedP[a] || 0) - (playedP[b] || 0)).slice(0, n));
      const matches = []; let c = 0;
      for (let i = 0; i < n; i += 4) {
        const [a, b, e, f] = pool.slice(i, i + 4);
        const opts = [[[a, b], [e, f]], [[a, e], [b, f]], [[a, f], [b, e]]].map(([d1, d2]) => {
          const ord = d => d.slice().sort((p, q) => ids.indexOf(p) - ids.indexOf(q));
          const m = [{ members: ord(d1) }, { members: ord(d2) }];
          let k = ((partner[pp(d1[0], d1[1])] || 0) + (partner[pp(d2[0], d2[1])] || 0)) * 10;
          d1.forEach(p => d2.forEach(q => { k += (opp[pp(p, q)] || 0) * 2; }));
          if (cur.has(pp(duoKey(m[0]), duoKey(m[1])))) k += 40;
          return { k: k + R() * 0.5, m };
        }).sort((u, v) => u.k - v.k);
        c += opts[0].k; matches.push(opts[0].m);
      }
      { const rk = roundKey(matches), ri = rec.indexOf(rk); if (ri >= 0) c += 20 - ri; }
      if (!best || c < best.c) best = { c, matches };
    }
  } else {
    const ds = x.teams.filter(d => d.members.length), n = Math.min(ds.length - (ds.length % 2), 8);
    if (n < 2) return null;
    for (let it = 0; it < 300; it++) {
      const pool = shuf(shuf(ds).sort((a, b) => (playedD[duoKey(a)] || 0) - (playedD[duoKey(b)] || 0)).slice(0, n));
      const matches = []; let c = 0;
      for (let i = 0; i < n; i += 2) {
        const k = pp(duoKey(pool[i]), duoKey(pool[i + 1]));
        c += (duoVs[k] || 0) * 10 + (cur.has(k) ? 40 : 0) + R() * 0.5;
        matches.push([clone(pool[i]), clone(pool[i + 1])]);
      }
      { const rk = roundKey(matches), ri = rec.indexOf(rk); if (ri >= 0) c += 20 - ri; }
      if (!best || c < best.c) best = { c, matches };
    }
  }
  return best ? best.matches : null;
}
function applyRound(x, matches) {
  x.live.duos = clone(matches[0]);
  x.live.extra = matches.slice(1).map(m => ({ duos: clone(m), teamScores: [0, 0] }));
}
$("autoPick").onclick = () => {
  const g = current(); if (!g || !isFresh(g)) return;
  const mix = canMix(g) && (g.teams.length <= 2 || $("apMix").checked), seed = Math.floor(Math.random() * 4294967295);
  const rec = recentPicks[g.id] = recentPicks[g.id] || [];
  const matches = planRound(clone(g), mix, seed, rec); if (!matches) return;
  const snap = rec.slice();
  rec.unshift(roundKey(matches)); rec.length = Math.min(rec.length, 6);
  mutate(x => { if (!isFresh(x)) return; x.mix = mix; const m = planRound(x, mix, seed, snap); if (m) applyRound(x, m); });
  notice(t("ap.done", { m: matches.map(p => duoName(g, p[0]) + " – " + duoName(g, p[1])).join("; ") }));
};
$("apMix").onchange = () => { const g = current(); if (g && isFresh(g)) mutate(x => { x.mix = $("apMix").checked; if (!x.mix) { x.live.duos = clone(x.teams.slice(0, 2)); x.live.extra = []; normalize(x); } }); };
// 4 spelers: zelf een van de drie mogelijke duo-indelingen kiezen
function renderMixPick(g) {
  const box = $("mixPick"), on = isFresh(g) && g.players.length === 4 && canMix(g);
  box.hidden = !on; if (!on) { box.innerHTML = ""; return; }
  const [a, b, e, f] = g.players.map(p => p.id), curK = [duoKey(g.live.duos[0]), duoKey(g.live.duos[1])].sort().join("|");
  const opts = [[[a, b], [e, f]], [[a, e], [b, f]], [[a, f], [b, e]]].map(([d1, d2]) => [{ members: d1 }, { members: d2 }]);
  box.innerHTML = `<span class="mplabel">${esc(t("ap.pick4"))}</span>` + opts.map((m, i) => {
    const k = [duoKey(m[0]), duoKey(m[1])].sort().join("|");
    return `<button type="button" data-i="${i}" aria-pressed="${k === curK}">${esc(duoName(g, m[0]))}<small>${esc(t("ap.vs"))}</small>${esc(duoName(g, m[1]))}</button>`;
  }).join("");
  box.querySelectorAll("button").forEach(btn => btn.onclick = () => {
    const m = opts[+btn.dataset.i];
    mutate(x => { if (!isFresh(x)) return; x.mix = true; x.live.duos = clone(m); x.live.extra = []; });
  });
}

const autoClaimed = new Set();
$("claimBox").addEventListener("submit", e => {
  e.preventDefault();
  const pid = $("claimSel").value, uid = cloud.user && cloud.user.uid; if (!uid) return;
  mutate(x => {
    if (x.players.some(p => p.uid === uid)) return;
    const p = x.players.find(q => q.id === pid); if (p && !p.uid) p.uid = uid;
  });
  notice(t("claim.done"));
});
async function saveCurrent() {
  const g = current(); if (!g || g.cloud) return;
  if (!cloud.user) {
    if (!cloud.on) { needLogin("login.toSave"); return; }
    cloud.saveTempOnLogin = true;
    login().then(() => { if (!cloud.user) cloud.saveTempOnLogin = false; });
    return;
  }
  try { const linked = await linkKnown(g); await putOnline(g); sendInvites(store.games[g.id], linked); if (temp && temp.id === g.id) temp = null; saveLocal(); watchCurrent(); render(); notice(t("upload.done", { names: `"${g.name}"` })); }
  catch (e) { notice(saveFail(e)); }
}
$("unsavedLogin").onclick = saveCurrent;
// Niet-opgeslagen spel weggooien (na inloggen), met bevestiging
var discardArmed = false;
$("unsavedDiscard").onclick = () => {
  const g = current(); if (!g || g.cloud) return;
  if (!discardArmed) { discardArmed = true; $("unsavedDiscard").textContent = t("unsaved.discardAsk"); return; }
  discardArmed = false;
  if (temp && temp.id === g.id) temp = null; else delete store.games[g.id];
  store.currentId = null; saveLocal(); go("spellen"); render();
  notice(t("unsaved.discarded", { name: g.name }));
};
$("saveBtn").onclick = saveCurrent;

// ---------- Ranglijst ----------
// ---------- Ranglijst als afbeelding (vierkant, past als WhatsApp-profielfoto) ----------
// WhatsApp knipt een profielfoto rond af: alles staat daarom binnen de cirkel.
const lastRank = { duo: [], spelers: [] };
async function rankImage(g, mode) {
  // mode: "duo", "spelers" of "beide" (beide = duo's en spelers samen op één afbeelding)
  const S = 1080, c = document.createElement("canvas"); c.width = c.height = S;
  const x = c.getContext("2d"), cx = S / 2;
  try { await Promise.all(['800 64px "Barlow Condensed"', '700 40px "Barlow Condensed"', '600 30px "Barlow"'].map(f => document.fonts.load(f))); } catch (e) {}
  const DISP = '"Barlow Condensed","Arial Narrow",sans-serif', BODY = '"Barlow",system-ui,sans-serif';
  // achtergrond: baan
  const bg = x.createRadialGradient(cx, cx * 0.8, 80, cx, cx, S * 0.75); bg.addColorStop(0, "#26857a"); bg.addColorStop(1, "#0f3f38");
  x.fillStyle = bg; x.fillRect(0, 0, S, S);
  x.strokeStyle = "rgba(255,255,255,.10)"; x.lineWidth = 6;
  x.strokeRect(120, 60, S - 240, S - 120); x.beginPath(); x.moveTo(120, cx); x.lineTo(S - 120, cx); x.stroke();
  x.beginPath(); x.moveTo(cx, 60); x.lineTo(cx, S - 60); x.stroke();
  const fit = (txt, font, max, size) => { let s = size; do { x.font = font.replace("{s}", s); if (x.measureText(txt).width <= max) return s; s -= 2; } while (s > 16); return s; };
  const both = mode === "beide";
  const lists = (both ? ["duo", "spelers"] : [mode]).map(k => ({ k, rows: (lastRank[k] || []).filter(r => r.p > 0).slice(0, both ? 3 : 5) }));
  // maten: één lijst = 5 grote rijen; beide = 2 x 3 compactere rijen met een kopje
  const rh = both ? 66 : 92, gap = both ? 10 : 14, W = 780, left = cx - W / 2;
  const blockH = l => (both ? 44 : 0) + Math.max(l.rows.length, 1) * (rh + gap);
  const bodyH = lists.reduce((n, l) => n + blockH(l), 0) + (both ? 14 : 0);
  const headH = both ? 150 : 236, footH = 70, total = headH + bodyH + footH;
  let y = Math.max(both ? 150 : 110, Math.round((S - total) / 2));
  x.textAlign = "center"; x.textBaseline = "alphabetic";
  if (!both) { // bal
    x.fillStyle = "#d9e93a"; x.beginPath(); x.arc(cx, y + 30, 26, 0, Math.PI * 2); x.fill();
    x.strokeStyle = "#0f3f38"; x.lineWidth = 4; x.beginPath(); x.arc(cx - 26, y + 30, 22, -0.9, 0.9); x.stroke(); x.beginPath(); x.arc(cx + 26, y + 30, 22, Math.PI - 0.9, Math.PI + 0.9); x.stroke();
    y += 86;
  }
  x.fillStyle = "#d9e93a"; x.font = `700 ${both ? 30 : 34}px ${BODY}`;
  const kind = both ? "" : " · " + (mode === "spelers" ? t("rank.plTitle") : t("rank.duoTitle"));
  x.fillText((t("rank.title") + kind).toUpperCase(), cx, y + 30);
  const title = (g.name || "Padel").toUpperCase(); fit(title, `800 {s}px ${DISP}`, both ? 620 : 700, both ? 68 : 76);
  x.fillStyle = "#fff"; x.fillText(title, cx, y + (both ? 96 : 100));
  y += both ? 130 : 136;
  const rk = r => [r.won, r.dr, r.lo, r.w, r.l].join("|");
  lists.forEach((l, li) => {
    if (both) {
      if (li) y += 14;
      x.textAlign = "left"; x.fillStyle = "rgba(255,255,255,.8)"; x.font = `800 30px ${DISP}`;
      x.fillText((l.k === "spelers" ? t("rank.plTitle") : t("rank.duoTitle")).toUpperCase(), left + 8, y + 30);
      y += 44;
    }
    let pos = 0;
    l.rows.forEach((r, i) => {
      if (!i || rk(r) !== rk(l.rows[i - 1])) pos = i + 1; // gelijke stand = gelijke plaats
      const first = rk(r) === rk(l.rows[0]) && ((l.rows[0].won || 0) + (l.rows[0].w || 0)) > 0;
      x.fillStyle = first ? "#d9e93a" : "rgba(255,255,255,.12)";
      x.beginPath(); x.roundRect(left, y, W, rh, both ? 18 : 22); x.fill();
      const ink = first ? "#14302c" : "#fff", soft = first ? "rgba(20,48,44,.7)" : "rgba(255,255,255,.7)";
      const big = both ? 40 : 52, mid = both ? 36 : 44, lab = both ? 18 : 22;
      x.fillStyle = ink; x.textAlign = "center"; x.font = `800 ${big}px ${DISP}`; x.fillText(String(pos), left + 46, y + rh * 0.7);
      const cw = both ? 62 : 70, sx = left + W - 3 * cw - 14;
      [["rank.won", r.won || 0], ["rank.dr", r.dr || 0], ["rank.lo", r.lo || 0]].forEach(([key, n], k) => {
        const mx = sx + k * cw + cw / 2;
        x.fillStyle = soft; x.font = `700 ${lab}px ${BODY}`; x.fillText(t(key), mx, y + rh * 0.34);
        x.fillStyle = ink; x.font = `800 ${mid}px ${DISP}`; x.fillText(String(n), mx, y + rh * 0.84);
      });
      x.textAlign = "left"; x.fillStyle = ink;
      const nm = r.name || "?", maxW = sx - (left + 90) - 14;
      fit(nm, `800 {s}px ${DISP}`, maxW, both ? 40 : 48); x.fillText(nm, left + 90, y + rh * 0.68);
      y += rh + gap;
    });
    if (!l.rows.length) { x.textAlign = "center"; x.fillStyle = "#fff"; x.font = `600 30px ${BODY}`; x.fillText(t("shot.empty"), cx, y + rh * 0.6); y += rh + gap; }
  });
  // voet
  x.textAlign = "center"; x.fillStyle = "rgba(255,255,255,.85)"; x.font = `700 30px ${DISP}`;
  const d = new Date();
  x.fillText("PADEL GAMES · " + d.toLocaleDateString(lang === "en" ? "en-GB" : "nl-NL", { day: "numeric", month: "short", year: "numeric" }), cx, Math.min(y + 40, 940));
  return new Promise(res => c.toBlob(res, "image/png"));
}
$("rankShot").onclick = async () => {
  const g = current(); if (!g) return;
  const m = (document.querySelector('input[name="rankMode"]:checked') || {}).value;
  const mode = m === "spelers" ? "spelers" : m === "duo" ? "duo" : "beide"; // zoals het overzicht dat open staat
  const blob = await rankImage(g, mode); if (!blob) return;
  const name = ("ranglijst-" + (g.name || "padel")).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") + ".png";
  const url = URL.createObjectURL(blob), box = $("shotBox");
  $("shotImg").src = url; box.hidden = false;
  const file = new File([blob], name, { type: "image/png" });
  $("shotShare").hidden = !(navigator.canShare && navigator.canShare({ files: [file] }));
  $("shotShare").onclick = () => navigator.share({ files: [file], title: g.name }).catch(() => {});
  $("shotSave").href = url; $("shotSave").download = name;
};
$("shotClose").onclick = () => { $("shotBox").hidden = true; };
function renderRank(g) {
  const w = $("wins"); w.innerHTML = "";
  const L = g.live;
  const live = g.players.some(p => L.scores[p.id] > 0) || L.teamScores.some(x => x > 0);
  const done = g.sessions;
  // Een game = één opgeslagen uitslag (bijv. 6-4). Punten = de getikte punten binnen die game.
  const gc = {}, pp = {}, pw = {}, pl = {}; g.players.forEach(p => { gc[p.id] = 0; pp[p.id] = 0; pw[p.id] = 0; pl[p.id] = 0; });
  const duos = {}; let points = 0;
  const nd = d => ({ name: duoName(g, d), p: 0, won: 0, dr: 0, lo: 0, w: 0, l: 0 });
  const pdr = {}, plo = {}; g.players.forEach(p => { pdr[p.id] = 0; plo[p.id] = 0; });
  g.teams.forEach(d => { duos[duoKey(d)] = nd(d); });
  done.forEach(s => {
    const r = matchResult(s);
    s.duos.forEach((d, i) => {
      const k = duoKey(d), e = duos[k] || (duos[k] = nd(d));
      const n = Number(s.teamScores[i]) || 0, opp = Number(s.teamScores[1 - i]) || 0;
      e.p++; e.w += n; e.l += opp; points += n; if (r === i) e.won++; else if (r === -1) e.dr++; else e.lo++;
      // spelers: zelf gescoorde punten zijn Voor, de punten van het andere duo Tegen
      d.members.forEach(pid => { if (pid in pp) { pp[pid]++; gc[pid] += Number(s.scores[pid]) || 0; pl[pid] += opp; if (r === i) pw[pid]++; else if (r === -1) pdr[pid]++; else plo[pid]++; } });
    });
  });
  g.players.forEach(p => gc[p.id] = Math.max(0, gc[p.id] + (Number(g.adjust.players[p.id]) || 0)));
  // speeldagen: verschillende datums (in de eigen tijdzone), games: opgeslagen uitslagen
  const days = new Set(done.map(s => { const d = new Date(s.date); return isNaN(d) ? "" : d.toLocaleDateString("sv"); })).size;
  const kpi = (n, k) => `<div class="kpi" data-mode="duo spelers beide"><b>${n}</b><span>${esc(t(k))}</span></div>`;
  $("rankKpis").innerHTML = ""; $("rankKpis").hidden = true; // speeldagen en wedstrijden staan op het profiel

  // Duo's: Sessies, W, G, V (sessies). Spelers: Sessies, Gespeeld, W, V (games).
  const table = (title, sub, label, cols, rows, sort, kind) => {
    rows.sort(sort);
    lastRank[kind.split(" ")[0]] = rows.map(r => ({ ...r })); // voor de afbeelding van de ranglijst
    const key = r => cols.map(c => r[c.k]).join("|");
    const best = rows[0]; let pos = 0, prev = null;
    const body = rows.map((r, k) => {
      if (!prev || key(r) !== key(prev)) pos = k + 1; prev = r;
      const top = best && (best.won > 0 || best.w > 0) && key(r) === key(best);
      const ru = r.uid || (r.pl && nameUid.get(norm(r.name).trim()));
      const nm = ru && cloud.user && ru !== cloud.user.uid ? `<a class="plink" href="#speler-${esc(ru)}" data-name="${esc(r.name)}">${esc(r.name)}</a>` : esc(r.name);
      return `<tr class="${top ? "top" : ""}"><td><span class="pos">${pos}.</span><span class="who">${nm}</span></td>${cols.map(c => `<td><span class="n${c.k === "won" ? " w" : ""}">${r[c.k]}</span></td>`).join("")}</tr>`;
    }).join("");
    const el = document.createElement("div"); el.className = "board wide " + (kind.startsWith("duo") ? "b-duo" : "b-spelers"); el.dataset.mode = kind;
    el.innerHTML = `<table><caption>${esc(title)}<small>${esc(sub)}</small></caption><thead><tr><th>${esc(label)}</th>${cols.map(c => `<th>${c.title ? `<abbr title="${esc(t(c.title))}">${esc(t(c.label))}</abbr>` : esc(t(c.label))}</th>`).join("")}</tr></thead><tbody>${body}</tbody></table>`;
    w.appendChild(el);
  };
  table(t("rank.duoTitle"), t("rank.duoSub"), t("rank.duo"),
    [{ k: "p", label: "rank.games", title: "rank.gamesT" }, { k: "won", label: "rank.won", title: "rank.wonT" }, { k: "dr", label: "rank.dr", title: "rank.drT" }, { k: "lo", label: "rank.lo", title: "rank.loT" }, { k: "w", label: "rank.w", title: "rank.wT" }, { k: "l", label: "rank.l", title: "rank.lT" }],
    Object.values(duos), (a, b) => b.won - a.won || b.dr - a.dr || (b.w - b.l) - (a.w - a.l) || b.w - a.w, "duo beide");
  table(t("rank.plTitle"), t("rank.plSub"), t("rank.player"),
    [{ k: "p", label: "rank.games", title: "rank.gamesT" }, { k: "won", label: "rank.won", title: "rank.wonT" }, { k: "dr", label: "rank.dr", title: "rank.drT" }, { k: "lo", label: "rank.lo", title: "rank.loT" }, { k: "w", label: "rank.w", title: "rank.gwT" }, { k: "l", label: "rank.l", title: "rank.glT" }],
    g.players.map(p => ({ name: p.name, uid: p.uid, pl: true, p: pp[p.id], won: pw[p.id], dr: pdr[p.id], lo: plo[p.id], w: gc[p.id], l: pl[p.id] })),
    (a, b) => b.won - a.won || b.dr - a.dr || (b.w - b.l) - (a.w - a.l) || b.w - a.w, "spelers beide");
  applyRankMode();
  w.querySelectorAll("a.plink").forEach(a => a.addEventListener("click", () => { plHint = { uid: a.getAttribute("href").slice(8), name: a.dataset.name }; }));
  resolveNames(g.players.filter(p => !p.uid).map(p => p.name));
  $("winsHint").textContent = t("rank.hint") + (live ? t("rank.hintLive") : "");
}
// naam → account (uid) voor spelers die niet aan een account gekoppeld zijn; alleen bij precies één geregistreerde speler met die naam
let plHint = { uid: "", name: "" };
const nameUid = new Map(), namePending = new Set();
// Getypte naam → account: eerst wie je kent (medespelers, volgend, volgers), dan de zoeklijst van geregistreerde spelers.
// Alleen bij precies één passende speler (volledige naam, of alleen de voornaam als er één woord is getypt).
async function findAccount(name) {
  const n = norm(name).trim(); if (n.length < 2 || !cloud.user) return null;
  const words = n.split(/[^a-z0-9]+/).filter(Boolean); if (!words.length) return null;
  const fits = x => { const v = norm(x).trim(); return v === n || (words.length === 1 && v.split(/[^a-z0-9]+/)[0] === n); };
  const known = [...mates(), ...(cloud.follows || []), ...followers()].filter(x => x.uid && x.uid !== cloud.user.uid && fits(x.name));
  const ku = [...new Set(known.map(x => x.uid))];
  if (ku.length === 1) return ku[0];
  if (ku.length > 1) return null;
  try {
    const qs = await cloud.db.collection("directory").where("tokens", "array-contains-any", [words[0].slice(0, 12)]).limit(20).get();
    const hits = qs.docs.filter(d => d.id !== cloud.user.uid && fits(d.data().name));
    return hits.length === 1 ? hits[0].id : null;
  } catch (e) { return null; }
}
// Spelers zonder account in een spel koppelen aan hun account (niet jezelf); geeft [{uid, player}] terug voor de uitnodigingen
async function linkKnown(g) {
  const out = [], used = new Set(g.players.map(p => p.uid).filter(Boolean));
  if (cloud.user) used.add(cloud.user.uid);
  for (const p of g.players) {
    if (p.uid || isMyName(p.name)) continue;
    const uid = await findAccount(p.name);
    if (uid && !used.has(uid)) { p.uid = uid; used.add(uid); out.push({ uid, player: p.id }); }
  }
  return out;
}
async function resolveNames(names) {
  if (!cloud.user) return;
  const todo = [...new Set(names.map(n => norm(n).trim()).filter(n => n.length >= 2 && !nameUid.has(n) && !namePending.has(n)))];
  if (!todo.length) return;
  todo.forEach(n => namePending.add(n));
  let found = false;
  for (const n of todo) {
    const uid = await findAccount(n);
    namePending.delete(n); nameUid.set(n, uid); if (uid) found = true;
  }
  if (found && current()) renderRank(current());
}
// Tijd bij Sessie starten: twee eenvoudige keuzelijsten (uur en kwartier) in plaats van de klok van de telefoon,
// zodat het op elk scherm past en de knoppen in beeld blijven
function ssShowTime() {
  const [h, m] = ($("ssTime").value || "20:00").split(":").map(Number);
  const hh = Math.min(23, Math.max(6, h || 0)), mm = Math.round((m || 0) / 15) * 15;
  $("ssHour").value = pad2(mm === 60 ? Math.min(23, hh + 1) : hh); $("ssMin").value = pad2(mm === 60 ? 0 : mm);
  ssSetTime();
}
function ssSetTime() { $("ssTime").value = $("ssHour").value + ":" + $("ssMin").value; }
$("ssHour").addEventListener("change", ssSetTime); $("ssMin").addEventListener("change", ssSetTime);
const RKEY = "padel-rank-mode";
function rankMode() { const r = document.querySelector('input[name="rankMode"]:checked'); return r ? r.value : "duo"; }
function applyRankMode() {
  const m = rankMode();
  document.querySelectorAll("#wins .board, #rankKpis .kpi").forEach(b => { b.hidden = !b.dataset.mode.split(" ").includes(m); });
  $("wins").classList.toggle("both", m === "beide");
  $("rankKpis").classList.toggle("two", m !== "beide"); $("rankKpis").classList.toggle("three", m === "beide");
}
try { const saved = localStorage.getItem(RKEY); const r = saved && document.querySelector(`input[name="rankMode"][value="${saved}"]`); if (r) r.checked = true; } catch (e) {}
document.querySelectorAll('input[name="rankMode"]').forEach(r => r.addEventListener("change", () => { applyRankMode(); try { localStorage.setItem(RKEY, rankMode()); } catch (e) {} }));

// ---------- Sessies ----------
function winnersOf(g, s) {
  const inS = g.players.filter(p => s.duos.some(d => d.members.includes(p.id)));
  const ps = inS.map(p => Number(s.scores[p.id]) || 0), pTop = Math.max(0, ...ps);
  return pTop > 0 ? inS.filter((p, i) => ps[i] === pTop).map(p => p.name) : [];
}
const LOCK_MS = 48 * 3600e3;
// Alle sessies van vóór deze regel (16 dec 2026, 23:35) staan meteen vast; nieuwere 48 uur na het opslaan.
const LOCK_BEFORE = Date.parse("2026-12-16T22:35:00Z");
// hoeveel sessies achteraan de lijst (de oudste) al vaststaan
const lockedTail = list => { let n = 0; for (let k = list.length - 1; k >= 0 && sessionLocked(list[k]); k--) n++; return n; };
const sessionLocked = s => { const d = new Date(s && s.date).getTime(); return isNaN(d) || d < LOCK_BEFORE || Date.now() - d > LOCK_MS; };
function renderArchive(g) {
  const a = $("archive"); a.innerHTML = "";
  const n = g.sessions.length;
  const own = isOwn(g);
  $("matchesSum").textContent = (n ? t("matches.sum", { n: nn(n, "n.session", "n.sessions") }) : t("matches.empty"))
    + (n && !own ? " " + t("m.ownerOnly", { name: g.ownerName || t("share.maker") }) : "");
  g.sessions.forEach(s => {
    const d = new Date(s.date);
    const day = d.toLocaleDateString(locale(), { weekday: "long", day: "numeric", month: "long", year: "numeric" });
    const time = d.toLocaleTimeString(locale(), { hour: "2-digit", minute: "2-digit" });
    const winP = winnersOf(g, s).join(" & ") || "-";
    const sp = g.players.filter(p => s.duos.some(x => x.members.includes(p.id)));
    const r = matchResult(s);
    const el = document.createElement("div"); el.className = "past";
    // na 48 uur staat een sessie vast: niet meer bewerken of verwijderen
    const locked = sessionLocked(s), canEdit = own && !locked;
    el.innerHTML = `<div class="head"><div class="date">${esc(day)}<span>${esc(time)}</span></div>${locked ? `<span class="lockd" title="${esc(t("m.lockedTip"))}">🔒 ${esc(t("m.locked"))}</span>` : ""}${canEdit ? `<span class="acts"><button class="del edit" type="button">${esc(t("m.edit"))}</button><button class="del remove" type="button">${esc(t("m.delete"))}</button></span>` : ""}</div>
      <div class="winner"><span class="res">${esc(r === -1 ? t("m.draw") : t("m.wins", { name: sname(g, s, r) }))}</span> · ${esc(t("m.most", { names: winP }))}</div>${Array.isArray(s.sets) && s.sets.length ? `<div class="msets">${esc(t("pd.sets", { list: setsText(s.sets) }))}</div>` : ""}${s.club ? `<div class="msets">${esc(t("bk.at", { name: s.club }))}</div>` : ""}
      <div class="row teamrow"><span class="rl">${esc(t("m.duos"))}</span><span>${esc(sname(g, s, 0))} <b>${Number(s.teamScores[0]) || 0}</b> – <b>${Number(s.teamScores[1]) || 0}</b> ${esc(sname(g, s, 1))}</span></div>
      <div class="row"><span class="rl">${esc(t("m.indiv"))}</span>${sp.map(p => `<span>${esc(p.name)} <b>${Number(s.scores[p.id]) || 0}</b></span>`).join("")}</div>
      <div class="ask" hidden><span>${esc(t("m.askDelete"))}</span><button class="no" type="button">${esc(t("cancel"))}</button><button class="danger yes" type="button">${esc(t("m.delete"))}</button></div>
      <div class="editform" hidden>
        <div class="egrid">${[0, 1].map(i => `<label>${esc(sname(g, s, i))}<input type="number" min="0" inputmode="numeric" data-t="${i}" value="${Number(s.teamScores[i]) || 0}"></label>`).join("")}</div>
        <div class="egrid">${sp.map(p => `<label>${esc(p.name)}<input type="number" min="0" inputmode="numeric" data-p="${esc(p.id)}" value="${Number(s.scores[p.id]) || 0}"></label>`).join("")}</div>
        <label class="eclub">${esc(t("sc.label"))}<select class="eclubsel"></select></label>
        <div class="ebar"><button class="ecancel" type="button">${esc(t("cancel"))}</button><button class="esave" type="button">${esc(t("save"))}</button></div>
      </div>`;
    a.appendChild(el);
    if (!canEdit) { el.querySelector(".ask").remove(); el.querySelector(".editform").remove(); return; }
    if (!cloud.user) el.querySelector(".eclub").hidden = true;
    const ask = el.querySelector(".ask"), form = el.querySelector(".editform");
    el.querySelector(".remove").onclick = () => { form.hidden = true; ask.hidden = false; };
    el.querySelector(".no").onclick = () => { ask.hidden = true; };
    el.querySelector(".yes").onclick = () => isOwn(current()) && !sessionLocked(s) && mutate(x => { const i = x.sessions.findIndex(y => y.id === s.id); if (i > -1) x.sessions.splice(i, 1); });
    el.querySelector(".edit").onclick = () => { ask.hidden = true; form.hidden = false; clubOptions(form.querySelector(".eclubsel"), s.club || ""); loadClubs(); const f = form.querySelector("input"); if (f) f.focus(); };
    el.querySelector(".ecancel").onclick = () => render();
    el.querySelector(".esave").onclick = () => {
      const val = i => Math.max(0, parseInt(i.value, 10) || 0);
      const ts = {}, ps = {};
      form.querySelectorAll("input[data-t]").forEach(i => { ts[i.dataset.t] = val(i); });
      form.querySelectorAll("input[data-p]").forEach(i => { ps[i.dataset.p] = val(i); });
      const club = form.querySelector(".eclubsel").value;
      if (isOwn(current()) && !sessionLocked(s)) mutate(x => {
        const tt = x.sessions.find(y => y.id === s.id); if (!tt) return;
        if (club) tt.club = club; else delete tt.club;
        Object.entries(ts).forEach(([k, v]) => tt.teamScores[+k] = v);
        Object.entries(ps).forEach(([k, v]) => tt.scores[k] = v);
      });
    };
  });
}

// ---------- Mijn spellen: spelers aanpassen, delen en baan boeken per spel ----------
function selectGame(id) {
  if (!(store.games[id] || (temp && temp.id === id))) return false;
  if (store.currentId !== id) {
    if (typeof saveDisarm === "function") saveDisarm();
    store.currentId = id; saveLocal(); watchCurrent();
  }
  return true;
}
function openGameEdit(mode) {
  const g = current(); if (!g) return;
  const own = isOwn(g);
  $("gameEditTitle").textContent = g.name;
  $("gameEdit").hidden = false; $("editMsg").textContent = "";
  $("renameForm").hidden = mode !== "edit"; $("shareLink").hidden = true; $("shareOpts").hidden = true;
  $("shareInfo").hidden = mode !== "share";
  $("shareInfo").textContent = g.cloud
    ? t("share.info") + " " + (own ? t("share.own") : t("share.other", { name: g.ownerName || t("share.maker") }))
    : t("share.temp");
  setTimeout(() => $("gameEdit").scrollIntoView({ behavior: "smooth", block: "start" }), 0);
}
function closeGameEdit() { $("gameEdit").hidden = true; $("renameForm").hidden = true; $("shareLink").hidden = true; $("shareOpts").hidden = true; }
$("gameEditClose").onclick = closeGameEdit;
function gameAction(id, act) {
  if (!selectGame(id)) return;
  if (act === "edit") { openGameEdit("edit"); openRename(); }
  else if (act === "share") { openGameEdit("share"); shareGame(); }
}

// ---------- Menu: dit spel ----------
function renderMenu(g) {
  if (!g) return;
  $("thisGameTitle").textContent = g.name;
  $("saveBtn").hidden = !!g.cloud;
  const own = !g.cloud || (!!cloud.user && g.owner === cloud.user.uid);
  $("deleteGame").hidden = !own;
}

// Spelers en duo's aanpassen; nieuwe spelers toevoegen en weer weghalen
const rnInputs = () => [...$("rnPlayers").querySelectorAll("input")];
function rnRelabel() {
  [...$("rnPlayers").querySelectorAll(".prow")].forEach((l, i) => {
    const inp = l.querySelector("input");
    l.querySelector(".lt").textContent = inp.dataset.pid ? t("ng.player", { n: i + 1 }) : t("rn.newPlayer");
  });
}
function rnAddInput(name, pid, focus) {
  const n = rnInputs().length; if (n >= MAX_PLAYERS) { $("editMsg").textContent = t("err.maxPlayers", { n: MAX_PLAYERS }); return; }
  const inp = playerRow($("rnPlayers"), { label: pid ? t("ng.player", { n: n + 1 }) : t("rn.newPlayer"), value: name, pid, trash: !pid, onInput: () => rnRefresh(), onTrash: () => { rnRelabel(); rnRefresh(); } });
  if (focus) { rnRefresh(); inp.focus(); }
}
const rnSingles = () => rnInputs().filter(x => x.value.trim()).length < SINGLES_BELOW;
function rnRefresh(want) {
  const inputs = rnInputs();
  const opts = inputs.map((x, i) => ({ value: i, label: x.value.trim() || (x.dataset.pid ? t("ng.player", { n: i + 1 }) : t("rn.newPlayer")) }));
  const single = rnSingles();
  $("rnDuos").closest("fieldset").hidden = single;
  if (single) $("rnDuos").innerHTML = "";
  else duoRows($("rnDuos"), opts, Math.floor(inputs.length / 2), want);
  $("rnDuos").querySelectorAll("select").forEach(s => s.onchange = () => rnRefresh());
  if (!$("renameForm").hidden) setTimeout(rnLock, 0);
  const picks = readDuos($("rnDuos")).flat().map(Number);
  const left = opts.filter(o => !picks.includes(o.value));
  $("rnLeft").textContent = single ? t("ng.singles", { names: opts.map(o => o.label).join(", ") }) : left.length ? t("ng.left", { names: left.map(o => o.label).join(", ") }) : "";
  const me = $("rnMe"), was = me.value;
  me.innerHTML = `<option value="">${esc(t("rn.nobody"))}</option>` + opts.map(o => `<option value="${o.value}">${esc(o.label)}</option>`).join("");
  me.value = [...me.options].some(o => o.value === was) ? was : "";
}
// Wie mag wat? Zonder inloggen (eigen spel op dit apparaat) alles. Ingelogd: je eigen naam altijd;
// de maker ook de namen van spelers zonder account, de spelnaam, nieuwe spelers en de duo's.
const rnFull = g => !g.cloud || isOwn(g);
function rnLock() {
  const g = current(); if (!g) return;
  const full = rnFull(g), mine = myPid(g), meSel = $("rnMe").value;
  rnInputs().forEach((inp, i) => {
    const p = g.players.find(q => q.id === inp.dataset.pid);
    const self = !!p && (p.id === mine || (!mine && meSel !== "" && +meSel === i));
    const ok = !p || !g.cloud || self || (full && !(p.uid && cloud.user && p.uid !== cloud.user.uid));
    inp.disabled = !ok; inp.closest(".prow").classList.toggle("locked", !ok);
  });
  $("rnName").disabled = !full; $("rnAdd").hidden = !full;
  $("rnDuos").querySelectorAll("select").forEach(s => { s.disabled = !full; });
  $("rnMe").disabled = !!(g.cloud && mine && !full); // herkend aan je account
  // spelers die al aan iemand anders hangen kun je niet als 'jij' kiezen
  [...$("rnMe").options].forEach(o => { const inp = rnInputs()[+o.value], p = o.value !== "" && inp && g.players.find(q => q.id === inp.dataset.pid);
    o.disabled = !!(g.cloud && cloud.user && p && p.uid && p.uid !== cloud.user.uid); });
  const owner = g.ownerName || t("share.maker");
  $("rnLockHint").hidden = !g.cloud;
  $("rnLockHint").textContent = !g.cloud ? "" : full ? t("rn.lockOwner") : t(mine || meSel !== "" ? "rn.lockOther" : "rn.lockWho", { name: owner });
}
function openRename() {
  const g = current(); if (!g) return;
  $("rnName").value = g.name; $("rnPlayers").innerHTML = "";
  g.players.forEach(p => rnAddInput(p.name, p.id, false));
  // spelers met een account: niet nog eens als suggestie tonen in de andere velden
  rnInputs().forEach(inp => { const p = g.players.find(q => q.id === inp.dataset.pid); if (p && p.uid) { inp.dataset.uid = p.uid; inp.dataset.linkName = p.name; } });
  const idx = pid => g.players.findIndex(p => p.id === pid);
  const inTeams = g.teams.flatMap(d => d.members.map(idx));
  const rest = g.players.map((p, i) => i).filter(i => !inTeams.includes(i));
  rnRefresh([...inTeams, ...rest]);
  // jij: herkend aan je account; nog niet gekoppeld? dan aan je naam
  let me = myPid(g);
  if (!me && cloud.user) { const hits = g.players.filter(p => !p.uid && isMyName(p.name)); if (hits.length === 1) me = hits[0].id; }
  $("rnMeRow").hidden = !cloud.user; $("rnMe").value = me ? String(idx(me)) : "";
  $("renameForm").hidden = false; $("editMsg").textContent = "";
  rnLock();
}
$("rnMe").addEventListener("change", rnLock);
$("rnAdd").onclick = () => rnAddInput("", "", true);
$("rnCancel").onclick = () => { $("renameForm").hidden = true; closeGameEdit(); };
$("renameForm").addEventListener("submit", async e => {
  e.preventDefault();
  const g = current(); if (!g) return;
  const rows = rnInputs().map((x, i) => ({ i, pid: x.dataset.pid, name: x.value.trim(), link: x.dataset.uid || "", open: !x.disabled }));
  if (rows.some(r => r.pid && !r.name)) { $("editMsg").textContent = t("err.existingName"); return; }
  const named = rows.filter(r => r.name);
  if (new Set(named.map(r => r.name.toLowerCase())).size < named.length) { $("editMsg").textContent = t("err.unique"); return; }
  const rnSingle = rnSingles();
  const duoIdx = rnSingle ? rows.filter(r => r.name).map(r => [r.i]) : readDuos($("rnDuos")).map(p => p.map(Number));
  const picks = duoIdx.flat();
  if (picks.some(i => !rows[i] || !rows[i].name)) { $("editMsg").textContent = t("err.names"); return; }
  if (new Set(picks).size < picks.length) { $("editMsg").textContent = t("err.oneDuo"); return; }
  if (duoIdx.length < 2) { $("editMsg").textContent = t(rnSingle ? "err.min2" : "err.twoDuos"); return; }
  const name = $("rnName").value.trim(), meSel = $("rnMe").value, uid = cloud.user && cloud.user.uid;
  if (!rnFull(g)) { // geen maker: alleen je eigen naam (en wie jij bent)
    const mineRow = rows.find((r, i) => !rnInputs()[i].disabled && r.pid);
    if (!mineRow) { $("editMsg").textContent = t("rn.pickMe"); return; }
    const myP = mineRow.pid;
    mutate(x => {
      const p = x.players.find(q => q.id === myP); if (!p) return;
      if (p.uid && p.uid !== uid) return; // van iemand anders
      if (!p.uid && uid && !x.players.some(q => q.uid === uid)) p.uid = uid;
      if (mineRow.name) p.name = mineRow.name;
    });
    $("renameForm").hidden = true; $("editMsg").textContent = t("rn.savedMine", { name: mineRow.name });
    return;
  }
  const added = rows.filter(r => !r.pid && r.name).map(r => r.name);
  // spelers zonder account: gekozen uit de suggesties, of herkend aan de getypte naam
  const had = new Set(g.players.map(p => p.uid).filter(Boolean));
  if (cloud.user) for (const r of rows) {
    const p = r.pid && g.players.find(q => q.id === r.pid);
    if (!r.name || !r.open || (p && p.uid) || (meSel !== "" && +meSel === r.i)) { if (p && p.uid) r.link = ""; continue; }
    if (!r.link && !isMyName(r.name)) r.link = await findAccount(r.name) || "";
    if (r.link === uid || had.has(r.link)) r.link = "";
  }
  if (current() !== g) return;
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
    const usedU = new Set(x.players.map(p => p.uid).filter(Boolean));
    rows.forEach(r => { const p = r.link && x.players.find(q => q.id === idToPid[r.i]); if (p && !p.uid && !usedU.has(r.link)) { p.uid = r.link; usedU.add(r.link); } });
    x.teams = duoIdx.map(p => ({ members: p.map(i => idToPid[i]) })).filter(d => d.members.every(Boolean));
    // spelen er duo's die niet meer bestaan? dan de eerste twee nieuwe duo's/spelers neerzetten
    const known = new Set(x.teams.map(duoKey));
    if (!x.live.duos.every(d => known.has(duoKey(d)))) { x.live.duos = clone(x.teams.slice(0, 2)); x.live.extra = []; }
    if (uid) {
      x.players.forEach(p => { if (p.uid === uid) delete p.uid; });
      if (meSel !== "" && idToPid[+meSel]) { const p = x.players.find(q => q.id === idToPid[+meSel]); if (p && !p.uid) p.uid = uid; }
    }
  });
  $("renameForm").hidden = true;
  const g2 = current();
  if (g2 && g2.cloud) {
    const linked = rows.filter(r => r.link).map(r => { const p = g2.players.find(q => q.uid === r.link); return p && { uid: r.link, player: p.id }; }).filter(Boolean);
    if (linked.length) sendInvites(g2, linked);
  }
  $("editMsg").textContent = added.length ? t("rn.added", { names: added.join(", ") }) : t("rn.saved");
  if (current()) $("gameEditTitle").textContent = current().name;
});

// Oud spel met een lange, willekeurige id: de maker krijgt bij delen een nieuwe, leesbare id.
// Het oude document blijft als verwijzing (movedTo) bestaan, zodat oude links blijven werken.
async function shortenId(g) {
  const old = g.id, u = cloud.user;
  const snap = await gref(old).get(); if (!snap.exists) return g;
  const data = snap.data(), members = data.members || [u.uid];
  let id; do { id = gameId(data.name); } while ((await gref(id).get()).exists);
  const copy = { ...data, members: [u.uid], updated: Date.now() };
  await gref(id).set(copy);
  if (members.length > 1) await gref(id).update({ members });
  await gref(old).update({ movedTo: id, members: [u.uid] });
  if (cloud.unsubGame) { cloud.unsubGame(); cloud.unsubGame = null; }
  delete store.games[old];
  store.games[id] = normalize({ ...copy, members, id, cloud: true });
  if (store.currentId === old) store.currentId = id;
  saveLocal(); watchCurrent(); render();
  return store.games[id];
}
async function shareGame() {
  let g = current(); if (!g || !g.cloud) return;
  if (!niceId(g.id) && isOwn(g)) {
    try { g = await shortenId(g); } catch (e) { $("editMsg").textContent = saveFail(e); }
  }
  const url = location.origin + location.pathname + "#spel/" + g.id;
  const msg = t("sg2.msg", { game: g.name, link: url });
  const box = $("shareLink"); box.value = url; box.hidden = false;
  $("shareOpts").hidden = false;
  $("shareGameWa").href = "https://wa.me/?text=" + encodeURIComponent(msg);
  $("shareGameOther").hidden = !navigator.share;
  $("shareGameOther").onclick = () => navigator.share({ title: g.name, text: msg }).catch(() => {});
  $("shareGameCopy").onclick = () => {
    const done = () => { $("editMsg").textContent = t("share.copied"); };
    const fail = () => { box.focus(); box.select(); $("editMsg").textContent = t("share.copyFail"); };
    try { navigator.clipboard.writeText(url).then(done, fail); } catch (e) { fail(); }
  };
  $("editMsg").textContent = t("sg2.pick");
}

(() => {
  const btn = $("deleteGame"); let on = false, tm = null;
  btn.onclick = async () => {
    const g = current(); if (!g) return;
    if (!on) {
      on = true; btn.textContent = t("del.ask", { name: g.name });
      $("toolMsg").textContent = t("del.warn", { name: g.name, n: nn(g.sessions.length, "n.session", "n.sessions") });
      tm = setTimeout(() => { on = false; btn.textContent = t("tools.delete"); $("toolMsg").textContent = ""; }, 5000); return;
    }
    clearTimeout(tm); on = false; btn.textContent = t("tools.delete");
    await deleteGame(g, m => { $("toolMsg").textContent = m; });
  };
})();
// Spel verwijderen (alleen de maker); gebruikt door het menu en de prullenbak in Mijn spellen
async function deleteGame(g, fail) {
  if (!isOwn(g)) { fail(t("del.onlyOwner")); return false; }
  try { if (g.cloud) await gref(g.id).delete(); }
  catch (e) { fail(t("del.fail", { msg: errText(e) })); return false; }
  const wasCur = store.currentId === g.id;
  if (wasCur && cloud.unsubGame) { cloud.unsubGame(); cloud.unsubGame = null; }
  if (temp && temp.id === g.id) temp = null; else delete store.games[g.id];
  if (wasCur) store.currentId = null;
  saveLocal(); menuOpen = false;
  $("toolMsg").textContent = "";
  go("spellen"); render();
  notice(t("del.done", { name: g.name }));
  return true;
}


// ---------- Telling kiezen, sets, wisselvoorstel ----------
function renderScoring(g, canPick) {
  const L = g.live, fresh = isFresh(g) && !L.sets.length && !(L.set.a || L.set.b);
  $("scoreModeBox").hidden = true;
  $("modeGames").checked = !padelMode(g); $("modePadel").checked = padelMode(g);
  $("modeGames").disabled = $("modePadel").disabled = !fresh;
  $("goldenRow").hidden = !padelMode(g);
  $("golden").checked = g.golden !== false; $("golden").disabled = !fresh;
  $("modeHint").hidden = true;
  const st = padelMode(g) ? setsText(L.sets, L.set) : "";
  $("setsLine").hidden = !st;
  $("setsLine").textContent = st ? (isTiebreak(L) ? t("pd.tb") + " · " : "") + t("pd.sets", { list: st }) : "";
  // eerlijke wissel: welke twee duo's speelden het minst tegen elkaar?
  let tip = null;
  if (canPick) {
    const cnt = {}, last = {}, pk = (a, b) => [a, b].sort().join("|");
    g.sessions.forEach((s, n) => { const k = pk(duoKey(s.duos[0]), duoKey(s.duos[1])); cnt[k] = (cnt[k] || 0) + 1; if (!(k in last)) last[k] = n; });
    for (let a = 0; a < g.teams.length; a++) for (let b = a + 1; b < g.teams.length; b++) {
      const k = pk(duoKey(g.teams[a]), duoKey(g.teams[b])), c = cnt[k] || 0, r = k in last ? last[k] : 1e9;
      if (!tip || c < tip.c || (c === tip.c && r > tip.r)) tip = { a: g.teams[a], b: g.teams[b], c, r };
    }
    const cur = pk(duoKey(L.duos[0]), duoKey(L.duos[1]));
    if (tip && pk(duoKey(tip.a), duoKey(tip.b)) === cur) tip = null;
  }
  tip = null; // de knop 'Laat de app kiezen' vervangt dit voorstel
  if ((L.extra || []).length) tip = null; // bij meerdere wedstrijden zet de app zelf de volgende ronde klaar
  $("rotBox").hidden = !tip;
  if (tip) {
    $("rotText").textContent = t("rot.hint", { a: duoName(g, tip.a), b: duoName(g, tip.b) });
    $("rotUse").onclick = () => mutate(x => { if (!isFresh(x)) return; x.live.duos = [clone(tip.a), clone(tip.b)]; });
  }
}
document.querySelectorAll('input[name="scoreMode"]').forEach(r => r.onchange = () => {
  const v = r.value; mutate(x => { if (!isFresh(x)) return; x.scoring = v; padelState(x.live); x.live.pts = { a: 0, b: 0 }; x.live.set = { a: 0, b: 0 }; x.live.sets = []; });
});
$("golden").onchange = () => { const v = $("golden").checked; mutate(x => { if (isFresh(x)) x.golden = v; }); };

// ---------- Spelmodus: twee grote vlakken om te tikken ----------
// welke wedstrijd staat in de spelmodus (0 = de eerste, 1.. = extra wedstrijden)
let pmMatch = 0;
function extraPlus(j, i) {
  mutate(x => { const mm = (x.live.extra || [])[j]; if (!mm) return; mm.teamScores[i]++; mm.duos[i].members.forEach(pid => { x.live.scores[pid] = (Number(x.live.scores[pid]) || 0) + 1; }); x.live.history.push("x:" + j + ":" + i); });
  vibrate();
}
function renderPlayMode(g) {
  if ($("playMode").hidden || !g) return;
  const L = g.live, pm = padelMode(g), ex = L.extra || [];
  if (pmMatch > ex.length) pmMatch = 0;
  const tabs = $("pmTabs"); tabs.hidden = !ex.length;
  tabs.innerHTML = ex.length ? [0, ...ex.map((_, j) => j + 1)].map(k => `<button type="button" data-k="${k}" aria-pressed="${k === pmMatch}">${esc(t("mt.match", { n: k + 1 }))}</button>`).join("") : "";
  tabs.querySelectorAll("button").forEach(b => b.onclick = () => { pmMatch = +b.dataset.k; renderPlayMode(current()); });
  const m = pmMatch ? ex[pmMatch - 1] : null;
  [0, 1].forEach(i => {
    const b = $("pm" + i), k = i ? "b" : "a";
    if (m) {
      b.querySelector(".pm-name").textContent = duoName(g, m.duos[i]);
      b.querySelector(".pm-score").textContent = m.teamScores[i];
      b.querySelector(".pm-sub").textContent = t("pm.tapGame");
      return;
    }
    b.querySelector(".pm-name").textContent = tname(g, i);
    b.querySelector(".pm-score").textContent = pm ? ptLabel(g, i) : L.teamScores[i];
    b.querySelector(".pm-sub").textContent = pm ? t("pd.sub", { g: L.set[k], s: setsWon(L, i), t: L.teamScores[i] }) : t("pm.tapGame");
  });
  $("pmSets").textContent = pm ? setsText(L.sets, L.set) : "";
  $("pmUndo").disabled = L.history.length === 0;
}
function openPlayMode() {
  $("playMode").hidden = false; document.body.classList.add("noscroll");
  const el = document.documentElement;
  try { if (el.requestFullscreen && !document.fullscreenElement) el.requestFullscreen().catch(() => {}); } catch (e) {}
  renderPlayMode(current()); syncWake();
}
function closePlayMode() {
  $("playMode").hidden = true; document.body.classList.remove("noscroll");
  try { if (document.fullscreenElement && document.exitFullscreen) document.exitFullscreen().catch(() => {}); } catch (e) {}
  syncWake();
}
$("playBtn").onclick = openPlayMode;

// ---------- Galaxy Watch koppelen ----------
// De telefoon maakt een code van 6 cijfers (10 minuten geldig). Het horloge logt anoniem in, zoekt de code op en zet
// er zijn eigen id in. De telefoon ziet dat en zet het horloge in 'watchers' van het spel: dan mag het horloge de
// live stand bijwerken (en verder niets). Ontkoppelen haalt alle horloges weer weg.
let watchUnsub = null, watchTimer = null;
function closeWatch() {
  $("watchBox").hidden = true;
  if (watchUnsub) { watchUnsub(); watchUnsub = null; }
  clearInterval(watchTimer);
}
$("watchBtn").onclick = async () => {
  const g = current(); if (!g) return;
  if (!cloud.user) { needLogin("wt.login"); return; }
  if (!g.cloud) { notice(t("wt.notOnline")); return; }
  const code = String(Math.floor(100000 + Math.random() * 900000)), expires = Date.now() + 10 * 60 * 1000;
  const path = (IS_TEST ? "testenv/v1/" : "") + "games/" + g.id, ref = col("watchlinks").doc(code);
  $("watchBox").hidden = false; $("watchCode").textContent = "…"; $("watchMsg").textContent = "";
  $("watchHint").textContent = t("wt.hint");
  $("watchUnlink").hidden = !(g.watchers || []).length;
  try { await ref.set({ uid: cloud.user.uid, path, name: (g.name || "").slice(0, 80), created: Date.now(), expires }); }
  catch (e) { $("watchMsg").textContent = t("wt.fail", { msg: errText(e) }); return; }
  $("watchCode").textContent = code.slice(0, 3) + " " + code.slice(3);
  const tick = () => { const s = Math.max(0, Math.round((expires - Date.now()) / 1000)); if (!s) { $("watchCode").textContent = "—"; $("watchMsg").textContent = t("wt.expired"); clearInterval(watchTimer); ref.delete().catch(() => {}); } else $("watchMsg").textContent = t("wt.wait", { m: Math.floor(s / 60), s: pad2(s % 60) }); };
  tick(); clearInterval(watchTimer); watchTimer = setInterval(tick, 1000);
  if (watchUnsub) watchUnsub();
  watchUnsub = ref.onSnapshot(d => {
    const w = d.exists && d.data().watchUid; if (!w) return;
    clearInterval(watchTimer);
    mutate(x => { x.watchers = [...new Set([...(x.watchers || []), w])].slice(-6); });
    ref.delete().catch(() => {});
    $("watchCode").textContent = "✓"; $("watchMsg").textContent = t("wt.done"); $("watchUnlink").hidden = false;
    if (watchUnsub) { watchUnsub(); watchUnsub = null; }
  }, () => {});
};
$("watchClose").onclick = closeWatch;
$("watchUnlink").onclick = () => { mutate(x => { x.watchers = []; }); $("watchUnlink").hidden = true; $("watchMsg").textContent = t("wt.unlinked"); };
$("pmClose").onclick = closePlayMode;
$("pm0").onclick = () => pmMatch ? extraPlus(pmMatch - 1, 0) : duoPlus(0);
$("pm1").onclick = () => pmMatch ? extraPlus(pmMatch - 1, 1) : duoPlus(1);
$("pmUndo").onclick = () => { mutate(undoLast); vibrate(); };

// ---------- Uitslag delen als afbeelding ----------
function resultImage(g, s) {
  const c = document.createElement("canvas"); c.width = 1080; c.height = 1080;
  const x = c.getContext("2d"), F = "'Barlow Condensed','Arial Narrow',sans-serif", B = "Barlow,system-ui,sans-serif";
  const rr = (X, Y, w, h, r) => { x.beginPath(); x.moveTo(X + r, Y); x.arcTo(X + w, Y, X + w, Y + h, r); x.arcTo(X + w, Y + h, X, Y + h, r); x.arcTo(X, Y + h, X, Y, r); x.arcTo(X, Y, X + w, Y, r); x.closePath(); };
  x.fillStyle = "#1f6f63"; x.fillRect(0, 0, 1080, 1080);
  x.fillStyle = "#d9e93a"; x.beginPath(); x.arc(940, 140, 64, 0, 2 * Math.PI); x.fill();
  x.fillStyle = "#fff"; x.font = `800 64px ${F}`; x.fillText("PADEL GAMES", 80, 140);
  const d = new Date(s.date);
  x.font = `600 40px ${B}`; x.globalAlpha = .85;
  x.fillText(g.name + (isNaN(d) ? "" : " · " + d.toLocaleDateString(locale(), { day: "numeric", month: "long", year: "numeric" })), 80, 205);
  x.globalAlpha = 1;
  const r = matchResult(s), sc = s.teamScores.some(v => v > 0) ? s.teamScores : s.duos.map(dd => dd.members.reduce((n, pid) => n + (Number(s.scores[pid]) || 0), 0));
  const fit = (txt, max, size) => { let z = size; do { x.font = `800 ${z}px ${F}`; z -= 4; } while (x.measureText(txt).width > max && z > 30); };
  [0, 1].forEach(i => {
    const y0 = 330 + i * 290, win = r === i, nm = duoName(g, s.duos[i]).toUpperCase();
    x.fillStyle = win ? "rgba(217,233,58,.18)" : "rgba(255,255,255,.08)"; rr(60, y0, 960, 250, 28); x.fill();
    x.fillStyle = "#fff"; fit(nm, 620, 72); x.fillText(nm, 110, y0 + 110);
    x.font = `600 36px ${B}`; x.globalAlpha = .85; x.fillText(win ? t("img.win") : r === -1 ? t("m.draw") : "", 110, y0 + 175); x.globalAlpha = 1;
    x.fillStyle = win ? "#d9e93a" : "#fff"; x.font = `800 190px ${F}`; x.textAlign = "right"; x.fillText(String(sc[i]), 960, y0 + 195); x.textAlign = "left";
  });
  x.fillStyle = "#fff"; x.font = `600 38px ${B}`;
  if (Array.isArray(s.sets) && s.sets.length) x.fillText(t("pd.sets", { list: setsText(s.sets) }), 80, 960);
  x.globalAlpha = .7; x.font = `600 30px ${B}`; x.fillText("mdrobalo.github.io/Padel-score", 80, 1020); x.globalAlpha = 1;
  return c;
}
async function shareResult(g, s) {
  try { if (document.fonts && document.fonts.ready) await document.fonts.ready; } catch (e) {}
  const c = resultImage(g, s);
  const blob = await new Promise(res => c.toBlob(res, "image/png"));
  const file = new File([blob], "padel-uitslag.png", { type: "image/png" });
  try {
    if (navigator.canShare && navigator.canShare({ files: [file] })) { await navigator.share({ files: [file], title: g.name }); return; }
  } catch (e) { if (e && e.name === "AbortError") return; }
  const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = "padel-uitslag.png";
  document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}
$("shareLast").onclick = () => { const g = current(); if (g && g.sessions[0]) shareResult(g, g.sessions[0]); };

// ---------- Knoppen van de stand ----------
$("undo").onclick = () => mutate(undoLast);
function newSession(pickedClub) {
  const g0 = current();
  const had = !!g0 && (g0.live.teamScores.some(v => v > 0) || extraScore(g0.live) || g0.players.some(p => g0.live.scores[p.id] > 0));
  let round = null;
  // eigen planning (zonder spel) vooraf bepalen: de functie hieronder kan twee keer draaien (lokaal en online)
  const mine = had ? openFirst(myPlans) : null;
  let usedPlan = null;
  mutate(x => {
    const L = x.live;
    const exP = new Set((L.extra || []).flatMap(m => m.duos.flatMap(d => d.members)));
    const mainScores = Object.fromEntries(Object.entries(L.scores).map(([k, v]) => [k, exP.has(k) ? 0 : v]));
    const any = Object.values(mainScores).some(v => v > 0) || L.teamScores.some(v => v > 0);
    const now = new Date().toISOString();
    // extra wedstrijden: elk een eigen sessie (met alleen de scores van die vier spelers)
    const extraS = (L.extra || []).filter(m => m.teamScores.some(v => v > 0) || m.duos.some(d => d.members.some(pid => L.scores[pid] > 0))).map(m => {
      const mp = m.duos.flatMap(d => d.members);
      const es = { id: rid(10), date: now, duos: clone(m.duos), scores: Object.fromEntries(x.players.map(p => [p.id, mp.includes(p.id) ? (Number(L.scores[p.id]) || 0) : 0])), teamScores: [...m.teamScores] };
      if (cloud.user) { es.by = cloud.user.uid; es.byName = (cloud.user.displayName || "").split(" ")[0]; }
      return es;
    });
    if (any || extraS.length) {
      const s = { id: rid(10), date: now, duos: clone(L.duos), scores: mainScores, teamScores: [...L.teamScores] };
      if (padelMode(x)) { const all = [...L.sets]; if (L.set.a || L.set.b) all.push({ ...L.set }); if (all.length) s.sets = all; }
      if (cloud.user) { s.by = cloud.user.uid; s.byName = (cloud.user.displayName || "").split(" ")[0]; }
      // hoort deze sessie bij een geplande baanboeking (binnen 12 uur)? Dan club meenemen en planning opruimen
      const plan = openFirst(Array.isArray(x.planned) ? x.planned : []);
      if (plan) { s.club = plan.clubName || plan.club || pickedClub; if (!s.club) delete s.club; x.planned = x.planned.filter(p => p.id !== plan.id && planActive(p)); }
      else if (mine) { s.club = mine.clubName || mine.club; usedPlan = mine.id; }
      else if (pickedClub) s.club = pickedClub;
      extraS.forEach(es => { if (s.club) es.club = s.club; });
      x.sessions.unshift(...extraS.reverse());
      if (any) x.sessions.unshift(s);
    }
    x.players.forEach(p => L.scores[p.id] = 0);
    L.teamScores = [0, 0]; L.history = []; L.locked = false;
    (L.extra || []).forEach(m => { m.teamScores = [0, 0]; });
    if (any || extraS.length) {
      if (x.mix && canMix(x)) { const m = planRound(x, true, hashStr(x.id + ":" + x.sessions.length)); if (m) { applyRound(x, m); round = m; } }
      else round = nextRound(x);
    }
    L.pts = { a: 0, b: 0 }; L.set = { a: 0, b: 0 }; L.sets = [];
  });
  if (usedPlan) { myPlans = myPlans.filter(p => p.id !== usedPlan); saveMyPlans(); }
  const gN = current();
  notice(!had ? t("saved.nothing") : (round && gN ? t(gN.mix ? "mt.nextMix" : "mt.next", { list: round.map(p => duoName(gN, p[0]) + " – " + duoName(gN, p[1])).join(" · ") })
    : (g0 && g0.cloud ? t("saved.session") : t("saved.sessionTemp"))));
}
// Sessie opslaan vraagt om bevestiging: eerst tikken toont de eindstand, nog een keer tikken slaat op.
// De vraag blijft staan tot je opslaat; scoor je ondertussen nog, dan wordt de getoonde eindstand bijgewerkt.
let saveArmed = false;
const hasScore = g => !!g && (g.live.teamScores.some(v => v > 0) || g.players.some(p => g.live.scores[p.id] > 0));
function saveDisarm() { saveArmed = false; $("reset").textContent = t("stand.save"); $("saveMsg").textContent = ""; $("saveClubRow").hidden = true; }
// keuzelijst met clubs (optioneel) voor een sessie zonder geboekte baan; ook gebruikt bij achteraf bewerken
function clubOptions(sel, cur) {
  const names = [...new Set([...allClubs().map(c => c.name), ...allGames().flatMap(x => x.sessions.map(y => y.club)).filter(Boolean)])].sort((a, b) => a.localeCompare(b));
  if (cur && !names.includes(cur)) names.unshift(cur);
  sel.innerHTML = `<option value="">${esc(t("sc.none"))}</option>` + names.map(n => `<option${n === cur ? " selected" : ""}>${esc(n)}</option>`).join("");
}
// staat er al een club vast via een open sessie of eigen planning? Dan hoeft de club bij opslaan niet gekozen te worden
const hasPlan = g => { const p = openFirst(Array.isArray(g.planned) ? g.planned : []) || openFirst(myPlans); return !!(p && (p.clubName || p.club)); };
function saveRefresh(g) {
  if (!saveArmed) return;
  if (!hasScore(g)) { saveDisarm(); return; }
  $("reset").textContent = t("save.ask");
  $("saveMsg").textContent = t("save.warn", { a: tname(g, 0), x: g.live.teamScores[0], y: g.live.teamScores[1], b: tname(g, 1) });
}
$("reset").onclick = () => {
  const g = current(); if (!g) return;
  if (!hasScore(g)) { saveDisarm(); notice(t("saved.nothing")); return; }
  if (g.cloud && !cloud.user) { needLogin("login.toSave"); return; }
  if (g.cloud && !navigator.onLine) notice(t("sf.queued"));
  if (!saveArmed) {
    saveArmed = true; saveRefresh(g);
    if (!hasPlan(g) && cloud.user) { const gc = g.clubName || (findClub(g.club) || {}).name || ""; clubOptions($("saveClub"), gc); $("saveClubRow").hidden = false; loadClubs(); }
    return;
  }
  const club = $("saveClubRow").hidden ? "" : $("saveClub").value;
  saveDisarm(); newSession(club); window.scrollTo({ top: 0, behavior: "smooth" });
};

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
  if (!trOut.value) { trMsg.textContent = t("tr.none"); return; }
  const done = () => { trMsg.textContent = t("tr.copied"); };
  const fallback = () => { trOut.focus(); trOut.select(); trMsg.textContent = t("tr.copyFail"); };
  try { navigator.clipboard.writeText(trOut.value).then(done, fallback); } catch (e) { fallback(); }
};
arm($("doImport"), "tr.import", "stand.lockSure", async () => {
  let d; try { d = JSON.parse(trIn.value.trim()); } catch (e) { d = null; }
  let g = null;
  if (d && d.app === "padel-score" && d.spel) g = normalize(clone(d.spel));
  else if (d && d.app === "padel-games" && d.live) g = fromV1(d.live, d.sessions, d.adjust);
  if (!g || g.players.length < 4) { trMsg.textContent = t("tr.bad"); return; }
  g.id = gameId(g.name); g.cloud = false; g.owner = null; g.members = []; g.updated = Date.now();
  g.players.forEach(p => delete p.uid);
  if (cloud.user) { try { await putOnline(g); } catch (e) { temp = g; notice(saveFail(e)); } }
  else temp = g;
  saveLocal(); openGame(g.id);
  trIn.value = "";
  notice(t("tr.done", { name: g.name, n: nn(g.sessions.length, "n.session", "n.sessions") }));
});

// ---------- Start ----------
applyStatic();
loadLocal();
const m = location.hash.match(/^#spel\/([a-z0-9-]{3,40})$/) || location.hash.match(/^#spel-([A-Za-z0-9]{10,40})$/);
if (m) {
  if (store.games[m[1]] && store.games[m[1]].cloud) store.currentId = m[1];
  else cloud.pendingJoin = m[1];
}
if (!current()) store.currentId = null;
try { history.replaceState(null, "", location.pathname + location.search + (m && store.currentId === m[1] ? "#stand" : "#start")); } catch (e) {}
render();
initCloud().then(() => {
  if (cloud.pendingJoin && !cloud.on) notice(t("cloud.off"));
  else if (cloud.pendingJoin && !cloud.user) notice(t("login.need", { what: t("login.toOpen") }));
});
window.addEventListener("beforeunload", e => { if (temp && (temp.sessions.length || !isFresh(temp))) { e.preventDefault(); e.returnValue = ""; } });
})();
