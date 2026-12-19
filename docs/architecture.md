# How it fits together

No npm dependencies, on the server or in the browser: Node built-ins and
plain ES modules.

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
