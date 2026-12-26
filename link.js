// Web Serial connection to the radio, with automatic reconnection.
"use strict";

const RADIO_USB_VENDOR = 0x36B7;
// The radio holds one injected key at a time (about 50 ms short, 450 ms long)
// and a newer key overwrites it, so presses are spaced out by these gaps. The
// 2-pin port needs longer ones: sending a screen there holds the radio up.
const CONNECTIONS = {
  usb: { baudRate: 115200, nudgeMs: 10, shortGapMs: 120, longGapMs: 600 },
  cable: { baudRate: 38400, nudgeMs: 15, shortGapMs: 250, longGapMs: 900 },
};
const CABLE_STORE = "uvk1-cable";  // USB IDs of the chosen 2-pin cable
const IN_USE_STORE = "uvk1-in-use";  // changes when a tab takes the radio; the others then let go
const TAKEOVER_MS = 1500;            // time for another tab to let go before reporting a problem
const KEEPALIVE_MS = 200, RETRY_MS = 1000, SILENCE_MS = 3000;
// After a page refresh the screen arrives in parts. Nudging hurries them along on the radio's own screens, but not in its apps,
// such as v8's spectrum. With fewer than NUDGED_FRAMES in FILL_MS it isn't working, or if parts are still missing after
// FILL_LONG_MS: then stop pinging until the radio goes quiet. It drops the old connection and starts the next with a whole screen.
// Quiet is QUIET_MS, or for the first try three times the usual gap between frames. After GIVE_UP_MS show what there is.
const FILL_MS = 600, NUDGED_FRAMES = 12, FILL_LONG_MS = 2500, QUIET_MS = 1200, SHORT_QUIET_MS = 300, GIVE_UP_MS = 8000;
const FILLING_STATUS = "Getting the radio's screen";

// Asking for the firmware version stops the screen for a moment (20 of the radio's 10 ms rounds), so keys wait.
const VERSION_TRIES = 3, VERSION_RETRY_MS = 2000, VERSION_PAUSE_MS = 400;

// While KScope-PC runs on the radio it has the USB-C port: no screen comes and no keys go. A radio that sends no screen is asked if it is there.
const APP_ASK_MS = 1500, APP_EVERY_MS = 1000, APP_GONE_MS = 6000;
const APP_STATUS = "Computer sound is on";

const APP_PLACES = 96;  // for apps in the radio (v7 has 64)
const ANSWER_MS = 600, ANSWER_TRIES = 4;  // how long the radio gets to answer a question
const WRITE_MS = 6000;  // and to write: it may have to erase a piece of its memory first, a few times

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

class RadioLink {
  constructor(onChange) {
    this.onChange = onChange;  // called on every new frame or status
    this.kind = "usb";         // a key of CONNECTIONS; change only while not running
    this.wanted = false;       // the user wants to be connected
    this.running = false;
    this.connected = false;    // the radio is sending its screen
    this.status = "Not connected";
    this.frame = null;
    this.frameCount = 0;
    this.firmware = null;      // such as "F4HWN v7.0.0", once the radio has said so
    this.idle = () => true;    // false while something is pressing keys
    this.still = () => false;  // true if the radio only sends the screen it shows when that changes
    this.inApp = () => false;  // true while the radio has an app open, which leaves questions such as the version unanswered
    this.appStatus = APP_STATUS;
    this.app = null;           // while KScope runs on the radio: its last { version, listening, units, level, fm }
    this.onApp = () => {};     // called when that changes
    this.onSound = () => {};   // called with each piece of sound it sends
    this.onSweep = () => {};   // called with each part of a sweep, or a frequency it now skips
    this.onChannel = () => {}; // called with each of the radio's saved channels, when KScope was asked for them
    this.writer = null;
    this.onAnswer = null;      // while an answer is awaited
    this.missing = 128;        // screen chunks not received yet
    this.keys = [];
    this.port = null;
    this.reader = null;
    this.wake = () => {};      // ends the wait before the next try
    this.startedAt = 0;
    window.addEventListener("storage", event => {
      if (event.key === IN_USE_STORE && this.running) {
        this.disconnect("The radio is in use in another tab. Click Connect to use it here");
      }
    });
  }

  takeOver() {
    localStorage.setItem(IN_USE_STORE, `${Date.now()} ${Math.random()}`);
    this.startedAt = performance.now();
    this.set(false, "Connecting");
  }

  // ask = true shows the browser's port picker, which needs a click.
  async connect(ask) {
    if (this.running) {
      if (!this.connected && this.wanted) {  // already looking for the radio: try again now
        this.takeOver();
        this.wake();
      }
      return;
    }
    // A click always asks which cable to use, so a wrong choice can be corrected.
    const known = ask && this.kind === "cable" ? null : await this.knownPort();
    if (!known) {
      if (!ask) return;
      try {
        if (this.kind === "cable") {
          this.port = await navigator.serial.requestPort();  // cables use many different chips
          localStorage.setItem(CABLE_STORE, this.portId(this.port));
        } else {
          this.port = await navigator.serial.requestPort({ filters: [{ usbVendorId: RADIO_USB_VENDOR }] });
        }
      } catch (error) {
        this.set(false, error.name === "NotFoundError" ? "Nothing chosen" : error.message);
        return;
      }
    } else {
      this.port = known;
    }
    if (this.running) return;
    this.wanted = this.running = true;
    this.stopStatus = "Not connected";
    this.takeOver();
    try {
      while (this.wanted) {
        if (this.port) await this.session(this.port);
        if (!this.wanted) break;
        await Promise.race([sleep(RETRY_MS), new Promise(resolve => { this.wake = resolve; })]);
        if (!this.wanted) break;
        this.port = await this.knownPort() || this.port;
      }
    } finally {
      this.running = false;
      this.set(false, this.stopStatus);
      this.onChange();  // running has changed, even if the status has not
    }
  }

  async disconnect(status = "Not connected") {
    this.wanted = false;
    this.stopStatus = status;
    this.wake();
    if (this.app) {
      this.sendApp(KSCOPE.stop());
      await sleep(100);
    }
    if (this.reader) await this.reader.cancel().catch(() => {});
  }

  press(key, long = false) {
    if (this.connected) this.keys.push([key, long]);  // never queue for later connections
  }

  // Sends a question. Resolves to the first answer that is right, or null if none comes.
  async ask(packet, reader, right = () => true, ms = ANSWER_MS) {
    if (!this.connected || !this.writer) return null;
    try {
      return await Promise.race([sleep(ms).then(() => null), new Promise(resolve => {
        this.onAnswer = data => { const answer = reader.feed(data); if (answer && right(answer)) resolve(answer); };
        this.writer.write(packet).catch(() => {});
      })]);
    } finally {
      this.onAnswer = null;
    }
  }

  // What is in one of the radio's places for apps, or null if it doesn't say.
  askPlace(place) {
    return this.ask(askAppPacket(place), new AppReader(), answer => answer.place === place);
  }

  // The firmware's version, or null.
  async askVersion() {
    for (let i = 0; i < ANSWER_TRIES && this.connected; i++) {
      const version = await this.ask(ASK_VERSION, new VersionReader());
      if (!version) continue;
      this.firmware = version;
      return version;
    }
    return null;
  }

  // The bytes at an address in the radio's memory, 8 to 64 of them, or null. Needs askVersion() first.
  async readMemory(address, size) {
    for (let i = 0; i < ANSWER_TRIES && this.connected; i++) {
      const answer = await this.ask(askMemoryPacket(address, size), new MemoryReader(), a => a.address === address && a.bytes.length === size);
      if (answer) return answer.bytes;
      await this.ask(ASK_VERSION, new VersionReader());  // the radio may have been switched off and on
    }
    return null;
  }

  // Writes in the radio's stored channels, and nowhere else. True once the radio says it is done. Needs askVersion() first.
  async writeChannels(address, bytes) {
    const packet = writeChannelsPacket(address, bytes);
    for (let i = 0; i < ANSWER_TRIES && this.connected; i++) {
      if (await this.ask(packet, new WrittenReader(), a => a.address === address, WRITE_MS)) return true;
      await this.ask(ASK_VERSION, new VersionReader());
    }
    return false;
  }

  // As if switched off and on. The connection goes, and comes back by itself.
  restartRadio() {
    if (this.connected && this.writer) this.writer.write(RESTART).catch(() => {});
  }

  // Commands for KScope, only while it is there.
  sendApp(...commands) {
    if (this.app && this.writer) this.writer.write(new Uint8Array(commands.flat())).catch(() => {});
  }

  setApp(app) {
    const was = this.app;
    this.app = app;
    if (!app) this.appStatus = APP_STATUS;
    if (app) this.set(false, this.appStatus);
    if (app || was) this.onApp();
    if (!app !== !was) this.onChange();
  }

  async knownPort() {
    const ports = await navigator.serial.getPorts();
    const cable = localStorage.getItem(CABLE_STORE);
    return ports.find(p => this.kind === "cable" ? this.portId(p) === cable
      : p.getInfo().usbVendorId === RADIO_USB_VENDOR) || null;
  }

  portId(port) {
    const { usbVendorId, usbProductId } = port.getInfo();
    return `${usbVendorId}:${usbProductId}`;
  }

  set(connected, status) {
    if (!connected) this.keys.length = 0;
    if (connected === this.connected && status === this.status) return;
    this.connected = connected;
    this.status = status;
    this.onChange();
  }

  async session(port) {
    const settings = CONNECTIONS[this.kind];
    try {
      await port.open({ baudRate: settings.baudRate });
    } catch {
      if (performance.now() - this.startedAt > TAKEOVER_MS) {
        this.set(false, "Can't open the radio. Check it is plugged in and on, and close UV Studio or other radio software");
      }
      return;
    }
    const reader = this.reader = port.readable.getReader();
    const writer = this.writer = port.writable.getWriter();
    const decoder = new FrameDecoder();
    let scope = new KscopeReader(), lastApp = 0, lastAsk = 0, strays = 0;  // strays: screens that came while KScope seemed to run, since it last said something
    const versions = new VersionReader();
    let asked = 0, nextAsk = 0;
    this.firmware = null;
    let lastFrame = performance.now(), nextKey = 0, open = true;
    this.set(false, "Port open, waiting for the radio");

    const started = performance.now();
    let first = 0, frames = 0;  // since the first frame of an incomplete screen, or since the last rest
    let since = 0, resting = false, rests = 0, shown = false;
    const askApp = () => {
      const now = performance.now();
      if (this.kind !== "usb" || (this.connected && this.still()) || now - lastAsk < APP_EVERY_MS || (!this.app && now - lastFrame < APP_ASK_MS)) return;
      lastAsk = now;
      writer.write(new Uint8Array(KSCOPE.hello())).catch(() => {});
    };
    // KScope has closed. The radio only sends what differs from the last screen it sent, also from before KScope, so the decoder kept that.
    // If it didn't have all of it, because the page was refreshed meanwhile, the rest comes as after any refresh.
    const afterApp = () => {
      scope = new KscopeReader();
      strays = first = frames = since = rests = 0;
      resting = false;
      shown = !decoder.missing.size;
      this.setApp(null);
    };
    const ping = () => {
      const now = performance.now();
      askApp();
      if (this.app) {
        if (now - lastApp < APP_ASK_MS) return;  // KScope takes no notice of it, and a radio that is back may need it
        if (now - lastApp > APP_GONE_MS) afterApp();
      }
      if (first && !shown && now - first > GIVE_UP_MS) {
        shown = true;
        this.set(true, "Connected");
      }
      if (since && !resting && decoder.missing.size && ((now - since > FILL_MS && frames < NUDGED_FRAMES) || now - since > FILL_LONG_MS)) {
        resting = true;
        since = now;
        frames = 0;
      }
      if (resting) {
        const usual = frames >= 8 ? 3 * (lastFrame - since) / frames : QUIET_MS;
        if (now - lastFrame < (rests ? QUIET_MS : Math.min(QUIET_MS, Math.max(SHORT_QUIET_MS, usual)))) return;
        resting = false;
        rests++;
        since = frames = 0;
      }
      writer.write(KEEPALIVE).catch(() => {});
      if (this.app || now - lastFrame < SILENCE_MS) return;
      // Apps on the radio, such as Fusion's FM radio, send their screen only when it changes, and take keys all the while.
      // A radio that is switched off closes its USB port, but not the 2-pin cable's.
      if (this.connected && this.still()) return;
      if (this.connected && this.kind === "usb") this.set(true, "Connected. The radio's screen hasn't changed for a while");
      else this.set(false, "Port open, but the radio is not sending its screen. "
        + (this.kind === "cable" ? "Check the radio is on and the plug is pushed fully in" : "If FM radio or another app is open on it, press EXIT on the radio"));
    };
    const sendKeys = () => {
      const now = performance.now();
      if (now < nextKey || !this.keys.length) return;
      const [key, long] = this.keys.shift();
      writer.write(keyPacket(key, long)).catch(() => {});
      nextKey = now + (long ? settings.longGapMs : settings.shortGapMs);
    };
    // After a page refresh the radio may think it is still connected and send only
    // changes, leaving gaps. Nudge it until every part of the screen has arrived.
    const nudge = () => {
      if (this.app ? strays : decoder.missing.size && !resting) writer.write(NUDGE).catch(() => {});
    };
    const askVersion = () => {
      const now = performance.now();
      if (this.inApp() || this.firmware || asked >= VERSION_TRIES || now < nextAsk || now < nextKey || !this.connected || decoder.missing.size || this.keys.length || !this.idle()) return;
      writer.write(ASK_VERSION).catch(() => {});
      asked++;
      nextAsk = now + VERSION_RETRY_MS;
      nextKey = now + VERSION_PAUSE_MS;
    };
    ping();
    const timers = [setInterval(nudge, settings.nudgeMs), setInterval(ping, KEEPALIVE_MS), setInterval(sendKeys, 20), setInterval(askVersion, 100)];
    try {
      if (!this.wanted) return;
      while (open) {
        const { value, done } = await reader.read();
        if (done) break;
        this.onAnswer?.(value);
        let received = null;
        if (this.app || performance.now() - lastFrame > APP_ASK_MS) {
          let heard = false;
          for (const { state, sound, points, skipped, channel } of scope.feed(value)) {
            lastApp = performance.now();
            heard = true;
            if (state) this.setApp(state);
            else if (this.app && sound) this.onSound(sound);
            else if (this.app && channel) this.onChannel(channel);
            else if (this.app) this.onSweep(points, skipped);
          }
          if (this.app) {
            askApp();  // here as well: a hidden page's timers are slow, and KScope stops if it hears nothing for 5 s
            received = decoder.feed(value);
            strays = heard ? 0 : strays + received.length;
            if (strays < 2) continue;  // the radio sends no screens while KScope runs, so two are the radio's own again
            afterApp();
          }
        }
        if (asked && !this.firmware) {
          this.firmware = versions.feed(value);
          if (this.firmware) this.onChange();
        }
        received ??= decoder.feed(value);
        if (!received.length) continue;
        lastFrame = performance.now();
        first ||= lastFrame;
        since ||= lastFrame;
        frames += received.length;
        this.missing = decoder.missing.size;
        this.frameCount += received.length;
        if (!this.missing) shown = true;
        if (!shown) {  // half a screen can't be read, by people or by the buttons
          this.set(false, FILLING_STATUS);
          continue;
        }
        this.frame = received[received.length - 1];
        this.set(true, "Connected");
        this.onChange();
      }
    } catch {
      open = false;  // unplugged or switched off
    } finally {
      timers.forEach(clearInterval);
      this.reader = this.writer = null;
      this.setApp(null);
      reader.releaseLock();
      await writer.abort().catch(() => {});
      writer.releaseLock();
      await port.close().catch(() => {});
      this.set(false, "Connection lost, looking for the radio");
    }
  }
}
