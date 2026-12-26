// The live spectrum: while KScope-PC runs on the radio it sweeps a band, stops on signals and sends their sound, and the page draws the band.
// The radio's own screen can't come meanwhile, so this takes its place. `live` answers to the same calls as `quick` for the favourites and the
// buttons round the screen, so those work on either. The commands are in kscope.js, the sound in radio-sound.js.
"use strict";

const LIVE_STORE = "uvk1-live";          // the band shown last, and the squelch
const LIVE_COUNTS = [16, 32, 64, 128, 256, 512, 1024];
const LIVE_FILTERS = { FM: { 25: [1, 1], 12.5: [1, 2], 6.25: [1, 3] }, AM: { 25: [2, 1], 12.5: [2, 2], 6.25: [2, 3] }, USB: { 6.25: [3, 3] } };  // KScope's receiver and filter: the same widths as the radio's own spectrum
const LIVE_MARGIN = 12, LIVE_MARGINS = [5, 45];  // dB from the noise to the squelch line
const LIVE_LINES = [-155, -40];          // dBm for the squelch line, in a sweep
const LEAST_LINE = 5;                    // dB from the noise to a manual line: lower would stop on everything
const KSCOPE_LINE = -128;                // the lowest line KScope takes. Below that the page does the stopping: see find()
const FALSE_MS = 800, DOUBT_MS = 10000;  // how long to listen for a signal that find() saw, and to leave it alone if there was none
const LEARN_SWEEPS = 3;                  // before the noise is known
const CARRY_ON = 25;                     // tenths of a second the radio waits after a signal before it sweeps on
const LISTEN_OFFSET = 13;                // dB more that the radio reads while it listens than in a sweep, until it is measured
const MEASURE_MS = 2500;
// The offset changes with the noise. Once it is too low, static alone holds a frequency. So a stop this long, this steady and this
// near the noise is a reason to measure again; a real signal is found again right after it.
const DOUBTFUL_MS = 6000, DOUBTFUL_SPREAD = 4, DOUBTFUL_DB = 12, DOUBTED_MS = 60000;
const AROUND_MS = 5000;                  // at most, for showAround()
const VISIT_MS = 5000;                   // on the main screen's frequency, before the first sweep
const OPENING_LINE = -119;               // dBm, as the Signal meter reads: the manual squelch line that Computer sound opens with
const PAST_MS = 180000, PAST_ROW_MS = 500, PAST_GAP_MS = 4000;  // the waterfall: how far back it goes, and the time in one row
const PAST_ROWS = PAST_MS / PAST_ROW_MS + 1;
const PAST_LEAST = 5, PAST_FULL = 40;    // dB over the noise: from the first it is a signal and not a speck of noise, and the last has the hottest colour
const LIVE_TEXT = 0.65, LEAST_CAP = 9;  // of the size of the radio's own characters, but no smaller than this many px
const LIVE_GRAPH = { top: 21, bottom: 31, fall: 31.9, end: 56.4 };  // rows of the radio's screen, which has the same size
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
  on: false,         // the radio sweeps it, or has stopped on a signal in it
  sweep: null,
  phase: "",         // "learn" the noise, "measure" how much more it reads while listening, then "run"
  measuring: null,
  offsets: new Map(),
  steady: null,      // { units, from, got } of the stop it is at
  doubted: new Map(),  // units -> until when it isn't doubted again
  offset: LISTEN_OFFSET,
  margin: LIVE_MARGIN,
  fixed: null,       // the line in dBm when it doesn't follow the noise
  line: null,        // what the radio was last told
  opening: null,     // { level } in dBm as the Signal meter reads: the manual squelch line to set once the noise is known
  sweptAt: null,     // when the last sweep ended, or this one was begun
  current: null,     // the frequency listened to in the band
  wanted: null,      // the same, if the user chose it: the radio then stays there
  found: null,       // { at, heard } while it is on a signal that find() stopped at: when it was last there, and if it ever was
  doubts: new Map(), // frequencies where find() heard nothing, and until when it leaves them alone
  visiting: 0,       // the timer of visit(), while it is there
  muted: false,      // it is on a locked out frequency, and about to leave
  skips: new Set(),  // frequencies the radio skips
  pointer: null,     // where the mouse is, 0 to 1
  jump: null,        // how far ▲ and ▼ move the band, in units of 10 Hz: half its width until the user changes it, as on the radio
  scale: null,
  drawing: false,

  get staying() { return this.on && this.wanted !== null && !this.visiting; },
  get open() { return !!link.app && !this.muted && this.current !== null && (this.line === null || (link.app.level ?? -160) >= this.line + this.offset - 2); },
  // The line as levels read while listening, like the Signal meter.
  get heardLine() { return this.line === null ? null : this.line + this.offset; },
  get stepUnits() { return Math.round(Number(this.band.step) * 100); },
  get wait() { return this.band.count > 256 ? 1 : 2; },  // ms more on each step
  get width() { return LIVE_FILTERS[this.band.mode][this.band.listen] ? this.band.listen : "6.25"; },  // kHz: USB has only one
  get receiver() { return LIVE_FILTERS[this.band.mode][this.width]; },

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
    if (!link.app) throw new Error("click Computer sound in the quick buttons first");
    if (!band) throw new Error("click one of your favourite bands");
    const next = this.fit(band);
    if (![0, 1, 2].some(n => kscopeTunes(next.first + n * next.count * Number(next.step) * 50))) throw new Error("KScope can't receive that band");
    if (!this.band || next.count !== this.band.count || next.step !== this.band.step) this.jump = null;
    this.band = next;
    followMode(next);
    this.jump ??= Math.floor(next.count * this.stepUnits / 2);
    this.sweep = new Sweep({ first: next.first, step: this.stepUnits, count: next.count });
    Object.assign(this, { on: true, phase: "learn", measuring: null, line: null, wanted: null, scale: null, sweptAt: performance.now() });
    this.leave();
    sound.on = false;  // an FM station, or a frequency from the panel
    openPlayer().catch(error => saySound(error.message, true));
    const raw = $("soundRaw").checked && next.mode === "FM";
    // It doesn't stop on anything until the noise is known.
    link.sendApp(KSCOPE.stop(), KSCOPE.receiver(...this.receiver), KSCOPE.speaker(false), KSCOPE.sound(raw ? 2 : 1, raw), KSCOPE.rule(-30, false, CARRY_ON, 0),
      KSCOPE.range(next.first, this.stepUnits, next.count, this.wait));
    this.remember();
    this.show();
    return `${this.range()} MHz`;
  },

  remember() { localStorage.setItem(LIVE_STORE, JSON.stringify({ band: this.band, margin: this.margin })); },

  // ---- What the radio sends ----

  points(points) {
    if (!this.on || !this.sweep) return;
    if (this.sweep.feed(points)) {
      if (this.sweep.noise !== null) notePast(this.sweep, this.sweptAt);
      this.sweptAt = performance.now();
      if (this.phase === "learn" && this.sweep.sweeps >= LEARN_SWEEPS && this.sweep.noise !== null) this.measure();
      else if (this.phase === "run") { this.setLine(); this.find(); }
    }
    this.draw();
  },

  // Listens to a quiet step for a moment, without sound, because the radio reads more then than in a sweep.
  measure() {
    const key = [...this.receiver, this.wait, this.band.first < 28000000].join(), known = this.offsets.get(key);
    if (known !== undefined) return this.run(known);
    const at = this.sweep.quiet();
    this.phase = "measure";
    this.measuring = { key, units: this.sweep.units(at), low: this.sweep.levels[at], got: [], until: performance.now() + MEASURE_MS };
    link.sendApp(KSCOPE.listen(this.measuring.units, this.band.mode === "AM"));
  },

  measured(app) {
    const { key, units, low, got, until } = this.measuring;
    if (app.listening && app.units === units && app.level !== null) got.push(app.level);
    if (got.length < 5 && performance.now() < until) return;
    // The first two are from before it had settled.
    const level = got.length >= 4 ? middleOf(got.slice(2)) : null, offset = level === null ? LISTEN_OFFSET : between(Math.round(level - low), [0, 40]);
    if (level !== null) this.offsets.set(key, offset);
    link.sendApp(KSCOPE.resume());
    if (this.fixed !== null) this.fixed += this.offset - offset;  // a manual line stays at the same dBm as shown
    this.run(offset);
  },

  // Is it static that holds this frequency? Then the offset is measured again, and the sweep goes on.
  checkStatic(app) {
    if (this.wanted !== null || sound.byHand || this.muted || app.level === null || this.sweep.noise === null) return;
    const now = performance.now();
    if (this.steady?.units !== app.units) this.steady = { units: app.units, from: now, got: [] };
    const { from, got } = this.steady;
    got.push({ level: app.level, at: now });
    while (got[0].at < now - DOUBTFUL_MS) got.shift();
    if (now - from < DOUBTFUL_MS || this.doubted.get(app.units) > now) return;
    const levels = got.map(g => g.level);
    if (Math.max(...levels) - Math.min(...levels) > DOUBTFUL_SPREAD || middleOf(levels) > this.sweep.noise + this.offset + DOUBTFUL_DB) return;
    this.doubted.set(app.units, now + DOUBTED_MS);
    this.offsets.clear();
    this.leave();
    this.measure();
  },

  run(offset) {
    Object.assign(this, { offset, phase: "run", measuring: null });
    if (this.opening && this.sweep.noise !== null) {
      // Where there is more noise than that, automatic stays on: it would stop on everything.
      const line = this.opening.level - offset;
      if (line >= this.lowest - 2) this.setFixed(line);
      this.opening = null;
    }
    this.setLine(true);
  },

  // Stops on a signal that is above the line but too weak for KScope's own stop.
  find() {
    if (this.line === null || this.line >= KSCOPE_LINE || this.current !== null || this.sweep.noise === null) return;
    const { levels } = this.sweep, now = performance.now();
    let best = null;
    levels.forEach((level, k) => {
      if (level === null || level < this.line || (best !== null && level <= levels[best])) return;
      const units = this.sweep.units(k);
      if (kscopeTunes(units) && !(this.doubts.get(units) > now) && !lockoutFor(units, this.stepUnits)) best = k;
    });
    if (best === null || levels[best] >= KSCOPE_LINE) return;
    const units = this.sweep.units(best);
    this.found = { at: now, heard: false };
    link.sendApp(KSCOPE.receiver(...this.receiver), KSCOPE.listen(units, this.band.mode === "AM"));
    this.arrive(units);
  },

  // Sweeps on when that signal has gone.
  checkFound() {
    const now = performance.now(), { found, current } = this;
    if (found.heard ? this.open : (link.app.level ?? -160) >= this.heardLine) Object.assign(found, { at: now, heard: true });
    if (now - found.at < (found.heard ? CARRY_ON * 100 : FALSE_MS)) return;
    if (!found.heard) this.doubts.set(current, now + DOUBT_MS);
    this.leave();
    link.sendApp(KSCOPE.resume());
  },

  // The squelch line follows the noise, and the radio is told when that makes a difference.
  setLine(now = false) {
    if (this.phase !== "run" || this.sweep.noise === null) return;
    const line = Math.round(between(this.fixed === null ? this.sweep.noise + this.margin : Math.max(this.fixed, this.lowest), LIVE_LINES));
    if (!now && this.line !== null && Math.abs(line - this.line) < 2) return;
    this.line = line;
    link.sendApp(KSCOPE.rule(Math.max(line, KSCOPE_LINE), true, CARRY_ON, this.offset));
    showSquelch();
    this.draw();
  },

  state(app) {
    if (!this.on) return;
    if (this.phase === "measure") return this.measured(app);
    if (!app.listening) {
      if (this.current !== null && !((this.wanted !== null || this.found) && performance.now() - sound.startedAt < 1000)) { this.wanted = null; this.leave(); }
      return;
    }
    if (this.phase !== "run") return;  // from before it was started again
    if (app.units !== this.current) this.arrive(app.units);
    const at = this.sweep.place(app.units);
    if (app.level !== null && at >= 0 && at < this.sweep.count) this.sweep.levels[at] = Math.max(app.level - this.offset, this.sweep.noise ?? -160);
    if (this.sweep.noise !== null && this.open) noteCall(app.units, Math.max(PAST_LEAST, app.level - this.offset - this.sweep.noise));
    if (this.found) this.checkFound();
    if (this.current !== null) this.checkStatic(app);
    if (this.current === null) return;
    $("rx").classList.toggle("on", this.open);
    if (heard && !this.muted && heard.now !== (this.wanted === null || this.open)) { heard.now = !heard.now; showNames(); }
    this.draw();
  },

  arrive(units) {
    this.current = units;
    const { mode } = this.band;
    this.muted = this.wanted === null && !!lockoutFor(units, this.stepUnits);
    if (this.muted) return link.sendApp(KSCOPE.skip());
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
    this.found = this.steady = null;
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

  skipped(units) { this.skips.add(units); },

  // ---- What the user does ----

  // Stays on a frequency. byHand: typed in the panel, which has its own way to listen and squelch.
  stay(units, byHand = false) {
    this.endVisit();
    this.found = null;
    if (this.phase !== "run") this.run(LISTEN_OFFSET);  // before the noise was known: as good as it is
    this.wanted = units;
    sound.byHand = byHand;
    sound.startedAt = performance.now();
    this.current = null;
    if (!byHand) link.sendApp(KSCOPE.receiver(...this.receiver), KSCOPE.listen(units, this.band.mode === "AM"));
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
    this.visiting = setTimeout(() => this.start(), VISIT_MS);
    showNames();
    this.show();
  },

  endVisit() {
    clearTimeout(this.visiting);
    this.visiting = 0;
  },

  back() {
    if (!this.on || this.line === null) return this.start();  // or the noise isn't known yet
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
      if (lockoutFor(units, 0)) continue;
      this.skips.delete(units);
      link.sendApp(KSCOPE.unskip(units));
    }
    if (this.on && this.current !== null && !this.muted && lockoutFor(this.current, this.stepUnits)) {
      this.wanted = null;
      this.leave();
      link.sendApp(KSCOPE.skip());
    }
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
    if (panelListens()) {  // that has its own squelch
      setPanelSquelch(sound.squelch + by);
      return sound.squelch <= SQUELCH_OPEN ? "Squelch off" : `Squelch ${sound.squelch} dBm`;
    }
    this.needBand();
    this.opening = null;
    if (this.fixed !== null) this.setFixed(this.fixed + by); else this.margin = between(this.margin + by, LIVE_MARGINS);
    this.setLine(true);
    this.remember();
    this.draw();
    return this.squelchText();
  },

  get lowest() { return Math.max(LIVE_LINES[0], Math.ceil((this.sweep?.noise ?? -160) + LEAST_LINE)); },
  setFixed(line) { this.fixed = between(Math.round(line), [this.lowest, LIVE_LINES[1]]); },

  // Automatic follows the noise; manual leaves the line where it is.
  async squelchMode() {
    this.needBand();
    if (this.fixed !== null) this.fixed = null;
    else if (this.line === null) throw new Error("The noise isn't known yet, so wait a moment");
    else this.fixed = this.line;
    this.setLine(true);
    this.draw();
    return this.squelchText();
  },

  // The radio's three names for how far automatic stays above the noise, in turn. From manual it first goes back to automatic.
  async nextSense() {
    this.needBand();
    this.opening = null;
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
    if (this.fixed === null) return `Automatic squelch${senseName(this.margin)}, ${this.margin} dB above the noise${this.margin === LIVE_MARGINS[0] ? ", the lowest" : ""}`;
    return `Manual squelch, ${this.fixed + this.offset} dBm${this.fixed <= this.lowest ? ", just above the noise" : ""}`;
  },

  needBand() { if (!this.band) throw new Error("Click one of your favourite bands first"); },

  // ---- On the page ----

  // What the panels say. Called whenever something other than the levels has changed.
  show() {
    showSound();
    this.draw();
  },

  // KScope has come or gone.
  changed() {
    this.skips.clear();
    Object.assign(this, { opening: link.app ? { level: OPENING_LINE } : null, fixed: null });
    if (!link.app) this.halt();
    $("screen").hidden = !!link.app;
    $("live").hidden = !link.app;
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

// place(units): where it is across the canvas, in px.
function drawPast(ctx, { band, unitX, unitY, place, dim, bright }) {
  const { fall, end } = LIVE_GRAPH, now = performance.now(), wide = ctx.canvas.width, high = (end - fall) * unitY, newest = pastRow(now);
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
  // The frequency beside each signal that was listened to, the newest first, where there is room.
  const taken = [];
  for (const { units, from, to, over } of past.calls) {
    const x = place(units) / unitX;
    if (x < 0 || x > WIDTH) continue;
    const least = 0.7 * unitY;
    if (y(from) - y(to) < least) {  // easy to see, even if it was short
      ctx.fillStyle = pastColour(over);
      ctx.fillRect((x - 0.2) * unitX, y(to), 0.4 * unitX, least);
    }
    const middle = between((y(from) + y(to)) / 2 / unitY, [fall + 1.3, end - 1.3]), right = x < WIDTH - 22, left = right ? x + 1.4 : x - 13.4;
    if (taken.some(other => Math.abs(other.middle - middle) < 2.6 && Math.abs(other.left - left) < 13)) continue;
    taken.push({ middle, left });
    bright((units / 1e5).toFixed(3), left, middle - 1.1, 12, right ? "left" : "right");
  }
  ctx.fillStyle = "rgba(255, 255, 255, .2)";
  const minutes = PAST_MS / 60000;
  for (let minute = 1; minute <= minutes; minute++) {
    if (minute < minutes) ctx.fillRect(0, y(now - minute * 60000), wide, Math.max(1, 0.12 * unitY));
    dim(`${minute} min`, fall + (end - fall) * minute / minutes - 2.4);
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
function drawLive(canvas, { band, sweep, on, phase, current, staying, line, offset, margin, fixed, jump, pointer }) {
  const ctx = canvas.getContext("2d"), unitX = canvas.width / WIDTH, unitY = canvas.height / HEIGHT, { top, bottom, end } = LIVE_GRAPH;
  ctx.fillStyle = PAPER;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = INK;
  const least = LEAST_CAP * devicePixelRatio / unitY, texts = [];
  const write = (text, x, y, width, full, align = "left", weight = 600) => {
    const cap = Math.max(full * LIVE_TEXT, Math.min(full, least));
    texts.push({ text, x, y: y + (full - cap) / 2, width, cap, align, weight });  // the middle stays beside its buttons
  };
  const finish = () => { ctx.fillStyle = INK; drawText(ctx, texts, unitX, unitY); };
  if (!band || !sweep) {
    write(band ? `Click Sweep to start ${live.range(band)} MHz` : "Click one of your favourite bands to start", 4, 29, 120, 4, "centre");
    return finish();
  }
  const { count, levels, noise } = sweep, mhz = units => (units / 1e5).toFixed(3);
  const loudest = sweep.strongest(count >> 1, count), listening = current !== null;
  write(fixed !== null ? `M ${line + offset} dBm` : `A${senseName(margin, ":")} ${margin} dB`, 0.5, 1.4, 40, 4.4);
  write(!on ? "STOPPED" : phase !== "run" ? "MEASURING NOISE" : staying ? "HOLD" : listening ? "LISTENING" : "SWEEPING", 77, 1.4, 50, 4.4, "right");
  write(`${count}x`, 0.5, 9, 28, 4.4);
  write(`${Number(band.step)}k`, 0.5, 15, 28, 4.4);
  write(band.mode, 99, 9, 28, 4.4, "right");
  write(`${Number(live.width)}k`, 99, 15, 28, 4.4, "right");
  const shown = listening ? current : loudest !== null && noise !== null && levels[loudest] >= (line ?? noise + margin) ? sweep.units(loudest) : null;
  if (shown !== null) {
    write((shown / 1e5).toFixed(5), 32, 8.6, 64, 6.6, "centre", 700);
    write(liveName(shown, band.mode, sweep.step), 20, 15, 88, 4.4, "centre");
  }
  // The same meter as on the radio's own spectrum.
  const { text: strengthText, bars } = live.open ? strengthOf(link.app.level ?? -160) : { text: "S–", bars: 0 };
  write(strengthText, SIGNAL.left, 1.4, SIGNAL.text - 1, 4.4);
  drawShapes(ctx, meterBars(SIGNAL.left + SIGNAL.text, SIGNAL.right, SIGNAL.y, bars), unitX, unitY);

  if (noise !== null) {
    // The scale moves slowly, so that a short signal doesn't make everything jump.
    const wantedTop = Math.max(noise + 40, levels[loudest] + 5);
    live.scale = live.scale === null ? wantedTop : Math.max(wantedTop, live.scale - 0.4);
    const low = noise - 6, y = level => (bottom - between((level - low) / (live.scale - low), [0, 1]) * (bottom - top)) * unitY;
    const x = k => (k + 0.5) * canvas.width / count;
    const points = levels.map((level, k) => level === null ? null : [x(k), y(level)]).filter(Boolean);
    if (points.length > 1) {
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
    drawPast(ctx, { band, unitX, unitY, place: units => ((units - band.first) / (sweep.step === 833 ? 2500 / 3 : sweep.step) + 0.5) * canvas.width / count,
      dim: (text, y) => dims.push({ text, x: 107, y, width: 20, cap: Math.max(1.3, Math.min(2, least)), align: "right", weight: 600 }),
      bright: (text, x, y, width, align) => write(text, x, y, width, 2.2, align) });
    ctx.fillStyle = "rgba(255, 255, 255, .55)";
    drawText(ctx, dims, unitX, unitY);
    if (line !== null) stroke(SQUELCH_COLOUR, 0.4, [1.5, 1.5], 0, y(line), canvas.width, y(line));
    stroke(INK, 0.4, [], 0, bottom * unitY + 0.3 * unitY, canvas.width, bottom * unitY + 0.3 * unitY);
    if (listening) { const at = x(sweep.place(current)); stroke(MARKER_COLOUR, 0.4, [], at, top * unitY, at, bottom * unitY); }  // not over the waterfall, which has its colour there
    if (pointer !== null) {
      const at = sweep.signalAt(Math.floor(pointer * count), clickReach(count)), units = sweep.units(at), name = liveName(units, band.mode, sweep.step);
      stroke("rgba(255, 255, 255, .6)", 0.25, [], x(at), top * unitY, x(at), end * unitY);
      if (units !== shown) write(`${mhz(units)}  ${name}`.slice(0, 44), 1, 21.5, 126, 3.4, at < count / 2 ? "right" : "left");
    }
  }
  const width = count * Number(band.step) * 100;
  write(mhz(band.first), 0.5, 57.2, 34, 4.6);
  write(`±${(jump / 100).toFixed(2)}k`, 47, 57.2, 34, 4.6, "centre");
  write(mhz(band.first + width), 93.5, 57.2, 34, 4.6, "right");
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
  if (!sweep || !on) return live.band && link.app && runLive(() => live.start());
  const at = Math.floor(pointerPart(event) * sweep.count), units = sweep.units(sweep.signalAt(at, clickReach(sweep.count)));
  if (kscopeTunes(units)) live.stay(units);
});
$("live").addEventListener("pointermove", event => { live.pointer = pointerPart(event); live.draw(); });
$("live").addEventListener("pointerleave", () => { live.pointer = null; live.draw(); });
