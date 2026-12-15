// Standaardgegevens: de hoofdcompetitie met alle eerdere wedstrijden.
// Wordt één keer op een apparaat geladen. Bij inloggen met Google wordt dit spel
// automatisch online gezet (of doe je mee als het al online staat).
window.PADEL_SEED = {
  name: "Padel Games",
  players: [
    { id: "p1", name: "Elmer" },
    { id: "p2", name: "Johan" },
    { id: "p3", name: "John" },
    { id: "p4", name: "Michel" }
  ],
  teams: [
    { members: ["p2", "p1"] },
    { members: ["p4", "p3"] }
  ],
  live: { scores: { p1: 0, p2: 0, p3: 0, p4: 0 }, teamScores: [0, 0], history: [], locked: false },
  sessions: [
    { id: "x6SmuR69Rk", date: "2026-12-14T22:31:48.521Z", scores: { p1: 1, p2: 2, p3: 1, p4: 4 }, teamScores: [0, 1], locked: true },
    { id: "U48kwGgexv", date: "2026-12-11T20:25:55.751Z", scores: { p1: 1, p2: 2, p3: 5, p4: 2 }, teamScores: [0, 2], locked: true },
    { id: "WLvPuEbvb2", date: "2026-12-05T00:04:59.021Z", scores: { p1: 1, p2: 1, p3: 1, p4: 3 }, teamScores: [0, 1], locked: true },
    { id: "nTkBHm3hXV", date: "2026-11-23T20:34:49.351Z", scores: { p1: 3, p2: 3, p3: 2, p4: 0 }, teamScores: [2, 0], locked: false },
    { id: "CqbBedumoC", date: "2026-11-20T21:09:58.060Z", scores: { p1: 1, p2: 3, p3: 2, p4: 2 }, teamScores: [1, 1], locked: false },
    { id: "spQ4MX4qoJ", date: "2026-11-04T20:40:24.466Z", scores: { p1: 1, p2: 0, p3: 1, p4: 0 }, teamScores: [0, 0], locked: false }
  ],
  adjust: { players: {}, teams: [0, 0] }
};
