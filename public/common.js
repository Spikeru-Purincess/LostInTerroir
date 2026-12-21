// Shared bits for the player and moderator pages.
// Map styles the moderator can choose from. None of them need an API key.
const ESRI = 'https://server.arcgisonline.com/ArcGIS/rest/services/';
const ESRI_ATTR = '&copy; Esri, HERE, Garmin, USGS, OpenStreetMap';
const OSM_ATTR = '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors';
const MAP_STYLES = {
  standard:  { name: 'Standard (OpenStreetMap)', url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png', attribution: OSM_ATTR, maxNativeZoom: 19 },
  topo:      { name: 'Topographic (Esri)', url: ESRI + 'World_Topo_Map/MapServer/tile/{z}/{y}/{x}', attribution: ESRI_ATTR, maxNativeZoom: 18 },
  satellite: { name: 'Satellite, no place names (Esri)', url: ESRI + 'World_Imagery/MapServer/tile/{z}/{y}/{x}', attribution: '&copy; Esri, Maxar, Earthstar Geographics', maxNativeZoom: 18 },
  terrain:   { name: 'Terrain (OpenTopoMap)', url: 'https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png', attribution: '&copy; <a href="https://opentopomap.org">OpenTopoMap</a>, OpenStreetMap', maxNativeZoom: 17 },
  natgeo:    { name: 'National Geographic style (Esri)', url: ESRI + 'NatGeo_World_Map/MapServer/tile/{z}/{y}/{x}', attribution: '&copy; Esri, National Geographic, Garmin, HERE', maxNativeZoom: 16 },
  // Our own look: the National Geographic map aged with sepia tones on parchment.
  vintage:   { name: 'Vintage atlas (our own style)', url: ESRI + 'NatGeo_World_Map/MapServer/tile/{z}/{y}/{x}', attribution: '&copy; Esri, National Geographic, Garmin, HERE', maxNativeZoom: 16, look: 'vintage' },
  grey:      { name: 'Plain grey, few place names (Esri)', url: ESRI + 'Canvas/World_Light_Gray_Base/MapServer/tile/{z}/{y}/{x}', attribution: ESRI_ATTR, maxNativeZoom: 16 },
};
const DEFAULT_STYLE = 'standard';

function makeTiles(map, style, isBackup = false) {
  if (map._tiles) map.removeLayer(map._tiles);
  const t = MAP_STYLES[style] || MAP_STYLES[DEFAULT_STYLE];
  map._style = style;
  map._tiles = L.tileLayer(t.url, {
    attribution: t.attribution, maxNativeZoom: t.maxNativeZoom, maxZoom: 19, subdomains: 'abc',
    className: t.look ? 'tiles-' + t.look : '',
  }).addTo(map);
  map.getContainer().classList.toggle('map-vintage', t.look === 'vintage');
  // If a style can't be loaded, fall back to the standard OpenStreetMap map.
  if (!isBackup && style !== 'standard') {
    let loaded = 0, failed = 0;
    map._tiles.on('tileload', () => loaded++);
    map._tiles.on('tileerror', () => { if (++failed >= 4 && loaded === 0) { makeTiles(map, 'standard', true); map._style = style; } });
  }
}

function makeMap(el, { style = DEFAULT_STYLE } = {}) {
  const map = L.map(el, {
    worldCopyJump: true,
    minZoom: 2,
    maxZoom: 16,
    zoomSnap: 0.5,
    maxBounds: [[-85, -100000], [85, 100000]],
    maxBoundsViscosity: 1,
  }).setView([30, 10], 2);
  makeTiles(map, style);
  return map;
}

function setMapStyle(map, style) {
  if (style && map._style !== style) makeTiles(map, style);
}

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const teamIcon = (name, me = false) => L.divIcon({ className: '', html: `<span class="pin-team${me ? ' me' : ''}">${esc(name)}</span>`, iconSize: [0, 0] });
const dotIcon = () => L.divIcon({ className: '', html: '<div class="pin-dot"></div>', iconSize: [0, 0] });
const BOTTLE_SVG = `<svg viewBox="0 0 24 64" width="22" height="58" aria-label="Correct answer">
  <path d="M9 2h6v14c0 3 6 6 6 13v31a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V29c0-7 6-10 6-13z" fill="#4f1024" stroke="#fff" stroke-width="1.8"/>
  <rect x="8.5" y="1" width="7" height="6" rx="1" fill="#c9a227" stroke="#fff" stroke-width="1.2"/>
  <rect x="5" y="34" width="14" height="14" rx="1.5" fill="#fbf6ef"/>
  <path d="M8 39h8M8 43h6" stroke="#7b1e3a" stroke-width="1.6"/>
</svg>`;
// The correct answer: a wine bottle standing on the spot.
const answerIcon = () => L.divIcon({ className: '', html: `<div class="pin-answer">${BOTTLE_SVG}</div>`, iconSize: [0, 0] });
// A guess: a wine glass, optionally with a label such as "You".
const glassIcon = (label = '', me = false) => L.divIcon({
  className: '',
  html: `<div class="pin-glass${me ? ' me' : ''}"><span class="g">🍷</span>${label ? `<span class="pin-label">${esc(label)}</span>` : ''}</div>`,
  iconSize: [0, 0],
});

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
