// Saved stations, listening history and volume, kept in this browser only.
const KEY = 'rebelsradio.v1';
const MAX_RECENT = 30;
const MAX_TRACKS = 60;

function read() {
  try {
    const d = JSON.parse(localStorage.getItem(KEY) || '{}');
    return { saved: Array.isArray(d.saved) ? d.saved : [], recent: Array.isArray(d.recent) ? d.recent : [], tracks: Array.isArray(d.tracks) ? d.tracks : [], volume: typeof d.volume === 'number' ? d.volume : 0.8, political: d.political !== false, card: d.card && typeof d.card === 'object' ? d.card : {} };
  } catch { return { saved: [], recent: [], tracks: [], volume: 0.8, political: true, card: {} }; }
}

const state = read();
const listeners = new Set();
function write() {
  try { localStorage.setItem(KEY, JSON.stringify(state)); } catch { /* private mode: keep in memory */ }
  listeners.forEach((fn) => fn());
}

const entry = (s) => ({ id: s.id, name: s.name, cc: s.cc, place: s.place, lat: s.lat, lon: s.lon });

export const store = {
  get saved() { return state.saved; },
  get recent() { return state.recent; },
  get volume() { return state.volume; },
  set volume(v) { state.volume = Math.max(0, Math.min(1, v)); write(); },
  /** Whether borders and country/city names are drawn. On unless switched off. */
  get political() { return state.political; },
  set political(on) { state.political = !!on; write(); },
  /** Where the station card was left: { small, left, top }. */
  get card() { return state.card; },
  set card(c) { state.card = c; write(); },
  isSaved(id) { return state.saved.some((s) => s.id === id); },
  toggleSaved(station) {
    const at = state.saved.findIndex((s) => s.id === station.id);
    if (at >= 0) state.saved.splice(at, 1); else state.saved.unshift(entry(station));
    write();
    return at < 0;
  },
  addRecent(station) {
    state.recent = [entry(station), ...state.recent.filter((s) => s.id !== station.id)].slice(0, MAX_RECENT);
    write();
  },
  clearRecent() { state.recent = []; write(); },
  /** Songs heard, newest first: { title, at, station }. */
  get tracks() { return state.tracks; },
  addTrack(title, station) {
    const last = state.tracks[0];
    if (!title || (last && last.title === title && last.station.id === station.id)) return;
    state.tracks = [{ title, at: Date.now(), station: entry(station) }, ...state.tracks].slice(0, MAX_TRACKS);
    write();
  },
  clearTracks() { state.tracks = []; write(); },
  onChange(fn) { listeners.add(fn); },
};
