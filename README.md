# RebelsRadio

Live radio from around the world on a globe you can spin. Every light is a
station: click one and it plays, with what is on air now and the station's
background where Wikipedia has one.

No npm dependencies, on the server or in the browser.

```sh
npm start          # http://127.0.0.1:8787 (fetches the station list on first run)
npm test
npm run ingest     # refresh the station list by hand
npm run geo        # rebuild the map from Natural Earth
```

## Using it

- Drag to spin (north stays up), scroll or pinch to zoom, or use the + and − buttons.
  With the globe focused, arrow keys move it and `+` / `-` zoom.
- Click a light to open the station and start listening. Where lights overlap,
  the most listened-to station wins; the rest are listed under "Also on air nearby".
- Search by station, city, country or style. Matches stay lit while the rest dim.
- Save keeps a station in this browser. "Saved" also lists what you played recently.
- "Copy link" gives a `#station=<uuid>` address that opens the same station.
  A link opens the card but waits for a press on Listen (browsers block autoplay).
- The shaded half of the globe is where it is night right now (approximate).

## How it fits together

| Part | File | Notes |
|---|---|---|
| HTTP server, API, static files | `server/index.mjs` | Compression, ETags, security headers, rate limits |
| Station list | `server/ingest.mjs`, `server/stations.mjs` | From the Radio Browser community directory; cleaned, de-duplicated, refreshed daily |
| Now playing | `server/nowplaying.mjs` | Reads the title a station embeds in its stream |
| Relay | `server/relay.mjs` | For http-only streams, which an https page may not play directly |
| Outbound guard | `server/netguard.mjs` | Refuses private and loopback addresses, on every redirect hop |
| Background | `server/wiki.mjs` | Wikidata + Wikipedia, strict matching, cached on disk |
| Globe | `public/js/globe.mjs`, `camera.mjs` | Hand-written WebGL2; sphere ray-cast in a shader |
| Stations on the globe | `public/js/stations.mjs` | Picking, search, nearby |
| Player, card, saved list | `public/js/player.mjs`, `panel.mjs`, `store.mjs` | Saved and recent stations stay in the browser |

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

## Status

Checked in desktop Chrome against live stations: globe, drag and zoom, click
to play, search, saved and recent lists, station links, now playing, the
Wikipedia background and the relay. The phone layout and touch pinch are
written but have not been tested on a device yet. Not deployed yet.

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
