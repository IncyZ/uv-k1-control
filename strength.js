// The radio sends a signal's strength only while the spectrum's squelch is manual (M). So in automatic (A) this presses MENU when a
// signal comes on and MENU again once it has gone. Meanwhile the squelch line stays where automatic put it, so the radio goes on
// listening just the same, and the page goes on showing A. The other way round would cut the signal off.
"use strict";

const LOAN_STORE = "uvk1-was-automatic";  // the text to show instead of "M -106/-118" while the radio is still to be put back
const LOAN_AFTER_MS = 300;    // how long a signal must last
const LOAN_QUIET_MS = 2000;   // manual is kept this long after it, for the reply
const LOAN_RETRY_MS = 1500;   // a key that arrives late still counts, so wait before pressing again, or believing it is over
const LOAN_LOST_MS = 3000;    // MENU still hasn't done anything by then: it never arrived
const LOAN_LINE_KEYS = [KEY.N3, KEY.N9, KEY.STAR, KEY.F, KEY.EXIT];  // these do something else in manual, or leave the spectrum

// Our own Spectrum app (1.0+2) shows the strength in automatic too, as "A:NORM -101", so nothing needs to be borrowed.
const TELLS_LEVEL = /^(A:\w+) -?\d+$/;

const statusText = screen => findText(screen).runs.find(run => run.y < 8 && run.x <= 3)?.text.trim() ?? "";

// While the radio sweeps, static reads much lower than once it has stopped on a frequency. So after a signal ends, the static alone can
// stay above the squelch line and the radio never moves on. This looks at the level, about three times a second, to tell when only static is left.
const STATIC_EVERY_MS = 300;
const STATIC_CEILING_DB = 15;    // static is never further above the lowest level of a sweep; about 10 on the radio this was made with
const STATIC_FELL_DB = 4;        // a fall like this is a signal that ended
const STATIC_SPREAD_DB = 4;      // how much static goes up and down
const STATIC_CLOSE_DB = 2;       // this near the static it was before, it is static again
const STATIC_QUICK_MS = 1200, STATIC_SLOW_MS = 4000;  // how long it must last: slow if the static's level isn't known yet
const STATIC_REOPENED_MS = 3000; // on again this soon after it was closed: perhaps a weak signal after all, so take longer
const STATIC_KNOWN_MS = 600000;  // how long a level counts, as noise changes

class StaticWatch {
  constructor() {
    this.known = new Map();  // settings -> { dbm, at }
    this.closedAt = -Infinity;
    this.reset();
  }

  reset() {
    this.readings = [];
    this.startedAt = null;
  }

  // One look at the level. floor is the lowest level of the sweep. True if there has only been static for long enough;
  // not before the radio can be told, which is what ready says.
  isStatic(settings, dbm, floor, now, ready) {
    this.startedAt ??= now;
    if (this.readings.length && now - this.readings.at(-1).at < STATIC_EVERY_MS) return false;
    this.readings.push({ dbm, at: now });
    if (!ready) return false;
    const reopened = this.startedAt > this.closedAt && this.startedAt - this.closedAt < STATIC_REOPENED_MS;
    const highest = Math.max(...this.readings.map(r => r.dbm));
    let known = this.known.get(settings);
    if (known && now - known.at > STATIC_KNOWN_MS) known = undefined;
    const steady = ms => {
      if (now - this.startedAt < ms) return null;
      const last = this.readings.filter(r => r.at >= now - ms).map(r => r.dbm);
      const mean = last.reduce((sum, level) => sum + level, 0) / last.length;
      return Math.max(...last) - Math.min(...last) <= STATIC_SPREAD_DB && mean <= floor + STATIC_CEILING_DB ? mean : null;
    };
    const quick = steady(STATIC_QUICK_MS), slow = steady(STATIC_SLOW_MS);
    let level = null;
    if (quick !== null && !reopened && (highest - quick >= STATIC_FELL_DB || (known && quick <= known.dbm + STATIC_CLOSE_DB))) level = quick;
    else if (slow !== null && (!known || slow <= known.dbm + STATIC_CLOSE_DB)) level = slow;
    if (level === null) return false;
    this.known.set(settings, { dbm: known ? Math.min(known.dbm, level) : level, at: now });
    this.closedAt = now;
    return true;
  }
}

class StrengthReader {
  // free(): nobody is pressing keys. wanted(): a signal is on whose strength should be shown.
  constructor(tuner, free, wanted) {
    Object.assign(this, { tuner, free, wanted, pressedAt: -Infinity, since: null, quietAt: null, backAt: null, seen: false, gaveUp: false, watch: new StaticWatch() });
    this.was = localStorage.getItem(LOAN_STORE);  // null: the radio is as the user left it
    tuner.before = () => this.giveBack();
  }

  get screen() { return this.tuner.link.frame.screen; }

  // The graph itself: MENU does something else in the close-up and while a frequency is typed.
  get onGraph() {
    return this.tuner.link.connected && isSpectrum(this.screen) && readSpectrumEntry(this.screen) === null && !isCloseUp(this.screen);
  }

  setWas(was) {
    this.was = was;
    this.quietAt = this.backAt = null;
    this.seen = false;
    if (was === null) localStorage.removeItem(LOAN_STORE); else localStorage.setItem(LOAN_STORE, was);
  }

  pressMenu(now) {
    this.pressedAt = now;
    this.tuner.link.press(KEY.MENU);
  }

  // Called for every new screen, and in between.
  check(receiving, now = performance.now()) {
    if (!receiving) { this.since = null; this.gaveUp = false; this.watch.reset(); } else this.since ??= now;
    if (this.tuner.busy || !this.tuner.link.connected || (this.was === null && !receiving) || !this.onGraph) return;
    const text = statusText(this.screen), auto = /^A:(WEAK|NORM|STRG)/.test(text), manual = text.startsWith("M ");
    if (!auto && !manual) return;
    if (this.was === null) {
      if (auto && !TELLS_LEVEL.test(text) && !this.gaveUp && now - this.since >= LOAN_AFTER_MS && now - this.pressedAt >= LOAN_RETRY_MS && this.free() && this.wanted()) {
        this.setWas(text);
        this.pressMenu(now);
      }
    } else if (auto) {
      // Back in automatic, or MENU hasn't arrived yet.
      this.backAt ??= now;
      if (now - Math.max(this.backAt, this.pressedAt) < (this.seen ? LOAN_RETRY_MS : LOAN_LOST_MS)) return;
      this.gaveUp = !this.seen;
      this.setWas(null);
    } else {
      this.seen = true;
      this.backAt = null;
      if (receiving) {
        this.quietAt = null;
        if (this.onlyStatic(text, now, now - this.pressedAt >= LOAN_RETRY_MS && this.free())) this.pressMenu(now);  // automatic lets go of it
        return;
      }
      this.quietAt ??= now;
      if (now - this.quietAt >= LOAN_QUIET_MS && now - this.pressedAt >= LOAN_RETRY_MS && this.free()) this.pressMenu(now);
    }
  }

  // In FM only: weak AM and USB can be understood closer to the static.
  onlyStatic(text, now, ready) {
    const level = text.match(/^M (-?\d+)\/(-?\d+)$/), above = SENSE_DB[this.was.match(/^A:(\w+)/)?.[1]];
    if (!level || !above) return false;
    const { mode, step, listen } = readSpectrum(this.screen);
    if (mode !== "FM") return false;
    const band = Math.floor(baseFrequency(this.screen) / 1e6);  // 10 MHz each
    return this.watch.isStatic(`${band} ${step} ${listen}`, Number(level[1]), Number(level[2]) - above, now, ready);
  }

  // Before one of the page's own jobs, which then find the radio as the user left it.
  async giveBack() {
    if (this.was === null || !this.onGraph) return;
    const { tuner } = this;
    // The first MENU may still be on its way.
    if (isAuto(this.screen) && performance.now() - this.pressedAt < LOAN_RETRY_MS) await tuner.until(screen => !isAuto(screen), "", 600).catch(tuner.unlessLost);
    await new QuickKeys(tuner).setSquelchMode(true);
    this.setWas(null);
  }

  // Before a key the user presses. True if that key is already done: MENU, for someone who sees A, means manual.
  beforeKey(key, long) {
    if (this.was === null || !this.onGraph) return false;
    if (key === KEY.MENU) {
      this.setWas(null);
      return !long;
    }
    if (LOAN_LINE_KEYS.includes(key) && !(this.seen && isAuto(this.screen))) this.pressMenu(performance.now());
    return false;
  }

  // What the status text should say, or null to leave it.
  shownInstead(text) {
    if (this.was !== null && text.startsWith("M ")) return this.was;
    return text.match(TELLS_LEVEL)?.[1] ?? null;
  }
}
