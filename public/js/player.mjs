// One audio element, one station at a time.
// States: idle -> loading -> playing, or -> error. A stream that drops
// after it was playing is reconnected quietly before it counts as failed.
const NOT_ANSWERING = "This station isn't answering right now. Try another one nearby.";
const canHls = (() => {
  const a = document.createElement('audio');
  return !!(a.canPlayType('application/vnd.apple.mpegurl') || a.canPlayType('application/x-mpegURL'));
})();

export class Player extends EventTarget {
  station = null;
  state = 'idle';
  message = '';
  #audio = new Audio();
  #timer = 0;
  #played = false;  // the current choice has produced sound at least once
  #retries = 0;
  #retryAt = 0;
  #priming = false;

  constructor(volume) {
    super();
    const a = this.#audio;
    a.preload = 'none';
    a.volume = volume;
    a.addEventListener('playing', () => {
      if (this.#priming) return;
      this.#played = true;
      if (performance.now() - this.#retryAt > 60000) this.#retries = 0;
      this.#set('playing');
    });
    a.addEventListener('waiting', () => {
      if (this.state !== 'playing' || this.#priming) return;
      this.#set('loading');
      this.#timer = setTimeout(() => this.#recover(), 12000); // stuck buffering
    });
    a.addEventListener('error', () => { if (!this.#priming && this.station && a.getAttribute('src')) this.#recover(); });
    a.addEventListener('ended', () => { if (!this.#priming && this.station && a.getAttribute('src')) this.#recover('The station ended its stream.'); });
  }

  static canPlay(station) { return !station.hls || canHls; }

  get muted() { return this.#audio.muted; }
  set muted(m) { this.#audio.muted = m; this.dispatchEvent(new Event('change')); }

  /**
   * Call from the first touch or key press. Phones only let a page start
   * sound from inside a gesture, and a station starts a moment after the tap
   * (once its details arrive); a blip of silence now keeps that allowed.
   */
  prime() {
    const a = this.#audio;
    if (this.#priming || a.getAttribute('src')) return;
    this.#priming = true;
    a.src = '/silence.wav';
    const done = () => {
      if (!this.#priming) return; // a station took over meanwhile
      this.#priming = false;
      a.pause();
      a.removeAttribute('src');
      a.load();
    };
    a.play().then(done, done);
  }

  /** Make a station the current one without starting it (resume after a reload). */
  cue(station) {
    if (this.station) return;
    this.station = station;
    this.#set('idle');
  }

  get volume() { return this.#audio.volume; }
  set volume(v) { this.#audio.volume = v; }

  #set(state, message = '') {
    clearTimeout(this.#timer);
    this.state = state;
    this.message = message;
    this.dispatchEvent(new Event('change'));
  }

  #fail(message) {
    const a = this.#audio;
    a.removeAttribute('src');
    a.load();
    this.#set('error', message);
  }

  /** A stream that was playing has dropped: connect again, twice at most. */
  #recover(message = NOT_ANSWERING) {
    if (this.station && this.#played && this.#retries < 2 && navigator.onLine !== false) {
      this.#retries++;
      this.#retryAt = performance.now();
      return this.#start(this.station);
    }
    this.#fail(message);
  }

  play(station) {
    this.station = station;
    this.#played = false;
    this.#retries = 0;
    if (!Player.canPlay(station)) {
      this.#audio.pause();
      return this.#fail('This station uses a stream format this browser cannot play. Safari can.');
    }
    return this.#start(station);
  }

  async #start(station) {
    const a = this.#audio;
    this.#priming = false;
    this.#set('loading');
    a.src = station.play;
    this.#timer = setTimeout(() => { if (this.state === 'loading') this.#recover(); }, 20000);
    try {
      await a.play();
    } catch (err) {
      if (this.station !== station) return; // superseded by another choice
      if (err.name === 'NotAllowedError') this.#set('idle', 'Press Listen to start.');
      else if (err.name !== 'AbortError' && this.state === 'loading') this.#recover();
    }
  }

  stop() {
    const a = this.#audio;
    this.#priming = false;
    a.pause();
    a.removeAttribute('src');
    a.load(); // drops the connection instead of buffering a live stream forever
    this.#set('idle');
  }
}
