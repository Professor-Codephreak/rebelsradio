import { Globe, decodeRings, lonLatToXyz, sunVector } from './globe.mjs';
import { Camera } from './camera.mjs';
import { Stations, whereText } from './stations.mjs';
import { Player } from './player.mjs';
import { Card, Dock, renderDrawer, h } from './panel.mjs';
import { store } from './store.mjs';

const $ = (id) => document.getElementById(id);
const canvas = $('globe');
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');

let noticeTimer = 0;
function notify(text, sticky = false) {
  const el = $('notice');
  el.textContent = text;
  el.hidden = false;
  clearTimeout(noticeTimer);
  if (!sticky) noticeTimer = setTimeout(() => { el.hidden = true; }, 6000);
}

async function getJson(url, init) {
  const res = await fetch(url, init);
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(body.error || 'The server did not answer.'), { status: res.status });
  return body;
}

async function loadGeo() {
  const [land, lakes, borders] = await Promise.all(['land', 'lakes', 'borders'].map(async (name) => {
    const res = await fetch(`/geo/${name}.bin`);
    if (!res.ok) throw new Error('The map could not be loaded.');
    return decodeRings(await res.arrayBuffer());
  }));
  return { land, lakes, borders };
}

async function boot() {
  let globe, stations;
  try {
    const [geo, list] = await Promise.all([loadGeo(), Stations.load()]);
    globe = new Globe(canvas, geo);
    stations = list;
  } catch (err) {
    $('count').textContent = '';
    notify(/WebGL2/.test(err.message)
      ? 'This browser cannot draw the globe. Turn on hardware acceleration or try a current browser.'
      : `${err.message} Reload the page to try again.`, true);
    return;
  }

  const player = new Player(store.volume);
  const view = { dim: false, pulse: 0.5, sun: sunVector() };
  let current = null;       // station shown in the card (detail record once loaded)
  let choice = 0;           // increments with every selection; stale replies are dropped
  let nowTitle = '';        // track title of the station that is playing
  const counted = new Set(); // stations already reported as played this visit

  setInterval(() => { view.sun = sunVector(); }, 60000);

  // The finest map data is several megabytes; fetch it once the globe is up.
  Promise.all(['land10', 'lakes10', 'borders10', 'states10'].map(async (name) => {
    const res = await fetch(`/geo/${name}.bin`);
    if (!res.ok) throw new Error(name);
    return decodeRings(await res.arrayBuffer(), true);
  })).then(([land, lakes, borders, states]) => globe.setDetail({ land, lakes, borders, states }),
    () => { /* the overview map keeps working without it */ });
  globe.setLayer('stations', stations.xyz);
  $('count').textContent = `${stations.n.toLocaleString()} stations on air. Spin the globe and pick a light.`;

  // ---- globe interaction ------------------------------------------------
  const tip = $('tip');
  let hoverQueued = false, hoverAt = [-1, -1];
  const cam = new Camera(canvas, {
    onTap: (x, y) => {
      const hit = stations.pick(cam, x, y, 16);
      if (hit) openStation({ i: hit.i }, { play: true });
    },
    onHover: (x, y) => {
      hoverAt = [x, y];
      if (hoverQueued) return;
      hoverQueued = true;
      requestAnimationFrame(() => {
        hoverQueued = false;
        const hit = hoverAt[0] >= 0 ? stations.pick(cam, hoverAt[0], hoverAt[1], 9) : null;
        canvas.classList.toggle('is-over', !!hit);
        tip.hidden = !hit;
        if (!hit) return;
        const s = stations.brief(hit.i);
        tip.replaceChildren(h('strong', { text: s.name }), h('span', { text: whereText(s.place, s.cc) }));
        tip.style.transform = `translate(${Math.min(hoverAt[0] + 14, cam.width - 240)}px, ${hoverAt[1] + 16}px)`;
      });
    },
    onInteract: () => { tip.hidden = true; },
  });

  new ResizeObserver(() => {
    const { clientWidth: w, clientHeight: ht } = canvas;
    cam.resize(w, ht);
    globe.resize(w, ht);
  }).observe(canvas);
  $('zoom-in').addEventListener('click', () => cam.zoomBy(0.7));
  $('zoom-out').addEventListener('click', () => cam.zoomBy(1 / 0.7));

  let last = performance.now();
  function frame(t) {
    cam.update(Math.min(64, t - last));
    last = t;
    view.pulse = reducedMotion.matches ? 0.55 : Math.max(0.03, (t / 1800) % 1);
    globe.render(cam, view);
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);

  // ---- station card and playback -----------------------------------------
  const card = new Card($('card'), {
    close: () => { card.close(); current = null; choice++; globe.setLayer('chosen', new Float32Array(0)); history.replaceState(null, '', location.pathname); },
    listen: () => {
      if (!current?.play) return;
      if (player.station?.id === current.id && (player.state === 'playing' || player.state === 'loading')) player.stop();
      else player.play(current);
    },
    save: () => { if (current?.id) card.setSaved(store.toggleSaved(current)); },
    share: async () => {
      if (!current?.id) return;
      const link = `${location.origin}/#station=${current.id}`;
      try { await navigator.clipboard.writeText(link); card.setShareLabel('Link copied'); }
      catch { notify(link, true); }
      setTimeout(() => { if (card.isOpen) card.setShareLabel('Copy link'); }, 2500);
    },
  });

  const dock = new Dock($('dock'), {
    toggle: () => {
      if (!player.station) return;
      if (player.state === 'playing' || player.state === 'loading') player.stop(); else player.play(player.station);
    },
    open: () => { if (player.station) openStation({ id: player.station.id }, { fly: true }); },
    volume: (v) => { player.volume = v; store.volume = v; },
  });

  function syncPlayer() {
    const s = player.station;
    dock.update({ station: s, state: player.state, title: nowTitle, volume: player.volume });
    if (current && card.isOpen) {
      const mine = s?.id === current.id;
      card.setPlayer(mine ? player.state : 'idle', mine ? player.message : '');
    }
    if (s && player.state === 'playing') {
      if (!counted.has(s.id)) {
        counted.add(s.id);
        store.addRecent(s);
        fetch(`/api/click/${s.id}`, { method: 'POST' }).catch(() => {});
      }
      if ('mediaSession' in navigator) {
        navigator.mediaSession.metadata = new MediaMetadata({ title: nowTitle || s.name, artist: nowTitle ? s.name : whereText(s.place, s.cc) });
      }
    }
  }
  let titleFor = null; // station the dock's track title belongs to
  player.addEventListener('change', () => {
    const id = player.station?.id ?? null;
    if (id !== titleFor) { titleFor = id; nowTitle = ''; }
    syncPlayer();
    if (player.state === 'playing' && !nowTitle) refreshNowPlaying();
  });
  if ('mediaSession' in navigator) {
    navigator.mediaSession.setActionHandler('play', () => player.station && player.play(player.station));
    navigator.mediaSession.setActionHandler('pause', () => player.stop());
    navigator.mediaSession.setActionHandler('stop', () => player.stop());
  }

  async function refreshNowPlaying() {
    const ids = new Set();
    if (player.station && player.state === 'playing') ids.add(player.station.id);
    if (current?.id && card.isOpen) ids.add(current.id);
    for (const id of ids) {
      try {
        const np = await getJson(`/api/nowplaying/${id}`);
        if (current?.id === id && card.isOpen) card.setNowPlaying(np);
        if (player.station?.id === id) { nowTitle = np.title || ''; syncPlayer(); }
      } catch { /* try again on the next round */ }
    }
  }
  setInterval(() => { if (!document.hidden) refreshNowPlaying(); }, 20000);

  /** ref: { i } for a dot on the globe, or { id } for a saved station or link. */
  async function openStation(ref, { play = false, fly = false } = {}) {
    const mine = ++choice;
    const mark = (s) => globe.setLayer('chosen', new Float32Array(lonLatToXyz(s.lon, s.lat, [0, 0, 0])));
    const showNearby = (i) => card.setNearby(stations.around(i).map((j) => stations.brief(j)), (j) => openStation({ i: j }, { play: true }));

    if (ref.i !== undefined) {
      const brief = stations.brief(ref.i);
      current = brief;
      card.open(brief);
      mark(brief);
      showNearby(ref.i);
      if (fly) cam.flyTo(brief.lon, brief.lat);
    }

    let detail;
    try {
      detail = await getJson(ref.i !== undefined ? `/api/station/n${ref.i}?v=${stations.v}` : `/api/station/${encodeURIComponent(ref.id)}`);
    } catch (err) {
      if (mine !== choice) return;
      if (err.status === 409) {
        notify('The station list was just updated. Reloading it.');
        setTimeout(() => location.reload(), 1200);
      } else {
        notify(err.message);
        if (ref.i !== undefined) card.setPlayer('error', err.message);
      }
      return;
    }
    if (mine !== choice) return;

    if (ref.i === undefined) {
      card.open(detail);
      mark(detail);
      if (detail.v === stations.v) showNearby(detail.i);
      if (fly) cam.flyTo(detail.lon, detail.lat);
    }
    current = detail;
    card.setDetail(detail);
    card.setSaved(store.isSaved(detail.id));
    history.replaceState(null, '', `#station=${detail.id}`);
    syncPlayer();

    if (play) player.play(detail);
    getJson(`/api/nowplaying/${detail.id}`).then((np) => {
      if (mine !== choice) return;
      card.setNowPlaying(np);
      if (player.station?.id === detail.id) { nowTitle = np.title || ''; syncPlayer(); }
    }, () => { if (mine === choice) card.setNowPlaying({ error: true }); });
    getJson(`/api/wiki/${detail.id}`).then((w) => { if (mine === choice) card.setWiki(w); }, () => {});
  }

  // ---- saved stations ------------------------------------------------------
  const drawer = $('drawer'), savedBtn = $('btn-saved');
  function syncSaved() {
    const xyz = new Float32Array(store.saved.length * 3);
    store.saved.forEach((s, k) => lonLatToXyz(s.lon, s.lat, xyz, k * 3));
    globe.setLayer('saved', xyz);
    savedBtn.textContent = store.saved.length ? `Saved (${store.saved.length})` : 'Saved';
    if (!drawer.hidden) drawDrawer();
  }
  function drawDrawer() {
    renderDrawer(drawer, {
      saved: store.saved, recent: store.recent,
      onPick: (s) => { toggleDrawer(false); openStation({ id: s.id }, { play: true, fly: true }); },
      onClear: () => store.clearRecent(),
    });
  }
  function toggleDrawer(open = drawer.hidden) {
    drawer.hidden = !open;
    savedBtn.setAttribute('aria-expanded', String(open));
    if (open) drawDrawer();
  }
  savedBtn.addEventListener('click', () => toggleDrawer());
  store.onChange(syncSaved);
  syncSaved();

  // ---- search --------------------------------------------------------------
  const q = $('q'), results = $('results');
  let found = [], active = -1;
  function closeResults() { results.hidden = true; q.setAttribute('aria-expanded', 'false'); active = -1; }
  function choose(i) {
    q.value = '';
    runSearch(); // back to the full globe
    q.blur();
    openStation({ i }, { play: true, fly: true });
  }
  function runSearch() {
    const text = q.value.trim();
    if (text.length < 2) {
      found = [];
      view.dim = false;
      globe.setLayer('matches', new Float32Array(0));
      return closeResults();
    }
    found = stations.search(text, 4000);
    view.dim = true;
    globe.setLayer('matches', stations.subset(found));
    active = -1;
    const items = found.slice(0, 8).map((i, k) => {
      const s = stations.brief(i);
      return h('li', { role: 'option', id: `opt-${k}`, 'aria-selected': 'false', onpointerdown: (e) => { e.preventDefault(); choose(i); } },
        h('span', { class: 'row-name', text: s.name }), h('span', { class: 'row-meta', text: whereText(s.place, s.cc) }));
    });
    const summary = found.length === 0 ? 'No station matches. Try a city, a country or a style such as jazz.'
      : found.length > 8 ? `${found.length >= 4000 ? 'Over 4,000' : found.length.toLocaleString()} matches are lit on the globe.` : '';
    results.replaceChildren(...items, summary ? h('li', { class: 'results-note', role: 'presentation', text: summary }) : '');
    results.hidden = false;
    q.setAttribute('aria-expanded', 'true');
  }
  q.addEventListener('input', runSearch);
  q.addEventListener('focus', () => { if (q.value.trim().length >= 2) runSearch(); });
  q.addEventListener('blur', () => setTimeout(closeResults, 120));
  q.addEventListener('keydown', (e) => {
    const shown = Math.min(found.length, 8);
    if (e.key === 'Escape') { q.value = ''; runSearch(); return; }
    if (!shown || results.hidden) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      active = (active + (e.key === 'ArrowDown' ? 1 : -1) + shown) % shown;
      [...results.querySelectorAll('[role=option]')].forEach((li, k) => li.setAttribute('aria-selected', String(k === active)));
      q.setAttribute('aria-activedescendant', `opt-${active}`);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      choose(found[Math.max(0, active)]);
    }
  });

  $('btn-random').addEventListener('click', () => {
    const pool = Math.min(stations.n, 6000);
    for (let tries = 0; tries < 20; tries++) {
      const i = Math.floor(Math.random() * pool);
      if (Player.canPlay(stations.brief(i))) return openStation({ i }, { play: true, fly: true });
    }
  });

  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || e.target === q) return;
    if (!drawer.hidden) { toggleDrawer(false); savedBtn.focus(); }
    else if (card.isOpen) { $('card').querySelector('.close')?.click(); canvas.focus(); }
  });

  // ---- links to a station ----------------------------------------------------
  function fromHash() {
    const id = /^#station=([0-9a-f-]{36})$/i.exec(location.hash)?.[1];
    if (id && current?.id !== id) openStation({ id }, { fly: true }); // no autoplay without a tap
  }
  addEventListener('hashchange', fromHash);
  fromHash();
}

boot();
