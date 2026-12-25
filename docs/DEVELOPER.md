# Developer notes

Plain HTML, CSS and JavaScript using [Web Serial](https://developer.mozilla.org/docs/Web/API/Web_Serial_API). No build step, server or dependencies.
The scripts are classic ones, not modules, because modules don't load from `file://`. Their order in `index.html` matters.

## How it works

The radio sends its screen as pixels. The page finds the text in them by comparing with the firmware's own characters, so it knows every setting shown.
To change something it **presses a key, reads the screen, checks, and tries again** if the key was lost or came late. Nothing is assumed to have worked.
Keep to that rule in anything you add.

| File | What it does |
|---|---|
| `protocol.js` | Key packets, `FrameDecoder` (bytes to screens) and `VersionReader` (which firmware the radio has) |
| `link.js` | `RadioLink`: port, keepalive, key queue, reconnecting |
| `kscope.js`, `radio-sound.js` | Sound over USB-C from the KScope-PC app: its protocol, resampling, squelch and WAV files, without the page; and the panel |
| `live-keys.js` | What the keypad and quick buttons do while KScope runs: the live spectrum's version, or close KScope and then the usual |
| `scope.js` | The live spectrum: KScope sweeps a band and the page draws it. It answers to the same calls as `QuickKeys` for the favourites and the buttons round the screen |
| `morse.js`, `morse-panel.js` | Morse from sound: the decoder, without the page; and its panel |
| `log.js` | The activity log: `CallJoiner` makes calls of what is heard, IndexedDB keeps them with their sound |
| `acars.js`, `packet.js` | Aircraft messages (ACARS) and packet radio (AX.25) from sound: the decoders, without the page |
| `new-version.js`, `version.js` | The button that says a newer version is ready. The second file holds the version's number |
| `acars-words.js` | Aircraft messages in plain words. Only for formats that fit exactly, with a right check sum where they have one |
| `packet-panel.js` | The Message decoder panel: `acars.js` on the airband, `packet.js` elsewhere |
| `fonts.js`, `text.js` | The firmware's characters; finding text on the screen |
| `spectrum.js`, `menu.js`, `paint.js` | Reading and drawing the spectrum, the menus and the whole screen |
| `signal.js` | The signal meter on the spectrum screen |
| `strength.js` | With automatic squelch, switches the radio to manual during a signal, because only then does it send the strength |
| `screen.js` | Which screen is open, and what its labels say |
| `tune.js` | `Tuner`: opens the spectrum and sets it up |
| `app.js` | The page: canvas, keypad, shortcuts |
| `buttons.js` | What the groups of buttons share |
| `quick.js` | `QuickKeys`: quick buttons, squelch, reading and restoring a band |
| `bands.js`, `move.js` | Favourites; arrows and controls around the graph |
| `fm.js`, `fm-stations.js` | The FM panel, and the list it starts with |
| `stations.js`, `my-stations.js`, `names.js` | Station names: the list in use, loading files, matching a frequency |
| `uk-plan.js` | What frequencies are for in the UK. Edit its tables for another country |
| `hold.js` | Hold and Back to spectrum: typing on the main screen, and putting it back |
| `lockout.js` | Skipping dead carriers |
| `settings.js` | Save to file, Load from file |
| `start.js` | Runs last |

`localStorage` keys: `uvk1-saved-bands`, `uvk1-fm-stations`, `uvk1-lockouts`, `uvk1-stations`, `uvk1-home`,
`uvk1-live`, `uvk1-sound`, `uvk1-log-on`, `uvk1-connection`, `uvk1-battery`, `uvk1-hold`, `uvk1-cable`, `uvk1-in-use`. The activity log and its sounds are in IndexedDB, `uvk1-log`. The first three go in the settings file. The station list and location don't, so that a file can be shared safely.

`index.html` has `connect-src 'none'`, so the page can't send anything out. Please keep that.

## The protocol

Taken from the F4HWN firmware: `App/k5viewer.c`, `App/driver/keyboard.c`, `App/driver/vcp.c`.

- USB-C: 115200 baud, though the radio ignores the rate. USB vendor `36B7`. 2-pin cable: 38400 baud, about 0.3 s for a whole screen.

PC to radio:

| Bytes | Meaning |
|---|---|
| `55 AA 00 00` | Keepalive. Each allows about 15 more updates; the page sends one every 200 ms |
| `55 AA 05 81` | Keepalive that also triggers an update. Used only to fill a partial screen |
| `AA 55 03 <key>` | Short press |
| `AA 55 04 <key>` | Long press |

Keys: 0 to 9 = `00` to `09`, MENU `0A`, up `0B`, down `0C`, EXIT `0D`, `*` `0E`, `#`/F `0F`, side 2 `11`, side 1 `12`. The firmware refuses PTT (`10`) over serial, and it is left out here on purpose.

The radio holds one key at a time (about 50 ms short, 450 ms long) and a newer one replaces it, so `link.js` leaves gaps.

Radio to PC: `F<flags> AA 55 <type> <size, 2 bytes, high first> <payload> 0A`

- Flags: 1 asleep, 2 red light (transmitting), 4 green light (receiving), 8 torch.
- Type `01`: a whole screen of 1024 bytes. Type `02`: changed chunks, each `<index 0-127>` and 8 bytes for offset `index * 8`.
- The screen is 128x64, 1 bit a pixel, row by row, lowest bit on the left.
- A whole screen comes only with a new connection. After a page refresh the radio may think the old one is still there and send only changes, so `link.js` asks for updates until every chunk has arrived.

The same port has a second protocol for flashing and memory. Only one message of it is used here: `0514`, which asks for the firmware version and changes nothing. **Its write and erase commands can wipe firmware and calibration. Don't add them.**

## Sound over USB-C

While KScope-PC runs, the port speaks its protocol instead: `AB CD <type> <length> <data> <sum>`, described at the top of `kscope.js`. The radio's screen can't come meanwhile, so `scope.js` draws the band from the levels KScope sends.
`install/KScope-PC-with-Exit.app` adds command 24, without data, which closes the app. Its version ends in `x`. The page also works with the original, but then EXIT has to be pressed on the radio.
KScope can also save FM stations in the radio. The page never sends that command.

## Spectrum facts

- `5` starts entry, `*` is the point, MENU confirms. This sets the left edge, or the middle with steps below 2.5 kHz.
- `4` count, `1`/`7` step, `0` mode, `6` bandwidth, `2`/`8` the ± jump, MENU automatic or manual squelch.
- Automatic: `3`/`9` choose WEAK, NORM or STRG, 12, 8 or 5 dB above the noise. Manual: `*`/`F` move the line 1 dB, never below the noise.
- The radio leaves out squelch dots close to the graph, often all of them in automatic. `findSquelch` then works the row out.
- Side 1 skips the signal being heard, but the radio holds only 15 and forgets them on any retune. So the page keeps the list and presses it again.
- The dBm readings depend on the main VFO's band, so a level saved with it on another band is off by a fixed amount.

Built from the firmware's source: v7.0.0 has the spectrum built in (`App/app/spectrum.c`); in v8.0.0 it is an app to install, with the same keys. FM is built into the Service edition and an app in Fusion.

## Tests

- `tests/tests.html`: open it in Edge or Chrome. It takes a minute or two and ends with "All passed". Keep the tab in front, because browsers slow down hidden ones. Add `#1`, `#2` or `#3` to run a third.
- `tests/stations-test.html`: loading station lists.
- `tests/browser-check/check.py`: drives the page in headless Edge on Windows with a simulated radio. It needs `pip install websocket-client pyserial`. Its first lines say how to use it. **Leave out `sim` and it uses the real radio on COM3.**

`tests/kscope-test.html` tests the sound over USB-C and how the connection finds KScope, with the pretend radio in `tests/fake-kscope.js`; `morse-check.py OUTPUT_FOLDER radio` tests its panel, `live` and `live2` the live spectrum, and `log` the activity log.

`tests/morse-test.html` tests the Morse decoder with made-up signals, and `tests/browser-check/morse-check.py` its panel (`panel` and `input`).

`tests/packet-test.html` and `tests/acars-test.html` test the message decoders and explanations with made-up signals, and `morse-check.py OUTPUT_FOLDER packet` its panel.

`tests/fake-radio.js` and `tests/fake-fm.js` follow the firmware's key handling, and can lose keys or delay them. `tests/screens.js` has screens captured from a real radio.

## Ideas

- Other countries' band plans
- Testing with the 2-pin cable, Mac and Linux
