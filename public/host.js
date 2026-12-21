const socket = io();
const $ = (id) => document.getElementById(id);

let hs = null;            // latest state from the server
let draft = null;         // questions being edited
let dirty = false;
let selectedQ = null;     // question index waiting for a map click
let tab = 'setup';
let map = null;
let setupLayer, gameLayer;
let lastDrawKey = '';

// ---------- login ----------
function tryLogin(password) {
  socket.emit('host:auth', { password }, (res) => {
    if (res.error) {
      $('loginError').textContent = res.error;
      sessionStorage.removeItem('modPass');
      $('login').classList.remove('hidden');
      return;
    }
    sessionStorage.setItem('modPass', password);
    $('login').classList.add('hidden');
    $('app').classList.remove('hidden');
    if (!map) initMap();
  });
}
$('loginForm').addEventListener('submit', (e) => { e.preventDefault(); tryLogin($('password').value); });
socket.on('connect', () => { const p = sessionStorage.getItem('modPass'); if (p) tryLogin(p); });

// ---------- map ----------
function initMap() {
  map = makeMap($('map'), { style: hs ? hs.mapStyle : DEFAULT_STYLE });
  setupLayer = L.layerGroup().addTo(map);
  gameLayer = L.layerGroup().addTo(map);
  map.on('click', (e) => {
    if (tab !== 'setup' || selectedQ == null) return;
    const ll = e.latlng.wrap();
    setLocation(selectedQ, ll.lat, ll.lng);
  });
  $('joinUrl').textContent = location.origin + '/';
  render();
}

function setLocation(i, lat, lng) {
  draft[i].lat = +lat.toFixed(5);
  draft[i].lng = +lng.toFixed(5);
  markDirty();
  selectedQ = null;
  renderSetup();
}

// ---------- place search (OpenStreetMap Nominatim) ----------
$('searchForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const q = $('searchInput').value.trim();
  const box = $('searchResults');
  if (!q) return box.classList.add('hidden');
  box.innerHTML = '<button disabled>Searching…</button>';
  box.classList.remove('hidden');
  try {
    const r = await fetch('https://nominatim.openstreetmap.org/search?format=json&limit=6&q=' + encodeURIComponent(q));
    const items = await r.json();
    if (!items.length) { box.innerHTML = '<button disabled>No places found</button>'; return; }
    box.innerHTML = '';
    items.forEach((it) => {
      const b = document.createElement('button');
      b.textContent = it.display_name;
      b.onclick = () => {
        box.classList.add('hidden');
        const lat = +it.lat, lng = +it.lon;
        map.flyTo([lat, lng], Math.max(map.getZoom(), 7));
        if (tab === 'setup' && selectedQ != null) setLocation(selectedQ, lat, lng);
      };
      box.appendChild(b);
    });
  } catch (err) {
    box.innerHTML = '<button disabled>Search failed, click the map instead</button>';
  }
});

// ---------- tabs ----------
function setTab(t) {
  tab = t;
  $('tabSetup').classList.toggle('active', t === 'setup');
  $('tabGame').classList.toggle('active', t === 'game');
  $('setup').classList.toggle('hidden', t !== 'setup');
  $('game').classList.toggle('hidden', t !== 'game');
  $('searchForm').classList.toggle('hidden', t !== 'setup');
  $('searchResults').classList.add('hidden');
  selectedQ = null;
  lastDrawKey = '';
  if (draft) renderSetup();
  render();
}
$('tabSetup').onclick = () => setTab('setup');
$('tabGame').onclick = () => setTab('game');

// ---------- setup ----------
function markDirty() { dirty = true; $('savedNote').textContent = 'Unsaved changes'; $('savedNote').style.color = '#a36a00'; }

function renderSetup() {
  if (!draft) return;
  const list = $('qlist');
  list.innerHTML = '';
  draft.forEach((q, i) => {
    const card = document.createElement('div');
    card.className = 'qcard' + (selectedQ === i ? ' selected' : '');
    const hasLoc = q.lat != null && q.lng != null;
    card.innerHTML = `
      <h3>Question ${i + 1} ${draft.length > 1 ? '<button class="link-btn" data-act="del" title="Remove">✕</button>' : ''}</h3>
      <div class="row">
        <textarea data-f="text" placeholder="e.g. Where is the home of Nebbiolo's most famous wine?">${esc(q.text)}</textarea>
        <input data-f="answer" placeholder="Answer shown at the reveal, e.g. Barolo, Piedmont" value="${esc(q.answer)}">
      </div>
      <div class="loc ${hasLoc ? '' : 'missing'}">${hasLoc ? `📍 ${q.lat.toFixed(3)}, ${q.lng.toFixed(3)}` : 'No location set yet'}</div>
      <div class="actions" style="margin-top:8px">
        <button data-act="pick" class="${selectedQ === i ? '' : 'secondary'}">${selectedQ === i ? 'Click the map…' : hasLoc ? 'Change location' : 'Set location'}</button>
        ${hasLoc ? '<button class="secondary" data-act="show">Show on map</button>' : ''}
      </div>`;
    card.querySelectorAll('[data-f]').forEach((el) => el.addEventListener('input', () => { draft[i][el.dataset.f] = el.value; markDirty(); }));
    card.querySelector('[data-act="pick"]').onclick = () => { selectedQ = selectedQ === i ? null : i; renderSetup(); };
    const show = card.querySelector('[data-act="show"]');
    if (show) show.onclick = () => map.flyTo([q.lat, q.lng], Math.max(map.getZoom(), 6));
    const del = card.querySelector('[data-act="del"]');
    if (del) del.onclick = () => { draft.splice(i, 1); selectedQ = null; markDirty(); renderSetup(); };
    list.appendChild(card);
  });
  const b = $('banner');
  if (tab === 'setup' && selectedQ != null) { b.textContent = `Click the map to set the location for question ${selectedQ + 1}`; b.classList.remove('hidden'); }
  else if (tab === 'setup') b.classList.add('hidden');
  map && (map.getContainer().style.cursor = selectedQ != null ? 'crosshair' : '');
  drawSetupMarkers();
}

function drawSetupMarkers() {
  if (!map) return;
  setupLayer.clearLayers();
  if (tab !== 'setup') return;
  draft.forEach((q, i) => {
    if (q.lat == null) return;
    L.marker([q.lat, q.lng], { icon: L.divIcon({ className: '', html: `<span class="pin-team">${i + 1}. ${esc(q.answer || 'Question ' + (i + 1))}</span>`, iconSize: [0, 0] }) }).addTo(setupLayer);
  });
}

$('addQ').onclick = () => { draft.push({ text: '', answer: '', lat: null, lng: null }); markDirty(); renderSetup(); };
$('saveQ').onclick = () => {
  $('setupError').textContent = '';
  const missing = draft.findIndex((q) => !q.text.trim() || q.lat == null);
  socket.emit('host:saveQuestions', { questions: draft }, (res) => {
    if (res.error) { $('setupError').textContent = res.error; return; }
    dirty = false;
    localStorage.setItem('cwQuestions', JSON.stringify({ questions: draft }));
    $('savedNote').style.color = '';
    $('savedNote').textContent = missing >= 0 ? `Saved. Question ${missing + 1} is missing text or a location and will be skipped.` : 'Saved ✓';
  });
};

// ---------- game ----------
function btn(label, onClick, cls = '') {
  const b = document.createElement('button');
  b.textContent = label;
  if (cls) b.className = cls;
  b.onclick = onClick;
  return b;
}
const act = (ev, payload = {}) => socket.emit(ev, payload, (res) => { $('gameError').textContent = res && res.error ? res.error : ''; });

function renderGame() {
  if (!hs) return;
  const total = hs.totalRounds;
  const r = hs.round + 1;
  const buttons = $('gButtons');
  buttons.innerHTML = '';
  $('timeAdjust').classList.add('hidden');
  if (document.activeElement !== $('roundSeconds')) $('roundSeconds').value = hs.roundSeconds;
  $('gQuestion').textContent = hs.question ? hs.question.text : '';
  const startBtn = (i) => btn(`Start round ${i + 1} of ${total}`, () => {
    if (dirty) { $('gameError').textContent = 'You have unsaved question changes. Save them on the Questions tab first.'; return; }
    act('host:start', { index: i });
  });

  if (hs.phase === 'lobby') {
    $('gStatus').textContent = 'Waiting to start';
    $('gSub').textContent = total ? `${hs.teamCount} team(s) joined. ${total} question(s) ready.` : 'Add and save questions with a location first.';
    if (total) buttons.appendChild(startBtn(0));
  } else if (hs.phase === 'question') {
    $('timeAdjust').classList.remove('hidden');
    $('gStatus').textContent = `Round ${r} of ${total} · ${secondsLeft(hs.endsAt)} s left`;
    $('gSub').textContent = `${hs.guessCount} of ${hs.teamCount} team(s) have placed a pin`;
    buttons.appendChild(btn('End round now', () => act('host:close'), 'secondary'));
  } else if (hs.phase === 'reveal') {
    $('gStatus').textContent = `Round ${r} of ${total} · answer shown`;
    $('gSub').textContent = hs.question.answer ? `Answer: ${hs.question.answer}` : '';
    if (r < total) buttons.appendChild(startBtn(hs.round + 1));
    buttons.appendChild(btn('Show final results to everyone', () => act('host:final'), r < total ? 'secondary' : ''));
  } else if (hs.phase === 'final') {
    $('gStatus').textContent = '🏆 Final results are showing';
    $('gSub').textContent = 'Everyone can see the leaderboard on their phone.';
  }

  // Results table
  const body = $('resultsBody');
  body.innerHTML = '';
  if (hs.phase === 'final') {
    $('resultsTitle').textContent = 'Final leaderboard';
    $('resultsPanel').querySelector('thead').innerHTML = '<tr><th>#</th><th>Team</th><th class="num">Points</th></tr>';
    hs.leaderboard.forEach((t) => body.insertAdjacentHTML('beforeend', `<tr><td>${t.rank}</td><td>${esc(t.name)}</td><td class="num">${t.score}</td></tr>`));
    $('resultsPanel').classList.remove('hidden');
  } else if (hs.phase === 'reveal') {
    $('resultsTitle').textContent = `Round ${r} results`;
    $('resultsPanel').querySelector('thead').innerHTML = '<tr><th>#</th><th>Team</th><th class="num">Distance</th><th class="num">Pts</th></tr>';
    hs.allResults.forEach((x) => body.insertAdjacentHTML('beforeend', `<tr><td>${x.rank ?? '–'}</td><td>${esc(x.name)}</td><td class="num">${x.km == null ? 'no guess' : fmtKm(x.km)}</td><td class="num">${x.points ? '+' + x.points : '0'}</td></tr>`));
    $('resultsPanel').classList.remove('hidden');
  } else {
    $('resultsPanel').classList.add('hidden');
  }

  // Teams
  $('teamCount').textContent = hs.teams.length;
  const tl = $('teamList');
  tl.innerHTML = '';
  [...hs.teams].sort((a, b) => b.score - a.score || a.name.localeCompare(b.name)).forEach((t) => {
    const li = document.createElement('li');
    li.innerHTML = `<span class="dot ${t.connected ? 'on' : ''}" title="${t.connected ? 'Online' : 'Offline'}"></span>
      <span class="name">${esc(t.name)}</span>
      ${hs.phase === 'question' && t.guessed ? '<span class="tick" title="Pin placed">✓</span>' : ''}
      <span class="muted">${t.score} p</span>`;
    const kick = btn('✕', () => { if (confirm(`Remove team "${t.name}"?`)) act('host:kick', { teamId: t.id }); }, 'link-btn');
    kick.title = 'Remove team';
    li.appendChild(kick);
    tl.appendChild(li);
  });
  if (!hs.teams.length) tl.innerHTML = '<li class="muted">No teams yet</li>';

  drawGameMap();
}

function drawGameMap() {
  if (!map || tab !== 'game') { gameLayer && gameLayer.clearLayers(); return; }
  const key = JSON.stringify([hs.phase, hs.round, hs.guesses, hs.allResults && hs.allResults.length]);
  if (key === lastDrawKey) return;
  const phaseChanged = !lastDrawKey || JSON.parse(lastDrawKey)[0] !== hs.phase || JSON.parse(lastDrawKey)[1] !== hs.round;
  lastDrawKey = key;
  gameLayer.clearLayers();
  $('banner').classList.add('hidden');

  if (hs.phase === 'question') {
    hs.guesses.forEach((g) => L.marker([g.lat, g.lng], { icon: glassIcon(g.name) }).addTo(gameLayer));
    if (phaseChanged) map.flyTo([30, 10], 2);
  } else if ((hs.phase === 'reveal' || hs.phase === 'final') && hs.question && hs.question.lat != null) {
    const a = [hs.question.lat, hs.question.lng];
    const pts = [a];
    hs.allResults.filter((x) => x.lat != null).forEach((x) => {
      const p = [x.lat, nearLng(x.lng, a[1])];
      pts.push(p);
      L.polyline([a, p], { color: '#7b1e3a', weight: 2, opacity: .6, dashArray: '4 6' }).addTo(gameLayer);
      L.marker(p, { icon: glassIcon(`${x.rank}. ${x.name}`) }).addTo(gameLayer);
    });
    L.marker(a, { icon: answerIcon(), zIndexOffset: 1000 }).addTo(gameLayer);
    if (phaseChanged) {
      if (pts.length > 1) map.flyToBounds(L.latLngBounds(pts).pad(0.25), { maxZoom: 8 });
      else map.flyTo(a, 6);
    }
  }
}

function render() {
  if (!hs || !map) return;
  if (!draft) {
    draft = JSON.parse(JSON.stringify(hs.questions));
    // The free server forgets questions when it restarts. Bring back this laptop's last saved copy.
    const local = JSON.parse(localStorage.getItem('cwQuestions') || 'null');
    const serverEmpty = draft.every((q) => !q.text.trim() && q.lat == null);
    if (serverEmpty && local && local.questions.some((q) => q.text.trim() || q.lat != null)) {
      draft = local.questions;
      socket.emit('host:saveQuestions', local, () => {});
      const savedStyle = localStorage.getItem('cwMapStyle');
      if (savedStyle) socket.emit('host:setMapStyle', { style: savedStyle }, () => {});
      $('savedNote').textContent = 'Restored your saved questions ✓';
    }
    renderSetup();
  }
  renderGame();
}

$('resetKeep').onclick = () => { if (confirm('Restart from round 1? All scores go back to 0, teams stay.')) act('host:reset', { keepTeams: true }); };
$('resetAll').onclick = () => { if (confirm('Start a brand new game? All teams will have to join again.')) act('host:reset', { keepTeams: false }); };

socket.on('hostState', (s) => {
  syncClock(s.serverNow);
  hs = s;
  if (document.activeElement !== $('mapStyle')) $('mapStyle').value = s.mapStyle;
  if (map) setMapStyle(map, s.mapStyle);
  if (!dirty && draft && JSON.stringify(draft) !== JSON.stringify(s.questions)) {
    draft = JSON.parse(JSON.stringify(s.questions));
    renderSetup();
  }
  render();
});

setInterval(() => { if (hs && hs.phase === 'question') $('gStatus').textContent = `Round ${hs.round + 1} of ${hs.totalRounds} · ${secondsLeft(hs.endsAt)} s left`; }, 250);

document.querySelectorAll('#timeAdjust button').forEach((b) => (b.onclick = () => act('host:adjustTime', { delta: Number(b.dataset.delta) })));
$('roundSeconds').addEventListener('change', () => act('host:setSeconds', { seconds: Number($('roundSeconds').value) }));

// Map style picker
Object.entries(MAP_STYLES).forEach(([key, s]) => $('mapStyle').add(new Option(s.name, key)));
$('mapStyle').addEventListener('change', () => {
  const style = $('mapStyle').value;
  if (map) setMapStyle(map, style);
  localStorage.setItem('cwMapStyle', style);
  socket.emit('host:setMapStyle', { style }, () => {});
});
