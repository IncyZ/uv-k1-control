// The radio's FM radio for testing fm.js. builtIn follows App/app/fm.c (Service edition), otherwise the app in App/apps/fm/fm_app.c (Fusion).
"use strict";

const FAKE_FM_BANDS = [["87.5-108M", 875, 1080], ["76-108M", 760, 1080], ["76-90M", 760, 900], ["64-76M", 640, 760]];
const FAKE_FM_HELD_MS = 300, FAKE_BUILT_IN_HELD_MS = 50;  // a key sent over USB stays down this long; most act when it is let go

class FakeFm {
  // stored: { channel (from 1): units }. onAir: what a scan finds. tick: ms for each step of a scan.
  constructor({ units = 955, band = 0, isMr = false, channel = 1, stored = {}, onAir = [955, 971, 1017], tick = 5, style = 0, digits = 0, builtIn = false } = {}) {
    Object.assign(this, { units, free: units, band, isMr, channel, stored: { ...stored }, onAir, tick, style, digits, builtIn });
    Object.assign(this, { typed: "", scan: "", found: 0, asking: false, armed: false, saveTo: 1, open: true });
    this.tune();
    if (isMr) this.configure();
  }

  // What is really heard: the frequency and the band it was tuned in.
  tune() { this.heard = `${this.units} ${this.band}`; }

  get low() { return FAKE_FM_BANDS[this.band][1]; }
  get high() { return FAKE_FM_BANDS[this.band][2]; }
  valid(channel) { return this.stored[channel] >= this.low && this.stored[channel] < this.high; }

  next(channel, by) {
    for (let i = 0; i < 48; i++) {
      channel = (channel + 47) % 48 + 1;
      if (this.valid(channel)) return channel;
      channel += by;
    }
    return null;
  }

  configure() {
    this.units = this.free;
    this.tune();
    if (!this.isMr) return;
    const channel = this.next(this.channel, 1);
    if (!channel) { this.isMr = false; return; }
    this.channel = channel;
    this.units = this.stored[channel];
    this.tune();
  }

  stopScan() {
    if (this.scan === "all") { this.isMr = true; this.channel = 1; }
    this.scan = "";
    this.configure();
  }

  step(changed) {
    if (!this.scan || !this.open) return;
    if (this.onAir.includes(this.units)) {
      if (this.scan === "one") { if (!this.builtIn) this.scan = ""; this.tune(); if (!this.isMr) this.free = this.units; changed(); return; }
      this.stored[++this.found] = this.units;
    }
    if (this.scan === "all" && this.units >= 1080) { this.stopScan(); changed(); return; }
    this.units = this.units >= this.high ? this.low : this.units + 1;
    if (this.scan === "one" || this.units % 10 === 0) changed();  // the radio redraws every step, but that is slow with many at once
    setTimeout(() => this.step(changed), this.tick);
  }

  // `changed` is called after each later change by itself.
  key(key, changed) {
    const withF = this.armed && key !== KEY.F;
    if (key === KEY.F) { if (!this.builtIn || !this.typed) this.armed = !this.armed; return; }
    this.armed = false;
    if (withF) {
      if (key === KEY.N0) this.open = false;
      if (key === KEY.N1) { this.band = (this.band + 1) % 4; if (!this.builtIn) { if (this.units < this.low || this.units > this.high) this.units = this.free = this.low; this.tune(); } }
      if (key === KEY.N3) { this.isMr = !this.isMr; this.configure(); this.asking = false; this.typed = ""; }
      if (key === KEY.STAR) {
        if (this.scan) return this.stopScan();
        Object.assign(this, { scan: "all", found: 0, stored: {}, units: this.low });
        setTimeout(() => this.step(changed), this.tick);
      }
      return;
    }
    if (key <= 9) return this.digit(key);
    if (key === KEY.STAR) {
      if (this.scan) return this.stopScan();
      this.scan = "one";
      this.units = this.units >= this.high ? this.low : this.units + 1;
      setTimeout(() => this.step(changed), this.tick);
    }
    if (key === KEY.MENU) {
      this.typed = "";
      if (this.asking) { if (this.isMr) { delete this.stored[this.channel]; this.configure(); } else this.stored[this.saveTo] = this.units; }
      this.asking = !this.asking;
    }
    if (key === KEY.EXIT) {
      if (this.builtIn && this.scan) this.stopScan();
      else if (this.typed) { this.typed = this.typed.slice(0, -1); if (this.builtIn && this.typed === "0") this.typed = ""; }
      else if (this.asking) this.asking = false;
      else this.open = false;
    }
    if (key === KEY.UP || key === KEY.DOWN) {
      const by = key === KEY.UP ? 1 : -1;
      if (this.scan) return;
      if (this.isMr) { this.channel = this.next(this.channel + by, by); this.units = this.stored[this.channel]; }
      else this.units = this.free = this.free + by > this.high ? this.low : this.free + by < this.low ? this.high : this.free + by;
      this.tune();
    }
  }

  digit(digit) {
    if (this.scan) return;
    this.typed += digit;
    if (this.isMr) {
      if (this.typed.length < 2) return;
      const channel = Number(this.typed);
      this.typed = "";
      if (this.valid(channel)) { this.channel = channel; this.units = this.stored[channel]; this.tune(); }
    } else if (this.typed.length === 1 && digit > 1) this.typed = `0${digit}`;
    else if (this.typed.length === 4) {
      const units = Number(this.typed);
      this.typed = "";
      if (units >= this.low && units <= this.high) { this.units = this.free = units; this.tune(); }
    }
  }

  draw() {
    const screen = new Uint8Array(SCREEN_BYTES), { put } = fakePen(screen);
    const { small, medium } = LETTER_STYLES[this.style], two = n => String(n).padStart(2, "0");
    const glyph = (hex, x, y, count) => hex.match(/../g).forEach((h, i) => put(x + i % count, y + 8 * (i >= count), parseInt(h, 16)));
    const write = (font, count, pitch, text, x, y) => [...text].forEach((c, i) => c === " " || glyph(font[c], x + i * pitch, y, count));
    const middle = (text, y) => write(medium, 7, 10, text, (WIDTH - text.length * 10) / 2, y);
    if (this.armed) glyph(F_KEY_ICON, 70, 0, 9);
    write(medium, 7, 8, "FM", 2, 8);
    write(small, 6, 7, FAKE_FM_BANDS[this.band][0], 1, 56);
    const at = Object.keys(this.stored).find(c => this.stored[c] === this.units);
    middle(this.asking ? (this.isMr ? "DEL?" : "SAVE?") : this.scan === "all" ? `A-SCAN(${this.found})` : this.scan ? "M-SCAN"
      : this.isMr ? `MR(CH${two(this.channel)})` : at ? `VFO(CH${two(at)})` : "VFO", 32);
    if (this.typed && this.isMr) middle(`CH-${this.typed.padEnd(2, "-")}`, 16);
    else if (this.asking) middle(`CH-${two(this.isMr ? this.channel : this.saveTo)}`, 16);
    else {
      let x = 36;
      const text = this.typed ? this.typed.padEnd(4, "-").replace(/(.)$/, ".$1") : (this.units / 10).toFixed(1);
      if (!this.typed && this.units < 1000) x = 43;
      for (const c of text) {
        if (c === ".") { for (let i = 0; i < 3; i++) put(x + i, 24, 0x60); x += 3; continue; }
        const { from, count, glyphs } = DIGIT_SETS[this.digits];
        glyph(glyphs[c], x + from, 16, count);
        x += 13;
      }
    }
    return screen;
  }
}
