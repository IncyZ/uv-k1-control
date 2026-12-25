// Aircraft text messages (ACARS) from the sound of an AM signal: 2400 bits a second, sent as tones of 1200 and 2400 Hz. Pure logic, no I/O.
// Needs the Resampler of kscope.js. Written from the published description of the signal (ARINC 618) and tested with real recordings.
"use strict";

const ACARS_RATE = 9600, ACARS_BAUD = 2400;
const ACARS_MIDDLE = 1800, ACARS_SHIFT = 600;     // Hz: the tones are the middle and this much to each side
const ACARS_WINDOW_S = 1.8, ACARS_EVERY_S = 0.4;  // it looks at this much sound, this often. A message is at most 1.1 s, so it is whole in at least one look
const ACARS_START = [0xAB, 0x2A, 0x16, 0x16, 0x01];  // "+*", two marks, and the start of the message, with their parity bits
const ACARS_START_WRONG = 3;                      // bits that may be wrong in that
// The tries, until everything is read: how much stronger the high tone is made, as it can arrive weaker or stronger than the low one, and over how
// many samples it finds where the bits are.
const ACARS_TRIES = [[0, 256], [0, 512], [0.25, 256], [-0.25, 256], [0.5, 512], [-0.5, 512], [0, 1024]];
const ACARS_CLOCKS = Array.from({ length: 25 }, (_, i) => 1 + (i - 12) * 0.001);  // the radio's clock isn't exact
const ACARS_AVERAGE = 512;                        // the same, to find the clock
const ACARS_TURN = 0.04;                          // of the lines' angles in one bit, at most
const ACARS_SHORT = 64, ACARS_PARTS = 10, ACARS_PROMISING = 0.62;  // samples, how many times that, and how clear the tones must be
const ACARS_LONGEST = 260;                        // characters

const oddParity = byte => { let ones = 0; for (let b = byte; b; b >>= 1) ones += b & 1; return ones & 1; };

function acarsSum(bytes, count = bytes.length, crc = 0) {
  for (let i = 0; i < count; i++) {
    crc ^= bytes[i];
    for (let k = 0; k < 8; k++) crc = crc & 1 ? crc >> 1 ^ 0x8408 : crc >> 1;
  }
  return crc;
}

// Complex numbers are kept as two arrays: re and im.
function acarsFilter(re, im, shape) {
  const n = re.length, reach = shape.length >> 1, outRe = new Float32Array(n), outIm = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let a = 0, b = 0;
    for (let k = Math.max(0, reach - i), last = Math.min(shape.length, n + reach - i); k < last; k++) { const v = shape[k], at = i + k - reach; a += v * re[at]; b += v * im[at]; }
    outRe[i] = a;
    outIm[i] = b;
  }
  return [outRe, outIm];
}

// Up to 1500 Hz to each side of the middle.
const ACARS_LOW = Float32Array.from({ length: 25 }, (_, i) => { const x = i - 12, cut = 1500 / ACARS_RATE; return (x ? Math.sin(2 * Math.PI * cut * x) / (Math.PI * x) : 2 * cut) * (0.54 + 0.46 * Math.cos(Math.PI * x / 12.5)); });
// The shape of one bit, which lasts two.
const ACARS_BIT = Float32Array.from({ length: 9 }, (_, i) => Math.cos(Math.PI * (i - 4) / 10) / 6);

// The strength and angle of a slowly turning tone in the square of the signal, averaged around every place.
function acarsLine(re, im, turn) {
  const n = re.length, sumRe = new Float64Array(n + 1), sumIm = new Float64Array(n + 1);
  const stepC = Math.cos(turn), stepS = Math.sin(turn);
  let c = 1, s = 0;
  for (let i = 0; i < n; i++) {
    if (!(i & 1023)) { c = Math.cos(turn * i); s = Math.sin(turn * i); }  // or rounding would add up
    const a = re[i] * re[i] - im[i] * im[i], b = 2 * re[i] * im[i], next = c * stepC - s * stepS;
    sumRe[i + 1] = sumRe[i] + a * c - b * s;
    sumIm[i + 1] = sumIm[i] + a * s + b * c;
    s = s * stepC + c * stepS;
    c = next;
  }
  return (i, half = ACARS_AVERAGE / 2) => {
    const from = Math.max(0, Math.min(n, i - half)), to = Math.max(from, Math.min(n, i + half));
    return [sumRe[to] - sumRe[from], sumIm[to] - sumIm[from]];
  };
}

// One look at a piece of sound. Its middle is brought to zero, so the tones turn one way or the other: a bit is a quarter turn, forward if it
// is the same as the one before and back if not. So at the end of bit n the angle is that of the carrier, plus n quarter turns, plus a half if it is a 0.
class AcarsLook {
  constructor(samples) {
    const n = samples.length, re = new Float32Array(n), im = new Float32Array(n), turn = 2 * Math.PI * ACARS_MIDDLE / ACARS_RATE;
    for (let i = 0; i < n; i++) { re[i] = samples[i] * Math.cos(turn * i); im[i] = -samples[i] * Math.sin(turn * i); }
    [this.re, this.im] = acarsFilter(re, im, ACARS_LOW);
    this.n = n;
  }

  // Whether there may be a message in it: over short times the lines are clear with any clock. Most looks end here, which saves work.
  promising() {
    const [high, low] = this.lines(1), power = this.power(), half = ACARS_SHORT / 2;
    let sum = 0;
    const parts = [];
    for (let i = half; i < this.n; i += ACARS_SHORT) {
      parts.push((Math.hypot(...high(i, half)) + Math.hypot(...low(i, half))) / power(i, half));
      sum += parts.at(-1) - (parts.at(-1 - ACARS_PARTS) ?? 0);
      this.most = Math.max(this.most ?? 0, sum / ACARS_PARTS);
    }
    return this.most > ACARS_PROMISING;
  }

  // The clock with which the square of the signal has the clearest lines, where the sound is strong.
  bestClock() {
    let best = 1, most = 0;
    for (const clock of ACARS_CLOCKS) {
      const [high, low] = this.lines(clock);
      let clear = 0;
      for (let i = ACARS_AVERAGE / 2; i < this.n; i += ACARS_AVERAGE / 2) clear += Math.hypot(...high(i)) + Math.hypot(...low(i));
      if (clear > most) { most = clear; best = clock; }
    }
    return best;
  }

  power() {
    const sum = new Float64Array(this.n + 1);
    for (let i = 0; i < this.n; i++) sum[i + 1] = sum[i] + this.re[i] ** 2 + this.im[i] ** 2;
    return (i, half = ACARS_AVERAGE / 2) => Math.max(1e-9, sum[Math.min(this.n, i + half)] - sum[Math.max(0, i - half)]);
  }

  // With another clock the tones are elsewhere, which also turns the middle.
  lines(clock) {
    const off = 4 * Math.PI * ACARS_MIDDLE * (clock - 1) / ACARS_RATE, shift = 4 * Math.PI * ACARS_SHIFT * clock / ACARS_RATE;
    return [acarsLine(this.re, this.im, -off - shift), acarsLine(this.re, this.im, -off + shift)];
  }

  // The bits as numbers: above 0 is a 1, and near 0 is unsure. Their `places` are the samples they are at: a tone before a message can add or lose bits.
  bits(clock, tilt = 0, average = ACARS_AVERAGE) {
    let { re, im } = this;
    const { n } = this, step = ACARS_RATE / ACARS_BAUD / clock, off = 2 * Math.PI * ACARS_MIDDLE * (clock - 1) / ACARS_RATE;
    if (tilt) {  // more of what turns forward and less of what turns back, or the reverse
      const part = tilt / (2 * Math.sin(2 * Math.PI * ACARS_SHIFT / ACARS_RATE)), a = new Float32Array(n), b = new Float32Array(n);
      for (let i = 1; i < n - 1; i++) { a[i] = re[i] + part * (im[i + 1] - im[i - 1]); b[i] = im[i] - part * (re[i + 1] - re[i - 1]); }
      [re, im] = [a, b];
    }
    const [fitRe, fitIm] = acarsFilter(re, im, ACARS_BIT), [high, low] = this.lines(clock), out = [];
    const power = this.power(), half = average / 2, turns = [{ angle: 0, sure: false }, { angle: 0, sure: false }];
    out.places = [];
    // Follows the angle of a line. Within a message it only turns slowly, so a jump is a mistake, which would lose a bit.
    const follow = (line, [x, y], strength) => {
      const by = Math.atan2(y, x) - line.angle, change = by - 2 * Math.PI * Math.round(by / (2 * Math.PI));
      line.angle += line.sure ? limit(change, ACARS_TURN) : change;
      line.sure ||= strength > 0.3;
    };
    const limit = (value, most) => Math.max(-most, Math.min(most, value));
    const between4 = (v, at, part) => {  // a smooth curve through four samples
      const [p, q, r, s] = [v[at - 1], v[at], v[at + 1], v[at + 2]];
      return q + part * ((r - p) / 2 + part * (p - 2.5 * q + 2 * r - s / 2 + part * (1.5 * (q - r) + (s - p) / 2)));
    };
    for (let k = 0, at = 2; ; k++) {
      const place = Math.round(at), up = high(place, half), down = low(place, half), all = power(place, half), strongUp = Math.hypot(...up) / all, strongDown = Math.hypot(...down) / all;
      if (strongUp + strongDown < 0.4) turns[0].sure = turns[1].sure = false;  // nobody sends, so the next may be different
      follow(turns[0], up, strongUp);
      follow(turns[1], down, strongDown);
      const [{ angle: a }, { angle: b }] = turns;
      const angle = (a + b) / 4, exact = (b - a) * step / (2 * Math.PI) + k * step;
      if (exact > n - 4) return out;
      at = exact + step;
      out.places.push(exact);
      if (exact < 2) { out.push(0); continue; }
      const whole = Math.floor(exact), part = exact - whole, turn = angle + off * exact + k * Math.PI / 2;
      out.push(between4(fitRe, whole, part) * Math.cos(turn) + between4(fitIm, whole, part) * Math.sin(turn));
    }
  }
}

// Where messages begin in the bits: [{ at, sign }], after the start mark.
function acarsStarts(bits) {
  const mark = ACARS_START.flatMap(byte => Array.from({ length: 8 }, (_, i) => byte >> i & 1)), found = [];
  for (let at = 0; at + mark.length <= bits.length; at++) {
    let wrong = 0;
    for (let i = 0; i < mark.length; i++) if (bits[at + i] > 0 !== !!mark[i]) wrong++;
    if (wrong <= ACARS_START_WRONG) found.push({ at: at + mark.length, sign: 1 });
    else if (mark.length - wrong <= ACARS_START_WRONG) found.push({ at: at + mark.length, sign: -1 });
  }
  return found;
}

// The bytes of the message from there, up to its end mark, or null. Repairs a few wrong bits, which the parity bits and the check sum show.
function acarsBytes(bits, { at, sign }) {
  const bytes = [], unsure = [];
  for (let i = at; i + 8 <= bits.length && bytes.length < ACARS_LONGEST; i += 8) {
    let byte = 0, least = 0;
    for (let k = 0; k < 8; k++) {
      if (bits[i + k] * sign > 0) byte |= 1 << k;
      if (Math.abs(bits[i + k]) < Math.abs(bits[i + least])) least = k;
    }
    bytes.push(byte);
    unsure.push(1 << least);
  }
  for (let end = 11; end + 2 < bytes.length; end++) {
    const mark = bytes[end] & 127;
    if (mark !== 0x03 && mark !== 0x17) continue;
    const all = bytes.slice(0, end + 3), bad = [];
    for (let i = 0; i <= end; i++) if (!oddParity(all[i])) bad.push(i);
    if (!bad.length && acarsSum(all) === 0) return all.slice(0, end + 1);
    if (!bad.length || bad.length > 5) continue;
    const likely = [...all];
    for (const i of bad) likely[i] ^= unsure[i];
    if (acarsSum(likely) === 0) return likely.slice(0, end + 1);
    if (bad.length > 2) continue;
    for (let i = 0; i < 8 ** bad.length; i++) {
      const tried = [...all];
      bad.forEach((place, k) => { tried[place] ^= 1 << (i >> 3 * k & 7); });
      if (acarsSum(tried) === 0) return tried.slice(0, end + 1);
    }
  }
  return null;
}

// Sound in, messages out: onMessage gets what readAcars() makes of each.
class AcarsDecoder {
  constructor(rate, onMessage) {
    this.onMessage = onMessage;
    this.resampler = new Resampler(rate, ACARS_RATE);
    this.kept = new Float32Array(ACARS_WINDOW_S * ACARS_RATE);
    this.fresh = 0;       // samples since the last look
    this.taken = 0;
    this.recent = [];     // { key, at }: the next look finds the same message
    this.starts = [];     // where start marks were, whole message or not
    this.marks = [0];     // how many of those, as PacketDecoder counts them
  }

  feed(samples) {
    let sound = this.resampler.feed(samples);
    const every = Math.round(ACARS_EVERY_S * ACARS_RATE);
    while (sound.length) {
      const part = sound.subarray(0, every - this.fresh);
      this.kept.copyWithin(0, part.length);
      this.kept.set(part, this.kept.length - part.length);
      this.fresh += part.length;
      this.taken += part.length;
      sound = sound.subarray(part.length);
      if (this.fresh >= every) { this.fresh = 0; this.look(); }
    }
  }

  look() {
    const look = new AcarsLook(this.kept);
    if (!look.promising()) return;
    const clock = look.bestClock(), began = this.taken - this.kept.length, near = ACARS_RATE * 0.05;
    this.recent = this.recent.filter(r => r.at > began - near);
    this.starts = this.starts.filter(at => at > began - near);
    for (const how of ACARS_TRIES) {
      const bits = look.bits(clock, ...how);
      let missing = 0;
      for (const start of acarsStarts(bits)) {
        const at = began + (bits.places[start.at] ?? look.n);
        if (!this.starts.some(s => Math.abs(s - at) < near)) { this.starts.push(at); this.marks[0]++; }
        if (this.recent.some(r => Math.abs(r.at - at) < near)) continue;
        const bytes = acarsBytes(bits, start), message = bytes && readAcars(bytes);
        if (!message) { missing++; continue; }
        this.recent.push({ at });
        this.onMessage(message);
      }
      if (!missing) return;
    }
  }
}

// What the two-character code of a message stands for, the ones that mean the same with every airline.
const ACARS_KINDS = { _: "Received, thank you", Q0: "Link test", SQ: "Ground station announcing itself", SA: "Which data links work", H1: "Aircraft system or flight plan data", "5Z": "Airline message",
  "5U": "Weather request", "5D": "Airport information request", B9: "Airport information request", A9: "Airport information", RA: "Message from the airline", C1: "Message from the airline, to print",
  QA: "Left the gate", QB: "Took off", QC: "Landed", QD: "Arrived at the gate", QE: "Left the gate", QF: "Took off", QG: "Left the gate and returned", QH: "Left the gate", QK: "Landed", QL: "Arrived", QM: "Arrived",
  QN: "Diverted", QP: "Left the gate", QQ: "Took off", QR: "Landed", QS: "Arrived at the gate", QT: "Left the gate and returned", Q1: "Flight times", Q2: "Expected arrival", Q5: "Couldn't deliver a message", Q6: "Changing between voice and data", Q7: "Delay",
  AA: "Air traffic control message", BA: "Reply to air traffic control", A0: "Log on to air traffic control", B0: "Log on to air traffic control", A6: "Air traffic control position reports", B6: "Position report for air traffic control",
  A3: "Departure clearance", B3: "Departure clearance request", A1: "Ocean clearance", B1: "Ocean clearance request", B2: "Reads back its ocean clearance", "54": "Go ahead and call by voice", "4M": "Cargo information", "51": "Time from the ground", "52": "Time request", F3: "Voice channel in use", "5R": "Position report" };

// { from, flight, kind, label, text, fromAircraft, more }, or null if it isn't one. The bytes are from the mode up to the end mark.
function readAcars(bytes) {
  const text = String.fromCharCode(...bytes.map(b => b & 127));
  const registration = text.slice(1, 8).replace(/^\.+/, "").trim(), label = text.slice(9, 11).replace("\x7F", ""), block = text[11];
  if (!/^[\x20-\x7E]*$/.test(registration + label)) return null;
  const fromAircraft = /\d/.test(block), has = text[12] === "\x02";
  let body = has ? text.slice(13, -1) : "", flight = "";
  if (fromAircraft && body.length >= 10 && /^[A-Z]\d\d[A-Z0-9][A-Z0-9]{2}[A-Z0-9 ]{4}/.test(body)) {
    flight = body.slice(4, 10).replace(/^([A-Z0-9]{2})0+(?=\d)/, "$1").trim();
    body = body.slice(10);
  }
  return { from: registration, flight, label, kind: ACARS_KINDS[label] ?? "Airline message", text: body.replace(/\r\n?/g, "\n").replace(/[^\n -~]/g, "·").trim(), fromAircraft, more: (bytes.at(-1) & 127) === 0x17 };
}

// ---- For the tests ----

function acarsMessage({ registration = "G-TEST", label = "10", block = "1", text = "M01AXY0123HELLO", mode = "2", more = false }) {
  const all = `${mode}${registration.padStart(7, ".")}\x15${label.length < 2 ? `${label}\x7F` : label}${block}${text ? `\x02${text}` : ""}${more ? "\x17" : "\x03"}`;
  return Uint8Array.from([...all].map(c => { const code = c.charCodeAt(0) & 127; return oddParity(code) ? code : code | 128; }));
}

// Its sound. high: how strong the high tone is against the low one. drift: how fast the sender's or the radio's clock is.
function acarsSound(bytes, rate, { volume = 0.3, noise = 0, high = 1, drift = 1, quiet = 0.3, damage = [] } = {}) {
  const sum = acarsSum(bytes), all = [...Array(16).fill(255), ...ACARS_START, ...bytes, sum & 255, sum >> 8, 127];
  const bits = all.flatMap(byte => Array.from({ length: 8 }, (_, i) => byte >> i & 1));
  for (const at of damage) bits[21 * 8 + at] ^= 1;
  const gap = Math.round(quiet * rate), length = Math.floor(bits.length / ACARS_BAUD / drift * rate), out = new Float32Array(length + 2 * gap);
  const random = () => { let v = 0; for (let i = 0; i < 6; i++) v += Math.random() - 0.5; return v * 1.41; };
  let angle = 0.7;
  for (let i = 0; i < out.length; i++) {
    if (i >= gap && i < gap + length) {
      const n = Math.floor((i - gap) * ACARS_BAUD * drift / rate + 1e-9), same = !n || bits[n] === bits[n - 1];
      angle += 2 * Math.PI * (same ? 2400 : 1200) * drift / rate;
      out[i] = Math.sin(angle) * volume * (same ? high : 1);
    }
    out[i] += random() * noise;
  }
  return out;
}
