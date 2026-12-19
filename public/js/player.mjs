// One audio element, one station at a time.
// States: idle -> loading -> playing, or -> error.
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

  constructor(volume) {
    super();
    const a = this.#audio;
    a.preload = 'none';
    a.volume = volume;
    a.addEventListener('playing', () => this.#set('playing'));
    a.addEventListener('waiting', () => { if (this.state === 'playing') this.#set('loading'); });
    a.addEventListener('error', () => { if (this.station && a.src) this.#fail("This station isn't answering right now. Try another one nearby."); });
    a.addEventListener('ended', () => { if (this.station) this.#fail('The station ended its stream.'); });
  }

  static canPlay(station) { return !station.hls || canHls; }

  get muted() { return this.#audio.muted; }
  set muted(m) { this.#audio.muted = m; this.dispatchEvent(new Event('change')); }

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

  async play(station) {
    const a = this.#audio;
    this.station = station;
    if (!Player.canPlay(station)) {
      a.pause();
      return this.#fail('This station uses a stream format this browser cannot play. Safari can.');
    }
    this.#set('loading');
    a.src = station.play;
    this.#timer = setTimeout(() => { if (this.state === 'loading') this.#fail("This station isn't answering right now. Try another one nearby."); }, 20000);
    try {
      await a.play();
    } catch (err) {
      if (this.station !== station) return; // superseded by another choice
      if (err.name === 'NotAllowedError') this.#set('idle', 'Press Listen to start.');
      else if (err.name !== 'AbortError') this.#fail("This station isn't answering right now. Try another one nearby.");
    }
  }

  stop() {
    const a = this.#audio;
    a.pause();
    a.removeAttribute('src');
    a.load(); // drops the connection instead of buffering a live stream forever
    this.#set('idle');
  }
}
