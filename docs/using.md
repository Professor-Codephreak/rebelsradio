# Using RebelsRadio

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
