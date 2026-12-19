# Status

Deployed at https://radio.pythai.net (December 2026); how it is set up is in
[deploy.md](deploy.md).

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
