// Lost in Terroir – a live map quiz.
// One small Node server: serves the pages and keeps the game state in memory.
const path = require('path');
const fs = require('fs');
const http = require('http');
const crypto = require('crypto');
const express = require('express');
const { Server } = require('socket.io');

const PORT = process.env.PORT || 3000;
const MOD_PASSWORD = process.env.MOD_PASSWORD || 'vin';
const DEFAULT_ROUND_SECONDS = Number(process.env.ROUND_SECONDS || 60);
// Points per round: 1000 for a perfect pin, fewer the further away.
// 100 km ≈ 905, 500 km ≈ 607, 1000 km ≈ 368, 3000 km ≈ 50.
const MAX_POINTS = 1000;
const POINTS_SCALE_KM = Number(process.env.POINTS_SCALE_KM || 1000);
const pointsFor = (km) => Math.round(MAX_POINTS * Math.exp(-km / POINTS_SCALE_KM));
const MAP_STYLES = ['standard', 'topo', 'satellite', 'terrain', 'natgeo', 'vintage', 'grey'];
const DATA_FILE = path.join(__dirname, 'data', 'questions.json');

const app = express();
const server = http.createServer(app);
const io = new Server(server);

app.use(express.static(path.join(__dirname, 'public')));
app.use('/vendor/leaflet', express.static(path.join(__dirname, 'node_modules', 'leaflet', 'dist')));
app.get('/host', (req, res) => res.sendFile(path.join(__dirname, 'public', 'host.html')));
app.get('/healthz', (req, res) => res.send('ok'));

// ---------- state ----------
const emptyQuestion = () => ({ text: '', answer: '', lat: null, lng: null });

function loadQuestions() {
  try {
    const q = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
    if (Array.isArray(q) && q.length) return q;
  } catch (e) { /* first run */ }
  return [emptyQuestion(), emptyQuestion(), emptyQuestion()];
}

function saveQuestions() {
  try {
    fs.mkdirSync(path.dirname(DATA_FILE), { recursive: true });
    fs.writeFileSync(DATA_FILE, JSON.stringify(state.questions, null, 2));
  } catch (e) { console.error('Could not save questions', e.message); }
}

const state = {
  questions: loadQuestions(),
  mapStyle: 'standard',        // map style for everyone, chosen by the moderator
  roundSeconds: DEFAULT_ROUND_SECONDS, // length of the next round; the moderator can change it
  phase: 'lobby',          // lobby | question | reveal | final
  round: -1,               // index into questions
  endsAt: 0,
  teams: {},               // id -> { id, name, token, score, connected }
  guesses: {},             // teamId -> { lat, lng }
  results: [],             // per round: [{ teamId, name, lat, lng, km, rank, points }]
};
let roundTimer = null;

// ---------- helpers ----------
function haversineKm(a, b) {
  const R = 6371;
  const rad = (d) => (d * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

function normLng(lng) {
  return ((((lng + 180) % 360) + 360) % 360) - 180;
}

function validQuestions() {
  return state.questions.filter((q) => q.text.trim() && q.lat != null && q.lng != null);
}

function leaderboard() {
  const list = Object.values(state.teams).map((t) => ({ id: t.id, name: t.name, score: t.score }));
  list.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
  let rank = 0, prev = null;
  list.forEach((t, i) => {
    if (t.score !== prev) { rank = i + 1; prev = t.score; }
    t.rank = rank;
  });
  return list;
}

// What everyone may see. The correct answer is only included after a round is closed.
function publicState() {
  const qs = validQuestions();
  const q = qs[state.round];
  const s = {
    phase: state.phase,
    round: state.round,
    totalRounds: qs.length,
    mapStyle: state.mapStyle,
    endsAt: state.endsAt,
    serverNow: Date.now(),
    roundSeconds: state.roundSeconds,
    teamCount: Object.keys(state.teams).length,
    guessCount: Object.keys(state.guesses).length,
    question: q && state.phase !== 'lobby' ? { text: q.text } : null,
    leaderboard: state.phase === 'final' ? leaderboard() : null,
  };
  if (q && (state.phase === 'reveal' || state.phase === 'final')) {
    s.question.answer = q.answer;
    s.question.lat = q.lat;
    s.question.lng = q.lng;
    // Every team's pin, without names, so phones can show all guesses at the reveal.
    s.pins = (state.results[state.round] || []).filter((r) => r.lat != null).map(({ teamId, lat, lng }) => ({ teamId, lat, lng }));
  }
  return s;
}

function hostState() {
  return {
    ...publicState(),
    questions: state.questions,
    teams: Object.values(state.teams).map(({ id, name, score, connected }) => ({ id, name, score, connected, guessed: !!state.guesses[id] })),
    guesses: state.phase === 'question' ? Object.entries(state.guesses).map(([teamId, g]) => ({ teamId, name: state.teams[teamId]?.name, ...g })) : [],
    allResults: state.results[state.round] || [],
  };
}

function broadcast() {
  io.to('players').emit('state', publicState());
  io.to('hosts').emit('hostState', hostState());
}

function teamView(team) {
  if (!team) return null;
  const g = state.guesses[team.id];
  const res = (state.results[state.round] || []).find((r) => r.teamId === team.id);
  return { id: team.id, name: team.name, score: team.score, guess: g || null, result: res || null };
}

function sendTeam(team) {
  for (const [, sock] of io.of('/').sockets) {
    if (sock.data.teamId === team.id) sock.emit('team', teamView(team));
  }
}

function sendAllTeams() {
  Object.values(state.teams).forEach(sendTeam);
}

// ---------- game flow ----------
function startRound(index) {
  const qs = validQuestions();
  if (index < 0 || index >= qs.length) return 'No such question.';
  clearTimeout(roundTimer);
  state.round = index;
  state.phase = 'question';
  state.guesses = {};
  state.endsAt = Date.now() + state.roundSeconds * 1000;
  scheduleClose();
  broadcast();
  sendAllTeams();
  return null;
}

function scheduleClose() {
  clearTimeout(roundTimer);
  roundTimer = setTimeout(closeRound, Math.max(0, state.endsAt - Date.now()) + 500); // small grace for late taps
}

function closeRound() {
  if (state.phase !== 'question') return;
  clearTimeout(roundTimer);
  const q = validQuestions()[state.round];
  const rows = Object.entries(state.guesses)
    .filter(([teamId]) => state.teams[teamId])
    .map(([teamId, g]) => ({ teamId, name: state.teams[teamId].name, lat: g.lat, lng: g.lng, km: haversineKm(g, q) }));
  rows.sort((a, b) => a.km - b.km);
  // Equal distance (rounded to 0.1 km) shares the same place.
  let rank = 0, prevKm = null;
  rows.forEach((r, i) => {
    const k = Math.round(r.km * 10);
    if (k !== prevKm) { rank = i + 1; prevKm = k; }
    r.rank = rank;
    r.points = pointsFor(r.km);
    state.teams[r.teamId].score += r.points;
  });
  // Teams with no guess are listed last with 0 points.
  Object.values(state.teams).forEach((t) => {
    if (!state.guesses[t.id]) rows.push({ teamId: t.id, name: t.name, lat: null, lng: null, km: null, rank: null, points: 0 });
  });
  state.results[state.round] = rows;
  state.phase = 'reveal';
  state.endsAt = 0;
  broadcast();
  sendAllTeams();
}

function resetGame(keepTeams) {
  clearTimeout(roundTimer);
  state.phase = 'lobby';
  state.round = -1;
  state.endsAt = 0;
  state.guesses = {};
  state.results = [];
  if (keepTeams) Object.values(state.teams).forEach((t) => (t.score = 0));
  else state.teams = {};
  broadcast();
  for (const [, sock] of io.of('/').sockets) {
    if (sock.data.teamId) {
      const t = state.teams[sock.data.teamId];
      if (!t) sock.data.teamId = null;
      sock.emit('team', teamView(t));
    }
  }
}

// ---------- sockets ----------
io.on('connection', (socket) => {
  socket.join('players');
  socket.emit('state', publicState());

  // ----- players -----
  socket.on('join', ({ name } = {}, cb = () => {}) => {
    name = String(name || '').trim().slice(0, 30);
    if (!name) return cb({ error: 'Enter a team name.' });
    const taken = Object.values(state.teams).some((t) => t.name.toLowerCase() === name.toLowerCase());
    if (taken) return cb({ error: 'That team name is already taken.' });
    const team = { id: crypto.randomUUID(), token: crypto.randomUUID(), name, score: 0, connected: true };
    state.teams[team.id] = team;
    socket.data.teamId = team.id;
    cb({ id: team.id, token: team.token });
    socket.emit('team', teamView(team));
    broadcast();
  });

  socket.on('rejoin', ({ id, token } = {}, cb = () => {}) => {
    const team = state.teams[id];
    if (!team || team.token !== token) return cb({ error: 'gone' });
    team.connected = true;
    socket.data.teamId = team.id;
    cb({ ok: true });
    socket.emit('team', teamView(team));
    broadcast();
  });

  socket.on('leave', () => {
    const team = state.teams[socket.data.teamId];
    if (team && state.phase === 'lobby') delete state.teams[team.id];
    socket.data.teamId = null;
    socket.emit('team', null);
    broadcast();
  });

  socket.on('guess', ({ lat, lng } = {}, cb = () => {}) => {
    const team = state.teams[socket.data.teamId];
    if (!team) return cb({ error: 'Join with a team name first.' });
    if (state.phase !== 'question' || Date.now() > state.endsAt + 500) return cb({ error: 'Time is up.' });
    lat = Number(lat); lng = Number(lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90) return cb({ error: 'Invalid position.' });
    state.guesses[team.id] = { lat, lng: normLng(lng) };
    cb({ ok: true });
    sendTeam(team);
    broadcast();
  });

  socket.on('disconnect', () => {
    const team = state.teams[socket.data.teamId];
    if (team) {
      const stillHere = [...io.of('/').sockets.values()].some((s) => s.id !== socket.id && s.data.teamId === team.id);
      if (!stillHere) { team.connected = false; broadcast(); }
    }
  });

  // ----- moderator -----
  socket.on('host:auth', ({ password } = {}, cb = () => {}) => {
    if (password !== MOD_PASSWORD) return cb({ error: 'Wrong password.' });
    socket.data.host = true;
    socket.leave('players');
    socket.join('hosts');
    cb({ ok: true });
    socket.emit('hostState', hostState());
  });

  const hostOnly = (fn) => (...args) => {
    const cb = typeof args[args.length - 1] === 'function' ? args[args.length - 1] : () => {};
    if (!socket.data.host) return cb({ error: 'Not logged in as moderator.' });
    fn(...args);
  };

  socket.on('host:saveQuestions', hostOnly(({ questions } = {}, cb = () => {}) => {
    if (state.phase === 'question') return cb({ error: 'Wait until the current round is over.' });
    if (!Array.isArray(questions)) return cb({ error: 'Bad data.' });
    state.questions = questions.slice(0, 20).map((q) => ({
      text: String(q.text || '').slice(0, 300),
      answer: String(q.answer || '').slice(0, 100),
      lat: q.lat == null || q.lat === '' ? null : Number(q.lat),
      lng: q.lng == null || q.lng === '' ? null : normLng(Number(q.lng)),
    }));
    saveQuestions();
    cb({ ok: true });
    broadcast();
  }));

  socket.on('host:start', hostOnly(({ index } = {}, cb = () => {}) => {
    const err = startRound(Number(index));
    cb(err ? { error: err } : { ok: true });
  }));

  socket.on('host:setMapStyle', hostOnly(({ style } = {}, cb = () => {}) => {
    if (!MAP_STYLES.includes(style)) return cb({ error: 'Unknown map style.' });
    state.mapStyle = style;
    cb({ ok: true });
    broadcast();
  }));

  // Length of the next rounds, in seconds.
  socket.on('host:setSeconds', hostOnly(({ seconds } = {}, cb = () => {}) => {
    seconds = Math.round(Number(seconds));
    if (!Number.isFinite(seconds) || seconds < 5 || seconds > 600) return cb({ error: 'Choose between 5 and 600 seconds.' });
    state.roundSeconds = seconds;
    cb({ ok: true });
    broadcast();
  }));

  // Add or remove time from the round that is running now.
  socket.on('host:adjustTime', hostOnly(({ delta } = {}, cb = () => {}) => {
    if (state.phase !== 'question') return cb({ error: 'No round is running.' });
    delta = Number(delta);
    if (!Number.isFinite(delta)) return cb({ error: 'Bad value.' });
    state.endsAt = Math.max(Date.now() + 3000, state.endsAt + delta * 1000);
    scheduleClose();
    cb({ ok: true });
    broadcast();
  }));

  socket.on('host:close', hostOnly((_, cb = () => {}) => { closeRound(); cb({ ok: true }); }));

  socket.on('host:final', hostOnly((_, cb = () => {}) => {
    if (state.phase === 'question') closeRound();
    state.phase = 'final';
    broadcast();
    sendAllTeams();
    cb({ ok: true });
  }));

  socket.on('host:reset', hostOnly(({ keepTeams } = {}, cb = () => {}) => { resetGame(!!keepTeams); cb({ ok: true }); }));

  socket.on('host:kick', hostOnly(({ teamId } = {}, cb = () => {}) => {
    delete state.teams[teamId];
    delete state.guesses[teamId];
    for (const [, s] of io.of('/').sockets) if (s.data.teamId === teamId) { s.data.teamId = null; s.emit('team', null); }
    broadcast();
    cb({ ok: true });
  }));
});

server.listen(PORT, () => {
  console.log(`Lost in Terroir running on http://localhost:${PORT}  (moderator: /host)`);
  if (!process.env.MOD_PASSWORD) console.log('Moderator password is the default "vin". Set MOD_PASSWORD to change it.');
});
