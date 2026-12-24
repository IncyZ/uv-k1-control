// A radio for testing tune.js: takes keys like RadioLink and draws the screens the firmware would.
// The spectrum follows App/apps/spectrum in the firmware.
"use strict";

const FAKE_STEPS = [1, 10, 50, 100, 250, 500, 625, 833, 1000, 1250, 1500, 2000, 2500, 5000, 10000];  // units of 10 Hz
const FAKE_MODES = ["FM", "AM", "USB"], FAKE_WIDTHS = ["25", "12.5", "6.25"];

class FakeRadio {
  // view: "main", "menu", "spectrum", "closeup" or "entry". lose: these key presses (counted from 1)
  // main: the VFO, as { mhz: 135.1, step: "8.33K", width: "WIDE", mode: 1 }; the spectrum then opens around it, as on the radio.
  // have no effect; late: this one takes 1.9 s. covered: a signal is drawn over the listening bandwidth; "gone": it can't be made out at all. app: false if it isn't installed.
  constructor({ view = "main", countIndex = 1, step = 12, mode = 0, width = 0, start = 14413125, lose = [], covered = false, app = true, locked = false, gainMenu = false, delay = 20, late = 0, entry = "", vfo = 1, rxMode = 2, squelch = 1, channels = false, flipped = false, rxItem = 53, main = null, fm = {}, jump, auto = true, noLine = false, level = -122, sense = 1, floor = -130 } = {}) {
    Object.assign(this, { view, countIndex, step, mode, width, start, lose, covered, app, locked, gainMenu, delay, late, entry, vfo, rxMode, squelch, channels, flipped, rxItem, main });
    Object.assign(this, { channel: false, scanning: false, light: "normal", item: 0, digits: "", choice: 0, saves: 0 });
    this.connected = true;
    this.jump = jump ?? this.halfWidth;  // units of 10 Hz; 80000 when the radio has just been switched on
    Object.assign(this, { auto, noLine, level, sense, floor });  // floor: the noise, which the level can't go below
     // noLine: manual, with no squelch level set
    this.fKey = false;
    this.missed = 0;
    this.skipped = new Set();  // frequencies locked out with SIDE 1
    this.log = [];
    this.fmApp = view === "fm" ? new FakeFm(fm) : null;
    this.fmOptions = fm;
    this.show();
  }

  get settings() {
    return { count: 128 >> this.countIndex, step: FAKE_STEPS[this.step] / 100, mode: FAKE_MODES[this.mode], width: FAKE_WIDTHS[this.width], start: this.start / 1e5 };
  }

  get halfWidth() { return Math.floor((128 >> this.countIndex) * FAKE_STEPS[this.step] / 2); }

  press(key, long = false) {
    this.log.push(key);
    if (this.lose.includes(this.log.length)) return;
    if (this.view === "fm") return this.pressFm(key);
    // Keys are taken in order, so one that is late holds up the next.
    this.due = Math.max(performance.now() + (this.log.length === this.late ? 1900 : this.delay), (this.due ?? 0) + 60);
    setTimeout(() => {
      // Like the spectrum app: the same key again too soon after it acted is missed.
      const now = performance.now(), missed = this.view !== "main" && key === this.last?.key && now - this.last.at < 80;
      if (missed) { this.missed++; return; }
      this.last = { key, at: now };
      this.handle(key, long);
      this.show();
    }, this.due - performance.now());
  }

  // In the FM app a new key replaces one that is still down, which then never counts, except for the arrows.
  pressFm(key) {
    const arrow = key === KEY.UP || key === KEY.DOWN, late = this.log.length === this.late ? 1900 : this.delay, now = performance.now();
    const down = this.fmApp.builtIn ? FAKE_BUILT_IN_HELD_MS : FAKE_FM_HELD_MS;
    const again = arrow && this.fmHeld?.key === key && now < this.fmHeld.until;
    if (this.fmHeld && now < this.fmHeld.until) { this.missed++; clearTimeout(this.fmHeld.timer); }
    const timer = again ? 0 : setTimeout(() => {
      this.fmApp.key(key, () => this.view === "fm" && this.show());
      if (!this.fmApp.open) this.view = "main";
      this.show();
    }, late + (arrow ? 0 : down));
    this.fmHeld = { key, timer: arrow ? 0 : timer, until: now + late + down };
  }

  handle(key, long) {
    if (this.view === "main") {
      if (key === KEY.F && long) this.locked = !this.locked;
      if (this.locked) return;
      if (long) {
        if (key === KEY.N2) this.vfo ^= 1;
        if (key === KEY.N3 && this.channels) this.channel = !this.channel;
        if (key === KEY.STAR) this.scanning = !this.scanning;
        return;
      }
      if (key === KEY.F) { this.fKey = !this.fKey; return; }
      if (key === KEY.EXIT) this.scanning = false;
      if (key === KEY.MENU) { this.view = "categories"; this.digits = ""; }
      if (!this.fKey) return;
      this.fKey = false;
      if (key === KEY.N5 && this.app) {
        this.view = "spectrum";
        if (this.main) {
          this.start = Math.round(this.main.mhz * 1e5) - (64 >> this.countIndex) * FAKE_STEPS[this.step];
          this.mode = this.main.mode;
        }
      }
      if (key === KEY.N0 && this.app) { this.view = "fm"; this.fmApp ??= new FakeFm(this.fmOptions); this.fmApp.open = true; }
      if (key === KEY.N4) this.view = "finder";
      if (key === KEY.N8) this.light = this.light === "on" ? "off" : "on";
      if (key === KEY.UP || key === KEY.DOWN) this.squelch = Math.min(9, Math.max(0, this.squelch + ((key === KEY.UP) !== this.flipped ? 1 : -1)));
    } else if (this.view === "finder") {
      if (key === KEY.EXIT) this.view = "main";
    } else if (this.view === "categories" || this.view === "list") {
      if (key === KEY.EXIT) this.view = this.view === "list" ? "categories" : "main";
      else if (key === KEY.MENU) { this.view = this.view === "list" ? "setting" : "list"; this.choice = this.rxMode; }
      else if (key <= 9) {
        this.digits += key;
        this.item = Number(this.digits);
        if (this.digits.length === 2) this.digits = "";
        this.view = "list";
        this.choice = this.rxMode;
      }
    } else if (this.view === "setting") {
      if (key === KEY.EXIT) this.view = "list";
      if (key <= 5) this.choice = key;
      if (key === KEY.MENU) { this.view = "list"; this.saves++; if (this.item === this.rxItem) this.rxMode = this.choice; }
    } else if (this.view === "closeup") {
      if (key !== KEY.EXIT) return;
      if (this.gainMenu) this.gainMenu = false; else this.view = "spectrum";
    } else if (this.view === "menu") {
      if (key === KEY.EXIT) this.view = "main";
    } else if (this.view === "entry") {
      if (key === KEY.MENU) { this.start = Math.round(Number(this.entry) * 1e5); this.view = "spectrum"; this.skipped.clear(); }
      else if (key === KEY.EXIT) { if (this.entry) this.entry = this.entry.slice(0, -1); else this.view = "spectrum"; }
      else this.entry += key === KEY.STAR ? "." : key;
    } else if (this.view === "spectrum") {
      if (key === KEY.SIDE1 && this.listening) this.skipped.add(this.signal.mhz);
      if ([KEY.N4, KEY.N1, KEY.N7, KEY.N0].includes(key)) this.skipped.clear();
      if (key === KEY.MENU) { this.auto = !this.auto; if (this.auto && this.listening) this.cuts = (this.cuts ?? 0) + 1;  /* the radio then stops listening */ if (this.auto) setTimeout(() => { this.noLine = false; }, 800); }
      if (!this.auto && [KEY.STAR, KEY.F].includes(key)) this.level = Math.max(this.floor, this.level + (key === KEY.STAR ? 1 : -1));
      if (this.auto && key === KEY.N3) this.sense = Math.min(2, this.sense + 1);
      if (this.auto && key === KEY.N9) this.sense = Math.max(0, this.sense - 1);
      if (key === KEY.N4) this.countIndex = (this.countIndex + 3) % 4;
      if (key === KEY.N1) this.step = (this.step + 1) % 15;
      if (key === KEY.N7) this.step = (this.step + 14) % 15;
      if ([KEY.N4, KEY.N1, KEY.N7].includes(key)) this.jump = this.halfWidth;
      if (key === KEY.N2 && this.jump < 200000) this.jump += 4 * FAKE_STEPS[this.step];
      if (key === KEY.N8 && this.jump > 10000) this.jump -= 4 * FAKE_STEPS[this.step];
      if (key === KEY.N0) this.mode = (this.mode + 1) % 3;
      if (key === KEY.N6) this.width = (this.width + 1) % 3;
      if (key === KEY.N5) { this.entry = ""; this.view = "entry"; }
      if (key === KEY.EXIT) this.view = "main";
    }
  }

  get listening() {
    return !!this.signal && this.view === "spectrum" && !this.skipped.has(this.signal.mhz);
  }

  show() {
    // A signal, as { mhz: "134.85000" }, turns the green light on, as in the firmware.
    this.frame = { screen: this.draw(), flags: this.listening ? FLAG.GREEN : 0 };
    this.onFrame?.();
  }

  draw() {
    if (this.view === "closeup") {
      const shown = closeUpScreen({ value: 60, squelch: 40, strength: 5, dbm: -100 });
      return this.status(shown);
    }
    const screen = this.view === "spectrum" ? spectrumScreen(SPECTRUM_CASES[0]).screen : new Uint8Array(SCREEN_BYTES);
    const { put, tiny, small, medium } = fakePen(screen);
    if (this.view === "main") {
      if (this.fKey) F_KEY_ICON.match(/../g).forEach((h, i) => put(80 + i, 0, parseInt(h, 16)));
      const top = this.rxMode === 0 ? 8 : this.vfo ? 40 : 8, icon = (hex, x) => hex.match(/../g).forEach((h, i) => put(x + i, 0, parseInt(h, 16)));
      ARROW.forEach((bits, x) => put(x, top, bits));
      small(this.channel ? "0001" : "F3", 2, top + 8);
      medium("CH-0001", 36, top);
      tiny(`SQL${this.squelch}`, 110, top + 17);
      if (this.main) {
        tiny(this.main.step, 58, top + 17);
        tiny(this.main.width, 91, top + 17);
        tiny("99.99K", 58, 66 - top);  // the other VFO's
      }
      if (this.rxMode === 0) { icon(ONE_VFO_ICON, 17); tiny(`VFO ${this.vfo ? "B" : "A"}`, 107, 57); }
      if (this.scanning) icon(SCAN_ICON, 9);
      if (this.locked) icon(LOCK_ICON, 69);
      else if (!this.fKey && this.light !== "normal") icon(LIGHT_ICONS[this.light], 69);
      return screen;
    }
    if (this.view === "fm") return this.fmApp.draw();
    if (this.view === "finder") { medium("Search Freq", 2, 16); medium("Freq:---.-----", 2, 32); return screen; }
    if (["categories", "list", "setting"].includes(this.view)) {
      const edge = this.view === "categories" ? 64 : 48;
      for (let page = 1; page < 8; page++) put(edge, page * 8, 0xFF);
      for (let x = 0; x < edge; x += 2) put(x, 48, 0x40);
      if (edge === 64) { medium("Radio", 0, 24); return screen; }
      const title = this.item === this.rxItem ? "RxMode" : "Sql";
      medium(title, 0, this.view === "setting" ? 8 : 24);
      const value = title === "Sql" ? ["1"] : [["MAIN", "ONLY"], ["DUAL RX", "RESPOND"], ["CROSS", "BAND"], ["MAIN TX", "DUAL RX"], ["FULL RX", "RESPOND"], ["MAIN TX", "FULL RX"]][this.choice];
      value.forEach((line, i) => medium(line, 50 + (78 - line.length * 8 >> 1), value.length === 1 ? 24 : 16 + i * 16));
      return screen;
    }
    if (this.view === "menu") return menuScreen("Mode", ({ medium: write }) => write("FM", 80, 3));
    this.status(screen);
    if (this.view === "entry") { medium(this.entry.padEnd(10, "-"), 25, 8); return screen; }
    const { count, mode, width } = this.settings, step = FAKE_STEPS[this.step];
    const mhz = units => (units / 1e5).toFixed(5), khz = units => `${(units / 100).toFixed(2)}k`;
    small((this.listening && this.signal.mhz) || mhz(this.start), 43, 8);
    tiny(`${count}x`, 0, 9);
    tiny(khz(step), 0, 15);
    tiny(mode.padStart(3), 116, 9);
    if (this.covered !== "gone") tiny(`${width.padStart(4)}k`, 108, 15);
    if (this.covered) for (let x = 104; x < 128; x++) put(x, 16, x % 2 ? 0x55 : 0xAA);
    if (step < 250) tiny(`${mhz(this.start)} ±${khz(this.jump)}`, 36, 57);
    else {
      tiny(mhz(this.start), 0, 57);
      tiny(`±${khz(this.jump)}`, 48, 57);
      tiny(mhz(this.start + count * step), 93, 57);
    }
    return screen;
  }

  status(screen) {
    const { put, tiny } = fakePen(screen);
    if (!this.auto) tiny(`M ${(this.listening && this.signal.dbm) || -124}/${this.noLine ? "--" : this.level}`, 0, 1);
    else tiny(`A:${["WEAK", "NORM", "STRG"][this.sense]} >`, 0, 1);
    return screen;
  }
}

function fakePen(screen) {
  const put = (x, y, bits) => {
    for (let r = 0; r < 8; r++) if (bits >> r & 1 && x < WIDTH) screen[(y + r) * 16 + (x >> 3)] |= 1 << (x & 7);
  };
  const write = (font, count, pitch) => (text, x, y) => [...text].forEach((c, k) => {
    if (c !== " ") font[c].match(/../g).forEach((h, i) => put(x + k * pitch + i % count, y + 8 * (i >= count), parseInt(h, 16)));
  });
  return { put, tiny: write(TINY, 3, 4), small: write(LETTER_STYLES[0].small, 6, 7), medium: write(LETTER_STYLES[0].medium, 7, 8) };
}
