// The live spectrum: while KScope-PC runs on the radio it sweeps a band, stops on signals and sends their sound, and the page draws the band.
// The radio's own screen can't come meanwhile, so this takes its place. `live` answers to the same calls as `quick` for the favourites and the
// buttons round the screen, so those work on either. The commands are in kscope.js, the sound in radio-sound.js.
"use strict";

const LIVE_STORE = "uvk1-live";          // the band shown last, and the squelch
const LIVE_COUNTS = [16, 32, 64, 128, 256, 512, 1024];
const LIVE_FILTERS = { FM: { 25: [1, 1], 12.5: [1, 2], 6.25: [1, 3] }, AM: { 25: [2, 1], 12.5: [2, 2], 6.25: [2, 3] }, USB: { 6.25: [3, 3] } };  // KScope's receiver and filter: the same widths as the radio's own spectrum
const LIVE_MARGIN = 12, LIVE_MARGINS = [-10, 45];  // dB from the noise to the squelch line. At the lowest it is open
const LIVE_LINES = [-155, -40];          // dBm for the squelch line, in a sweep
const LEAST_LINE = 5;                    // dB from the noise to where the sweep stops, at least: lower would stop on everything. A lower squelch only lets more be heard
const CLEAR_DB = 12;                     // dB over the noise in the sweep: no static, so it gets the whole wait, also if it has ended before it could be heard
const KSCOPE_LINE = -128;                // the lowest line KScope takes. Below that the page does the stopping: see find()
const KEEP_ON = 255;                     // for KScope: never sweep on by itself. It would start its wait again at every speck of static over the line
const HEARD_OF = 5, HEARD_LATE_MS = 400; // a signal is there while the middle one of this many levels, a second in all, is over the line. That notices its end this late
const SETTLE_LEVEL_MS = 300;             // the first levels at a stop are still those of the sweep
const UNSURE_MS = 2500, UNSURE_DB = 10, UNSURE_OWN_DB = 7, SIGNAL_MS = 60000;  // this near the static of a channel, or of one that is known, it looks once more after that long. Is it a signal, then that lasts
const HELD_MS = 15000, HELD_DB = 25;      // the same for any stop that lasts this long, unless it is this far over the static: what is known of the static can be wrong by more than UNSURE_DB
const FALSE_MS = 1200, DOUBT_MS = 10000; // how long to listen where there turns out to be no signal, and for find() to leave it alone
const LEFT_MS = 400;                     // the radio may still tell of the frequency it was on
const ASKED_MS = 800;                    // for the radio to go where it was told to. Until then it may still tell of another frequency
const PASS_MS = 10000;                   // Skip: until that frequency has been quiet for this long
const LEARN_SWEEPS = 3;                  // before the noise is known
const LINGER = 3;                        // seconds the radio waits after a signal before it sweeps on, until the user chooses
const LISTEN_OFFSET = 13;                // dB more that the radio reads while it listens than in a sweep, until it is measured
const MORE_DB = [-20, 40];               // what that can be
const MEASURE_MS = 2500;
// The offset changes with the noise. Once it is too low, static alone holds a frequency. So static this much longer than the wait after a signal, this steady and this
// near the noise is a reason to measure again; a real signal is found again right after it.
const DOUBTFUL_MS = 3500, DOUBTFUL_SPREAD = 4, DOUBTFUL_DB = 12, DOUBTED_MS = 60000;
const AROUND_MS = 5000;                  // at most, for showAround()
const VISIT_MS = 5000;                   // on the main screen's frequency, before the first sweep
const OPENING_LINE = -119;               // dBm, as the Signal meter reads: the manual squelch line that Computer sound opens with
const PAST_MS = 180000, PAST_ROW_MS = 500, PAST_GAP_MS = 4000;  // the waterfall: how far back it goes, and the time in one row
const PAST_ROWS = PAST_MS / PAST_ROW_MS + 1;
const PAST_LEAST = 5, PAST_FULL = 40;    // dB over the noise: from the first it is a signal and not a speck of noise, and the last has the hottest colour
const CIVIL_AIR_END = 13700000;          // KScope listens in AM by itself up to here
const LIVE_TEXT = 0.65, LEAST_CAP = 9;  // of the size of the radio's own characters, but no smaller than this many px
const LIVE_GRAPH = { top: 20, bottom: 27.6, fall: 28.4, end: { band: 58.4, list: 60.6 } };  // rows of the radio's screen, which has the same size. The squelch line is level with its buttons, and below a band is room for the − and + of the jump (move.js)
const LOW_TEXT = 2.2;  // below the waterfall, as large as the names in it
const PAST_LINE = [0.12, 0.4];  // how bright the thin line through the marks of one frequency is, from the oldest call to one just now
const FEW_CHANNELS = 8;  // with no more than this, each has its frequency below its column, and room for messages in it
const SAID_COLOUR = "#9fd0ff", SAID_ROW = 3, SAID_ROWS = 5, SAID_WIDE = 30;  // messages in the waterfall: rows for a line, lines at most, and how wide beside a frequency of a band
const NAMED_AGAIN = 8;  // rows between two of the same name in one column
const HEAT = [[0, [10, 32, 78]], [0.12, [58, 108, 205]], [0.3, [150, 205, 255]], [0.5, [255, 255, 255]], [0.7, [255, 226, 60]], [1, [255, 90, 40]]];

const senseName = (margin, before = " ") => { const name = Object.keys(SENSE_DB).find(n => SENSE_DB[n] === margin); return name ? before + name : ""; };
const middleOf = list => list.length ? [...list].sort((a, b) => a - b)[list.length >> 1] : null;
const between = (value, [low, high]) => Math.min(high, Math.max(low, value));

// The levels of one band as the radio sends them. first and step are in units of 10 Hz. Pure logic.
class Sweep {
  constructor({ first, step, count }) {
    Object.assign(this, { first, step, count, levels: Array(count).fill(null), noise: null, sweeps: 0 });
  }

  // As in KScope: steps of 8.33 kHz are exactly 25/3.
  units(k) { return this.first + (this.step === 833 ? Math.floor((2500 * k + 1) / 3) : k * this.step); }

  place(units) { return Math.round((units - this.first) / (this.step === 833 ? 2500 / 3 : this.step)); }

  // True at the end of a sweep.
  feed({ first, stride, levels, last }) {
    levels.forEach((level, i) => { if (first + i * stride < this.count) this.levels[first + i * stride] = level; });
    if (!last) return false;
    this.sweeps++;
    const now = middleOf(this.levels.filter(l => l !== null));
    if (now !== null) this.noise = this.noise === null || this.sweeps <= LEARN_SWEEPS ? now : this.noise + (now - this.noise) * 0.2;
    return true;
  }

  // dB that the noise there differs from `noise`. Only a list of channels knows that (channels.js).
  apart() { return 0; }

  // The strongest step at or beside this place.
  strongest(at, reach) {
    let best = null;
    for (let k = Math.max(0, at - reach); k <= Math.min(this.count - 1, at + reach); k++) {
      if (this.levels[k] !== null && (best === null || this.levels[k] > this.levels[best])) best = k;
    }
    return best;
  }

  // The signal at or beside this place, or the place itself if there is only noise.
  signalAt(at, reach) {
    const best = this.strongest(at, reach);
    return best !== null && this.noise !== null && this.levels[best] >= this.noise + 8 ? best : at;
  }

  // One that has only noise.
  quiet() {
    let best = null;
    this.levels.forEach((level, k) => { if (level !== null && (best === null || Math.abs(level - this.noise) < Math.abs(this.levels[best] - this.noise))) best = k; });
    return best;
  }
}

const live = {
  band: null,        // { first, count, step, mode, listen }: first in units of 10 Hz, the others as in a favourite
  list: null,        // { channels, listen, mode: AUTO or for all of them, groups, group } while it sweeps the radio's saved channels, and not the band: see channels.js
  told: [],          // the line the radio was last told for each of them
  on: false,         // the radio sweeps it, or has stopped on a signal in it
  sweep: null,
  phase: "",         // "learn" the noise, "measure" how much more it reads while listening, then "run"
  measuring: null,
  offsets: new Map(),
  steady: null,      // { units, from, got } of the stop it is at
  doubted: new Map(),  // units -> until when it isn't doubted again
  offset: LISTEN_OFFSET,
  kinds: new Map(),  // the same for channels: a kind of channel -> that number, and
  own: new Map(),    // a channel -> its own, learned from the static there
  unsure: new Map(), // a channel where it may have been static -> { more, sweeps }, until the sweep has passed there again
  asked: null,       // { units, at }: told to listen there in AM, and it hasn't answered yet
  sure: new Map(),   // a channel where it wasn't -> until when that counts
  margin: LIVE_MARGIN,
  linger: LINGER,
  fixedLines: { band: null, channels: null },  // see fixed
  overNoise: null,   // dB from the noise to a manual line, while another group of channels is started
  line: null,        // the squelch
  stopLine: null,    // where the sweep stops, which the radio was last told: the same, but not in the noise
  opening: null,     // { level } in dBm as the Signal meter reads: the manual squelch line to set once the noise is known
  sweptAt: null,     // when the last sweep ended, or this one was begun
  current: null,     // the frequency listened to in the band
  wanted: null,      // the same, if the user chose it: the radio then stays there
  found: null,       // { at, heard, got, asked } while it is where the sweep stopped: when the signal was last there, if it ever was, the last levels, if the page asked for it, and clear: if the sweep found more than static can be
  left: null,        // { units, at }: where it was last, and until when
  passed: new Map(), // Skip: units -> when a signal was last seen there
  doubts: new Map(), // frequencies where find() heard nothing, and until when it leaves them alone
  visiting: 0,       // the timer of visit(), while it is there
  muted: false,      // it is on a locked out frequency, and about to leave
  skips: new Set(),  // frequencies the radio skips
  pointer: null,     // where the mouse is, 0 to 1
  jump: null,        // how far ▲ and ▼ move the band, in units of 10 Hz: half its width until the user changes it, as on the radio
  scale: null,
  drawing: false,

  get staying() { return this.on && this.wanted !== null && !this.visiting; },
  get open() { return !!link.app && !this.muted && this.current !== null && (this.line === null || (link.app.level ?? -160) >= this.heardLine + this.stopLine - this.line - 2); },
  // Is it played? With a squelch in the noise that is more than what counts as a signal.
  get audible() { return this.open || (!!link.app && !this.muted && this.current !== null && (this.wideOpen || (link.app.level ?? -160) >= this.heardLine - 2)); },
  get wideOpen() { return this.line !== null && (this.fixed !== null ? this.fixed <= this.lowest : this.margin <= LIVE_MARGINS[0]); },
  // At a stop: a signal, the wait after it, or nothing but static.
  get stopText() {
    const { found } = this, now = performance.now();
    if (found?.most === undefined || found.lastAt === found.at) return "LISTENING";
    return found.heard || found.clear ? `WAIT ${Math.max(1, Math.ceil((found.at + this.linger * 1000 - now) / 1000))} s` : "ONLY STATIC";
  },
  // The line as levels read while listening, like the Signal meter.
  get heardLine() { return this.line === null ? null : this.line + Math.round(this.current === null ? this.offset : this.moreAt(this.current)); },
  // dB from a level in the sweep to the same while listening. On the radio static was 9 more to 8 less, by channel.
  moreAt(units) { return this.list ? this.sweep.apart(units) + (this.own.get(this.ownKey(units)) ?? this.kinds.get(this.kindOf(units)) ?? this.offset) : this.offset; },
  ownKey(units) { return [units, ...this.receiver].join(); },
  kindOf(units) { return [this.modeAt(units), units < CIVIL_AIR_END * 1.3, units < UPPER_INPUT, ...this.receiver].join(); },
  // The line in dBm when it doesn't follow the noise, or null. For channels it is on the evened out levels: each keeps its own place above its noise.
  get fixed() { return this.fixedLines[this.list ? "channels" : "band"]; },
  set fixed(line) { this.fixedLines[this.list ? "channels" : "band"] = line; },
  get stepUnits() { return this.list ? 833 : Math.round(Number(this.band.step) * 100); },
  get wait() { return this.sweep.count > 256 && !this.list ? 1 : 2; },  // ms more on each step
  get width() { return this.list ? (this.list.mode === "USB" ? "6.25" : this.list.listen) : LIVE_FILTERS[this.band.mode][this.band.listen] ? this.band.listen : "6.25"; },  // kHz: USB has only one
  get receiver() { return !this.list ? LIVE_FILTERS[this.band.mode][this.width] : this.list.mode === "AUTO" ? [0, LIVE_FILTERS.FM[this.width][1]] : LIVE_FILTERS[this.list.mode][this.width]; },  // 0: AM on the airband, else FM
  modeAt(units) { return this.list && this.list.mode !== "AUTO" ? this.list.mode : this.list ? (inAirband(units) ? "AM" : "FM") : this.band.mode; },
  get countText() { const { length } = this.list.channels; return `${length} channel${length === 1 ? "" : "s"}`; },
  get what() { return this.list ? `your ${this.countText}${this.list.groups.length < 2 ? "" : ` in ${this.list.group.name}`}` : `${this.range()} MHz`; },

  // ---- The band ----

  // Keeps it inside what the radio can tune, and on the 8.33 kHz channels.
  fit({ first, count, step, mode, listen }) {
    const size = Math.round(Number(step) * 100), width = count * size;
    first = between(Math.round(first), [KSCOPE_LOWEST, KSCOPE_HIGHEST - width]);
    if (size === 833) first = Math.floor((2500 * Math.round(first * 3 / 2500) + 1) / 3);
    return { first, count, step, mode, listen };
  },

  range(band = this.band) {
    const width = band.count * Number(band.step) * 100;
    return `${(band.first / 1e5).toFixed(3)}–${((band.first + width) / 1e5).toFixed(3)}`;
  },

  start(band = this.band) {
    if (!link.app) throw new Error("click Start under Computer sound first");
    if (!band) throw new Error("click one of your favourite bands");
    const next = this.fit(band);
    if (![0, 1, 2].some(n => kscopeTunes(next.first + n * next.count * Number(next.step) * 50))) throw new Error("KScope can't receive that band");
    if (!this.band || next.count !== this.band.count || next.step !== this.band.step) this.jump = null;
    this.band = next;
    this.list = null;
    this.fixedLines.channels = null;
    followMode(next);
    this.jump ??= Math.floor(next.count * this.stepUnits / 2);
    this.sweep = new Sweep({ first: next.first, step: this.stepUnits, count: next.count });
    this.begin($("soundRaw").checked && next.mode === "FM");
    link.sendApp(KSCOPE.range(next.first, this.stepUnits, next.count, this.wait));
    this.remember();
    this.show();
    return `${this.range()} MHz`;
  },

  // What a band and the channels have in common.
  begin(raw = false) {
    Object.assign(this, { on: true, phase: "learn", measuring: null, line: null, stopLine: null, wanted: null, scale: null, sweptAt: performance.now() });
    this.leave();
    this.passed.clear();
    this.locks();
    sound.on = false;  // an FM station, or a frequency from the panel
    openPlayer().catch(error => saySound(error.message, true));
    // It doesn't stop on anything until the noise is known.
    link.sendApp(KSCOPE.stop(), KSCOPE.receiver(...this.receiver), KSCOPE.speaker(false), KSCOPE.sound(raw ? 2 : 1, raw), KSCOPE.rule(-30, false, KEEP_ON, 0));
  },

  startChannels(list = this.list) {
    if (!link.app) throw new Error("click Scan my channels first");
    const { channels } = list, sweep = new ChannelSweep(channels, list.group?.constant);
    this.unsure.clear();
    // Another group has other noise, so a manual line keeps its distance from that.
    if (this.list && this.fixed !== null && this.phase === "run" && this.sweep.noise !== null) this.overNoise = this.fixed - this.sweep.noise;
    Object.assign(this, { list, sweep, told: [] });
    if (!packets) $("soundMode").value = "auto";
    this.begin();
    sendInTurn([[], ...tickFrames(channels), KSCOPE.startChannels(this.wait, channels.length, "MY CHANNELS")], () => this.sweep === sweep && this.on);
    this.show();
  },

  // What it swept last.
  again() { return this.list ? this.startChannels() : this.start(); },

  remember() { localStorage.setItem(LIVE_STORE, JSON.stringify({ band: this.band, margin: this.margin })); },

  // ---- What the radio sends ----

  points(points) {
    if (!this.on || !this.sweep || points.list !== !!this.list) return;
    const whole = this.sweep.feed(points);
    this.checkClear();
    if (whole) {
      if (this.sweep.noise !== null) notePast(this.sweep, this.sweptAt);
      this.sweptAt = performance.now();
      if (this.phase === "learn" && this.sweep.sweeps >= LEARN_SWEEPS && this.sweep.noise !== null) this.measure();
      else if (this.phase === "run") { this.setLine(); this.checkPassed(); this.checkUnsure(); this.find(); }
    }
    this.draw();
  },

  // Listens to a quiet step for a moment, without sound, because the radio reads more then than in a sweep.
  measure() {
    if (this.list) return this.measureKinds();
    const key = [...this.receiver, this.wait, (this.list ? this.sweep.first : this.band.first) < 28000000, !!this.list].join(), known = this.offsets.get(key);
    if (known !== undefined) return this.run(known);
    const at = this.sweep.quiet();
    this.phase = "measure";
    this.measuring = { key, units: this.sweep.units(at), low: this.sweep.levels[at] + this.sweep.apart(this.sweep.units(at)), got: [], until: performance.now() + MEASURE_MS };
    link.sendApp(KSCOPE.listen(this.measuring.units, this.modeAt(this.measuring.units) === "AM"));
  },

  // One quiet channel of each kind (none if all of them have a signal), and the rest is learned on the way.
  measureKinds() {
    const { channels } = this.list, { floors, raw } = this.sweep, kinds = new Map();
    channels.forEach(({ units }, k) => {
      const kind = this.kindOf(units), over = raw[k] === null ? Infinity : Math.abs(raw[k] - floors[k]);
      if (!this.kinds.has(kind) && !this.barred(units) && over < NOISIER && !(kinds.get(kind)?.over <= over)) kinds.set(kind, { units, over, low: floors[k] });
    });
    const [next] = kinds;
    if (!next) {
      link.sendApp(KSCOPE.resume());
      return this.run(Math.round(middleOf(channels.map(({ units }) => this.kinds.get(this.kindOf(units)) ?? LISTEN_OFFSET))));
    }
    const [kind, { units, low }] = next;
    this.phase = "measure";
    this.measuring = { kind, units, low, got: [], until: performance.now() + MEASURE_MS };
    link.sendApp(KSCOPE.listen(units, this.modeAt(units) === "AM"));
  },

  // What a stop tells of the static on that channel. most: the highest of its levels.
  learnStatic(units, level, { heard, most }) {
    const more = level - this.sweep.noise - this.sweep.apart(units), less = level <= this.sweep.noise + this.moreAt(units) - 3;
    if (less || (heard && most - level >= 6)) this.setOwn(units, more); else this.unsure.set(units, { more, sweeps: this.sweep.sweeps });
  },

  nearStatic(units, level, near = this.own.has(this.ownKey(units)) ? UNSURE_OWN_DB : UNSURE_DB) {
    return !(this.sure.get(units) > performance.now()) && level - this.sweep.noise - this.moreAt(units) < near;
  },

  // Sweeps on. Does it stop there again at once, then there is a weak signal; else that was the static there.
  lookAgain(units, level) {
    this.unsure.set(units, { more: level - this.sweep.noise - this.sweep.apart(units), sweeps: this.sweep.sweeps });
    this.leave();
    this.left = { units, at: performance.now() };
    link.sendApp(KSCOPE.resume());
  },

  setOwn(units, more) {
    const key = this.ownKey(units), was = this.own.get(key);
    this.own.set(key, between(was === undefined || more < was - 3 ? more : was + (more - was) * 0.4, MORE_DB));
    const kind = this.kindOf(units), known = this.list.channels.filter(c => this.kindOf(c.units) === kind).map(c => this.own.get(this.ownKey(c.units))).filter(m => m !== undefined);
    if (known.length >= 3) this.kinds.set(kind, middleOf(known));
  },

  measured(app) {
    const { key, kind, units, low, got, until } = this.measuring;
    if (app.listening && app.units === units && app.level !== null) got.push(app.level);
    if (got.length < 5 && performance.now() < until) return;
    // The first two are from before it had settled.
    const level = got.length >= 4 ? middleOf(got.slice(2)) : null, offset = level === null ? LISTEN_OFFSET : between(Math.round(level - low), MORE_DB);
    if (this.list) {
      this.kinds.set(kind, offset);
      return this.measureKinds();
    }
    if (level !== null) this.offsets.set(key, offset);
    link.sendApp(KSCOPE.resume());
    if (this.fixed !== null) this.fixed += this.offset - offset;  // a manual line stays at the same dBm as shown
    this.run(offset);
  },

  // Is it static that holds this frequency? Then the offset is measured again, and the sweep goes on.
  checkStatic(app) {
    if (this.list || this.wanted !== null || sound.byHand || this.muted || app.level === null || this.sweep.noise === null) return;
    const now = performance.now();
    if (this.steady?.units !== app.units) this.steady = { units: app.units, from: now, got: [] };
    const { from, got } = this.steady;
    const long = this.linger * 1000 + DOUBTFUL_MS;
    got.push({ level: app.level, at: now });
    while (got[0].at < now - long) got.shift();
    if (now - from < long || this.doubted.get(app.units) > now) return;
    const levels = got.map(g => g.level), level = middleOf(levels);
    if (Math.max(...levels) - Math.min(...levels) > DOUBTFUL_SPREAD || level > this.sweep.noise + this.moreAt(app.units) + DOUBTFUL_DB) return;
    this.doubted.set(app.units, now + DOUBTED_MS);
    this.offsets.clear();
    this.leave();
    this.measure();
  },

  run(offset) {
    Object.assign(this, { offset, phase: "run", measuring: null });
    if (this.opening && !this.list && this.sweep.noise !== null) {
      // Where there is more noise than that, automatic stays on: it would stop on everything.
      const line = this.opening.level - offset;
      if (line >= this.leastStop - 2) this.setFixed(line);
      this.opening = null;
    }
    if (this.list && this.fixed !== null && this.overNoise !== null && this.sweep.noise !== null) this.setFixed(this.sweep.noise + this.overNoise);
    this.overNoise = null;
    this.setLine(true);
  },

  // Stops on a signal that is above the line but too weak for KScope's own stop.
  find() {
    if (this.list || this.line === null || this.stopLine >= KSCOPE_LINE || this.current !== null || this.sweep.noise === null) return;
    const { levels } = this.sweep, now = performance.now();
    let best = null;
    levels.forEach((level, k) => {
      if (level === null || level < this.stopLine || (best !== null && level <= levels[best])) return;
      const units = this.sweep.units(k);
      if (kscopeTunes(units) && !(this.doubts.get(units) > now) && !this.barred(units)) best = k;
    });
    if (best === null || levels[best] >= KSCOPE_LINE) return;
    const units = this.sweep.units(best);
    this.found = { at: now, heard: false, got: [], asked: true };
    link.sendApp(KSCOPE.receiver(...this.receiver), KSCOPE.listen(units, this.band.mode === "AM"));
    this.arrive(units);
  },

  // Sweeps on when that signal has gone.
  checkFound() {
    const now = performance.now(), { found, current } = this;
    if (now - (found.from ??= now) < SETTLE_LEVEL_MS) return;
    found.got.push(link.app.level ?? -160);
    if (found.got.length > HEARD_OF) found.got.shift();
    const level = middleOf(found.got), settled = found.got.length > HEARD_OF / 2;
    if (settled) found.most = Math.max(level, found.most ?? -200);
    found.lastAt = now;
    if (settled && level >= this.heardLine + this.stopLine - this.line - between((this.stopLine - this.sweep.noise - 5) / 2, [0, 2])) Object.assign(found, { at: now, heard: true });
    // Only while it is still there, and not before the wait is over: a weak call isn't cut off for this sooner than for its end.
    if (this.list && found.heard && found.at === now && now - found.from > Math.max(UNSURE_MS, this.linger * 1000) + (found.clear ? UNSURE_MS : 0) && this.nearStatic(current, found.most)) return this.lookAgain(current, level);
    // By the level now, not the highest: static can also hold it after a strong call.
    if (this.list && found.heard && found.at === now && now - found.from > Math.max(HELD_MS, this.linger * 1000) && this.nearStatic(current, level, HELD_DB)) return this.lookAgain(current, level);
    if (now - found.at < (found.heard ? this.linger * 1000 - HEARD_LATE_MS : found.clear ? this.linger * 1000 : FALSE_MS)) return;
    if (!found.heard && !found.clear) this.doubts.set(current, now + DOUBT_MS);
    if (this.list && settled && this.shows(current)) this.learnStatic(current, level, found);
    this.leave();
    this.left = { units: current, at: now };
    link.sendApp(KSCOPE.resume());
  },

  // Did the sweep find more there than static can be? Then a call that ended at once gets the whole wait too.
  checkClear() {
    if (!this.found || this.current === null || this.phase !== "run" || this.sweep.noise === null) return;
    this.found.clear ||= (this.sweep.levels[this.sweep.place(this.current)] ?? -160) >= this.sweep.noise + CLEAR_DB;
  },

  // Locked out, or skipped for now.
  barred(units) {
    return !!lockoutFor(units, this.stepUnits) || [...this.passed.keys()].some(other => Math.abs(other - units) <= (this.list ? 0 : this.stepUnits * 1.5));
  },

  // The Skip button: sweeps on, and doesn't stop there again until that signal has ended.
  pass() {
    const units = this.current;
    if (units === null) throw new Error("There is no signal to skip now");
    if (!this.shows(units) || this.line === null) return this.back();
    this.passed.set(units, performance.now());
    this.wanted = null;
    this.leave();
    this.left = { units, at: performance.now() };
    link.sendApp(KSCOPE.skip());
    return `Skipped ${(this.list && whoIsOn(units, this.modeAt(units), this.stepUnits)) || `${soundMhz(units)} MHz`}. It comes back once it has been quiet for ${PASS_MS / 1000} seconds`;
  },

  // After a whole sweep without a stop there, it was static.
  checkUnsure() {
    for (const [units, { more, sweeps }] of [...this.unsure]) {
      if (this.sweep.sweeps < sweeps + 2) continue;
      this.unsure.delete(units);
      if (this.list && this.shows(units)) this.setOwn(units, more);
    }
  },

  checkPassed() {
    const now = performance.now(), { size } = this.passed;
    for (const [units, last] of [...this.passed]) {
      const k = this.sweep.place(units), near = this.list ? k : this.sweep.strongest(k, 1);
      if ((this.sweep.levels[near] ?? -160) >= (this.stopLine ?? 0)) this.passed.set(units, now);
      else if (now - last > PASS_MS) this.passed.delete(units);
    }
    if (this.passed.size !== size) this.locks();
  },

  // The squelch line follows the noise, and the radio is told when that makes a difference.
  setLine(now = false) {
    if (this.phase !== "run" || this.sweep.noise === null) return;
    const line = Math.round(between(this.fixed !== null ? Math.max(this.fixed, this.lowest) : this.sweep.noise + this.margin, LIVE_LINES)), stopLine = Math.max(line, this.leastStop);
    if (this.list) return this.setLines(line, stopLine, now);
    if (!now && this.line !== null && Math.abs(line - this.line) < 2 && Math.abs(stopLine - this.stopLine) < 2) return;
    Object.assign(this, { line, stopLine });
    link.sendApp(KSCOPE.rule(Math.max(stopLine, KSCOPE_LINE), true, KEEP_ON, this.offset));
    showSquelch();
    this.draw();
  },

  // The same for channels: each has its own line, by its place in the sweep.
  setLines(line, stopLine, now) {
    const { sweep } = this, first = !this.told.length, changed = new Set();
    sweep.channels.forEach(({ units }, k) => {
      const wanted = this.barred(units) ? CHANNEL_SKIPPED : between(Math.round(stopLine + sweep.apart(units)) + 160, [1, CHANNEL_SKIPPED - 1]), was = this.told[k];
      if (was === wanted || (!now && was !== undefined && was !== CHANNEL_SKIPPED && wanted !== CHANNEL_SKIPPED && Math.abs(was - wanted) < 2)) return;
      this.told[k] = wanted;
      changed.add(Math.floor(k / LINES_AT_ONCE));
    });
    const rule = KSCOPE.rule(Math.max(stopLine, KSCOPE_LINE), true, KEEP_ON, this.offset), frames = [...changed].map(n => KSCOPE.lines(n * LINES_AT_ONCE, this.told.slice(n * LINES_AT_ONCE, (n + 1) * LINES_AT_ONCE)));
    Object.assign(this, { line, stopLine });
    if (first || now || frames.length) sendInTurn([...frames, rule], () => this.sweep === sweep && this.on);
    showSquelch();
    this.draw();
  },

  state(app) {
    if (!this.on) return;
    if (this.phase === "measure") return this.measured(app);
    if (!app.listening) {
      if (this.current !== null && !((this.wanted !== null || this.found?.asked) && performance.now() - sound.startedAt < 1000)) { this.wanted = null; this.leave(); }
      return;
    }
    if (this.phase !== "run") return;  // from before it was started again
    if (this.current === null && this.left?.units === app.units && performance.now() - this.left.at < LEFT_MS) return;
    // Answering such a report with another request would send the two of them to and fro between two channels for ever.
    if (this.asked && app.units !== this.asked.units && performance.now() - this.asked.at < ASKED_MS) return;
    this.asked = null;
    if (app.units !== this.current) this.arrive(app.units);
    const at = this.sweep.place(app.units);
    const level = app.level === null ? null : app.level - this.moreAt(app.units);  // as in a sweep
    if (level !== null && at >= 0 && at < this.sweep.count) this.sweep.levels[at] = Math.max(level, this.sweep.noise ?? -160);
    if (this.sweep.noise !== null && this.open) noteCall(app.units, Math.max(PAST_LEAST, level - this.sweep.noise));
    if (this.found) this.checkFound();
    if (this.current !== null) this.checkStatic(app);
    if (this.current === null) return;
    $("rx").classList.toggle("on", this.open);
    if (heard && !this.muted && heard.now !== (this.wanted === null || this.open)) { heard.now = !heard.now; showNames(); }
    this.draw();
  },

  arrive(units) {
    this.current = units;
    if (this.unsure.delete(units)) this.sure.set(units, performance.now() + SIGNAL_MS);  // the sweep finds something there again
    const mode = this.modeAt(units);
    this.muted = this.wanted === null && this.barred(units);
    if (this.muted) return link.sendApp(KSCOPE.skip());
    if (this.wanted === null) this.found ??= { at: performance.now(), heard: false, got: [], asked: false };
    this.checkClear();
    if (this.list?.mode === "AUTO" && mode === "AM" && units > CIVIL_AIR_END && this.wanted === null) {  // there KScope chooses FM by itself
      this.found.asked = true;
      this.asked = { units, at: performance.now() };
      link.sendApp(KSCOPE.listen(units, true));
    }
    Object.assign(sound, { on: true, units, lastAt: performance.now(), startedAt: performance.now(), lost: 0 });
    if (!sound.byHand) sound.mode = mode;
    if (document.activeElement !== $("soundMhz")) $("soundMhz").value = soundMhz(units);
    heard = { units, step: this.stepUnits, mode: sound.mode === "WFM" ? "FM" : sound.mode, now: true, at: new Date(),
      stations: mergeSites(stationsOn(units, sound.mode === "WFM" ? "FM" : sound.mode, this.stepUnits)) };
    showNames();
    this.show();
  },

  // It has gone back to sweeping.
  leave() {
    const was = this.current;
    this.endVisit();
    if (this.found && was !== null && this.sweep) this.sweep.levels[this.sweep.place(was)] = this.sweep.noise;  // so that it isn't found again before it is measured again
    this.found = this.steady = this.asked = null;
    this.current = null;
    this.sweptAt = performance.now();
    this.muted = false;
    if (sound.byHand && this.on) link.sendApp(KSCOPE.receiver(...this.receiver));
    sound.byHand = false;
    if (was === null) return;
    sound.on = false;
    clearLevel();
    $("rx").classList.remove("on");
    if (heard) { heard.now = false; showNames(); }
    this.show();
  },

  skipped(units) {
    this.skips.add(units);
    if (this.list) this.told[this.sweep.place(units)] = CHANNEL_SKIPPED;
  },

  // ---- What the user does ----

  // Stays on a frequency. byHand: typed in the panel, which has its own way to listen.
  stay(units, byHand = false) {
    this.endVisit();
    this.found = null;
    if (this.phase !== "run") this.run(LISTEN_OFFSET);  // before the noise was known: as good as it is
    this.wanted = units;
    sound.byHand = byHand;
    sound.startedAt = performance.now();
    this.current = null;
    if (!byHand) link.sendApp(KSCOPE.receiver(...this.receiver), KSCOPE.listen(units, this.modeAt(units) === "AM"));
    this.arrive(units);
  },

  shows(units) { return this.on && this.sweep.place(units) >= 0 && this.sweep.place(units) < this.sweep.count; },

  // Draws the band around a frequency, until the noise is known. Then the picture is there before stay(), which sweeps no more.
  async showAround(units) {
    const { band } = this, width = band ? band.count * this.stepUnits : 0;
    this.start(band && units >= band.first && units < band.first + width ? band : bandAround(units));
    const { sweep } = this;
    for (const until = performance.now() + AROUND_MS; this.on && this.sweep === sweep && (this.phase !== "run" || this.sweep.noise === null) && performance.now() < until;) await sleep(50);
  },

  // Listens there for a moment, and then sweeps, unless the user does something first.
  visit(units) {
    this.stay(units);
    this.visiting = setTimeout(() => this.again(), VISIT_MS);
    showNames();
    this.show();
  },

  endVisit() {
    clearTimeout(this.visiting);
    this.visiting = 0;
  },

  back() {
    if (!this.on || this.line === null) return this.again();  // or the noise isn't known yet
    this.wanted = null;
    this.leave();
    link.sendApp(KSCOPE.resume());
    this.show();
  },

  hold() {
    if (this.staying || !this.on) this.back();
    else if (heard && this.sweep && this.sweep.place(heard.units) >= 0 && this.sweep.place(heard.units) < this.sweep.count) this.stay(heard.units);
    showNames();
  },

  // The lockouts have changed: leave a frequency that is now locked, and let the radio stop again on the others.
  locks() {
    for (const units of [...this.skips]) {
      if (lockoutFor(units, 0) || this.barred(units)) continue;
      this.skips.delete(units);
      link.sendApp(KSCOPE.unskip(units));
    }
    if (this.on && this.current !== null && !this.muted && lockoutFor(this.current, this.stepUnits)) {
      this.wanted = null;
      this.leave();
      link.sendApp(KSCOPE.skip());
    }
    if (this.on && this.list) this.setLine();
  },

  // Stays on the next channel of the list.
  stepChannel(way) {
    const { count } = this.sweep, from = this.current ?? heard?.units, at = this.sweep.place(from), units = this.sweep.units(at < 0 ? 0 : (at + way + count) % count);
    this.stay(units);
    return `${whoIsOn(units, this.modeAt(units), this.stepUnits)}, ${soundMhz(units)} MHz`;
  },

  // An FM broadcast station, in units of 0.1 MHz. The radio has a second receiver for those, and doesn't sweep meanwhile.
  async playFm(units) {
    this.halt();
    sound.byHand = false;
    await openPlayer();
    Object.assign(sound, { on: true, units: units * 1e4, mode: "FM", lastAt: performance.now(), startedAt: performance.now(), lost: 0 });
    link.sendApp(KSCOPE.stop(), KSCOPE.speaker(false), KSCOPE.sound(1, false), KSCOPE.fm(units));
    this.show();
    return `Playing ${fmMhz(units)} MHz on this computer`;
  },

  // Forgets the sweep, without telling the radio.
  halt() {
    this.leave();
    Object.assign(this, { on: false, phase: "", measuring: null, wanted: null });
  },

  // ---- The same calls as QuickKeys ----

  async openBand(band) {
    const { from, count, step, mode, listen } = band;
    const squelch = band.live ?? { auto: false, level: OPENING_LINE };
    this.list = null;
    Object.assign(this, { fixed: null, opening: squelch.auto ? null : squelch });
    if (squelch.auto) this.margin = between(squelch.margin, LIVE_MARGINS);
    const range = this.start({ first: Math.round(Number(from) * 1e5), count, step, mode, listen });
    // Sound at once: the frequency heard there last, or the middle.
    const inBand = [...past.calls, ...activity.calls].map(call => this.sweep.place(call.units)).find(k => k >= 0 && k < count);
    const units = this.sweep.units(inBand ?? count >> 1);
    if (!kscopeTunes(units)) return `${band.name}: ${range}`;
    this.visit(units);
    return `${band.name}: ${soundMhz(units)} MHz for ${VISIT_MS / 1000} seconds, then the sweep`;
  },

  async readBand() {
    if (this.list) throw new Error("Your channels are saved in the radio already. A favourite is for a band: click Spectrum with PC Sound first");
    if (!this.band) throw new Error("There is no band to save yet");
    const { first, count, step, mode, listen } = this.band;
    if (!SPECTRUM_COUNTS.includes(count)) throw new Error("A favourite can have up to 128 steps, because the radio's own spectrum can't show more. Click − at the top left first");
    return { from: (first / 1e5).toFixed(5).replace(/(\.\d+?)0+$/, "$1"), count, step, mode, listen, squelch: { auto: true, sense: "NORM" },
      live: this.fixed !== null ? { auto: false, level: this.fixed + this.offset } : this.opening ? { auto: false, level: this.opening.level } : { auto: true, margin: this.margin } };
  },

  async move(next) {
    this.needBand();
    let by = 0;
    for (let more = next(); more; more = next()) by += more;
    return this.start({ ...this.band, first: this.band.first + by });
  },

  async resize(next) {
    this.needBand();
    const middle = this.band.first + this.band.count * this.stepUnits / 2, band = { ...this.band };
    let text = "";
    for (let change = next(); change; change = next()) {
      const { what, by } = change, values = what === "count" ? LIVE_COUNTS : SPECTRUM_STEPS.filter(s => Number(s) >= 2.5);
      const wanted = values[values.indexOf(band[what]) + by], say = value => what === "count" ? `${value} steps` : `${Number(value)}k step`;
      text = wanted === undefined ? `${say(band[what])} is the ${by < 0 ? "smallest" : "largest"}` : say(wanted);
      band[what] = wanted ?? band[what];
    }
    this.start({ ...band, first: middle - band.count * Math.round(Number(band.step) * 100) / 2 });
    return `${text}, ${(middle / 1e5).toFixed(3)} MHz in the middle`;
  },

  async nudge(what, by) {
    if (this.list) {
      const { current } = this;
      let text;
      if (what === "mode") {
        const modes = ["AUTO", ...Object.keys(LIVE_FILTERS)];
        this.list.mode = modes[(modes.indexOf(this.list.mode) + 1) % modes.length];
        text = this.list.mode === "AUTO" ? "Auto: AM on the aircraft bands, FM on the others" : `${this.list.mode} on all of these channels`;
      } else {
        if (this.list.mode === "USB") return "USB is always 6.25k here";
        const values = Object.keys(LIVE_FILTERS.FM).sort((a, b) => a - b), wanted = values[values.indexOf(this.width) + by];
        if (!wanted) return `${this.width}k is the ${by < 0 ? "narrowest" : "widest"}`;
        this.list.listen = wanted;
        text = `${wanted}k bandwidth`;
      }
      if (current === null) this.startChannels();
      else if (this.staying) this.stay(current);
      else {  // the signal it is on now goes on, another way
        this.found = { at: performance.now(), heard: !!this.found?.heard, got: [], asked: true };
        link.sendApp(KSCOPE.receiver(...this.receiver), KSCOPE.listen(current, this.modeAt(current) === "AM"));
        this.arrive(current);
      }
      return text;
    }
    this.needBand();
    const band = { ...this.band }, staying = this.staying ? this.current : null;
    let text;
    if (what === "mode") {
      const modes = Object.keys(LIVE_FILTERS);
      text = band.mode = modes[(modes.indexOf(band.mode) + 1) % modes.length];
    } else {
      if (band.mode === "USB") return "USB is always 6.25k here";
      const values = ["6.25", "12.5", "25"], wanted = values[values.indexOf(band.listen) + by];
      if (!wanted) return `${band.listen}k is the ${by < 0 ? "narrowest" : "widest"}`;
      band.listen = wanted;
      text = `${wanted}k bandwidth`;
    }
    if (staying === null) this.start(band);
    else {
      this.band = this.fit(band);
      followMode(this.band);
      this.remember();
      this.stay(staying);
    }
    return text;
  },

  async shiftSquelch(next) {
    let by = 0;
    for (let more = next(); more; more = next()) by += more;
    this.needSweep();
    if (!this.list) this.opening = null;
    if (this.fixed !== null) this.setFixed(this.fixed + by); else this.margin = between(this.margin + by, LIVE_MARGINS);
    this.setLine(true);
    this.remember();
    this.draw();
    return this.squelchText();
  },

  // A manual line can go down to where all is played; the sweep keeps stopping a little above the noise.
  get lowest() { return Math.max(LIVE_LINES[0], Math.ceil((this.sweep?.noise ?? -160) + LIVE_MARGINS[0])); },
  get leastStop() { return Math.max(LIVE_LINES[0], Math.ceil((this.sweep?.noise ?? -160) + LEAST_LINE)); },
  setFixed(line) { this.fixed = between(Math.round(line), [this.lowest, LIVE_LINES[1]]); },

  // Automatic follows the noise; manual leaves the line where it is.
  async squelchMode() {
    this.needSweep();
    if (this.fixed !== null) this.fixed = null;
    else if (this.line === null) throw new Error("The noise isn't known yet, so wait a moment");
    else this.fixed = this.line;
    this.setLine(true);
    this.draw();
    return this.squelchText();
  },

  // The radio's three names for how far automatic stays above the noise, in turn. From manual it first goes back to automatic.
  async nextSense() {
    this.needSweep();
    if (!this.list) this.opening = null;
    if (this.fixed !== null) this.fixed = null;
    else this.margin = Object.values(SENSE_DB).find(db => db < this.margin) ?? SENSE_DB.WEAK;
    this.setLine(true);
    this.remember();
    this.draw();
    return this.squelchText();
  },

  // As on the radio: four steps more or less.
  async jumpSize(by) {
    this.needBand();
    const [least, most] = JUMP_RANGE.map(kHz => kHz * 100), now = this.jump ?? Math.floor(this.band.count * this.stepUnits / 2), text = units => `${(units / 100).toFixed(2)}k`;
    if (by < 0 ? now <= least : now >= most) return `±${text(now)} is the ${by < 0 ? "smallest" : "largest"}`;
    this.jump = Math.max(this.stepUnits, now + by * 4 * this.stepUnits);
    this.draw();
    return `▲ and ▼ now move ${text(this.jump)}`;
  },

  squelchText() {
    if (this.wideOpen) return "Squelch open: you hear everything it stops on, static too";
    const inNoise = this.line !== null && this.line < this.leastStop ? ", in the noise: you hear some static" : "";
    if (this.fixed === null) return `Automatic squelch${senseName(this.margin)}, ${Math.abs(this.margin)} dB ${this.margin < 0 ? "below" : "above"} the noise${inNoise}`;
    return `Manual squelch, ${this.heardLine} dBm${inNoise}`;
  },

  needBand() {
    if (this.list) throw new Error("That is for a band. Click Spectrum with PC Sound first");
    this.needSweep();
  },
  needSweep() { if (!this.band && !this.list) throw new Error("Click one of your favourite bands first"); },

  // ---- On the page ----

  // What the panels say. Called whenever something other than the levels has changed.
  show() {
    $("screenBox").classList.toggle("channels", !!this.list);
    showGroups();
    showSkip();
    showSound();
    this.draw();
  },

  // KScope has come or gone.
  changed() {
    this.skips.clear();
    Object.assign(this, { opening: link.app ? { level: OPENING_LINE } : null, fixedLines: { band: null, channels: null }, overNoise: null });
    if (!link.app) { this.halt(); this.list = null; $("screenBox").classList.remove("channels"); showGroups(); }
    $("screen").hidden = !!link.app;
    $("live").hidden = !link.app;
    $("skip").hidden = !link.app;
    showSkip();
    for (const id of ["names", "controls", "moveUp", "moveDown"]) $(id).hidden = !link.app;
    if (link.app && heard) { heard.now = false; showNames(); }
    showBands();
    update();
  },

  draw() {
    if (this.drawing || !link.app) return;
    this.drawing = true;
    requestAnimationFrame(() => { this.drawing = false; if (link.app) drawLive($("live"), this); });
  },
};
// `live.band` is the band shown, so the call that opens a favourite has another name there.
const liveKeys = { band: band => live.openBand(band), ...Object.fromEntries(["readBand", "move", "resize", "nudge", "shiftSquelch", "squelchMode", "nextSense", "jumpSize"].map(name => [name, (...rest) => live[name](...rest)])) };

try {
  const { band, margin } = JSON.parse(localStorage.getItem(LIVE_STORE)) ?? {};
  if (Number.isInteger(margin)) live.margin = between(margin, LIVE_MARGINS);
  if (Number.isFinite(band?.first) && LIVE_COUNTS.includes(band.count) && SPECTRUM_STEPS.includes(band.step) && LIVE_FILTERS[band.mode] && ["25", "12.5", "6.25"].includes(band.listen)) live.band = live.fit(band);
} catch {}  // what was stored can't be read

function showSkip() {
  $("skip").classList.toggle("waiting", live.current === null);
  $("skip").disabled = live.current === null;
}
$("skip").addEventListener("click", async event => {
  event.currentTarget.blur();
  const { ok, text } = await runLive(() => live.pass());
  sayQuick(text, ok);
  $("quickDetails").hidden = true;
});

// Runs a button's action like Tuner.run.
async function runLive(action) {
  try {
    const text = await action();
    return { ok: true, text: typeof text === "string" ? text : "" };
  } catch (error) {
    return { ok: false, text: error.message };
  }
}

// The band the radio's own screen is on, before KScope takes over: its spectrum, or 128 steps round the main screen's frequency.
function bandBefore(screen) {
  if (!isSpectrum(screen)) return null;
  const { start, count, step, mode, listen } = readSpectrum(screen);
  return start && count && Number(step) >= 2.5 && mode && listen ? { first: Math.round(Number(start) * 1e5), count, step, mode, listen } : null;
}

function bandAround(units) {
  const air = inAirband(units), step = air ? "8.33" : "12.50";
  return { first: units - 64 * Number(step) * 100, count: 128, step, mode: air ? "AM" : "FM", listen: "12.5" };
}

// ---- The picture ----

// The waterfall: the last minutes by time and not by sweep, so it also grows while the radio listens to one signal. It goes by frequency,
// so it stays when the band is moved. While the radio listens it receives nothing else, so only that signal's line goes on.
const past = {
  rows: new Map(),  // the time in PAST_ROW_MS -> { sweep, overs: dB over the noise of each step, heard: units -> dB over the noise }
  calls: [],        // { units, from, to, over }, the signals listened to, the newest first
  strip: null,      // the picture of the rows: { canvas, key, painted: up to which row, dirty: from which row it has changed }
};
const pastRow = at => Math.floor(at / PAST_ROW_MS);

function rowOfPast(n) {
  if (!past.rows.has(n)) {
    past.rows.set(n, { sweep: null, overs: null, heard: new Map() });
    for (const old of past.rows.keys()) if (old <= n - PAST_ROWS) past.rows.delete(old);
  }
  if (past.strip) past.strip.dirty = Math.min(past.strip.dirty, n);
  return past.rows.get(n);
}

// For every sweep: from is when it began. One that took longer than a row fills more of them.
function notePast(sweep, from) {
  const now = performance.now(), last = pastRow(now), overs = Int8Array.from(sweep.levels, level => between((level ?? -160) - sweep.noise, [0, 100]));
  for (let n = Math.min(last, pastRow(Math.max(from ?? now, now - PAST_GAP_MS)) + 1); n <= last; n++) {
    const row = rowOfPast(n), before = row.sweep === sweep ? row.overs : null;
    row.sweep = sweep;
    row.overs = before ? overs.map((over, k) => before[k] >= PAST_LEAST ? Math.max(over, before[k]) : over) : overs;  // a short signal stays, the noise doesn't add up
  }
}

// While it listens to a signal.
function noteCall(units, over) {
  const now = performance.now(), last = past.calls.find(call => call.units === units), { heard: levels } = rowOfPast(pastRow(now));
  levels.set(units, Math.max(over, levels.get(units) ?? 0));
  if (last && now - last.to < PAST_GAP_MS) Object.assign(last, { to: now, over: Math.max(last.over, over) });
  else past.calls.unshift({ units, from: now, to: now, over });
  past.calls = past.calls.filter(call => now - call.to < PAST_MS);
}

// The same name as under the screen.
const liveNamed = {};
function liveName(units, mode, step) {
  const key = [units, mode, step, heard?.units === units].join();
  if (liveNamed.key !== key) Object.assign(liveNamed, { key, name: whoIsOn(units, mode, step) });
  return liveNamed.name;
}

function heat(part) {
  const at = HEAT.findIndex(([to]) => to >= part), [high, b] = HEAT[Math.max(1, at)], [low, a] = HEAT[Math.max(1, at) - 1];
  return a.map((v, i) => Math.round(v + (b[i] - v) * (part - low) / (high - low)));
}

const pastColour = over => `rgb(${heat(over <= 0 ? 0 : over < PAST_LEAST ? 0.04 + over * 0.04 : between(over / PAST_FULL, [0, 1]))})`;  // noise is a little brighter, to be seen at all

// One row of the strip, 1 px high. The newest is above the older ones, and after the first line it goes on at the last.
function paintPast(ctx, n, { place, one, unitX }) {
  const y = PAST_ROWS - 1 - n % PAST_ROWS, wide = ctx.canvas.width, row = past.rows.get(n), line = Math.max(2, 0.4 * unitX);
  ctx.fillStyle = pastColour(0);
  ctx.fillRect(0, y, wide, 1);
  if (!row) return;
  const mark = (x, over, width) => {
    if (x < 0 || x > wide) return;
    ctx.fillStyle = pastColour(over);
    ctx.fillRect(x - width / 2, y, width, 1);
  };
  row.overs?.forEach((over, k) => {
    if (over < 1) return;
    // Where in its step a speck of noise was isn't known, so they aren't all put in the middle, which would look like lines.
    const aside = over < PAST_LEAST ? ((n * 7919 + k * 104729) % 97 / 97 - 0.5) * one : 0;
    mark(place(row.sweep.units(k)) + aside, over, over < PAST_LEAST ? Math.max(1, line * 0.4) : line);
  });
  for (const [units, over] of row.heard) mark(place(units), over, line);
}

const PAST_NAMES_TO = 120;  // the minutes are to the right of it
const pastNamed = new Map();
// What to call it in the waterfall, the best first.
function pastNames(units) {
  const saved = live.list && channelName(units);
  if (!saved) return [(units / 1e5).toFixed(3)];
  const key = [units, saved, STATIONS.length].join();
  if (!pastNamed.has(key)) {
    const station = stationOfChannel(saved, mergeSites(stationsOn(units, live.modeAt(units), live.stepUnits)));
    pastNamed.set(key, [...new Set([station && shortName(station.name), station && shortName(station.name, 16), saved].filter(Boolean))]);
  }
  return pastNamed.get(key);
}

// The text in lines that fit, and … where it has to stop.
function wrapText(text, wide, most, measure) {
  const lines = [""];
  for (const word of text.split(/\s+/)) {
    const longer = `${lines.at(-1)} ${word}`.trim();
    if (!lines.at(-1) || measure(longer) <= wide) lines[lines.length - 1] = longer; else lines.push(word);
  }
  return lines.length <= most ? lines : [...lines.slice(0, most - 1), `${lines[most - 1]}…`];
}

// What the Message decoder has read, beside or in the column of its frequency: the newest where it came, and older ones below it. Gives the places taken.
const saidLines = new WeakMap();
function drawSaid(ctx, { band, unitX, unitY, place, y, end, few, measure, bright }) {
  const next = new Map(), taken = [], half = WIDTH / band.count / 2, shown = messagesSince(PAST_MS).map(m => ({ ...m, x: place(m.units) / unitX })).filter(({ units, x }) => x >= 0 && x <= WIDTH && (!live.list || live.sweep.place(units) >= 0));
  ctx.fillStyle = SAID_COLOUR;
  for (const { x, at } of shown) ctx.fillRect((x - 0.3) * unitX, y(at) - 0.35 * unitY, 0.6 * unitX, 0.7 * unitY);  // it was read, also if the squelch was closed
  for (const { line, units, x, at, who, words } of shown) {
    const right = x + 1.4 + SAID_WIDE <= PAST_NAMES_TO, [from, to] = few ? [x - half + 0.5, x + half - 0.5] : right ? [x + 1.4, x + 1.4 + SAID_WIDE] : [x - 1.4 - SAID_WIDE, x - 1.4];
    const width = to - from, key = [width, unitX].join();
    if (saidLines.get(line)?.key !== key) saidLines.set(line, { key, rows: wrapText(words, width, SAID_ROWS - 1, measure) });
    const { rows } = saidLines.get(line), all = [who, ...rows], high = all.length * SAID_ROW, came = y(at) / unitY;
    const begin = Math.max(came + (few ? 0.7 : -1.1), next.get(units) ?? 0);
    if (begin + SAID_ROW > end) continue;
    if (!few && taken.some(o => o.units !== units && o.left < to && from < o.right && Math.abs(o.middle - begin - high / 2) < o.near + high / 2)) continue;
    next.set(units, begin + high + 1);
    ctx.fillStyle = "rgba(9, 32, 80, .94)";
    ctx.fillRect(from * unitX, begin * unitY, width * unitX, (Math.min(end, begin + high) - begin) * unitY);
    all.forEach((text, i) => {
      if (begin + (i + 1) * SAID_ROW <= end + 0.3) bright(text, from, begin + i * SAID_ROW + 0.4, width, few ? "centre" : right ? "left" : "right", i ? SAID_COLOUR : undefined);
    });
    taken.push({ units, left: from, right: to, middle: begin + high / 2, near: high / 2 + 1.3 });
  }
  return taken;
}

// place(units): where it is across the canvas, in px. measure(text): how wide it is written.
function drawPast(ctx, { band, unitX, unitY, place, dim, bright, measure }) {
  const { fall } = LIVE_GRAPH, end = LIVE_GRAPH.end[live.list ? "list" : "band"], now = performance.now(), wide = ctx.canvas.width, high = (end - fall) * unitY, newest = pastRow(now);
  const y = at => fall * unitY + Math.min(1, (now - at) / PAST_MS) * high, key = [wide, band.first, band.count, band.step].join();
  if (past.strip?.key !== key) {
    const canvas = past.strip?.canvas ?? document.createElement("canvas");
    Object.assign(canvas, { width: wide, height: PAST_ROWS });
    past.strip = { canvas, key, painted: -Infinity, dirty: Infinity };
  }
  const { strip } = past, paper = strip.canvas.getContext("2d");
  for (let n = Math.max(newest - PAST_ROWS + 1, Math.min(strip.painted + 1, strip.dirty)); n <= newest; n++) if (n >= 0) paintPast(paper, n, { place, one: wide / band.count, unitX });
  Object.assign(strip, { painted: newest, dirty: Infinity });
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, fall * unitY, wide, high);
  ctx.clip();
  ctx.fillStyle = pastColour(0);
  ctx.fillRect(0, fall * unitY, wide, high);
  const first = PAST_ROWS - 1 - newest % PAST_ROWS, size = high * PAST_ROW_MS / PAST_MS, start = fall * unitY - (1 - now / PAST_ROW_MS % 1) * size;
  ctx.drawImage(strip.canvas, 0, first, wide, PAST_ROWS - first, 0, start, wide, (PAST_ROWS - first) * size);
  if (first) ctx.drawImage(strip.canvas, 0, 0, wide, first, 0, start + (PAST_ROWS - first) * size, wide, first * size);
  // A thin line on each frequency that was listened to, from the spectrum down to its oldest mark: it goes when that does.
  const columns = new Map();
  for (const { units, from, to } of past.calls) {
    const column = columns.get(units);
    if (column) column.oldest = Math.min(column.oldest, from); else columns.set(units, { newest: to, oldest: from });
  }
  for (const [units, { newest: last, oldest }] of columns) {
    const x = place(units);
    if (x < 0 || x > wide) continue;
    const [faint, clear] = PAST_LINE;
    ctx.fillStyle = `rgba(150, 200, 255, ${faint + (clear - faint) * Math.max(0, 1 - (now - last) / PAST_MS)})`;
    ctx.fillRect(x - 0.05 * unitX, fall * unitY, Math.max(1, 0.1 * unitX), y(oldest) - fall * unitY);
  }
  // The name or frequency beside each signal that was listened to, the newest first, where there is room: at its other side, or as the radio has it, if need be.
  const few = !!live.list && band.count <= FEW_CHANNELS, taken = drawSaid(ctx, { band, unitX, unitY, place, y, end, few, measure, bright }), marks = [], overlap = (a, b) => a.left < b.right && b.left < a.right && Math.abs(a.middle - b.middle) < b.near;
  for (const { units, from, to, over } of past.calls) {
    const x = place(units) / unitX;
    if (x < 0 || x > WIDTH) continue;
    const least = 0.7 * unitY;
    if (y(from) - y(to) < least) {  // easy to see, even if it was short
      ctx.fillStyle = pastColour(over);
      ctx.fillRect((x - 0.2) * unitX, y(to), 0.4 * unitX, least);
    }
    marks.push({ units, x, middle: between((y(from) + y(to)) / 2 / unitY, [fall + 1.3, end - 1.3]), half: Math.max(y(from) - y(to), least) / 2 / unitY });
  }
  const spots = marks.map(({ x, middle, half }) => ({ left: x - 0.4, right: x + 0.4, middle, near: half + 1 }));
  for (const { units, x, middle } of marks) {
    if (taken.some(other => other.units === units && Math.abs(other.middle - middle) < NAMED_AGAIN)) continue;
    const free = [];
    for (const text of pastNames(units)) {
      const width = measure(text), sides = [{ left: x + 1.4, right: x + 1.4 + width, align: "left" }, { left: x - 1.4 - width, right: x - 1.4, align: "right" }];
      for (const side of sides) {
        const place = { ...side, units, text, width, middle, near: 2.6 };
        if (place.left >= 0.5 && place.right <= PAST_NAMES_TO && !taken.some(other => overlap(place, other))) free.push(place);
      }
    }
    const best = free.find(place => !spots.some(spot => overlap(place, spot))) ?? free[0];
    if (!best) continue;
    taken.push(best);
    bright(best.text, best.left, middle - 1.1, best.width, best.align);
  }
  ctx.fillStyle = "rgba(255, 255, 255, .2)";
  const minutes = PAST_MS / 60000;
  for (let minute = 1; minute <= minutes; minute++) {
    if (minute < minutes) ctx.fillRect(0, y(now - minute * 60000), wide, Math.max(1, 0.12 * unitY));
    const at = fall + (end - fall) * minute / minutes - 2.4;
    if (!taken.some(t => t.right > PAST_NAMES_TO && Math.abs(t.middle - at - 1) < t.near + 1)) dim(`${minute} min`, at);  // a message there goes first
  }
  ctx.restore();
}

function placeLive(unitX, unitY, dpr) {
  const canvas = $("live"), width = WIDTH * unitX, height = HEIGHT * unitY;
  if (canvas.width !== width || canvas.height !== height) { canvas.width = width; canvas.height = height; }
  canvas.style.width = `${width / dpr}px`;
  canvas.style.height = `${height / dpr}px`;
  live.draw();
}

// In the radio's own places, so that the buttons beside the screen stand by the settings they change.
function drawLive(canvas, { band, list, sweep, on, phase, current, staying, line, heardLine, margin, fixed, jump, pointer }) {
  if (list) band = { first: `channels ${list.channels.map(c => c.units).join()}`, count: sweep.count, step: "8.33" };  // for the waterfall, which is drawn again when this changes
  const ctx = canvas.getContext("2d"), unitX = canvas.width / WIDTH, unitY = canvas.height / HEIGHT, { top, bottom } = LIVE_GRAPH, end = LIVE_GRAPH.end[list ? "list" : "band"], low = (end + HEIGHT) / 2 - LOW_TEXT / 2;
  ctx.fillStyle = PAPER;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = INK;
  const least = LEAST_CAP * devicePixelRatio / unitY, texts = [];
  const write = (text, x, y, width, full, align = "left", weight = 600, colour = INK) => {
    const cap = Math.max(full * LIVE_TEXT, Math.min(full, least));
    texts.push({ text, x, y: y + (full - cap) / 2, width, cap, align, weight, colour });  // the middle stays beside its buttons
  };
  const finish = () => { ctx.fillStyle = INK; drawText(ctx, texts, unitX, unitY); };
  if ((!band && !list) || !sweep) {
    write(band ? `Click Sweep to start ${live.range(band)} MHz` : "Click one of your favourite bands to start", 4, 29, 120, 4, "centre");
    return finish();
  }
  const { count, levels, noise } = sweep, mhz = units => (units / 1e5).toFixed(3);
  const loudest = sweep.strongest(count >> 1, count), listening = current !== null;
  write(fixed !== null ? `M ${heardLine} dBm` : `A${senseName(margin, ":")} ${margin} dB`, 0.5, 1.4, 40, 4.4);
  write(!on ? "STOPPED" : phase !== "run" ? "MEASURING NOISE" : staying ? "HOLD" : listening ? live.stopText : "SWEEPING", 77, 1.4, 50, 4.4, "right");
  write(list ? `${count} CH` : `${count}x`, 0.5, 9, 28, 4.4);
  if (!list) write(`${Number(band.step)}k`, 0.5, 15, 28, 4.4);
  write(!list ? band.mode : list.mode !== "AUTO" ? list.mode : listening ? `AUTO ${live.modeAt(current)}` : "AUTO", 99, 9, 28, 4.4, "right");
  write(`${Number(live.width)}k`, 99, 15, 28, 4.4, "right");
  const shown = listening ? current : loudest !== null && noise !== null && levels[loudest] >= (live.stopLine ?? noise + margin) ? sweep.units(loudest) : null;
  const modeThere = units => list ? live.modeAt(units) : band.mode;
  if (shown !== null) {
    write((shown / 1e5).toFixed(5), 32, 8.6, 64, 6.6, "centre", 700);
    write(liveName(shown, modeThere(shown), sweep.step), 20, 15, 88, 4.4, "centre");
  }
  // The same meter as on the radio's own spectrum.
  const { text: strengthText, bars } = live.audible ? strengthOf(link.app.level ?? -160) : { text: "S–", bars: 0 };
  write(strengthText, SIGNAL.left, 1.4, SIGNAL.text - 1, 4.4);
  drawShapes(ctx, meterBars(SIGNAL.left + SIGNAL.text, SIGNAL.right, SIGNAL.y, bars), unitX, unitY);

  if (noise !== null) {
    // The scale moves slowly, so that a short signal doesn't make everything jump.
    const wantedTop = Math.max(noise + 40, levels[loudest] + 5);
    live.scale = live.scale === null ? wantedTop : Math.max(wantedTop, live.scale - 0.4);
    const floor = noise - 6, y = level => (bottom - between((level - floor) / (live.scale - floor), [0, 1]) * (bottom - top)) * unitY;
    const x = k => (k + 0.5) * canvas.width / count;
    const points = levels.map((level, k) => level === null ? null : [x(k), y(level)]).filter(Boolean);
    if (list) {
      // Channels aren't beside each other on the air, so each has its own bar.
      const wide = Math.min(canvas.width / count, 5 * unitX);
      levels.forEach((level, k) => {
        if (level === null) return;
        ctx.fillStyle = line !== null && level >= live.stopLine ? TRACE_COLOUR : "rgba(56, 182, 255, .4)";
        ctx.fillRect(x(k) - wide * 0.38, y(level), wide * 0.76, bottom * unitY - y(level));
      });
    } else if (points.length > 1) {
      const path = () => {
        ctx.moveTo(...points[0]);
        if (count <= 128) curveThrough(ctx, points); else for (const p of points) ctx.lineTo(...p);
      };
      const colours = ctx.createLinearGradient(0, top * unitY, 0, bottom * unitY);
      colours.addColorStop(0, FILL_TOP);
      colours.addColorStop(1, FILL_BOTTOM);
      ctx.beginPath();
      path();
      ctx.lineTo(points.at(-1)[0], bottom * unitY);
      ctx.lineTo(points[0][0], bottom * unitY);
      ctx.fillStyle = colours;
      ctx.fill();
      ctx.beginPath();
      path();
      ctx.lineJoin = "round";
      ctx.lineWidth = 0.4 * unitX;
      ctx.strokeStyle = TRACE_COLOUR;
      ctx.stroke();
    }
    const stroke = (colour, width, dash, ...ends) => {
      ctx.strokeStyle = colour;
      ctx.lineWidth = width * unitX;
      ctx.setLineDash(dash.map(d => d * unitX));
      ctx.beginPath();
      ctx.moveTo(ends[0], ends[1]);
      ctx.lineTo(ends[2], ends[3]);
      ctx.stroke();
      ctx.setLineDash([]);
    };
    const dims = [];
    drawPast(ctx, { band, unitX, unitY, place: units => list ? (sweep.place(units) + 0.5) * canvas.width / count : ((units - band.first) / (sweep.step === 833 ? 2500 / 3 : sweep.step) + 0.5) * canvas.width / count,
      dim: (text, y) => dims.push({ text, x: 107, y, width: 20, cap: Math.max(1.3, Math.min(2, least)), align: "right", weight: 600 }),
      bright: (text, x, y, width, align, colour) => write(text, x, y, width, 2.2, align, 600, colour),
      measure: text => {
        const cap = Math.max(2.2 * LIVE_TEXT, Math.min(2.2, least)) * TEXT_SCALE * unitY;
        ctx.font = `600 ${cap * 100 / (capHeights.get(600) ?? 72)}px ${TEXT_FACE}`;
        ctx.letterSpacing = "0px";
        return (ctx.measureText(text).width + text.length * cap * 0.1) / 0.97 / unitX + 0.5;
      } });
    ctx.fillStyle = "rgba(255, 255, 255, .55)";
    drawText(ctx, dims, unitX, unitY);
    if (line !== null) stroke(SQUELCH_COLOUR, 0.4, [1.5, 1.5], 0, y(line), canvas.width, y(line));
    stroke(INK, 0.4, [], 0, bottom * unitY + 0.3 * unitY, canvas.width, bottom * unitY + 0.3 * unitY);
    if (listening) { const at = x(sweep.place(current)); stroke(MARKER_COLOUR, 0.4, [], at, top * unitY, at, bottom * unitY); }  // not over the waterfall, which has its colour there
    if (pointer !== null) {
      const at = sweep.signalAt(Math.floor(pointer * count), list ? 0 : clickReach(count)), units = sweep.units(at), name = liveName(units, modeThere(units), sweep.step);
      stroke("rgba(255, 255, 255, .6)", 0.25, [], x(at), top * unitY, x(at), end * unitY);
      if (units !== shown) write(`${mhz(units)}  ${name.length > 34 ? shortName(name, 34) : name}`, 1, 20.4, 126, 3.4, at < count / 2 ? "right" : "left");
    }
  }
  if (list) {
    if (count <= FEW_CHANNELS) {
      const wide = WIDTH / count;
      list.channels.forEach(({ units }, k) => write(mhz(units), k * wide, low, wide, LOW_TEXT, "centre"));
      return finish();
    }
    const number = k => `CH ${list.channels[k].number + 1}`;
    write(number(0), 0.5, low, 34, LOW_TEXT);
    write(number(count - 1), 93.5, low, 34, LOW_TEXT, "right");
    return finish();
  }
  const width = count * Number(band.step) * 100;
  write(mhz(band.first), 0.5, low, 34, LOW_TEXT);
  write(`±${(jump / 100).toFixed(2)}k`, 47, low, 34, LOW_TEXT, "centre");
  write(mhz(band.first + width), 93.5, low, 34, LOW_TEXT, "right");
  finish();
}

// A click needn't hit the signal exactly.
const clickReach = count => Math.max(1, Math.round(count * 0.012));
const pointerPart = event => {
  const box = $("live").getBoundingClientRect(), edge = document.fullscreenElement ? 0 : FRAME;
  return between((event.clientX - box.left - edge) / (box.width - 2 * edge), [0, 0.9999]);
};
$("live").addEventListener("click", event => {
  const { sweep, on } = live;
  if (!sweep || !on) return (live.band || live.list) && link.app && runLive(() => live.again());
  const at = Math.floor(pointerPart(event) * sweep.count), units = sweep.units(sweep.signalAt(at, live.list ? 0 : clickReach(sweep.count)));
  if (kscopeTunes(units)) live.stay(units);
});
$("live").addEventListener("pointermove", event => { live.pointer = pointerPart(event); live.draw(); });
$("live").addEventListener("pointerleave", () => { live.pointer = null; live.draw(); });
