// Talks to KScope-PC, a small app on the radio that sends its sound over USB-C. Pure logic, no I/O.
// The protocol is from https://github.com/dobrishinov/uvk1-kscope (Apache License 2.0), docs/PROTOCOL.md.
// Only listening commands belong here. KScope can't transmit; its command that saves FM stations in the radio (22) is left out on purpose.
"use strict";

const KSCOPE_LOWEST = 1800000, KSCOPE_HIGHEST = 130000000, KSCOPE_GAP = [63000000, 84000000];  // what it can tune, in units of 10 Hz
const FULL_SCALE = 2048;  // the sound has 12 bits

function kscopeFrame(type, ...payload) {
  const sum = payload.reduce((a, b) => a + b, type + payload.length);
  return [0xAB, 0xCD, type, payload.length, ...payload, sum & 255];
}

const fourBytes = units => [units & 255, units >> 8 & 255, units >> 16 & 255, units >> 24 & 255];

const KSCOPE = {
  hello: () => kscopeFrame(1),  // it answers with its state. Normal firmware ignores this: it isn't one of its commands
  stop: () => kscopeFrame(18),
  speaker: on => kscopeFrame(13, on ? 1 : 2),
  // mode: 1 FM, 2 AM, 3 USB. filter: 1 25k, 2 12.5k, 3 6.25k, 4 AM. The last 0 is automatic gain.
  receiver: (mode, filter) => kscopeFrame(20, mode, filter, 0),
  // 9600 samples a second, doubled `speed` times. raw: before the radio's own sound filter, FM only.
  sound: (speed, raw) => kscopeFrame(23, 0x40 | (raw ? 0x10 : 0) | speed),
  listen: (units, am) => kscopeFrame(8, ...fourBytes(units), am ? 1 : 0),
  // Sweeps count steps from units. wait: ms more on each.
  range: (units, step, count, wait) => kscopeFrame(2, ...fourBytes(units), step & 255, step >> 8, count & 255, count >> 8, wait),
  // What a sweep stops on: levels from line (dBm) up, if stop. carryOn: tenths of a second it waits after the signal. offset: dB more that it reads while listening, or less.
  rule: (line, stop, carryOn, offset) => kscopeFrame(7, line & 255, stop ? 0 : 2, carryOn, offset & 255),
  channels: () => kscopeFrame(6),  // it answers with the radio's saved channels
  // A sweep of saved channels: first which ones (128 bytes, a bit for each, at most 64 at once), and then how many that are.
  pickChannels: (at, bytes) => kscopeFrame(4, at, ...bytes),
  startChannels: (wait, count, name) => kscopeFrame(5, wait, count & 255, count >> 8, 0, ...[...name.slice(0, 12)].map(c => c.charCodeAt(0))),
  // For each its own line, by its place in the sweep: dBm + 160, or 255 not to stop there.
  lines: (first, levels) => kscopeFrame(15, first & 255, first >> 8, ...levels),
  resume: () => kscopeFrame(9),   // sweep on
  skip: () => kscopeFrame(10),    // sweep on, and don't stop here again
  unskip: units => kscopeFrame(17, ...fourBytes(units)),
  exit: () => kscopeFrame(24),    // closes KScope. Only in the build with this command added: the original takes no notice
  fm: tenths => kscopeFrame(21, tenths & 255, tenths >> 8),  // an FM broadcast station, in 0.1 MHz; 0 is off
};

const kscopeTunes = units => units >= KSCOPE_LOWEST && units <= KSCOPE_HIGHEST && !(units >= KSCOPE_GAP[0] && units < KSCOPE_GAP[1]);

// Turns bytes from the radio into { state: { version, listening, units, level, fm } },
// { points: { list, first, stride, levels, last } } (part of a sweep, in dBm; list: of saved channels),
// { channel: { number, list, units, name } } (number from 0; list: 0 none, 1 to 24, 25 all), { channel: { listName: { list, name } } } and { channel: { end } } after the last, { skipped: units } and { sound: { rate, raw, samples, lost, start } }.
class KscopeReader {
  constructor() {
    this.buffer = new Uint8Array(0);
    this.expected = null;  // the number of the next sample
  }

  feed(data) {
    const buf = new Uint8Array(this.buffer.length + data.length);
    buf.set(this.buffer);
    buf.set(data, this.buffer.length);
    const found = [];
    let pos = 0;
    for (; pos < buf.length; pos++) {
      const sound = buf[pos] === 0xA5;
      if (!sound && buf[pos] !== 0xAB) continue;
      if (pos + 4 > buf.length) break;
      if (buf[pos + 1] !== (sound ? 0x5A : 0xCD)) continue;
      const count = buf[pos + 3];
      if (sound && ((buf[pos + 2] & 0x84) !== 4 || (buf[pos + 2] & 3) === 3 || count < 2 || count > 36 || count & 1)) continue;
      if (!sound && count > 72) continue;
      const end = pos + (sound ? 7 + count * 1.5 : 4 + count);  // where the sum is
      if (end >= buf.length) break;
      let sum = 0;
      for (let i = pos + 2; i < end; i++) sum += buf[i];
      if ((sum & 255) !== buf[end]) continue;
      if (sound) this.sound(buf.subarray(pos + 2, end), count, found); else this.message(buf[pos + 2], buf.subarray(pos + 4, end), found);
      pos = end;
    }
    this.buffer = buf.slice(pos);
    return found;
  }

  message(type, p, found) {
    if (type === 0x82 && p.length >= 4 && p.length >= 4 + p[3]) {
      found.push({ points: { list: !!(p[0] & 1), first: p[1] | p[2] << 8, stride: p[0] & 0x20 ? 4 : 1, levels: Array.from(p.subarray(4, 4 + p[3]), v => v ? v - 160 : null), last: !!(p[0] & 0x40) } });
    }
    if (type === 0x83 && p.length >= 19) {
      const name = Array.from(p.subarray(8, 19));
      found.push({ channel: { number: p[0] | p[1] << 8, list: p[2], units: (p[4] | p[5] << 8 | p[6] << 16 | p[7] << 24) >>> 0, name: String.fromCharCode(...name.slice(0, name.indexOf(0) < 0 ? 11 : name.indexOf(0))).trim() } });
    }
    if (type === 0x87 && p.length >= 5) found.push({ channel: { listName: { list: p[0], name: String.fromCharCode(...p.subarray(1, 5)).replace(/\0.*$/s, "").trim() } } });
    if (type === 0x86) found.push({ channel: { end: true } });
    if (type === 0x88 && p.length >= 4) found.push({ skipped: (p[0] | p[1] << 8 | p[2] << 16 | p[3] << 24) >>> 0 });
    if (type !== 0x84 || p.length < 9) return;
    const units = (p[2] | p[3] << 8 | p[4] << 16 | p[5] << 24) >>> 0;
    found.push({ state: { version: [...String(p[8]).padStart(3, "0")].join("."), listening: p[0] === 3, units, level: p[6] ? p[6] - 160 : null, fm: p.length > 16 ? p[15] | p[16] << 8 : 0 } });
  }

  sound(p, count, found) {
    const samples = new Int16Array(count), number = p[2] | p[3] << 8;
    for (let i = 0, at = 5; i < count; i += 2, at += 3) {
      samples[i] = (p[at] | (p[at + 1] & 15) << 8) - FULL_SCALE;
      samples[i + 1] = (p[at + 1] >> 4 | p[at + 2] << 4) - FULL_SCALE;
    }
    const start = !!(p[0] & 8), lost = start || this.expected === null ? 0 : number - this.expected & 0xFFFF;
    this.expected = number + count & 0xFFFF;
    found.push({ sound: { rate: 9600 << (p[0] & 3), raw: !!(p[0] & 0x10), samples, lost, start } });
  }
}

// Changes the number of samples a second, and leaves out what is too high for the new one.
class Resampler {
  constructor(from, to) {
    const cut = Math.min(from, to) * 0.45 / from;
    this.step = from / to;
    this.reach = Math.ceil(8 / cut / 2);
    // The filter at 64 places between two samples.
    this.shapes = Array.from({ length: 65 }, (_, place) => {
      const shape = Float32Array.from({ length: 2 * this.reach }, (_, i) => {
        const x = i - this.reach + 1 - place / 64, wide = x / this.reach;
        return (x ? Math.sin(2 * Math.PI * cut * x) / (Math.PI * x) : 2 * cut) * (Math.abs(wide) < 1 ? 0.5 + 0.5 * Math.cos(Math.PI * wide) : 0);
      });
      const sum = shape.reduce((a, b) => a + b, 0);
      return shape.map(v => v / sum);
    });
    this.kept = new Float32Array(2 * this.reach);
    this.at = this.reach - 1;  // the place of the next output in `kept`
  }

  feed(samples) {
    const all = new Float32Array(this.kept.length + samples.length), out = [];
    all.set(this.kept);
    all.set(samples, this.kept.length);
    for (; this.at + this.reach < all.length; this.at += this.step) {
      const whole = Math.floor(this.at), shape = this.shapes[Math.round((this.at - whole) * 64)], first = whole - this.reach + 1;
      let sum = 0;
      for (let i = 0; i < shape.length; i++) sum += all[first + i] * shape[i];
      out.push(sum);
    }
    const drop = Math.max(0, Math.min(all.length, Math.floor(this.at) - this.reach + 1));
    this.kept = all.slice(drop);
    this.at -= drop;
    return Float32Array.from(out);
  }
}

// The squelch. The radio tells its level only 5 times a second, so the sound waits a little: the start of a word isn't lost.
class SoundGate {
  constructor(rate) {
    this.wait = Math.round(rate * 0.25);
    this.keep = 0.5 * rate;           // it stays open this long after the signal has gone
    this.speed = 1 - Math.exp(-1 / (0.004 * rate));
    this.pending = [];
    this.waiting = this.left = this.gain = this.zero = 0;
  }

  // Returns { samples (-1 to 1), open } for the sound that has waited long enough.
  feed(samples, open) {
    this.pending.push(samples);
    this.waiting += samples.length;
    this.left = open ? this.keep + this.wait : this.left - samples.length;
    const out = [];
    while (this.waiting - this.pending[0].length >= this.wait) {
      const piece = Float32Array.from(this.pending.shift(), v => v / FULL_SCALE), wanted = this.left > 0 ? 1 : 0, was = this.gain;
      this.waiting -= piece.length;
      for (let i = 0; i < piece.length; i++) {
        this.zero += (piece[i] - this.zero) * 0.002;  // the middle line, which moves when the station is a little off
        this.gain += (wanted - this.gain) * this.speed;
        piece[i] = (piece[i] - this.zero) * this.gain;
      }
      out.push({ samples: piece, open: was > 0.01 || this.gain > 0.01 });
    }
    return out;
  }
}

// Makes quiet sound louder. AM comes much quieter than FM, and different for each aircraft. Works in place, on samples from -1 to 1.
const LOUD_PEAK = 0.45, MOST_GAIN = 12;
class Loudness {
  constructor(rate) {
    this.rise = 1 - Math.exp(-1 / (0.003 * rate));
    this.fall = 1 - Math.exp(-1 / (0.8 * rate));  // slow, or it would bring up the noise between words
    this.peak = LOUD_PEAK / 4;
  }

  // open: false during silence, which says nothing about the next station.
  feed(samples, open) {
    if (!open) return;
    for (let i = 0; i < samples.length; i++) {
      const size = Math.abs(samples[i]);
      this.peak += (size - this.peak) * (size > this.peak ? this.rise : this.fall);
      samples[i] = Math.max(-0.6, Math.min(0.6, samples[i] * Math.max(1, Math.min(MOST_GAIN, LOUD_PEAK / this.peak))));
    }
  }
}

// A sound file from pieces of samples, -1 to 1.
class WavFile {
  constructor(rate) {
    this.rate = rate;
    this.parts = [];
    this.piece = new Int16Array(1 << 18);
    this.used = this.count = 0;
  }

  add(samples) {
    for (const v of samples) {
      if (this.used === this.piece.length) {
        this.parts.push(new Blob([this.piece]));  // the browser may keep these on the disk
        this.used = 0;
      }
      this.piece[this.used++] = Math.max(-1, Math.min(1, v)) * 32767;
    }
    this.count += samples.length;
  }

  get seconds() { return this.count / this.rate; }

  blob() {
    const head = new DataView(new ArrayBuffer(44)), bytes = this.count * 2;
    const word = (at, text) => [...text].forEach((c, i) => head.setUint8(at + i, c.charCodeAt(0)));
    word(0, "RIFF"); head.setUint32(4, 36 + bytes, true); word(8, "WAVEfmt "); head.setUint32(16, 16, true);
    head.setUint16(20, 1, true); head.setUint16(22, 1, true); head.setUint32(24, this.rate, true); head.setUint32(28, this.rate * 2, true);
    head.setUint16(32, 2, true); head.setUint16(34, 16, true); word(36, "data"); head.setUint32(40, bytes, true);
    return new Blob([head, ...this.parts, this.piece.slice(0, this.used)], { type: "audio/wav" });
  }
}
