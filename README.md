# RebelsRadio

**Travel the world of radio.** Live at [radio.pythai.net](https://radio.pythai.net/).

A globe you can spin, with a light for every radio station on air. Click a
light and it plays, with what is on now and the station's background where
Wikipedia has one. About 25,000 stations, a map that stays sharp when you zoom in
close, and no npm dependencies on the server or in the browser.

![RebelsRadio: a globe at night, lit with radio stations](public/og.png)

## Run it

Needs Node 20 or newer. There is nothing to install.

```sh
npm start          # http://127.0.0.1:8787 (fetches the station list on first run)
npm test
```

Other scripts: `npm run ingest` refreshes the station list, `npm run geo`
rebuilds the map from Natural Earth, `npm run export` rewrites `stations.json`.

## What it does

- Drag, pinch or scroll the globe; click a light to listen.
- Search by station, place or style, or press "Surprise me".
- See what is playing now, and keep a log of the songs you heard.
- Save stations, share them, and link to any station at `/station/<id>`.
- Move the station card where you want it, or fold it small with a double tap.
- Sleep timer, keyboard shortcuts, and a layout for phones.

## Documentation

| | |
|---|---|
| [Using it](docs/using.md) | Every control, gesture and keyboard shortcut |
| [The map](docs/map.md) | Where the geography comes from and how accurate it is |
| [How it fits together](docs/architecture.md) | Files, API routes, search-engine pages, `stations.json` |
| [Deploying](docs/deploy.md) | Running it on a server, settings, how the live site is set up |
| [Status](docs/status.md) | What has been tested, what has not, what is not built |

## Credits

Station data: [Radio Browser](https://www.radio-browser.info/). Map data:
[Natural Earth](https://www.naturalearthdata.com/) (public domain).
Background text: Wikipedia, CC BY-SA.
