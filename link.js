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
// If nudging hasn't filled the screen by FILL_MS, stop pinging until the radio has been quiet
// for QUIET_MS. It then drops the old connection and starts the next one with a whole screen.
const FILL_MS = 2500, QUIET_MS = 1200;

// Asking for the firmware version stops the screen for a moment (20 of the radio's 10 ms rounds), so keys wait.
const VERSION_TRIES = 3, VERSION_RETRY_MS = 2000, VERSION_PAUSE_MS = 400;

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
    if (this.reader) await this.reader.cancel().catch(() => {});
  }

  press(key, long = false) {
    if (this.connected) this.keys.push([key, long]);  // never queue for later connections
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
    const writer = port.writable.getWriter();
    const decoder = new FrameDecoder(), versions = new VersionReader();
    let asked = 0, nextAsk = 0;
    this.firmware = null;
    let lastFrame = performance.now(), nextKey = 0, open = true;
    this.set(false, "Port open, waiting for the radio");

    const started = performance.now();
    let resting = false, rested = false;
    const ping = () => {
      const now = performance.now();
      if (!rested && !resting && decoder.missing.size && lastFrame > started && now - started > FILL_MS) resting = true;
      if (resting) {
        if (now - lastFrame < QUIET_MS) return;
        resting = false;
        rested = true;
      }
      writer.write(KEEPALIVE).catch(() => {});
      if (now - lastFrame > SILENCE_MS) {
        this.set(false, "Port open, but the radio is not sending its screen"
          + (this.kind === "cable" ? ". Check the radio is on and the plug is pushed fully in" : ""));
      }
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
      if (decoder.missing.size && !resting) writer.write(NUDGE).catch(() => {});
    };
    const askVersion = () => {
      const now = performance.now();
      if (this.firmware || asked >= VERSION_TRIES || now < nextAsk || now < nextKey || !this.connected || decoder.missing.size || this.keys.length || !this.idle()) return;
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
        if (asked && !this.firmware) {
          this.firmware = versions.feed(value);
          if (this.firmware) this.onChange();
        }
        const frames = decoder.feed(value);
        if (!frames.length) continue;
        lastFrame = performance.now();
        this.missing = decoder.missing.size;
        this.frame = frames[frames.length - 1];
        this.frameCount += frames.length;
        this.set(true, "Connected");
        this.onChange();
      }
    } catch {
      open = false;  // unplugged or switched off
    } finally {
      timers.forEach(clearInterval);
      this.reader = null;
      reader.releaseLock();
      await writer.abort().catch(() => {});
      writer.releaseLock();
      await port.close().catch(() => {});
      this.set(false, "Connection lost, looking for the radio");
    }
  }
}
