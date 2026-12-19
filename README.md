# RebelsRadio

**Travel the world of radio.** Live at [radio.pythai.net](https://radio.pythai.net/).

Live radio from around the world on a globe you can spin. Every light is a
station: click one and it plays, with what is on air now and the station's
background where Wikipedia has one.

No npm dependencies, on the server or in the browser.

```sh
npm start          # http://127.0.0.1:8787 (fetches the station list on first run)
npm test
npm run ingest     # refresh the station list by hand
npm run geo        # rebuild the map from Natural Earth
npm run export     # rewrite stations.json from the current station list
```

## Using it

- Drag to spin (north stays up), scroll or pinch to zoom, or use the + and − buttons.
  On a touch screen, spread two fingers to zoom and move both to carry the
  globe along. Double click or double tap a spot to come closer to it. With
  the globe focused, arrow keys move it and `+` / `-` zoom.
- A scale bar on the left gives a round distance at the centre of the view,
  with the latitude and longitude under the pointer.
- Click a light to open the station and start listening. Where lights overlap,
  the most listened-to station wins; the rest are listed under "Also on air nearby".
- The station card can be moved and folded. Drag it by its heading to put it
  where you want; double tap or double click it (or press the arrow next to
  the close button) to fold it down to the name and Listen button, and again
  to open it out. Its place and size are remembered.
- Search by station, city, country or style. Matches stay lit while the rest dim.
  Countries and cities also come up as places: choose one to fly there.
- Save keeps a station in this browser. "Saved" also lists what you played
  recently and the songs you heard, where the station announces them.
- "Sleep" in the player stops the radio after 15, 30, 60 or 90 minutes,
  fading out over the last half minute. Press again to change or cancel.
- A stream that drops while playing is reconnected up to twice before the
  station is reported as not answering.
- Every station has its own address, `/station/<id>`. "Copy link" on the card
  copies it; a link opens the card but waits for a press on Listen (browsers
  block autoplay). Older `#station=<id>` links still work.
- "Share" in the top right offers X, Facebook, WhatsApp, Telegram, Reddit,
  email and a copied link, for the open station or for the site. On a phone it
  opens the system share sheet. These are plain links; nothing is loaded from
  those services.
- The shaded half of the globe is where it is night right now, and each
  station's card says whether it is day or night there.
- "Borders and names" switches the geopolitical overlay (country and state
  lines, country and city names). It is on by default and the choice is
  remembered. Coasts, rivers, lakes and the names of seas and landforms stay.
- "Next" in the player moves to another station near the one playing. If a
  station will not play, its light is removed for the rest of the visit.
  After Next or "Surprise me", a station that does not answer is skipped
  without another press, up to three times.
- "Surprise me" picks from the lit matches while a search or style is on.
- The station on air keeps a ringed mark on the globe while you close its
  card or look at others.
- Shared and copied links always use the public address (`SITE_URL`), so a
  preview card can be fetched for them, even from a local copy.
- Tags on a station card, and the styles offered in the empty search box,
  light up every station of that kind.
- "Near me" flies to your location if you allow it.
- When you come back, the last station you played is waiting in the player.
- Keys: `Space` play or stop, `N` next nearby, `S` save, `M` mute,
  `T` sleep timer, `R` surprise me, `B` borders and names, `/` search, `Esc` close.

## The map

Geography comes from [Natural Earth](https://www.naturalearthdata.com/) in two levels:

- **Overview (1:50m)** loads with the page and draws the whole globe.
- **Detail (1:10m, the finest Natural Earth publishes)** loads in the
  background (about 2.6 MB compressed) and takes over when you come close:
  coastlines, small islands, lakes, rivers, country borders and state or
  province lines. Points are stored to about 11 m; shapes are simplified by at most
  about 150 m, which is under one screen pixel at the closest zoom.

Close up, the land fill is redrawn from the detail polygons for just the
region in view, so land and coastline stay sharp and agree with each other.
Names come from the same source: 242 countries, about 7,300 towns and
cities, seas and oceans, and landforms such as ranges and deserts. More
appear as you come closer, and a name is left out rather than drawn over
another. Towns are open rings so they are never mistaken for stations.

Ice sheets, glaciers and the Antarctic ice shelves (Natural Earth 1:50m) are
tinted paler than the land. Sunlight glints off open water facing the sun,
and the stars behind the globe are decoration, not a star chart.

The day/night line uses the Astronomical Almanac's solar position formula
(good to about a hundredth of a degree). Station positions are whatever the
directory lists; some are a city or region centre rather than the studio.

## Search engines and link previews

The server writes each address's own title, description, canonical link,
Open Graph and Twitter card tags and schema.org data into the page: the home
page as a `WebSite` and `WebApplication`, each `/station/<id>` as a
`RadioStation` with its place and styles. `/sitemap.xml` lists every station,
`/robots.txt` points to it, and `SITE_URL` sets the public address (default
`https://radio.pythai.net`). A station that is no longer listed answers 404
with `noindex`. Icons, `manifest.webmanifest` and the 1200×630 preview image
`og.png` are in `public/`.

## All stations as JSON

`stations.json` in this repository is a snapshot of every station on the
globe, keyed by station id:

```json
{ "generated": "...", "source": "...", "count": 25101, "stations": {
  "42c0308b-...": { "name": "KEXP", "lat": 47.6, "lon": -122.3, "country": "US",
    "place": "Washington", "tags": ["alternative"], "language": "english",
    "codec": "AAC", "bitrate": 162, "hls": false,
    "stream": "https://...", "homepage": "https://...", "icon": "https://..." } } }
```

A running server publishes the current version of the same document at
`/stations.json`. Refresh the snapshot with `npm run ingest && npm run export`.

## How it fits together

| Part | File | Notes |
|---|---|---|
| HTTP server, API, static files | `server/index.mjs` | Compression (prepared at startup), ETags, security headers, rate limits |
| Pages for search and previews | `server/pages.mjs` | Per-station titles, Open Graph and schema.org data, sitemap, robots |
| Station list | `server/ingest.mjs`, `server/stations.mjs` | From the Radio Browser community directory; cleaned, de-duplicated, refreshed daily |
| Now playing | `server/nowplaying.mjs` | Reads the title a station embeds in its stream |
| Relay | `server/relay.mjs` | For http-only streams, which an https page may not play directly |
| Outbound guard | `server/netguard.mjs` | Refuses private and loopback addresses, on every redirect hop |
| Background | `server/wiki.mjs` | Wikidata + Wikipedia, strict matching, cached on disk |
| Globe | `public/js/globe.mjs`, `camera.mjs` | Hand-written WebGL2; sphere ray-cast in a shader |
| Place names | `public/js/labels.mjs` | 2D canvas over the globe |
| Stations on the globe | `public/js/stations.mjs` | Picking, search, nearby |
| Player, card, saved list | `public/js/player.mjs`, `panel.mjs`, `store.mjs` | Saved and recent stations, songs heard and the card's place stay in the browser |
| Wiring, search, share, shortcuts | `public/js/main.mjs` | Share links are plain links to each service |
| Icons and preview image | `public/favicon.*`, `icon-*.png`, `og.png`, `manifest.webmanifest` | |

## API

| Route | Returns |
|---|---|
| `GET /api/stations` | Every station, column-oriented (about 0.5 MB compressed) |
| `GET /api/station/:id` | One station; `:id` is a uuid, or `n<index>` with `?v=<list version>` |
| `GET /api/nowplaying/:id` | `{ title, supported, name, genre, description }` |
| `GET /api/wiki/:id` | `{ match, extract, founded, owner, frequency, ... }` |
| `GET /api/stream/:id` | Relayed audio for http-only stations; redirect for the rest |
| `GET /api/search?q=` | Up to 30 matches |
| `POST /api/click/:id` | Reports a play to the directory |
| `GET /api/health` | Station count and relay load |
| `GET /stations.json` | The full station map described above |
| `GET /station/:id` | The page itself, with that station's title and preview tags (404 if delisted) |
| `GET /sitemap.xml`, `GET /robots.txt` | Every station address, for search engines |

## Status

Deployed at https://radio.pythai.net (December 2026); how it is set up is in
`deploy/README.md`.

Checked in desktop Chrome against live stations: globe, drag and zoom, click
to play, search and places, saved and recent lists, the song log, station
links and pages, now playing, the Wikipedia background, the relay and its
reconnect, Next, the sleep timer, the overlay switch, the share menu, the
movable and foldable card, and the keyboard shortcuts.

Not yet tested on a real device or service: touch gestures and the card on
a phone (checked with simulated touch events and a phone-width layout only),
the iPhone sound unlock, "Near me", the phone share sheet, and how preview
cards render on each social network.

## Not built yet

- Programme schedules. Station records carry a `schedule` field (always
  `null` today) for when a source is chosen.
- HLS-only stations (about 5% of the list) play in Safari, which supports
  that format natively, and are reported as unplayable elsewhere.

## Credits

Station data: [Radio Browser](https://www.radio-browser.info/). Map data:
[Natural Earth](https://www.naturalearthdata.com/) (public domain).
Background text: Wikipedia, CC BY-SA.

Deployment: see `deploy/README.md`.
