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

const statusText = screen => findText(screen).runs.find(run => run.y < 8 && run.x <= 3)?.text.trim() ?? "";

class StrengthReader {
  // free(): nobody is pressing keys. wanted(): a signal is on whose strength should be shown.
  constructor(tuner, free, wanted) {
    Object.assign(this, { tuner, free, wanted, pressedAt: -Infinity, since: null, quietAt: null, backAt: null, seen: false, gaveUp: false });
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
    if (!receiving) { this.since = null; this.gaveUp = false; } else this.since ??= now;
    if (this.tuner.busy || !this.tuner.link.connected || (this.was === null && !receiving) || !this.onGraph) return;
    const text = statusText(this.screen), auto = /^A:(WEAK|NORM|STRG)/.test(text), manual = text.startsWith("M ");
    if (!auto && !manual) return;
    if (this.was === null) {
      if (auto && !this.gaveUp && now - this.since >= LOAN_AFTER_MS && now - this.pressedAt >= LOAN_RETRY_MS && this.free() && this.wanted()) {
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
      if (receiving) { this.quietAt = null; return; }
      this.quietAt ??= now;
      if (now - this.quietAt >= LOAN_QUIET_MS && now - this.pressedAt >= LOAN_RETRY_MS && this.free()) this.pressMenu(now);
    }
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
  shownInstead(text) { return this.was !== null && text.startsWith("M ") ? this.was : null; }
}
