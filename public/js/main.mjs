import { Globe, decodeRings, lonLatToXyz, sunVector } from './globe.mjs';
import { Camera } from './camera.mjs';
import { Stations, whereText, fold } from './stations.mjs';
import { Player } from './player.mjs';
import { Card, Dock, renderDrawer, h } from './panel.mjs';
import { store } from './store.mjs';
import { Labels } from './labels.mjs';

const $ = (id) => document.getElementById(id);
const canvas = $('globe');
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
// Links that leave the page (share, copy) always use the public address, so a
// preview card can be fetched for them wherever this copy is running.
const SITE = (() => { try { return new URL(document.querySelector('link[rel="canonical"]').href).origin; } catch { return location.origin; } })();
const coordText = (lon, lat) => `${Math.abs(lat).toFixed(2)}\u00b0${lat >= 0 ? 'N' : 'S'} ${Math.abs(lon).toFixed(2)}\u00b0${lon >= 0 ? 'E' : 'W'}`;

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
  const [land, lakes, borders, ice] = await Promise.all(['land', 'lakes', 'borders', 'ice'].map(async (name) => {
    const res = await fetch(`/geo/${name}.bin`);
    if (!res.ok) throw new Error('The map could not be loaded.');
    return decodeRings(await res.arrayBuffer());
  }));
  return { land, lakes, borders, ice };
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
  const view = { dim: false, pulse: 0.5, sun: sunVector(), political: store.political };
  let labels = null;
  let places = [];          // countries and cities the search box can fly to
  let current = null;       // station shown in the card (detail record once loaded)
  let choice = 0;           // increments with every selection; stale replies are dropped
  let nowTitle = '';        // track title of the station that is playing
  const counted = new Set(); // stations already reported as played this visit

  setInterval(() => { view.sun = sunVector(); }, 60000);

  // The finest map data is several megabytes; fetch it once the globe is up.
  fetch('/geo/labels.json').then((res) => (res.ok ? res.json() : Promise.reject())).then((data) => {
    labels = new Labels($('labels'), data);
    labels.resize(cam.width, cam.height);
    places = [
      ...data.countries.map(([name, lon, lat, rank]) => ({ name, key: fold(name), lon, lat, what: 'Country', h: rank <= 2 ? 1.0 : rank <= 4 ? 0.6 : 0.3 })),
      ...data.cities.map(([name, lon, lat, , cap]) => ({ name, key: fold(name), lon, lat, what: `${cap ? 'Capital city' : 'Town or city'}, ${coordText(lon, lat)}`, h: 0.12 })),
    ];
    if (document.activeElement === q && q.value.trim().length >= 2) runSearch(); // typed before the names arrived
  }, () => { /* the globe works without names */ });

  const politicalBtn = $('btn-political');
  const showPolitical = () => politicalBtn.setAttribute('aria-pressed', String(view.political));
  politicalBtn.addEventListener('click', () => { view.political = store.political = !view.political; showPolitical(); });
  showPolitical();

  Promise.all(['land10', 'lakes10', 'borders10', 'states10', 'rivers10'].map(async (name) => {
    const res = await fetch(`/geo/${name}.bin`);
    if (!res.ok) throw new Error(name);
    return decodeRings(await res.arrayBuffer(), true);
  })).then(([land, lakes, borders, states, rivers]) => globe.setDetail({ land, lakes, borders, states, rivers }),
    () => { /* the overview map keeps working without it */ });
  // Leave out stations this browser cannot play, so every light works.
  for (let i = 0; i < stations.n; i++) if (!Player.canPlay(stations.brief(i))) stations.hide(i);
  globe.setLayer('stations', stations.xyz);
  const showCount = () => { $('count').textContent = `${stations.shown.toLocaleString()} stations on air. Spin the globe and pick a light.`; };
  showCount();
  const baseTitle = 'RebelsRadio: travel the world of radio';

  // "Night there now": how high the sun is over a place, from the same vector that shades the globe.
  const skyOver = (s) => {
    const [x, y, z] = lonLatToXyz(s.lon, s.lat, [0, 0, 0]);
    const up = x * view.sun[0] + y * view.sun[1] + z * view.sun[2];
    return up > 0.1 ? 'Daytime there now' : up < -0.1 ? 'Night there now' : 'Dusk or dawn there now';
  };

  // ---- globe interaction ------------------------------------------------
  const tip = $('tip');
  let hoverQueued = false, hoverAt = [-1, -1];
  const cam = new Camera(canvas, {
    onTap: (x, y, pointer) => {
      const hit = stations.pick(cam, x, y, pointer === 'touch' ? 26 : 16); // a fingertip is wider than a cursor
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
        const at = hoverAt[0] >= 0 ? cam.unproject(hoverAt[0], hoverAt[1]) : null;
        $('coords').textContent = at ? coordText(at[0], at[1]) : '';
        tip.hidden = !hit;
        if (!hit) return;
        const s = stations.brief(hit.i);
        tip.replaceChildren(h('strong', { text: s.name }), h('span', { text: whereText(s.place, s.cc) }),
          hit.count > 1 ? h('span', { text: `and ${hit.count - 1} more right here` }) : '');
        tip.style.transform = `translate(${Math.min(hoverAt[0] + 14, cam.width - 240)}px, ${hoverAt[1] + 16}px)`;
      });
    },
    onInteract: () => { tip.hidden = true; },
  });

  new ResizeObserver(() => {
    const { clientWidth: w, clientHeight: ht } = canvas;
    cam.resize(w, ht);
    globe.resize(w, ht);
    labels?.resize(w, ht);
  }).observe(canvas);
  $('zoom-in').addEventListener('click', () => cam.zoomBy(0.7));
  $('zoom-out').addEventListener('click', () => cam.zoomBy(1 / 0.7));

  // Map scale: a round distance and how long it is on screen at the centre.
  let scaleKey = '';
  function showScale() {
    const key = `${cam.h.toFixed(4)},${cam.height}`;
    if (key === scaleKey) return;
    scaleKey = key;
    const kmPerPx = 6371 / cam.pxPerRad;
    const raw = 100 * kmPerPx, pow = 10 ** Math.floor(Math.log10(raw)), m = raw / pow;
    const km = (m >= 5 ? 5 : m >= 2 ? 2 : 1) * pow;
    $('scale-bar').style.width = `${Math.round(km / kmPerPx)}px`;
    $('scale-text').textContent = km >= 1 ? `${km.toLocaleString()} km` : `${Math.round(km * 1000)} m`;
    $('scale').hidden = false;
  }

  let last = performance.now();
  function frame(t) {
    cam.update(Math.min(64, t - last));
    last = t;
    showScale();
    view.pulse = reducedMotion.matches ? 0.55 : Math.max(0.03, (t / 1800) % 1);
    globe.render(cam, view);
    labels?.draw(cam, view.political);
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);

  // ---- station card and playback -----------------------------------------
  const card = new Card($('card'), {
    close: () => { card.close(); current = null; choice++; globe.setLayer('chosen', new Float32Array(0)); history.replaceState(null, '', '/'); markPlaying(); },
    listen: () => {
      if (!current?.play) return;
      if (player.station?.id === current.id && (player.state === 'playing' || player.state === 'loading')) player.stop();
      else player.play(current);
    },
    save: () => { if (current?.id) card.setSaved(store.toggleSaved(current)); },
    next: () => playNext(true), // offered after a failure: one more try, no skipping loop
    layout: (state) => { store.card = state; },
    tag: (t) => { q.value = t; q.focus(); runSearch(); },
    share: async () => {
      if (!current?.id) return;
      const link = `${SITE}/station/${current.id}`;
      if (navigator.share && matchMedia('(pointer: coarse)').matches) { // phones: the system share sheet
        try { await navigator.share({ title: `${current.name} on RebelsRadio`, url: link }); } catch { /* closed without sharing */ }
        return;
      }
      try { await navigator.clipboard.writeText(link); card.setShareLabel('Link copied'); }
      catch { notify(link, true); }
      setTimeout(() => { if (card.isOpen) card.setShareLabel('Copy link'); }, 2500);
    },
  });

  card.restore(store.card);
  // Phones only start sound from a touch; see Player.prime().
  for (const type of ['pointerdown', 'keydown']) addEventListener(type, () => player.prime(), { once: true, capture: true });

  const dock = new Dock($('dock'), {
    toggle: () => {
      if (!player.station) return;
      if (player.state === 'playing' || player.state === 'loading') player.stop(); else player.play(player.station);
    },
    open: () => { if (player.station) openStation({ id: player.station.id }, { fly: true }); },
    next: () => playNext(),
    volume: (v) => { player.volume = v; store.volume = v; if (player.muted) player.muted = false; },
    sleep: () => cycleSleep(),
  });

  // Sleep timer: each press picks the next length; the sound fades out at the end.
  const SLEEP_MINUTES = [0, 15, 30, 60, 90];
  let sleepStep = 0, sleepAt = 0, sleepTick = 0;
  function setSleep(minutes) {
    clearInterval(sleepTick);
    sleepStep = Math.max(0, SLEEP_MINUTES.indexOf(minutes));
    sleepAt = minutes ? Date.now() + minutes * 60000 : 0;
    player.volume = store.volume;
    dock.setSleep(minutes);
    if (!minutes) return;
    sleepTick = setInterval(() => {
      const left = sleepAt - Date.now();
      if (left <= 0) {
        player.stop();
        setSleep(0);
        notify('The sleep timer stopped the radio.');
        return;
      }
      if (left < 30000) player.volume = store.volume * left / 30000;
      dock.setSleep(Math.ceil(left / 60000));
    }, 1000);
  }
  function cycleSleep() {
    const minutes = SLEEP_MINUTES[(sleepStep + 1) % SLEEP_MINUTES.length];
    setSleep(minutes);
    notify(minutes ? `The radio stops in ${minutes} minutes.` : 'Sleep timer off.');
  }

  // "Next": walk outward through the stations around the one playing,
  // most listened-to first, without repeating any already heard this visit.
  const heard = new Set();
  // After Next or Surprise me, a station that will not answer is skipped
  // without another press, a few times at most.
  let skipping = null; // { again, left }
  function playNext(chained = false) {
    if (!chained) skipping = { again: () => playNext(true), left: 3 };
    const from = player.station ?? current;
    if (!from) return;
    const i = from.v !== undefined && from.v !== stations.v ? -1 : from.i ?? -1;
    if (i < 0) return notify('Pick a light on the globe first.');
    heard.add(i);
    for (const km of [40, 150, 500, 2000]) {
      const j = stations.around(i, km, 400).find((k) => !heard.has(k));
      if (j !== undefined) return openStation({ i: j }, { play: true, fly: true, chain: true });
    }
    skipping = null;
    notify('No other station nearby. Spin the globe and pick another light.');
  }

  // The station on air keeps its own mark while you look at other cards.
  function markPlaying() {
    const s = player.station;
    const on = s && (player.state === 'playing' || player.state === 'loading') && s.id !== current?.id;
    globe.setLayer('playing', on ? new Float32Array(lonLatToXyz(s.lon, s.lat, [0, 0, 0])) : new Float32Array(0));
  }
  function syncPlayer() {
    const s = player.station;
    markPlaying();
    dock.update({ station: s, state: player.state, title: nowTitle, volume: store.volume, muted: player.muted });
    document.title = s && player.state === 'playing' ? `${nowTitle ? `${nowTitle} \u2013 ` : ''}${s.name} | RebelsRadio` : baseTitle;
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
      if (nowTitle && fold(nowTitle) !== fold(s.name)) store.addTrack(nowTitle, s);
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
    if (player.state === 'playing') skipping = null;
    // A station that will not play loses its light for the rest of the visit.
    const s = player.station;
    if (player.state === 'error' && skipping && skipping.left-- > 0 && navigator.onLine && s) {
      const { again } = skipping;
      notify(`${s.name} is not answering. Trying another.`);
      setTimeout(() => { if (skipping && player.state === 'error') again(); }, 700);
    }
    if (player.state === 'error' && navigator.onLine && s && s.v === stations.v && stations.hide(s.i)) {
      globe.setLayer('stations', stations.xyz);
      showCount();
    }
  });
  if ('mediaSession' in navigator) {
    navigator.mediaSession.setActionHandler('play', () => player.station && player.play(player.station));
    navigator.mediaSession.setActionHandler('pause', () => player.stop());
    navigator.mediaSession.setActionHandler('stop', () => player.stop());
    try { navigator.mediaSession.setActionHandler('nexttrack', () => playNext()); } catch { /* not offered here */ }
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
  async function openStation(ref, { play = false, fly = false, chain = false } = {}) {
    const mine = ++choice;
    if (!chain) skipping = null; // a choice made by hand ends any skipping
    const mark = (s) => globe.setLayer('chosen', new Float32Array(lonLatToXyz(s.lon, s.lat, [0, 0, 0])));
    const showNearby = (i) => card.setNearby(stations.around(i).map((j) => stations.brief(j)), (j) => openStation({ i: j }, { play: true }));

    if (ref.i !== undefined) {
      const brief = stations.brief(ref.i);
      current = brief;
      card.open(brief, skyOver(brief));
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
      card.open(detail, skyOver(detail));
      mark(detail);
      if (detail.v === stations.v) showNearby(detail.i);
      if (fly) cam.flyTo(detail.lon, detail.lat);
    }
    current = detail;
    card.setDetail(detail);
    card.setSaved(store.isSaved(detail.id));
    history.replaceState(null, '', `/station/${detail.id}`);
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
      saved: store.saved, recent: store.recent, tracks: store.tracks,
      onPick: (s) => { toggleDrawer(false); openStation({ id: s.id }, { play: true, fly: true }); },
      onClear: () => store.clearRecent(),
      onClearTracks: () => store.clearTracks(),
    });
  }
  function toggleDrawer(open = drawer.hidden) {
    drawer.hidden = !open;
    savedBtn.setAttribute('aria-expanded', String(open));
    if (open) drawDrawer();
  }
  savedBtn.addEventListener('click', () => { toggleShare(false); toggleDrawer(); });

  // ---- share ---------------------------------------------------------------
  // Plain links to each service's own share page: nothing is loaded from them.
  const sharePanel = $('share'), shareBtn = $('btn-share');
  function shareWhat() {
    const s = current?.id ? current : player.station?.id ? player.station : null;
    return s
      ? { url: `${SITE}/station/${s.id}`, title: `${s.name} on RebelsRadio`, text: `Listening to ${s.name}${s.place || s.cc ? ` from ${whereText(s.place, s.cc)}` : ''} on RebelsRadio`, label: s.name }
      : { url: `${SITE}/`, title: baseTitle, text: 'Travel the world of radio: live stations on a globe you can spin', label: 'RebelsRadio' };
  }
  function drawShare() {
    const { url, title, text, label } = shareWhat();
    const u = encodeURIComponent(url), t = encodeURIComponent(text);
    const places = [
      ['X', `https://x.com/intent/post?text=${t}&url=${u}`],
      ['Facebook', `https://www.facebook.com/sharer/sharer.php?u=${u}`],
      ['WhatsApp', `https://wa.me/?text=${encodeURIComponent(`${text} ${url}`)}`],
      ['Telegram', `https://t.me/share/url?url=${u}&text=${t}`],
      ['Reddit', `https://www.reddit.com/submit?url=${u}&title=${encodeURIComponent(title)}`],
      ['Email', `mailto:?subject=${encodeURIComponent(title)}&body=${encodeURIComponent(`${text}\n${url}`)}`],
    ];
    const copy = h('button', { type: 'button', class: 'row', text: 'Copy link', onclick: async () => {
      try { await navigator.clipboard.writeText(url); copy.textContent = 'Link copied'; } catch { notify(url, true); }
    } });
    sharePanel.replaceChildren(
      h('h2', { text: `Share ${label}` }),
      h('p', { class: 'what', text: url.replace(/^https?:\/\//, '') }),
      h('ul', {}, places.map(([name, href]) => h('li', {}, h('a', { class: 'row', href, target: '_blank', rel: 'noopener noreferrer', text: name }))), h('li', {}, copy)),
    );
  }
  function toggleShare(open = sharePanel.hidden) {
    sharePanel.hidden = !open;
    shareBtn.setAttribute('aria-expanded', String(open));
    if (open) drawShare();
  }
  shareBtn.addEventListener('click', async () => {
    if (navigator.share && matchMedia('(pointer: coarse)').matches) { // phones: the system share sheet
      const { url, title, text } = shareWhat();
      try { await navigator.share({ title, text, url }); } catch { /* closed without sharing */ }
      return;
    }
    toggleDrawer(false);
    toggleShare();
  });
  store.onChange(syncSaved);
  syncSaved();

  // ---- search --------------------------------------------------------------
  const q = $('q'), results = $('results');
  const STYLES = ['jazz', 'news', 'rock', 'classical', 'electronic', 'hip hop', 'reggae', 'folk', 'talk', 'ambient', 'latin', 'community radio'];
  let found = [], options = [], active = -1; // options: what Enter and the arrow keys choose from
  function closeResults() { results.hidden = true; q.setAttribute('aria-expanded', 'false'); active = -1; }
  function choose(i) {
    q.value = '';
    runSearch(); // back to the full globe
    q.blur();
    openStation({ i }, { play: true, fly: true });
  }
  function goTo(place) {
    q.value = '';
    runSearch();
    q.blur();
    cam.flyTo(place.lon, place.lat, place.h);
  }
  function runSearch() {
    const text = q.value.trim();
    if (text.length < 2) {
      found = []; options = [];
      view.dim = false;
      globe.setLayer('matches', new Float32Array(0));
      if (document.activeElement !== q) return closeResults();
      // Nothing typed yet: offer a few styles to light up.
      results.replaceChildren(h('li', { class: 'results-note styles', role: 'presentation' },
        h('span', { text: 'Or light up a style' }),
        STYLES.map((t) => h('button', { type: 'button', class: 'tag', text: t, onpointerdown: (e) => { e.preventDefault(); q.value = t; runSearch(); } }))));
      results.hidden = false;
      return;
    }
    found = stations.search(text, 4000);
    view.dim = true;
    globe.setLayer('matches', stations.subset(found));
    active = -1;
    // Places first (an exact name before longer ones), then stations.
    const want = fold(text);
    const spots = places.filter((p) => p.key.startsWith(want)).sort((a, b) => (a.key !== want) - (b.key !== want)).slice(0, 3);
    options = [
      ...spots.map((p) => ({ cls: 'place', name: p.name, meta: `${p.what}. Go there`, run: () => goTo(p) })),
      ...found.slice(0, 8 - spots.length).map((i) => {
        const s = stations.brief(i);
        return { name: s.name, meta: whereText(s.place, s.cc), run: () => choose(i) };
      }),
    ];
    const items = options.map((o, k) => h('li', { role: 'option', class: o.cls, id: `opt-${k}`, 'aria-selected': 'false', onpointerdown: (e) => { e.preventDefault(); o.run(); } },
      h('span', { class: 'row-name', text: o.name }), h('span', { class: 'row-meta', text: o.meta })));
    const summary = found.length === 0 ? (spots.length ? 'No station matches that name.' : 'Nothing matches. Try a city, a country or a style such as jazz.')
      : found.length > options.length - spots.length ? `${found.length >= 4000 ? 'Over 4,000' : found.length.toLocaleString()} matches are lit on the globe.` : '';
    results.replaceChildren(...items, summary ? h('li', { class: 'results-note', role: 'presentation', text: summary }) : '');
    results.hidden = false;
    q.setAttribute('aria-expanded', 'true');
  }
  q.addEventListener('input', runSearch);
  q.addEventListener('focus', runSearch);
  q.addEventListener('blur', () => setTimeout(closeResults, 120));
  q.addEventListener('keydown', (e) => {
    const shown = options.length;
    if (e.key === 'Escape') { q.value = ''; runSearch(); return; }
    if (!shown || results.hidden) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      active = (active + (e.key === 'ArrowDown' ? 1 : -1) + shown) % shown;
      [...results.querySelectorAll('[role=option]')].forEach((li, k) => li.setAttribute('aria-selected', String(k === active)));
      q.setAttribute('aria-activedescendant', `opt-${active}`);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      options[Math.max(0, active)].run();
    }
  });

  // Surprise me: any well-liked station, or one of the lit matches while a search is on.
  function playRandom(chained = false) {
    if (!chained) skipping = { again: () => playRandom(true), left: 3 };
    const lit = found.filter((i) => !stations.hidden[i]);
    const pool = Math.min(stations.n, 6000);
    for (let tries = 0; tries < 20; tries++) {
      const i = lit.length ? lit[Math.floor(Math.random() * lit.length)] : Math.floor(Math.random() * pool);
      if (!stations.hidden[i] && i !== player.station?.i) return openStation({ i }, { play: true, fly: true, chain: true });
    }
  }
  $('btn-random').addEventListener('click', () => playRandom());

  $('btn-near').addEventListener('click', () => {
    if (!navigator.geolocation) return notify('This browser cannot share a location. Search for your city instead.');
    notify('Finding where you are');
    navigator.geolocation.getCurrentPosition(
      (pos) => { $('notice').hidden = true; cam.flyTo(pos.coords.longitude, pos.coords.latitude, 0.22); },
      () => notify('No location was shared. Search for your city instead.'),
      { maximumAge: 600000, timeout: 10000 },
    );
  });

  document.addEventListener('keydown', (e) => {
    const el = e.target;
    if (e.ctrlKey || e.metaKey || e.altKey || el === q || el.matches?.('input, textarea, select')) return;
    if (e.key === 'Escape') {
      if (!sharePanel.hidden) { toggleShare(false); shareBtn.focus(); }
      else if (!drawer.hidden) { toggleDrawer(false); savedBtn.focus(); }
      else if (card.isOpen) { $('card').querySelector('.close')?.click(); canvas.focus(); }
      return;
    }
    const onControl = el.matches?.('button, a');
    const shortcuts = {
      ' ': () => { // stop what is playing; otherwise play the open card, or the station waiting in the player
        if (onControl) return false;
        if (player.station && (player.state === 'playing' || player.state === 'loading')) return player.stop();
        const s = current?.play ? current : player.station;
        if (!s?.play) return false;
        player.play(s); },
      n: () => playNext(),
      s: () => { if (current?.id) card.setSaved(store.toggleSaved(current)); },
      m: () => { player.muted = !player.muted; notify(player.muted ? 'Muted' : 'Sound on'); },
      t: () => cycleSleep(),
      r: () => $('btn-random').click(),
      b: () => politicalBtn.click(),
      '/': () => q.focus(),
    };
    const run = shortcuts[e.key.length === 1 ? e.key.toLowerCase() : e.key];
    if (run && run() !== false) e.preventDefault();
  });

  // ---- links to a station ----------------------------------------------------
  // A station's address is /station/<id>; older links used #station=<id>.
  const linkedId = () => (/^#station=([0-9a-f-]{36})$/i.exec(location.hash) || /^\/station\/([0-9a-f-]{36})\/?$/i.exec(location.pathname))?.[1];
  function fromHash() {
    const id = linkedId();
    if (id && current?.id !== id) card.restore({ ...card.pos, small: false }); // a linked station opens out in full
    if (id && current?.id !== id) openStation({ id }, { fly: true }); // no autoplay without a tap
  }
  addEventListener('hashchange', fromHash);
  fromHash();

  // Back again? Put the last station in the player, one press from playing.
  const lastPlayed = store.recent[0];
  if (lastPlayed && !linkedId()) {
    getJson(`/api/station/${lastPlayed.id}`).then((d) => { player.cue(d); }, () => {});
  }
}

boot();
