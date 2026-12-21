// Shared bits for the player and moderator pages.
const TILE_URLS = {
  labels: 'https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png',
  noLabels: 'https://{s}.basemaps.cartocdn.com/rastertiles/voyager_nolabels/{z}/{x}/{y}{r}.png',
};
// Backup map if CARTO's images can't be loaded (blocked network, ad blocker, outage).
const OSM_URL = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
const TILE_ATTR = '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> &copy; <a href="https://carto.com/attributions">CARTO</a>';

function makeMap(el, { labels = true } = {}) {
  const map = L.map(el, {
    worldCopyJump: true,
    minZoom: 2,
    maxZoom: 16,
    zoomSnap: 0.5,
    maxBounds: [[-85, -100000], [85, 100000]],
    maxBoundsViscosity: 1,
  }).setView([30, 10], 2);
  map._tiles = L.tileLayer(labels ? TILE_URLS.labels : TILE_URLS.noLabels, {
    attribution: TILE_ATTR, subdomains: 'abcd', maxZoom: 19,
  }).addTo(map);
  let loaded = 0, failed = 0;
  map._tiles.on('tileload', () => loaded++);
  map._tiles.on('tileerror', () => {
    if (++failed >= 4 && loaded === 0 && !map._usingOsm) {
      map._usingOsm = true;
      map._tiles.setUrl(OSM_URL);
      map.attributionControl.removeAttribution(TILE_ATTR);
      map.attributionControl.addAttribution('&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>');
    }
  });
  return map;
}

function setMapLabels(map, labels) {
  if (map._usingOsm) return;
  const url = labels ? TILE_URLS.labels : TILE_URLS.noLabels;
  if (map._tiles._url !== url) map._tiles.setUrl(url);
}

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const teamIcon = (name, me = false) => L.divIcon({ className: '', html: `<span class="pin-team${me ? ' me' : ''}">${esc(name)}</span>`, iconSize: [0, 0] });
const dotIcon = () => L.divIcon({ className: '', html: '<div class="pin-dot"></div>', iconSize: [0, 0] });
const answerIcon = () => L.divIcon({ className: '', html: '<div class="pin-answer">🍷</div>', iconSize: [0, 0] });

function fmtKm(km) {
  if (km == null) return '–';
  if (km < 10) return km.toFixed(1) + ' km';
  return Math.round(km).toLocaleString('sv-SE') + ' km';
}

const placeName = (n) => (n === 1 ? '1st' : n === 2 ? '2nd' : n === 3 ? '3rd' : n + 'th');

// Server clock offset so countdowns match on every device.
let clockOffset = 0;
function syncClock(serverNow) { if (serverNow) clockOffset = serverNow - Date.now(); }
function secondsLeft(endsAt) { return Math.max(0, Math.ceil((endsAt - (Date.now() + clockOffset)) / 1000)); }

// Draw the shortest line between two points even across the date line.
function nearLng(lng, refLng) {
  while (lng - refLng > 180) lng -= 360;
  while (lng - refLng < -180) lng += 360;
  return lng;
}
