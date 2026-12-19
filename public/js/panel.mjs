// DOM for the station card, the player dock and the saved/recent drawer.
// Everything is built with createElement/textContent: station names, tags and
// track titles come from the outside world and are never parsed as HTML.
import { whereText } from './stations.mjs';

export function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === false || v == null) continue;
    if (k === 'class') el.className = v;
    else if (k === 'text') el.textContent = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat()) if (c != null && c !== false) el.append(c);
  return el;
}

const safeLink = (url) => (typeof url === 'string' && /^https?:\/\//i.test(url) ? url : null);
const hostOf = (url) => { try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return ''; } };
const initials = (name) => (name.match(/[\p{L}\p{N}]+/gu) || ['?']).slice(0, 2).map((w) => w[0].toUpperCase()).join('');

export class Card {
  station = null;

  small = false;   // folded down to its heading
  pos = null;      // { left, top } once the listener has moved it

  constructor(root, handlers) {
    this.root = root;
    this.on = handlers;
    this.#bindMove();
    addEventListener('resize', () => this.#place());
  }

  get isOpen() { return !this.root.hidden; }

  /** Put the card back the way it was left: { small, left, top }. */
  restore({ small, left, top } = {}) {
    this.small = !!small;
    this.root.classList.toggle('is-small', this.small);
    if (Number.isFinite(left) && Number.isFinite(top)) this.pos = { left, top };
  }

  /** Fold the card down to its heading and Listen button, or open it out again. */
  setSmall(small) {
    this.small = small;
    this.root.classList.toggle('is-small', small);
    this.#showFold();
    this.#place();
    this.on.layout?.({ small: this.small, ...this.pos });
  }

  #showFold() {
    const b = this.el?.fold;
    if (!b) return;
    b.setAttribute('aria-expanded', String(!this.small));
    b.setAttribute('aria-label', this.small ? 'Show the whole card' : 'Fold the card small');
    b.title = this.small ? 'Show the whole card (or double tap the card)' : 'Fold small (or double tap the card)';
  }

  // Keep a moved card on screen, whatever the window size.
  #place(left = this.pos?.left, top = this.pos?.top) {
    const root = this.root;
    if (left === undefined || root.hidden) return;
    const w = root.offsetWidth;
    left = Math.round(Math.max(4, Math.min(innerWidth - w - 4, left)));
    top = Math.round(Math.max(4, Math.min(innerHeight - 110, top)));
    this.pos = { left, top };
    root.classList.add('is-moved');
    root.style.left = `${left}px`;
    root.style.top = `${top}px`;
    root.style.setProperty('--card-top', `${top}px`);
  }

  // Drag the heading to move the card; double tap anywhere on it to fold it.
  #bindMove() {
    const root = this.root;
    let g = null, lastTap = null;
    root.addEventListener('pointerdown', (e) => {
      if (e.button > 0 || e.target.closest('button, a, input')) return;
      const b = root.getBoundingClientRect();
      g = { id: e.pointerId, x0: e.clientX, y0: e.clientY, left: b.left, top: b.top, moved: false,
        handle: this.small || !!e.target.closest('.stripe, .card-head') };
      // Hold on to the pointer from the start, so a quick flick off the card still moves it.
      if (g.handle) try { root.setPointerCapture(e.pointerId); } catch { /* pointer already gone */ }
    });
    root.addEventListener('pointermove', (e) => {
      if (!g || e.pointerId !== g.id || !g.handle) return;
      const dx = e.clientX - g.x0, dy = e.clientY - g.y0;
      if (!g.moved) {
        if (Math.hypot(dx, dy) < 6) return;
        g.moved = true;
        root.classList.add('is-dragging');
      }
      this.#place(g.left + dx, g.top + dy);
    });
    const end = (e) => {
      if (!g || e.pointerId !== g.id) return;
      const was = g;
      g = null;
      root.classList.remove('is-dragging');
      if (was.moved) { lastTap = null; this.on.layout?.({ small: this.small, ...this.pos }); return; }
      if (e.type !== 'pointerup') return;
      if (lastTap && e.timeStamp - lastTap.t < 350 && Math.hypot(e.clientX - lastTap.x, e.clientY - lastTap.y) < 30) {
        lastTap = null;
        this.setSmall(!this.small);
        getSelection()?.removeAllRanges(); // a double click also selects a word
      } else {
        lastTap = { t: e.timeStamp, x: e.clientX, y: e.clientY };
      }
    };
    root.addEventListener('pointerup', end);
    root.addEventListener('pointercancel', end);
  }

  close() {
    this.root.hidden = true;
    this.station = null;
    this.root.replaceChildren();
  }

  /** Show a station straight away from what the globe already knows. */
  open(s, sky = '') {
    this.station = s;
    this.wiki = null;
    const el = (this.el = {});
    el.badge = h('div', { class: 'badge', 'aria-hidden': 'true', text: initials(s.name) });
    el.listen = h('button', { class: 'btn primary', type: 'button', onclick: () => this.on.listen() });
    el.save = h('button', { class: 'btn', type: 'button', 'aria-pressed': 'false', onclick: () => this.on.save() });
    el.share = h('button', { class: 'btn', type: 'button', text: 'Copy link', onclick: () => this.on.share() });
    el.status = h('p', { class: 'status', role: 'status', hidden: true });
    el.next = h('button', { class: 'btn', type: 'button', text: 'Play the next one nearby', hidden: true, onclick: () => this.on.next() });
    el.now = h('p', { class: 'now-title', text: 'Checking what is on' });
    el.about = h('section', { class: 'about', hidden: true });
    el.facts = h('dl', { class: 'facts' });
    el.nearby = h('section', { class: 'nearby', hidden: true });
    el.fold = h('button', { class: 'fold', type: 'button', onclick: () => this.setSmall(!this.small) });

    this.root.replaceChildren(
      h('div', { class: 'stripe', 'aria-hidden': 'true' }),
      el.fold,
      h('button', { class: 'close', type: 'button', 'aria-label': 'Close station', text: '×', onclick: () => this.on.close() }),
      h('div', { class: 'card-body' },
        h('header', { class: 'card-head' },
          el.badge,
          h('div', {},
            h('p', { class: 'where', text: whereText(s.place, s.cc) }),
            h('h2', { class: 'name', text: s.name }),
            sky ? h('p', { class: 'sky', text: sky }) : null,
            s.tags.length ? h('p', { class: 'tags' }, s.tags.slice(0, 6).map((t) =>
              h('button', { type: 'button', class: 'tag', title: `Light up every ${t} station`, text: t, onclick: () => this.on.tag(t) }))) : null,
          ),
        ),
        h('div', { class: 'actions' }, el.listen, el.save, el.share),
        el.status,
        el.next,
        h('section', { class: 'now' }, h('h3', { text: 'On air now' }), el.now),
        el.about,
        el.facts,
        el.nearby,
        h('p', { class: 'credit', text: 'Station listing from the Radio Browser community directory.' }),
      ),
    );
    this.root.hidden = false;
    this.root.scrollTop = 0;
    this.#showFold();
    this.#place();
    this.setPlayer('idle', '');
    this.setSaved(false);
    this.#facts();
  }

  setDetail(d) {
    this.station = { ...this.station, ...d };
    if (d.icon) {
      const img = h('img', { src: d.icon, alt: '', referrerpolicy: 'no-referrer', loading: 'lazy' });
      img.addEventListener('load', () => { if (img.naturalWidth > 8) this.el.badge.replaceChildren(img); });
    }
    this.#facts();
  }

  #facts(wiki = this.wiki) {
    const s = this.station;
    const rows = [];
    const add = (label, value) => { if (value) rows.push(h('div', {}, h('dt', { text: label }), h('dd', {}, value))); };
    add('Founded', wiki?.founded);
    add('Owner', wiki?.owner);
    add('Frequency', wiki?.frequency);
    add('Language', s.lang ? s.lang.replace(/,/g, ', ') : '');
    const stream = [s.codec && s.codec !== 'UNKNOWN' ? s.codec : '', s.br ? `${s.br} kbps` : ''].filter(Boolean).join(', ');
    add('Stream', stream);
    const site = safeLink(s.home) || safeLink(wiki?.website);
    if (site) add('Website', h('a', { href: site, target: '_blank', rel: 'noopener noreferrer', text: hostOf(site) }));
    this.el.facts.replaceChildren(...rows);
    this.el.facts.hidden = rows.length === 0;
  }

  setPlayer(state, message) {
    const { listen, status } = this.el;
    this.el.next.hidden = state !== 'error';
    listen.textContent = state === 'playing' ? 'Stop' : state === 'loading' ? 'Connecting' : 'Listen';
    listen.dataset.state = state;
    status.textContent = message || '';
    status.hidden = !message;
    status.classList.toggle('is-error', state === 'error');
  }

  setSaved(saved) {
    this.el.save.textContent = saved ? 'Saved' : 'Save';
    this.el.save.setAttribute('aria-pressed', String(saved));
  }

  setShareLabel(text) { this.el.share.textContent = text; }

  setNowPlaying(np) {
    const el = this.el.now;
    el.classList.toggle('is-quiet', !np?.title);
    if (np?.title) el.textContent = np.title;
    else if (np?.error) el.textContent = 'The station is not answering our check right now.';
    else if (np && !np.supported) el.textContent = 'This station does not announce what it is playing.';
    else if (np) el.textContent = 'Nothing announced at the moment.';
    if (np?.description && np.description.length > 12 && !this.wiki?.extract) this.#blurb(np.description);
  }

  #blurb(text) {
    this.el.about.replaceChildren(h('h3', { text: 'In its own words' }), h('p', { text }));
    this.el.about.hidden = false;
  }

  setWiki(w) {
    this.wiki = w?.match ? w : null;
    if (!this.wiki) return;
    this.#facts();
    const link = safeLink(w.wikipediaUrl) || safeLink(w.wikidataUrl);
    const body = [];
    if (w.extract) {
      body.push(h('h3', { text: 'About' }));
      if (safeLink(w.image)) body.push(h('img', { class: 'about-img', src: w.image, alt: '', loading: 'lazy', referrerpolicy: 'no-referrer' }));
      body.push(h('p', { text: w.extract }));
    } else if (w.description) {
      body.push(h('h3', { text: 'About' }), h('p', { text: w.description[0].toUpperCase() + w.description.slice(1) + '.' }));
    }
    if (!body.length) return;
    if (link) body.push(h('p', { class: 'source' }, h('a', { href: link, target: '_blank', rel: 'noopener noreferrer', text: w.wikipediaUrl ? 'Read more on Wikipedia' : 'See the Wikidata entry' })));
    this.el.about.replaceChildren(...body);
    this.el.about.hidden = false;
  }

  setNearby(list, onPick) {
    if (!list.length) { this.el.nearby.hidden = true; return; }
    this.el.nearby.replaceChildren(
      h('h3', { text: 'Also on air nearby' }),
      h('ul', {}, list.map((s) => h('li', {},
        h('button', { type: 'button', class: 'row', onclick: () => onPick(s.i) },
          h('span', { class: 'row-name', text: s.name }),
          h('span', { class: 'row-meta', text: s.tags.slice(0, 2).join(', ') }))))),
    );
    this.el.nearby.hidden = false;
  }
}

export class Dock {
  constructor(root, handlers) {
    this.root = root;
    this.toggle = h('button', { class: 'dock-toggle', type: 'button', onclick: () => handlers.toggle() });
    this.next = h('button', { class: 'dock-next', type: 'button', text: 'Next', title: 'Next station nearby (N)', 'aria-label': 'Next station nearby', onclick: () => handlers.next() });
    this.name = h('button', { class: 'dock-name', type: 'button', onclick: () => handlers.open() });
    this.title = h('span', { class: 'dock-title' });
    this.volume = h('input', { type: 'range', min: '0', max: '1', step: '0.01', 'aria-label': 'Volume', class: 'dock-volume' });
    this.volume.addEventListener('input', () => handlers.volume(Number(this.volume.value)));
    this.sleep = h('button', { class: 'dock-next dock-sleep', type: 'button', title: 'Stop playing after a while (T)', 'aria-pressed': 'false', onclick: () => handlers.sleep() });
    root.replaceChildren(this.toggle, h('div', { class: 'dock-text' }, this.name, this.title), this.next, this.sleep, this.volume);
    this.setSleep(0);
  }

  /** minutes left on the sleep timer; 0 when it is off. */
  setSleep(minutes) {
    this.sleep.textContent = minutes ? `${minutes} min` : 'Sleep';
    this.sleep.setAttribute('aria-pressed', String(minutes > 0));
    this.sleep.setAttribute('aria-label', minutes ? `Sleep timer: stops in ${minutes} minutes. Press to change.` : 'Sleep timer: off. Press to set.');
  }

  update({ station, state, title, volume, muted }) {
    this.root.classList.toggle('is-muted', !!muted);
    this.root.hidden = !station;
    if (!station) return;
    this.root.dataset.state = state;
    this.toggle.textContent = state === 'playing' || state === 'loading' ? 'Stop' : 'Listen';
    this.toggle.setAttribute('aria-label', `${this.toggle.textContent} ${station.name}`);
    this.name.textContent = station.name;
    this.title.textContent = state === 'loading' ? 'Connecting' : state === 'error' ? 'Not answering' : title && state === 'playing' ? title : whereText(station.place, station.cc);
    this.volume.value = String(volume);
  }
}

const clock = (at) => {
  const d = new Date(at), today = new Date().toDateString() === d.toDateString();
  return `${today ? '' : `${d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}, `}${d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}`;
};

export function renderDrawer(root, { saved, recent, tracks, onPick, onClear, onClearTracks }) {
  const list = (items) => h('ul', {}, items.map((s) => h('li', {},
    h('button', { type: 'button', class: 'row', onclick: () => onPick(s) },
      h('span', { class: 'row-name', text: s.name }),
      h('span', { class: 'row-meta', text: whereText(s.place, s.cc) })))));
  root.replaceChildren(
    h('h2', { text: 'Saved stations' }),
    saved.length ? list(saved) : h('p', { class: 'empty', text: 'Nothing saved yet. Open a station and press Save to keep it here.' }),
    h('h2', { text: 'Recently played' }),
    recent.length ? list(recent) : h('p', { class: 'empty', text: 'Stations you listen to will show up here.' }),
    recent.length ? h('button', { type: 'button', class: 'link', text: 'Clear recently played', onclick: onClear }) : null,
    h('h2', { text: 'Songs you heard' }),
    tracks.length
      ? h('ul', {}, tracks.map((t) => h('li', {},
        h('button', { type: 'button', class: 'row', title: `Open ${t.station.name}`, onclick: () => onPick(t.station) },
          h('span', { class: 'row-name', text: t.title }),
          h('span', { class: 'row-meta', text: `${t.station.name}, ${clock(t.at)}` })))))
      : h('p', { class: 'empty', text: 'When a station announces its songs, the ones you hear are kept here.' }),
    tracks.length ? h('button', { type: 'button', class: 'link', text: 'Clear songs', onclick: onClearTracks }) : null,
  );
}
