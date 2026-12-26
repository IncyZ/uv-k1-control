// Sets the spectrum screen up by pressing the radio's keys, checking its screen after each one.
"use strict";

const KEY_TIMEOUT_MS = 2000;
const OPEN_TIMEOUT_MS = 5000;  // the spectrum is an app the radio loads first
const RETRY_AFTER_MS = 1200;   // no change by then: press the key again
const RELEASE_MS = 120;        // see press()
const SETTLE_MS = 400;
const TYPING_ATTEMPTS = 4;
const EMPTY_ENTRY = "-".repeat(10);
const SPECTRUM_COUNTS = [128, 16, 32, 64];  // the order key 4 goes through
const SPECTRUM_STEPS = ["0.01", "0.10", "0.50", "1.00", "2.50", "5.00", "6.25", "8.33", "10.00", "12.50",
  "15.00", "20.00", "25.00", "50.00", "100.00"];  // kHz; key 1 goes up, 7 down

class Tuner {
  constructor(link) {
    this.link = link;
    this.busy = false;
    this.onStep = () => {};  // called with a few words on what is being set
    this.before = async () => {};  // done first in every job; see strength.js
    this.log = [];           // the last job's steps and keys
    this.startedAt = 0;
    this.unlessLost = error => { if (!this.link.connected) throw error; };
  }

  // Resolves to { ok, text }. wanted: { from: "134.000", count: 128, step: "8.33", mode: "AM", listen: "25" }.
  // listen, the listening bandwidth, may be left out to keep the radio's own.
  async showSpectrum(wanted) {
    if (this.busy) return { ok: false, text: "Still setting up the last one" };
    if (!this.link.connected) return { ok: false, text: "Connect the radio first" };
    this.busy = true;
    this.log = [];
    this.startedAt = performance.now();
    try {
      await this.before();
      return { ok: true, text: await this.reach(wanted) };
    } catch (error) {
      this.note(error.message);
      this.note(`screen ${btoa(String.fromCharCode(...this.link.frame.screen))}`);
      if (this.link.connected) await this.closeEntry().catch(() => {});
      return { ok: false, text: error.message };
    } finally {
      this.busy = false;
    }
  }

  // Opens the spectrum, sets it up and checks it. Resolves to a description of what it shows.
  async reach(wanted) {
    for (let attempt = 0; attempt < 3; attempt++) {
      let onSpectrum = isSpectrum(this.link.frame.screen);
      try {
        await this.openSpectrum();
        onSpectrum = true;
        await this.setUp(wanted);
      } catch (error) {
        // A key that was late as well as repeated can leave the graph or open the entry line.
        // Then start again; anything else is a real problem.
        await sleep(SETTLE_MS);
        const { screen } = this.link.frame;
        const knockedOff = onSpectrum && (!isSpectrum(screen) || readSpectrumEntry(screen) !== null);
        if (!knockedOff || !this.link.connected || attempt === 2) throw error;
        this.note(`${error.message}: starting again`);
        continue;
      }
      await sleep(SETTLE_MS);  // a key that arrives late may still change something
      const shown = readSpectrum(this.link.frame.screen);
      const right = shown.start === Number(wanted.from).toFixed(5) && shown.count === wanted.count && shown.mode === wanted.mode
        && [null, wanted.step].includes(shown.step) && (!wanted.listen || [null, wanted.listen].includes(shown.listen))
        && this.jumpsHalf(shown);
      if (right) return `${shown.start} to ${shown.end} MHz, ${wanted.mode}`;
      this.note("not right yet, setting it again");
    }
    throw new Error("Stopped: the radio's settings keep changing. Click the button to try again");
  }

  // Runs any other key-pressing job, which resolves to a few words on the result. Resolves to { ok, text }.
  async run(job) {
    if (this.busy) return { ok: false, text: "Still busy with the last one" };
    if (!this.link.connected) return { ok: false, text: "Connect the radio first" };
    this.busy = true;
    this.log = [];
    this.startedAt = performance.now();
    try {
      await this.before();
      return { ok: true, text: await job() };
    } catch (error) {
      this.note(error.message);
      this.note(`screen ${btoa(String.fromCharCode(...this.link.frame.screen))}`);
      if (this.link.connected) await this.closeEntry().catch(() => {});
      return { ok: false, text: error.message };
    } finally {
      this.busy = false;
    }
  }

  async setUp(wanted) {
    await this.adjust(`${wanted.count} steps`, s => s.count, wanted.count, () => KEY.N4);
    await this.adjust(`${wanted.step} kHz steps`, s => s.step, wanted.step, now => this.stepKey(now, wanted.step));
    if (!this.jumpsHalf(readSpectrum(this.link.frame.screen))) {
      for (const step of [SPECTRUM_STEPS[(SPECTRUM_STEPS.indexOf(wanted.step) + 1) % SPECTRUM_STEPS.length], wanted.step]) {
        await this.adjust(`${step} kHz steps`, s => s.step, step, now => this.stepKey(now, step));
      }
    }
    await this.adjust(wanted.mode, s => s.mode, wanted.mode, () => KEY.N0);
    await this.enterFrequency(wanted.from);
    if (wanted.listen) await this.adjust(`${wanted.listen} kHz listening bandwidth`, s => s.listen, wanted.listen, () => KEY.N6);
  }

  // Whether the arrow keys move the spectrum by half its width, or true if that can't be read. The radio
  // starts at 800 kHz when it is switched on, and works it out only when the step or count changes.
  jumpsHalf({ count, step, jump }) {
    return !jump || !count || !step || Math.round(jump * 100) === Math.floor(count * Math.round(step * 100) / 2);
  }

  // The key that goes the shorter way round from one step to another.
  stepKey(now, wanted) {
    const total = SPECTRUM_STEPS.length;
    const up = (SPECTRUM_STEPS.indexOf(wanted) - SPECTRUM_STEPS.indexOf(now) + total) % total;
    return up <= total / 2 ? KEY.N1 : KEY.N7;
  }

  // Makes the spectrum forget the frequencies skipped with SIDE 1, which it does when the step changes.
  // Goes one step up and back. Resolves to whether it worked.
  async clearSkipped() {
    if (this.busy) return false;
    this.busy = true;
    this.onStep = () => {};
    this.log = [];
    this.startedAt = performance.now();
    try {
      await this.before();
      const step = await this.until(screen => readSpectrum(screen).step, "The step can't be read");
      const other = SPECTRUM_STEPS[(SPECTRUM_STEPS.indexOf(step) + 1) % SPECTRUM_STEPS.length];
      const setStep = wanted => this.adjust(`${wanted} kHz steps`, s => s.step, wanted, now => this.stepKey(now, wanted));
      await setStep(other);
      for (let i = 0; i < 3; i++) {
        await setStep(step);
        await sleep(SETTLE_MS);  // a key that arrives late may still change it
        if (readSpectrum(this.link.frame.screen).step === step) return true;
      }
      return false;
    } catch (error) {
      this.note(error.message);
      return false;
    } finally {
      this.busy = false;
    }
  }

  async pressUntil(key, check, problem, timeout) {
    await this.press(key);
    return this.until(check, problem, timeout);
  }

  async until(check, problem, timeout = KEY_TIMEOUT_MS) {
    const end = performance.now() + timeout;
    let checked = null;
    for (;;) {
      if (!this.link.connected) throw new Error("The connection was lost before that was finished");
      if (this.link.frame !== checked) {
        checked = this.link.frame;
        const result = check(checked.screen);
        if (result) return result;
      }
      if (performance.now() > end) throw new Error(problem);
      await sleep(15);
    }
  }

  // From the normal screen the spectrum is F, then 5. Holding 5 does something else.
  async openSpectrum() {
    if (isSpectrum(this.link.frame.screen)) await this.closeEntry();
    // EXIT turns the FM radio off, after wiping any digits typed there.
    for (let i = 0; i < 6 && isFmRadio(this.link.frame.screen); i++) await this.changed(KEY.EXIT, isFmRadio);
    for (let i = 0; i < 4 && isMenu(this.link.frame.screen); i++) {
      await this.changed(KEY.EXIT, screen => isMenu(screen) && arrowPage(screen) === null ? columns(screen, 1, 0, WIDTH) : "closed");
    }
    // The radio shows its list of apps after one has closed.
    for (let i = 0; i < 4 && isAppList(this.link.frame.screen); i++) {
      await this.changed(KEY.EXIT, isAppList);
      await this.until(screen => arrowPage(screen) !== null, "", 600).catch(this.unlessLost);  // it blinks while the radio receives
    }
    const fKey = screen => statusShows(screen, F_KEY_ICON);
    for (let i = 0; i < 2 && !isSpectrum(this.link.frame.screen); i++) {
      if (arrowPage(this.link.frame.screen) === null) throw new Error("Put the radio on its normal screen or the spectrum, then try again");
      this.onStep("opening the spectrum");
      if (!fKey(this.link.frame.screen) && !await this.pressUntil(KEY.F, fKey, "").catch(this.unlessLost)) {
        await this.pressUntil(KEY.F, fKey, "The F key didn't work. Check the radio isn't locked");
      }
      await this.pressUntil(KEY.N5, isSpectrum, "", OPEN_TIMEOUT_MS).catch(this.unlessLost);
    }
    if (!isSpectrum(this.link.frame.screen)) throw new Error("The spectrum didn't open. In v8 it is an app: install Spectrum from Apps in UV Studio");
    // EXIT leaves the close-up of one frequency, after closing its gain menu if that is open.
    for (let i = 0; i < 2 && isCloseUp(this.link.frame.screen); i++) await this.changed(KEY.EXIT, isCloseUp);
    await this.until(shown => readSpectrum(shown).count, "The spectrum isn't showing its settings");
  }

  // Presses keys until a setting shows the wanted value.
  async adjust(name, read, wanted, nextKey) {
    this.onStep(name);
    this.note(name);
    const problem = `Stopped: couldn't set ${name}. The radio may be showing a signal over it, so try again`;
    let misses = 0;
    for (let presses = 0; presses <= SPECTRUM_STEPS.length; presses++) {
      const now = await this.until(screen => read(readSpectrum(screen)), problem);
      if (now === wanted) return;
      await this.press(nextKey(now));
      try {
        await this.until(screen => ![null, now].includes(read(readSpectrum(screen))), problem, RETRY_AFTER_MS);
        misses = 0;
      } catch (error) {
        if (!this.link.connected || ++misses === 3) throw error;
      }
    }
    throw new Error(problem);
  }

  // Types the left edge, or the middle with steps below 2.5 kHz: 5 opens the entry line, * is the decimal point, MENU confirms. Anything that
  // goes wrong on the way is wiped and typed again.
  async enterFrequency(mhz) {
    this.onStep(`${mhz} MHz`);
    this.note(`${mhz} MHz`);
    const base = Math.round(Number(mhz) * 1e5), text = String(Number(mhz));
    for (let attempt = 0; attempt < TYPING_ATTEMPTS; attempt++) {
      if (baseFrequency(this.link.frame.screen) === base) return;
      await this.openEntry();
      let typed = 0;
      while (typed < text.length) {
        const want = text.slice(0, typed + 1).padEnd(10, "-");
        const char = text[typed];
        if (await this.changed(char === "." ? KEY.STAR : Number(char), readSpectrumEntry) !== want) break;
        typed++;
      }
      if (typed < text.length) continue;
      await this.press(KEY.MENU);
      // Never press MENU twice: on the spectrum itself it switches between automatic and manual.
      if (await this.until(screen => baseFrequency(screen) === base, "").catch(this.unlessLost)) return;
    }
    throw new Error(`Stopped: the radio didn't take ${mhz} MHz. Click the button to try again`);
  }

  // Opens the entry line, and empties it if something is typed there.
  async openEntry() {
    for (let misses = 0; misses < 3;) {
      const entry = readSpectrumEntry(this.link.frame.screen);
      if (entry === EMPTY_ENTRY) return;
      if (await this.changed(entry === null ? KEY.N5 : KEY.EXIT, readSpectrumEntry) === undefined) misses++;
    }
    throw new Error("Stopped: the spectrum didn't open its frequency entry. If it is showing a scan range, clear that, then try again");
  }

  // Back to the graph. EXIT wipes a digit at a time, then closes the line. It must not be pressed
  // on the graph, where it would leave the spectrum.
  async closeEntry() {
    for (let i = 0, misses = 0; i < 15 && misses < 3 && readSpectrumEntry(this.link.frame.screen) !== null; i++) {
      if (await this.changed(KEY.EXIT, readSpectrumEntry) === undefined) misses++;
    }
  }

  // Presses a key and resolves to what `read` then gives, or undefined if it stays the same.
  async changed(key, read) {
    const before = read(this.link.frame.screen);
    await this.press(key);
    const now = await this.until(screen => { const value = read(screen); return value !== before && { value }; }, "", RETRY_AFTER_MS)
      .catch(this.unlessLost);
    return now?.value;
  }

  // The spectrum app misses a key that comes again before it has seen the last one released.
  async press(key, long = false) {
    await sleep(RELEASE_MS);
    this.note(`key ${key}${long ? " held" : ""}`);
    this.link.press(key, long);
  }

  // What happened, for the "Save details" button.
  note(text) {
    this.log.push(`${((performance.now() - this.startedAt) / 1000).toFixed(2)}s ${text}`);
  }
}
