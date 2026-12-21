const socket = io();
const $ = (id) => document.getElementById(id);

let st = null;     // public game state
let team = null;   // my team, or null
let map = null, layer = null, myMarker = null;
let pending = null; // pin placed locally but not yet confirmed by the server
let lastViewKey = '';

const saved = () => JSON.parse(localStorage.getItem('cwTeam') || 'null');

// ---------- join / rejoin ----------
socket.on('connect', () => {
  const s = saved();
  if (s) socket.emit('rejoin', s, (res) => { if (res.error) { localStorage.removeItem('cwTeam'); team = null; render(); } });
});

$('joinForm').addEventListener('submit', (e) => {
  e.preventDefault();
  $('joinError').textContent = '';
  socket.emit('join', { name: $('teamName').value }, (res) => {
    if (res.error) { $('joinError').textContent = res.error; return; }
    localStorage.setItem('cwTeam', JSON.stringify(res));
  });
});

$('leaveBtn').onclick = () => { localStorage.removeItem('cwTeam'); socket.emit('leave'); };

socket.on('state', (s) => { syncClock(s.serverNow); st = s; render(); });
socket.on('team', (t) => {
  team = t;
  if (!t && saved()) localStorage.removeItem('cwTeam');
  render();
});

// ---------- map ----------
function ensureMap() {
  if (map) { map.invalidateSize(); return; }
  map = makeMap($('map'), { style: st ? st.mapStyle : DEFAULT_STYLE });
  layer = L.layerGroup().addTo(map);
  map.on('click', (e) => {
    if (!st || st.phase !== 'question' || !team || secondsLeft(st.endsAt) <= 0) return;
    const ll = e.latlng;
    placeMine([ll.lat, ll.lng]);
    pending = ll.wrap();
    setHint('Saving…');
    socket.emit('guess', { lat: pending.lat, lng: pending.lng }, (res) => {
      if (res.error) setHint(res.error);
      else setHint('Pin saved ✓ You can move it until time is up', true);
    });
  });
}

function placeMine(latlng) {
  if (myMarker) myMarker.setLatLng(latlng);
  else myMarker = L.marker(latlng, { icon: glassIcon('You', true), zIndexOffset: 500 }).addTo(layer);
}

function setHint(text, ok = false) {
  const h = $('hint');
  h.textContent = text;
  h.classList.toggle('ok', ok);
  h.classList.toggle('hidden', !text);
}

// ---------- render ----------
function show(id) {
  ['joinView', 'waitView', 'finalView', 'gameView'].forEach((v) => $(v).classList.toggle('hidden', v !== id));
}

function render() {
  if (!st) return;
  if (!team) {
    show('joinView');
    return;
  }

  if (st.phase === 'lobby') {
    show('waitView');
    $('waitTitle').textContent = `Welcome, ${team.name}!`;
    $('waitText').textContent = 'You are in. Wait for the moderator to start the first round.';
    $('leaveBtn').classList.remove('hidden');
    return;
  }
  $('leaveBtn').classList.add('hidden');

  if (st.phase === 'final') {
    show('finalView');
    const me = st.leaderboard.find((t) => t.id === team.id);
    $('finalMine').textContent = me ? `${team.name} finished ${placeName(me.rank)} with ${me.score} point${me.score === 1 ? '' : 's'}.` : '';
    $('finalList').innerHTML = st.leaderboard.map((t) => `
      <li class="${t.id === team.id ? 'me' : ''}">
        <span class="pos">${t.rank <= 3 ? ['🥇', '🥈', '🥉'][t.rank - 1] : t.rank}</span>
        <span class="name">${esc(t.name)}</span>
        <span class="pts">${t.score} p</span>
      </li>`).join('');
    return;
  }

  // question or reveal
  show('gameView');
  ensureMap();
  setMapStyle(map, st.mapStyle);
  $('tbTeam').textContent = team.name;
  $('tbScore').textContent = `${team.score} p`;
  $('qLabel').textContent = `Round ${st.round + 1} of ${st.totalRounds}`;
  $('qText').textContent = st.question ? st.question.text : '';

  // Include whether my result has arrived, so the reveal re-frames once it does.
  const viewKey = st.phase + ':' + st.round + (st.phase === 'reveal' ? ':' + !!(team.result && team.result.lat != null) : '');
  const newView = viewKey !== lastViewKey;
  lastViewKey = viewKey;

  if (st.phase === 'question') {
    $('sheet').classList.add('hidden');
    if (newView) {
      layer.clearLayers();
      myMarker = null;
      pending = null;
      map.setView([30, 10], 2);
    }
    if (team.guess && !myMarker) placeMine([team.guess.lat, team.guess.lng]);
    if (newView || !myMarker) setHint(team.guess ? 'Pin saved ✓ You can move it until time is up' : 'Tap the map to place your pin', !!team.guess);
    tick();
  } else if (st.phase === 'reveal') {
    $('tbTimer').textContent = '';
    $('tbTimer').classList.remove('low');
    $('timeBar').classList.add('hidden');
    setHint('');
    const q = st.question;
    const a = [q.lat, q.lng];
    layer.clearLayers();
    myMarker = null;
    const res = team.result;
    const pts = [a];
    // Everyone else's guesses: glasses without names.
    (st.pins || []).filter((g) => g.teamId !== team.id).forEach((g) => {
      L.marker([g.lat, nearLng(g.lng, a[1])], { icon: glassIcon(), zIndexOffset: 100 }).addTo(layer);
    });
    if (res && res.lat != null) {
      const p = [res.lat, nearLng(res.lng, a[1])];
      pts.push(p);
      L.polyline([a, p], { color: '#1f5fa8', weight: 3, dashArray: '5 7' }).addTo(layer);
      L.marker(p, { icon: glassIcon('You', true), zIndexOffset: 500 }).addTo(layer);
    }
    L.marker(a, { icon: answerIcon(), zIndexOffset: 1000 }).addTo(layer);
    if (newView) {
      if (pts.length > 1) map.fitBounds(L.latLngBounds(pts), { maxZoom: 8, paddingTopLeft: [40, 40], paddingBottomRight: [40, 200], animate: false });
      else map.setView(a, 5, { animate: false });
    }
    $('sheet').classList.remove('hidden');
    $('sAnswer').textContent = q.answer ? `Answer: ${q.answer}` : 'Here is the answer';
    if (!res || res.km == null) {
      $('sDist').textContent = 'You did not place a pin this round.';
    } else {
      $('sDist').innerHTML = `You were <b>${fmtKm(res.km)}</b> away, ${placeName(res.rank)} closest.` + (res.points ? `<span class="points-badge">+${res.points}</span>` : '');
    }
    const last = st.round + 1 >= st.totalRounds;
    $('sNext').textContent = last ? 'Final results coming up…' : 'Waiting for the next round…';
  }
}

function tick() {
  if (!st || st.phase !== 'question') return;
  const s = secondsLeft(st.endsAt);
  $('tbTimer').textContent = s + ' s';
  $('tbTimer').classList.toggle('low', s <= 10);
  // Shrinking bar under the question; the full width is the round length.
  const total = Math.max(st.roundSeconds, s);
  const bar = $('timeBar');
  bar.classList.remove('hidden');
  bar.classList.toggle('low', s <= 10);
  bar.firstElementChild.style.width = Math.max(0, Math.min(100, ((st.endsAt - (Date.now() + clockOffset)) / (total * 1000)) * 100)) + '%';
  if (s <= 0) setHint(team && team.guess ? 'Time is up! Pin locked in ✓' : 'Time is up!', !!(team && team.guess));
}
setInterval(tick, 250);
