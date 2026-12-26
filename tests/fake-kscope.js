// A pretend USB port with a radio that shows its screen, or runs KScope-PC and sends sound. It follows KScope's app/kscope_app.c, cmd_blob.c and audio_blob.c.
// Needs protocol.js, kscope.js and morse.js. Set `program` to "screen", "kscope", "off", or
// "radio" with `radio` a FakeRadio: that takes keys, and sends the FM app's screen only when it changes, as Fusion does.
"use strict";

class FakeKscopePort {
  constructor({ program = "screen", sound = "VVV DE TEST TEST", level = -70 } = {}) {
    // Sweeps: { frequency in units of 10 Hz: level while listening }, over a noise of -120 dBm. In a sweep it reads 15 dB less.
    this.signals = {};
    this.channels = [];  // the saved ones: { number (from 0), units, name }
    this.floors = {};    // frequency -> how much more noise there is than elsewhere
    this.floor = -120;  // the noise
    Object.assign(this, { program, level, text: sound, log: [], isOpen: false, opened: 0 });
    this.reset();
  }

  reset() {
    Object.assign(this, { mode: 0, units: 0, config: 0, speaker: 0, receiver: [0, 0, 0], number: 0, sent: 0, first: true, rx: [], heardAt: 0, back: 0, stay: 0, fm: 0, sweep: null, rule: null, skip: new Set(), ticked: new Uint8Array(128), lines: new Uint8Array(1024), due: 0, last: 0, budget: 0, whole: true });
  }

  getInfo() { return { usbVendorId: 0x36B7, usbProductId: 1 }; }

  async open() {
    if (this.isOpen) throw new DOMException("open already", "InvalidStateError");
    this.isOpen = true;
    this.opened++;
    this.readable = new ReadableStream({ start: c => { this.out = c; }, cancel: () => { this.out = null; } });
    this.writable = new WritableStream({ write: bytes => this.take(bytes) });
    this.timer = setInterval(() => this.run(), 20);
  }

  async close() {
    clearInterval(this.timer);
    this.isOpen = false;
    this.out = null;
  }

  send(bytes) { this.out?.enqueue(new Uint8Array(bytes)); }

  take(bytes) {
    if (this.program === "off") return;
    if (this.program === "radio") {
      if (bytes[0] === 0x55 && bytes[1] === 0xAA) { this.alive = 15; this.nudged ||= bytes[2] === 5; }
      if (bytes[0] === 0xAA && bytes[1] === 0x55) this.radio.press(bytes[3], bytes[2] === 4);
      if (bytes[0] === 0xAB) this.log.push(["to the screen", ...bytes]);
      return;
    }
    if (this.program === "screen") {
      if (bytes[0] === 0x55 && bytes[1] === 0xAA) this.budget = 15;
      if (bytes[0] === 0xAB) this.log.push(["to the screen", ...bytes]);
      const message = [...bytes.slice(4)].map((b, i) => b ^ REPLY_MASK[i % 16]);
      if (this.memory) this.tell(message);
      if (this.apps && message[0] === 0x30 && message[1] === 7) {  // Fusion
        const name = this.apps[message[4]], label = [...(name ?? "").padEnd(16, "\0")].map(c => c.charCodeAt(0));
        this.send([0xAB, 0xCD, 70, 0, ...[0x31, 7, 66, 0, message[4], name ? 0 : 2, ...Array(18).fill(1), 1, 0, ...label, ...Array(28).fill(3), 255, 255].map((b, i) => b ^ REPLY_MASK[i % 16]), 0xDC, 0xBA]);
      }
      return;
    }
    for (const byte of bytes) {
      const rx = this.rx;
      if (rx.length === 0 ? byte !== 0xAB : rx.length === 1 && byte !== 0xCD) { rx.length = 0; if (byte === 0xAB) rx.push(byte); continue; }
      rx.push(byte);
      if (rx.length < 5 || rx.length < 5 + rx[3]) continue;
      const [, , type, , ...rest] = rx, sum = rest.pop();
      if ((rx.slice(2, -1).reduce((a, b) => a + b, 0) & 255) === sum) { this.heardAt = performance.now(); this.command(type, rest); }
      rx.length = 0;
    }
  }

  // The version, and the memory: only with the session bytes of the last question about the version, as in the firmware's uart.c.
  tell(message) {
    const session = at => message.slice(at, at + 4).join(), text = [..."F4HWN v8.0.0".padEnd(16, "\0")].map(c => c.charCodeAt(0));
    const reply = body => this.send([0xAB, 0xCD, body.length, 0, ...[...body, 255, 255].map((b, i) => b ^ REPLY_MASK[i % 16]), 0xDC, 0xBA]);
    if (message[0] === 0x14) { this.session = session(4); reply([0x15, 5, 36, 0, ...text, ...Array(20).fill(0)]); }
    if (message[0] === 0xDD) this.restarts = (this.restarts ?? 0) + 1;
    if (message[0] === 0x1D && session(8) === this.session) {  // writes 8 bytes at a time, as the radio does
      const address = message[4] | message[5] << 8, size = message[6] & ~7;
      this.memory.set(message.slice(12, 12 + size), address);
      (this.writes ??= []).push([address, size]);
      if (this.writes.length !== 3) reply([0x1E, 5, 2, 0, message[4], message[5]]);  // one gets lost
    }
    if (message[0] !== 0x1B || session(8) !== this.session) return;
    const address = message[4] | message[5] << 8, size = message[6];
    this.reads.push([address, size]);
    if (this.reads.length === 3) return;  // one gets lost
    reply([0x1C, 5, size + 4, 0, message[4], message[5], size, 0, ...this.memory.slice(address, address + size)]);
  }

  command(type, p) {
    if (type !== 1) this.log.push([type, ...p]);
    if (type === 1) this.state();
    else if (type === 8) { this.fm = 0; if (this.mode !== 3) this.back = this.mode; this.stay = 1; this.units = (p[0] | p[1] << 8 | p[2] << 16 | p[3] << 24) >>> 0; this.mode = 3; this.restart(); this.state(); }
    else if (type === 2) { this.sweep = { first: (p[0] | p[1] << 8 | p[2] << 16 | p[3] << 24) >>> 0, step: p[4] | p[5] << 8, count: p[6] | p[7] << 8, at: 0 }; this.mode = 1; this.state(); }
    else if (type === 6) {
      for (const { number, units, name, list = 0 } of this.channels) this.send(kscopeFrame(0x83, number & 255, number >> 8, list, 0, ...fourBytes(units), ...[...name.padEnd(11, "\0")].map(c => c.charCodeAt(0)), 0));
      this.send(kscopeFrame(0x87, 1, 65, 0, 0, 0));
      this.send(kscopeFrame(0x86));
    }
    else if (type === 4) this.ticked.set(p.slice(1), p[0]);
    else if (type === 15) this.lines.set(p.slice(2), p[0] | p[1] << 8);
    else if (type === 5) {
      const list = this.channels.filter(({ number }) => this.ticked[number >> 3] >> (number & 7) & 1);
      this.sweep = { list: [...list.filter(c => c.units < 28000000), ...list.filter(c => c.units >= 28000000)], count: Math.min(p[1] | p[2] << 8, list.length), at: 0 };
      this.mode = 2;
      this.state();
    }
    else if (type === 7) this.rule = { line: p[0] << 24 >> 24, stop: p[1] === 0, wait: p[2] * 100, offset: p[3] };
    else if (type === 9) { if (this.mode === 3) this.off(); }
    else if (type === 10) { if (this.mode === 3) { if (this.back === 2) this.sweep.list.forEach((c, i) => { if (c.units === this.units) this.lines[i] = 255; }); else this.skip.add(this.units); this.send(kscopeFrame(0x88, ...fourBytes(this.units))); this.off(); } }
    else if (type === 17) this.skip.delete((p[0] | p[1] << 8 | p[2] << 16 | p[3] << 24) >>> 0);
    else if (type === 21) { this.fm = p[0] | p[1] << 8; this.restart(); this.state(); }
    else if (type === 24 && this.closes) { this.reset(); this.program = this.closes; }  // what it shows then
    else if (type === 18) { this.mode = this.back = this.fm = 0; this.state(); }
    else if (type === 13) this.speaker = p[0];
    else if (type === 20) this.receiver = p;
    else if (type === 23) { this.config = p[0]; this.restart(); }
  }

  off() { this.mode = this.back === 3 ? 0 : this.back; this.stay = 0; this.units = 0; this.state(); }

  // steady: a frequency the page chose has `level`, also after a sweep.
  // more: dB that it reads more while listening than it did.
  heard(units) { return (this.mode === 3 && this.more || 0) + this.level_(units); }

  level_(units) { return this.steady && this.stay ? this.level : this.signals[units] ?? (Object.keys(this.signals).length || this.back ? this.floor + (this.floors[units] ?? 0) + Math.round(Math.random() * 2) : this.level); }

  // 800 steps a second, in four passes if there are more than 128, as KScope does.
  sweepOn(now) {
    const { sweep, rule } = this, { list } = sweep, stride = !list && sweep.count > 128 ? 4 : 1;
    for (let left = Math.min(200, Math.round((now - this.last) * 0.8)), levels = [], from = null; left > 0; left--) {
      const passes = [];
      for (let phase = 0; phase < stride; phase++) for (let k = phase; k < sweep.count; k += stride) passes.push(k);
      const k = passes[sweep.at], units = list ? list[k].units : sweep.first + (sweep.step === 833 ? Math.floor((2500 * k + 1) / 3) : k * sweep.step);
      const level = this.heard(units) - 15 - (this.signals[units] ? 0 : Math.round(Math.random() * 4));
      from ??= k;
      levels.push(level + 160);
      sweep.at = (sweep.at + 1) % sweep.count;
      const flush = end => { this.send(kscopeFrame(0x82, (list ? 1 : 0) | (stride === 4 ? 0x20 : 0) | (end ? 0x40 : 0), from & 255, from >> 8, levels.length, ...levels)); levels = []; from = null; };
      const line = list && this.lines[k] ? this.lines[k] - 160 : rule?.line, stops = rule?.stop && level >= line && !(list && this.lines[k] === 255) && !this.skip.has(units);
      if (levels.length === 48 || left === 1 || stops || sweep.at === 0 || passes[sweep.at] < k) flush(sweep.at === 0);
      if (stops) { Object.assign(this, { back: this.mode, mode: 3, units, stay: 0, quiet: now, stopLine: line }); this.restart(); return this.state(); }
    }
  }

  state() {
    const p = [this.mode, 0, ...[0, 8, 16, 24].map(n => this.units >> n & 255), this.mode === 3 ? this.heard(this.units) + 160 : 0, this.stay, 101, 0, 128, 0, 128, 0, 128, this.fm & 255, this.fm >> 8];
    this.send(kscopeFrame(0x84, ...p));
  }

  restart() {
    this.first = true;
    this.rate = 9600 << (this.config & 3);
    this.begun = performance.now();
    this.sent = 0;
    // makeMorse works in 8000 samples a second: here they are only played faster, so pitch and speed are put right for that.
    const faster = this.rate / 8000;
    this.wave = makeMorse(this.text, { wpm: 15 / faster, pitch: 700 / faster, volume: 0.25, noise: 0.01, tail: 1 });
  }

  // With `changes` the "radio" sends its screen as the real one does (K5VIEWER_Update): what differs from what it sent last, also from
  // before KScope ran, and one more of the 128 parts in turn. About 3 times a second, or at once when nudged.
  runChanges() {
    const now = performance.now(), { screen } = this.radio.frame, moved = this.was && screen.some((b, i) => b !== this.was[i]);
    if (!(this.alive > 0) || (!this.nudged && !moved && now < (this.nextAt ?? 0))) return;
    Object.assign(this, { nudged: false, nextAt: now + 330, turn: ((this.turn ?? 0) + 1) % 128 });
    if (--this.alive === 0) { this.was = null; return; }
    const parts = [];
    for (let k = 0; k < 128; k++) {
      const part = screen.slice(k * 8, k * 8 + 8);
      if (!this.was || k === this.turn || part.some((b, i) => b !== this.was[k * 8 + i])) parts.push(k, ...part);
    }
    this.was = screen.slice();
    this.send([0xF0, 0xAA, 0x55, 2, parts.length >> 8, parts.length & 255, ...parts, 10]);
  }

  run() {
    if (this.program === "radio") {
      if (this.changes) return this.runChanges();
      const { frame, view } = this.radio, text = frame.screen.join(), now = performance.now();
      if (view === "fm" ? text === this.shownText : now - (this.shownAt ?? 0) < 60) return;
      this.shownText = text;
      this.shownAt = now;
      this.send([0xF0, 0xAA, 0x55, 1, 4, 0, ...frame.screen, 10]);
    }
    if (this.program === "screen") {
      if (this.budget <= 0) { this.whole = true; return; }
      this.budget--;
      if (this.whole) this.send([0xF0, 0xAA, 0x55, 1, 4, 0, ...new Uint8Array(1024).fill(0x55), 10]);
      this.whole = false;
      this.send([0xF0, 0xAA, 0x55, 2, 0, 9, this.budget, ...new Uint8Array(8).fill(0x55), 10]);
    }
    if (this.program !== "kscope") return;
    const now = performance.now();
    if (now - this.heardAt > 5000) this.mode = 0;  // nobody there
    if (this.mode === 1 || this.mode === 2) this.sweepOn(now);
    this.last = now;
    if (this.mode === 3 && this.back && !this.stay) {
      if (this.heard(this.units) >= (this.stopLine ?? this.rule.line) + this.rule.offset) this.quiet = now;
      else if (this.rule.wait < 25500 && now - this.quiet > this.rule.wait) this.off();
    }
    if (this.mode !== 3 && !this.fm) return;
    if (now - (this.told ?? 0) > 200) { this.told = now; this.state(); }
    if (!(this.config & 0x40)) return;
    const bytes = [];
    for (const due = (now - this.begun) / 1000 * this.rate - 36; this.sent < due; this.sent += 36) {
      const frame = [this.config & 0x73 | 4 | (this.first ? 8 : 0), 36, this.number & 255, this.number >> 8, 1];
      for (let i = 0; i < 36; i += 2) {
        const [a, b] = [0, 1].map(k => Math.round(this.wave[(this.sent + i + k) % this.wave.length] * 2047) + 2100);  // the middle isn't quite 2048
        frame.push(a & 255, a >> 8 | (b & 15) << 4, b >> 4);
      }
      bytes.push(0xA5, 0x5A, ...frame, frame.reduce((x, y) => x + y, 0) & 255);
      this.number = this.number + 36 & 0xFFFF;
      this.first = false;
    }
    if (bytes.length) this.send(bytes);
  }
}
