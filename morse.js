// Morse from sound: finds the tone, its dots and dashes, and the text. Pure logic, no page. See AI-NOTES.md.
"use strict";

const MORSE_RATE = 8000;  // sound samples a second
const MORSE_CODES = Object.fromEntries(`A.- B-... C-.-. D-.. E. F..-. G--. H.... I.. J.--- K-.- L.-.. M-- N-. O--- P.--. Q--.- R.-. S... T- U..- V...- W.-- X-..- Y-.-- Z--..
0----- 1.---- 2..--- 3...-- 4....- 5..... 6-.... 7--... 8---.. 9----. /-..-. ?..--.. ,--..-- =-...- +.-.-. @.--.-. :---... '.----.`
  .split(/\s+/).map(entry => [entry.slice(1), entry[0]]).concat([[".-.-.-", "."], ["-....-", "-"], ["-.--.", "("], ["-.--.-", ")"], [".-..-.", "\""], ["...-.-", "<SK>"], [".-...", "<AS>"]]));
const MORSE_UNKNOWN = "▯";

const FFT_SIZE = 512, FFT_HOP = 256;                 // 64 ms of sound, every 32 ms
const BIN_HZ = MORSE_RATE / FFT_SIZE;
const FIRST_BIN = 19, LAST_BIN = 97;                 // 300 to 1500 Hz
const HOP = 32;                                      // 4 ms: how often the tone's strength is measured
const LAG = 2 * MORSE_RATE;                          // the text runs this far behind, so the first letters aren't lost while the tone is found
const AHEAD = 75;                                    // and this many measurements, to know how strong the next marks are
const TONE_SCORE = 4;                                // how far a tone must stand out of the noise to be tried
const NOISE_TIMES = 3;                               // a mark is at least this many times the noise beside it
const QUIET = 3e-4;                                  // and at least this strong; full scale is 1
const OVER_ENDS_MS = 2500, CARRIER_MS = 1800;        // silence that ends a line; a steady tone that isn't Morse
const MIN_MARKS = 5, WORST_FIT = 0.2, MOST_UNKNOWN = 0.25, MOST_LONERS = 0.4;  // what the marks must be like to be shown
const DOTS = Array.from({ length: 64 }, (_, i) => 22 * 1.04 ** i);  // dot lengths to try, in ms: 55 to 4.6 words a minute

const middle = list => [...list].sort((a, b) => a - b)[list.length >> 1];

// In place, for a power of two.
function fft(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; }
  }
  for (let size = 2; size <= n; size *= 2) {
    const half = size / 2, stepRe = Math.cos(2 * Math.PI / size), stepIm = -Math.sin(2 * Math.PI / size);
    for (let start = 0; start < n; start += size) {
      let wRe = 1, wIm = 0;
      for (let a = start, b = start + half; a < start + half; a++, b++) {
        const tRe = re[b] * wRe - im[b] * wIm, tIm = re[b] * wIm + im[b] * wRe;
        re[b] = re[a] - tRe; im[b] = im[a] - tIm; re[a] += tRe; im[a] += tIm;
        [wRe, wIm] = [wRe * stepRe - wIm * stepIm, wRe * stepIm + wIm * stepRe];
      }
    }
  }
}

// ---- From marks to text ----

// How badly marks and gaps (ms) fit a dot length: 0 is perfect. A dash and the gap between letters are 3 dots, between words 7.
function misfit(marks, gaps, dot) {
  let sum = 0;
  for (const m of marks) sum += Math.min(Math.abs(Math.log(m / dot)), Math.abs(Math.log(m / dot / 3)), 0.7);
  for (const g of gaps) sum += g >= 3 * dot ? 0.05 : Math.min(Math.abs(Math.log(g / dot)), Math.abs(Math.log(g / dot / 3)) + 0.05, 0.7);
  return sum / (marks.length + gaps.length);
}

// How many of the marks would be a letter by themselves, E or T, from 0 to 1. Few are in real text, but speech and wrong dot lengths give many.
function loners(marks, gaps, dot) {
  const apart = i => i < 0 || i >= gaps.length || gaps[i] > 2 * dot;
  return marks.filter((_, i) => apart(i - 1) && apart(i)).length / marks.length;
}

// The dot length that fits best: { dot, fit }. Letters of only dots or only dashes fit several, so it leans a little to the usual speeds,
// to `before`, the last one, and away from single marks.
function findDot(marks, gaps, before) {
  let best = null;
  for (const dot of DOTS) {
    const fit = misfit(marks, gaps, dot);
    const cost = fit + 0.03 * Math.abs(Math.log(dot / 70)) + (before ? 0.05 * Math.abs(Math.log(dot / before)) : 0) + 0.15 * loners(marks, gaps, dot);
    if (!best || cost < best.cost) best = { dot, fit, cost };
  }
  return best;
}

// Without breaks in a mark, and specks between marks, that are far shorter than a dot.
function tidy(marks, dot) {
  const tidied = [];
  for (const [on, off] of marks) {
    const last = tidied[tidied.length - 1];
    if (last && on - last[1] < 0.35 * dot) last[1] = off; else tidied.push([on, off]);
  }
  return tidied.filter(([on, off]) => off - on >= 0.35 * dot);
}

const lengths = marks => ({ on: marks.map(([a, b]) => b - a), off: marks.slice(1).map(([a], i) => a - marks[i][1]) });

// Reads marks, a list of [start, end] in ms: { text, dot, good, starts }. starts has the first mark of each letter.
function readMarks(marks, before = null) {
  if (!marks.length) return { text: "", dot: before, good: false, starts: [] };
  let best = findDot(lengths(marks).on, lengths(marks).off, before);
  const clean = tidy(marks, best.dot);
  if (!clean.length) return { text: "", dot: before, good: false, starts: [] };
  const { on, off } = lengths(clean);
  best = findDot(on.slice(-40), off.slice(-40), before);
  const { dot, fit } = best;
  // Some leave longer gaps between letters than they should. Then a word gap is longer too.
  const letterGaps = off.filter(g => g > 2 * dot && g < 14 * dot).sort((a, b) => a - b);
  const wordGap = Math.max(5 * dot, letterGaps.length >= 6 ? 1.7 * letterGaps[letterGaps.length >> 2] : 0);
  let text = "", code = "", letters = 0, unknown = 0;
  const starts = [];
  on.forEach((mark, i) => {
    if (!code) starts.push(clean[i][0]);
    code += mark > 1.8 * dot ? "-" : ".";
    if (i < off.length && off[i] <= 2 * dot) return;
    const letter = MORSE_CODES[code] ?? MORSE_UNKNOWN;
    letters++;
    if (letter === MORSE_UNKNOWN) unknown++;
    text += letter + (off[i] > wordGap ? " " : "");
    code = "";
  });
  return { text, dot, wordGap, starts, good: on.length >= MIN_MARKS && fit < WORST_FIT && loners(on, off, dot) < MOST_LONERS && unknown / letters < MOST_UNKNOWN };
}

// ---- From sound to marks ----

class MorseDecoder {
  // onText(line) when a line changes: { start, end, text, pitch, wpm, done }, times in seconds of sound. onColumn(strengths) every 32 ms.
  constructor({ onText = () => {}, onColumn = () => {} } = {}) {
    Object.assign(this, { onText, onColumn });
    this.sound = new Float32Array(1 << 15);  // the last 4 s, round and round
    this.count = 0;                          // samples so far
    this.window = Float32Array.from({ length: FFT_SIZE }, (_, i) => (1 - Math.cos(2 * Math.PI * (i + 0.5) / FFT_SIZE)) / FFT_SIZE * 2);
    this.average = new Float64Array(LAST_BIN + 1);
    this.lowest = [new Float64Array(LAST_BIN + 1).fill(Infinity), new Float64Array(LAST_BIN + 1).fill(Infinity)];  // now, and the 1.3 s before
    this.frames = 0;
    this.recent = new Float64Array(LAST_BIN + 1);
    this.level = 0;        // loudest sample lately
    this.pitch = null;     // Hz, or null while there is no tone
    this.fixed = null;     // a pitch the user chose
    this.rival = 0;        // for how long another tone has been clearly better
    this.missed = 0;       // for how long the tone hasn't stood out
    this.at = 0;           // the sample measured next
    this.reset();
  }

  reset() {
    this.strengths = [];
    this.marks = [];
    this.before = "";      // text of this line whose marks are done with
    this.lineStart = 0;
    this.shown = "";
    this.dot = null;
    this.down = false;
    this.downAt = 0;
    this.past = this.noise = this.noiseNow = 0;
    this.snr = [];
    this.setWidth(32);
  }

  choose(hz) {
    this.fixed = hz;
    this.setPitch(hz);
  }

  setPitch(hz) {
    if (this.pitch !== null) this.endLine();
    this.pitch = hz;
    this.missed = this.rival = 0;
    this.reset();
    if (hz === null) return;
    // What the noise is like already, from the sound that is waiting.
    const there = Math.min(this.count, LAG) - this.size;
    const waiting = Array.from({ length: 24 }, (_, i) => middle(this.filters.slice(1).map(f => this.measure(f, this.count - this.size / 2 - Math.round(there * i / 24)))));
    this.noise = this.noiseNow = middle(waiting);
  }

  // The length of sound looked at for one measurement, in ms: about a dot, so that little noise gets in.
  setWidth(ms) {
    const size = Math.round(Math.max(16, Math.min(90, ms)) * MORSE_RATE / 2000) * 2;
    if (size === this.size && this.pitch === this.tuned) return;
    this.size = size;
    this.tuned = this.pitch;
    if (this.pitch === null) return;
    const away = Math.max(130, 2.6 * MORSE_RATE / size);
    const beside = [-2, -1.5, -1, 1, 1.5, 2].map(n => this.pitch + n * away).filter(hz => hz > 150 && hz < 3000);
    this.filters = [this.pitch, ...beside].map(hz => {
      const re = new Float32Array(size), im = new Float32Array(size);
      for (let i = 0; i < size; i++) {
        const w = (1 - Math.cos(2 * Math.PI * (i + 0.5) / size)) * 2 / size, phase = 2 * Math.PI * hz * i / MORSE_RATE;
        re[i] = w * Math.cos(phase);
        im[i] = w * Math.sin(phase);
      }
      return { re, im };
    });
  }

  measure({ re, im }, centre) {
    const { sound } = this, mask = sound.length - 1, from = centre - re.length / 2 + sound.length;
    let a = 0, b = 0;
    for (let i = 0; i < re.length; i++) {
      const s = sound[from + i & mask];
      a += s * re[i];
      b += s * im[i];
    }
    return Math.hypot(a, b);
  }

  // Takes sound at MORSE_RATE, in pieces of any size.
  feed(samples) {
    const mask = this.sound.length - 1;
    for (const sample of samples) {
      this.sound[this.count++ & mask] = sample;
      const size = Math.abs(sample);
      if (size > this.level) this.level = size;
      if (this.count % FFT_HOP) continue;
      this.level *= 0.94;
      this.findTone();
      const end = this.count - LAG;
      if (this.pitch === null) this.at = Math.max(this.at, end);
      for (; this.at < end; this.at += HOP) this.step();
    }
  }

  // Ends the current line, with the sound that is still waiting. Call it when the sound stops.
  finish() {
    this.feed(new Float32Array(LAG + AHEAD * HOP + 3 * MORSE_RATE));
    if (this.pitch !== null) this.endLine();
  }

  findTone() {
    const re = new Float64Array(FFT_SIZE), im = new Float64Array(FFT_SIZE), { sound, average, recent } = this;
    if (this.frames++ % 40 === 0) this.lowest = [new Float64Array(LAST_BIN + 1).fill(Infinity), this.lowest[0]];
    const [lowest, earlier] = this.lowest;
    for (let i = 0; i < FFT_SIZE; i++) re[i] = sound[this.count - FFT_SIZE + i + sound.length & sound.length - 1] * this.window[i];
    fft(re, im);
    const power = new Float64Array(LAST_BIN + 1);
    for (let k = FIRST_BIN; k <= LAST_BIN; k++) {
      power[k] = re[k] ** 2 + im[k] ** 2;
      average[k] += (power[k] - average[k]) * 0.04;
      recent[k] += (power[k] - recent[k]) * 0.4;
      lowest[k] = Math.min(recent[k], lowest[k]);
    }
    this.onColumn(power);
    if (this.fixed !== null) return;
    const floor = middle(average.subarray(FIRST_BIN, LAST_BIN + 1)) + QUIET ** 2;
    // A tone that never stops, such as a hum, isn't Morse.
    const score = k => (average[k] - 2 * Math.min(lowest[k], earlier[k])) / floor;
    let best = FIRST_BIN + 1;
    for (let k = FIRST_BIN + 1; k < LAST_BIN; k++) if (score(k) > score(best)) best = k;
    const [low, top, high] = [best - 1, best, best + 1].map(k => Math.log(average[k] + 1e-15));
    const hz = (best + Math.max(-0.5, Math.min(0.5, (low - high) / (2 * (low - 2 * top + high)) || 0))) * BIN_HZ;
    const strong = score(best) >= TONE_SCORE;
    if (this.pitch === null) {
      if (strong) this.setPitch(hz);
      return;
    }
    const near = Math.abs(hz - this.pitch) < 40, own = Math.round(this.pitch / BIN_HZ);
    this.missed = strong && near ? 0 : this.missed + 1;
    this.rival = strong && !near && score(best) > 2 * Math.max(score(own - 1), score(own), score(own + 1)) ? this.rival + 1 : 0;
    if (this.rival > 40) this.setPitch(hz);
    else if (this.missed > 200) this.setPitch(null);
    else if (strong && near) this.pitch += (hz - this.pitch) * 0.1;
  }

  step() {
    const [own, ...beside] = this.filters;
    if (this.at / HOP % 4 === 0) {
      const now = middle(beside.map(f => this.measure(f, this.at)));
      this.noiseNow += (now - this.noiseNow) * 0.2;
      this.noise += (now - this.noise) * 0.02;
    }
    this.strengths.push({ at: this.at, size: this.measure(own, this.at), noise: Math.max(this.noise, this.noiseNow) });
    if (this.strengths.length <= AHEAD) return;
    const { at, size, noise } = this.strengths.shift(), ms = at * 1000 / MORSE_RATE;
    let coming = size;
    for (const next of this.strengths) if (next.size > coming) coming = next.size;
    this.past = Math.max(size, this.past * 0.996);
    const limit = Math.max(Math.max(coming, this.past) / 2, NOISE_TIMES * noise, QUIET);
    if (this.down) this.peak = Math.max(this.peak, size / (noise + QUIET / 10));
    if (!this.down && size > limit * 1.05) {
      this.down = true;
      this.downAt = ms;
      this.peak = 0;
    } else if (this.down && size < limit * 0.95) {
      this.down = false;
      this.marks.push([this.downAt, ms]);
      this.snr.push(this.peak);
      this.read(ms);
    } else if (this.down && ms - this.downAt > CARRIER_MS) {
      if (this.marks.length) this.endLine();
      this.downAt = ms - CARRIER_MS;
    } else if (!this.down && this.marks.length) {
      const gap = ms - this.marks[this.marks.length - 1][1];
      if (gap > Math.max(OVER_ENDS_MS, 12 * (this.dot ?? 0))) this.endLine();
    }
  }

  read(now) {
    const result = readMarks(this.marks, this.dot);
    const clear = middle(this.snr) > 1.4 * NOISE_TIMES;
    if (result.good && clear) {
      this.dot = result.dot;
      this.setWidth(result.dot * 0.9);
      this.show(this.before + result.text, now, false);
    }
    // A long line: the first half of its marks is settled.
    if (this.marks.length < 80) return;
    const cut = result.starts.filter(start => start <= this.marks[40][0]).pop(), later = this.marks.findIndex(([on]) => on >= cut);
    if (later > 0) {
      if (result.good && clear) {
        const first = readMarks(this.marks.slice(0, later), this.dot).text.trimEnd(), gap = this.marks[later][0] - this.marks[later - 1][1];
        this.before += first + (gap > result.wordGap ? " " : "");
      }
      this.marks.splice(0, later);
      this.snr.splice(0, later);
    } else {
      this.marks.length = this.snr.length = 0;
    }
  }

  show(text, now, done) {
    if (!this.shown) this.lineStart = this.marks[0]?.[0] ?? now;
    this.shown = text.trimEnd();
    this.onText({ start: this.lineStart / 1000, end: now / 1000, text: this.shown, pitch: this.pitch, wpm: Math.round(1200 / this.dot), done });
  }

  endLine() {
    if (this.shown) this.show(this.shown, this.marks[this.marks.length - 1]?.[1] ?? this.lineStart, true);
    this.marks = [];
    this.snr = [];
    this.before = this.shown = "";
    this.setWidth(32);
  }
}

// ---- Making Morse, for the example and the tests ----

const MORSE_OF = Object.fromEntries(Object.entries(MORSE_CODES).map(([code, letter]) => [letter, code]));

function seededRandom(seed) {
  return () => {
    seed = seed + 0x6D2B79F5 | 0;
    let t = Math.imul(seed ^ seed >>> 15, 1 | seed);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}

// noise: how strong the static is, over the whole 0 to 4000 Hz. sloppy: how uneven the hand is, 0.1 is 10%. spread: longer gaps between
// letters and words. fade: how deep it fades, 0 to 1. drift: Hz the pitch moves by.
function makeMorse(text, { wpm = 18, pitch = 700, volume = 0.3, noise = 0, sloppy = 0, spread = 1, fade = 0, drift = 0, lead = 0.5, tail = 0.5, seed = 1 } = {}) {
  const random = seededRandom(seed), bell = () => Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(2 * Math.PI * random());
  const dot = 1.2 / wpm, times = [];
  let at = lead;
  const add = units => { at += units * dot * Math.max(0.3, 1 + sloppy * bell()); };
  for (const word of text.toUpperCase().split(" ")) {
    for (const letter of word.match(/<\w+>|./g) ?? []) {
      [...MORSE_OF[letter]].forEach((mark, i) => {
        if (i) add(1);
        const from = at;
        add(mark === "-" ? 3 : 1);
        times.push([from, at]);
      });
      add(3 * spread);
    }
    add(4 * spread);
  }
  const sound = new Float32Array(Math.ceil((at + tail) * MORSE_RATE)), edge = 0.004;
  let phase = 0, next = 0;
  for (let i = 0; i < sound.length; i++) {
    const t = i / MORSE_RATE;
    while (next < times.length && t > times[next][1] + edge) next++;
    const [from, to] = times[next] ?? [Infinity, Infinity];
    const shape = Math.max(0, Math.min(1, (t - from) / edge, (to + edge - t) / edge));
    phase += 2 * Math.PI * (pitch + drift * t / (at + tail)) / MORSE_RATE;
    sound[i] = Math.sin(phase) * shape * volume * (1 - fade * (0.5 + 0.5 * Math.sin(t * 1.3))) + (noise ? noise * bell() : 0);
  }
  return sound;
}
