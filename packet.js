// Packet radio (AX.25) from sound: 1200 baud tones, as on 144.950 and APRS, and 9600 baud. Pure logic, no I/O.
"use strict";

const TONES = [1200, 2200];                  // Hz: mark and space
const TONE_BALANCE = [0.4, 0.65, 1, 1.6, 2.6];  // the high tone can arrive weaker or stronger than the low one, so all of these are tried
const PULL = 0.72;                           // how much of a bit clock's error is left after a change in the signal
const SAME_S = 1;                            // the tries give the same packet within this time
const PACKET_BYTES = [17, 400];

// Finds packets in bits. onFrame gets the bytes of each whole one, without its check sum.
class Hdlc {
  constructor(onFrame) {
    this.onFrame = onFrame;
    this.last = this.ones = this.shift = 0;
    this.bits = [];
    this.flags = 0;      // start marks in a row
    this.sinceFlag = 0;
    this.marks = 0;      // how often there were several in a row, which noise doesn't have
  }

  // level: 0 or 1 as received. No change is a 1.
  level(level) {
    const bit = level === this.last ? 1 : 0;
    this.last = level;
    this.shift = (this.shift >> 1 | bit << 7) & 255;
    this.sinceFlag++;
    if (this.shift === 0x7E) {
      this.flags = this.sinceFlag === 8 ? this.flags + 1 : 1;
      if (this.flags === 4) this.marks++;
      this.sinceFlag = 0;
      this.end();
      this.ones = 0;
      return;
    }
    if (bit) {
      if (++this.ones > 6) this.bits.length = 0;
      else this.bits.push(1);
      return;
    }
    if (this.ones !== 5) this.bits.push(0);  // a 0 after five 1s was only put in to break them up
    this.ones = 0;
    if (this.bits.length > PACKET_BYTES[1] * 8) this.bits.length = 0;
  }

  end() {
    // The mark's own first 7 bits have been added.
    const count = this.bits.length - 7, bits = this.bits;
    this.bits = [];
    if (count < PACKET_BYTES[0] * 8 || count % 8) return;
    const bytes = new Uint8Array(count / 8);
    for (let i = 0; i < count; i++) bytes[i >> 3] |= bits[i] << (i & 7);
    if (checkSum(bytes.subarray(0, -2)) === (bytes.at(-2) | bytes.at(-1) << 8)) this.onFrame(bytes.slice(0, -2));
  }
}

function checkSum(bytes) {
  let crc = 0xFFFF;
  for (const byte of bytes) {
    crc ^= byte;
    for (let i = 0; i < 8; i++) crc = crc & 1 ? crc >> 1 ^ 0x8408 : crc >> 1;
  }
  return crc ^ 0xFFFF;
}

// Takes one bit from the middle of each, following the changes between them.
class BitClock {
  constructor(step, onBit) {
    Object.assign(this, { step, onBit, phase: 0, was: 0 });
  }

  feed(value) {
    const level = value > 0 ? 1 : 0;
    this.phase += this.step;
    if (this.phase >= 0.5) { this.phase -= 1; this.onBit(level); }
    if (level !== this.was) { this.phase *= PULL; this.was = level; }
  }
}

// 1200 baud: how strong each tone was over the last bit.
class ToneModem {
  constructor(rate, onFrame) {
    this.size = Math.round(rate / 1200);
    this.turns = TONES.map(hz => 2 * Math.PI * hz / rate);
    this.at = 0;
    this.sums = new Float64Array(4);
    this.kept = new Float32Array(4 * this.size);
    this.hdlc = TONE_BALANCE.map(() => new Hdlc(onFrame));
    this.clocks = this.hdlc.map(h => new BitClock(1200 / rate, level => h.level(level)));
    this.angles = [0, 0];
  }

  feed(samples) {
    const { sums, kept, size, angles, turns } = this;
    for (const v of samples) {
      const place = 4 * this.at;
      for (let t = 0; t < 2; t++) {
        const parts = [v * Math.cos(angles[t]), v * Math.sin(angles[t])];
        angles[t] = (angles[t] + turns[t]) % (2 * Math.PI);
        for (let i = 0; i < 2; i++) {
          sums[2 * t + i] += parts[i] - kept[place + 2 * t + i];
          kept[place + 2 * t + i] = parts[i];
        }
      }
      if (++this.at === size) {
        this.at = 0;
        for (let i = 0; i < 4; i++) { sums[i] = 0; for (let k = i; k < kept.length; k += 4) sums[i] += kept[k]; }  // or rounding would add up
      }
      const mark = Math.hypot(sums[0], sums[1]), space = Math.hypot(sums[2], sums[3]);
      for (let i = 0; i < TONE_BALANCE.length; i++) this.clocks[i].feed(mark - TONE_BALANCE[i] * space);
    }
  }
}

// 9600 baud: the bits themselves, scrambled. Needs the radio's Raw sound.
class FastModem {
  constructor(rate, onFrame) {
    const cut = 5200 / rate, reach = 8;
    this.shape = Float32Array.from({ length: 2 * reach + 1 }, (_, i) => {
      const x = i - reach;
      return (x ? Math.sin(2 * Math.PI * cut * x) / (Math.PI * x) : 2 * cut) * (0.54 + 0.46 * Math.cos(Math.PI * x / reach));
    });
    this.kept = new Float32Array(2 * reach);
    this.middle = this.before = 0;
    this.slow = 1 - Math.exp(-9600 / 120 / rate);  // the middle of the signal, over about 120 bits
    this.register = 0;
    this.hdlc = [new Hdlc(onFrame)];
    this.clock = new BitClock(9600 / rate / 4, level => {
      const bit = level ^ (this.register >> 11 & 1) ^ (this.register >> 16 & 1);
      this.register = (this.register << 1 | level) & 0x1FFFF;
      this.hdlc[0].level(bit);
    });
  }

  feed(samples) {
    const { shape } = this, all = new Float32Array(this.kept.length + samples.length);
    all.set(this.kept);
    all.set(samples, this.kept.length);
    for (let n = 0; n < samples.length; n++) {
      let v = 0;
      for (let i = 0; i < shape.length; i++) v += all[n + i] * shape[i];
      this.middle += (v - this.middle) * this.slow;
      v -= this.middle;
      // Four places between two samples, because there are only four samples to a bit.
      for (let i = 1; i <= 4; i++) this.clock.feed(this.before + (v - this.before) * i / 4);
      this.before = v;
    }
    this.kept = all.slice(samples.length);
  }
}

// Sound in, packets out: onPacket gets what readPacket() makes of each, with its speed.
class PacketDecoder {
  constructor(rate, onPacket) {
    this.rate = rate;
    this.taken = 0;    // seconds of sound
    this.recent = [];
    const take = baud => bytes => {
      const key = bytes.join(), at = this.taken;
      this.recent = this.recent.filter(r => at - r.at < SAME_S);
      if (this.recent.some(r => r.key === key)) return;
      const packet = readPacket(bytes);
      if (!packet) return;
      this.recent.push({ key, at });
      onPacket({ ...packet, baud });
    };
    this.modems = [new ToneModem(rate, take(1200)), ...rate >= 38400 ? [new FastModem(rate, take(9600))] : []];
  }

  // How often the start of a packet was noticed, whole or not: [1200 baud, 9600 baud].
  get marks() { return this.modems.map(m => Math.max(...m.hdlc.map(h => h.marks))); }

  feed(samples) {
    this.taken += samples.length / this.rate;
    for (const modem of this.modems) modem.feed(samples);
  }
}

// { from, to, via: ["GB7XXX*"], kind, text }, or null if it isn't AX.25. A * after a name: it has repeated the packet.
function readPacket(bytes) {
  const names = [];
  let at = 0;
  for (let last = false; !last; at += 7) {
    if (at + 7 > bytes.length || names.length === 10) return null;
    const call = String.fromCharCode(...bytes.subarray(at, at + 6).map(b => b >> 1)).trimEnd(), end = bytes[at + 6], number = end >> 1 & 15;
    if (!/^[A-Z0-9]{1,6}$/.test(call)) return null;
    names.push(call + (number ? `-${number}` : "") + (names.length > 1 && end & 128 ? "*" : ""));
    last = !!(end & 1);
  }
  if (names.length < 2 || at >= bytes.length) return null;
  const [to, from, ...via] = names, control = bytes[at++], type = control & 0xEF;
  const kinds = { 0x2F: "Connect", 0x6F: "Connect", 0x43: "Disconnect", 0x0F: "Not connected", 0x63: "Accepted", 0x87: "Refused", 0xAF: "Exchange settings", 0xE3: "Test" };
  let kind, text = "";
  if (type === 3 || !(control & 1)) {
    const what = bytes[at++];
    kind = type === 3 ? "Message" : "Data";
    text = what === 0xCF ? networkText(bytes.subarray(at), type === 3) : what === 0xF0 || what === undefined ? plainText(bytes.subarray(at)) : `${bytes.length - at} bytes of another kind (${what.toString(16).toUpperCase()})`;
  } else if ((control & 3) === 1) kind = ["Received", "Busy", "Send again", "Send again"][control >> 2 & 3];
  else kind = kinds[type] ?? "Other";
  return { from, to, via, kind, text };
}

// Line ends stay, other codes that can't be shown become dots.
function plainText(bytes) {
  return new TextDecoder().decode(bytes).replace(/\r\n?/g, "\n").replace(/[^\n\P{C}]|\uFFFD/gu, "·").trim();
}

// NET/ROM: stations telling each other which others they can reach, or passing data on.
function networkText(bytes, broadcast) {
  const name = from => String.fromCharCode(...bytes.subarray(from, from + 6)).replace(/[^ -~]/g, "").trim();
  if (!broadcast || bytes[0] !== 0xFF) return "Network data between stations";
  const known = [];
  for (let i = 7; i + 21 <= bytes.length; i += 21) known.push(name(i + 7));
  return `${name(1)} can reach ${known.filter(Boolean).join(", ") || "nobody"}`;
}

// ---- For the tests, and the example ----

function packetBytes({ from, to, via = [], text = "", control = 3, pid = 0xF0 }) {
  const names = [to, from, ...via];
  const bytes = names.flatMap((name, i) => {
    const [, call, number = 0, repeated] = name.match(/^(\w+)(?:-(\d+))?(\*)?$/);
    return [...[...call.padEnd(6)].map(c => c.charCodeAt(0) << 1), 0x60 | number << 1 | (repeated ? 128 : 0) | (i === names.length - 1 ? 1 : 0)];
  });
  return Uint8Array.from([...bytes, control, ...control & 1 && control !== 3 ? [] : [pid], ...new TextEncoder().encode(text)]);
}

// The levels (0 or 1) that send it.
function packetLevels(bytes, fast = false, lead = fast ? 60 : 30) {
  const sum = checkSum(bytes), bits = [], flag = [0, 1, 1, 1, 1, 1, 1, 0];
  for (let i = 0; i < lead; i++) bits.push(...flag);
  let ones = 0;
  for (const byte of [...bytes, sum & 255, sum >> 8]) {
    for (let i = 0; i < 8; i++) {
      const bit = byte >> i & 1;
      bits.push(bit);
      ones = bit ? ones + 1 : 0;
      if (ones === 5) { bits.push(0); ones = 0; }
    }
  }
  bits.push(...flag, ...flag, ...flag);
  let level = 0, register = 0;
  return bits.map(bit => {
    if (!bit) level ^= 1;
    if (!fast) return level;
    const sent = level ^ (register >> 11 & 1) ^ (register >> 16 & 1);
    register = (register << 1 | sent) & 0x1FFFF;
    return sent;
  });
}

// Its sound. high: how strong the high tone is against the low one.
function packetSound(bytes, rate, { fast = false, volume = 0.3, high = 1, noise = 0, drift = 1, quiet = 0.2, middle = 0 } = {}) {
  const levels = packetLevels(bytes, fast), baud = (fast ? 9600 : 1200) * drift, gap = Math.round(quiet * rate), length = Math.ceil(levels.length / baud * rate);
  const random = () => { let sum = 0; for (let i = 0; i < 6; i++) sum += Math.random() - 0.5; return sum * 1.41; };
  const out = new Float32Array(length + 2 * gap);
  let angle = 0, soft = 0;
  for (let i = 0; i < out.length; i++) {
    const on = i >= gap && i < gap + length, level = levels[Math.min(levels.length - 1, Math.max(0, Math.floor((i - gap) / rate * baud)))];
    if (on && fast) { soft += ((level ? 1 : -1) - soft) * 0.6; out[i] = soft * volume + middle; }
    else if (on) { angle += 2 * Math.PI * TONES[level ? 0 : 1] / rate; out[i] = Math.sin(angle) * volume * (level ? 1 : high) + middle; }
    out[i] += random() * noise;
  }
  return out;
}
