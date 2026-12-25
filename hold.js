// The Hold button beside the station names: the radio stays on one frequency, on its main screen, until Back to spectrum.
// The spectrum itself can't do that: it moves on as soon as a signal ends. Everything changed on the main screen is put back.
"use strict";

const HOLD_STORE = "uvk1-hold";
const HOLD_CLOSE = 100;     // 1 kHz, in units of 10 Hz: the main screen takes whole kHz and rounds them to its step
const HOLD_BELOW = 1000e5;  // from 1000 MHz the main screen takes digits differently
const MODE_ITEM = [1, 2], MODE_TITLE = "Mode", MODE_CHOICES = ["FM", "AM", "USB"];
const BAND_STARTS = [0, 108e5, 137e5, 174e5, 350e5, 400e5, 470e5];  // the radio keeps a step and FM or AM for each: F1 to F7
const TYPED_WITHIN_MS = 3500;  // the radio stops waiting for more digits sooner than this
// The main screen's steps, in units of 10 Hz. F with SIDE 1 goes up, with SIDE 2 down.
const MAIN_STEPS = [1, 5, 10, 25, 50, 100, 125, 250, 500, 625, 833, 900, 1000, 1250, 1500, 2000, 2500, 3000, 5000, 10000, 12500, 20000, 25000, 50000];

const bandLabel = units => `F${BAND_STARTS.findLastIndex(start => units >= start) + 1}`;

// What the VFO with the arrow shows: { label: "F3", units, step, mode, typing }. typing is a half-typed frequency, such as
// "145.6--". What can't be read is null.
function mainVfo(screen) {
  const page = arrowPage(screen);
  if (page === null) return null;
  const { runs } = findText(screen);
  const large = runs.find(r => r.cap === 14 && r.x >= 30 && r.y >> 3 === page)?.text ?? "";
  const last = runs.find(r => r.x >= 110 && r.y >> 3 === page + 1 && /^\d\d$/.test(r.text.trim()))?.text.trim();
  const small = pattern => runs.filter(r => [page + 1, page + 2, 6].includes(r.y >> 3)).map(r => r.text.trim().match(pattern)?.[1]).find(Boolean) ?? null;
  const row = pattern => runs.filter(r => r.y >> 3 === page + 2).map(r => r.text.trim().match(pattern)?.[1]).find(Boolean) ?? small(pattern);
  const step = row(/^(\d+(?:\.\d\d)?)K$/);
  return {
    label: vfoLabel(screen),
    units: last && /^\d{2,3}\.\d{3}$/.test(large) ? Math.round(Number(large) * 1e5) + Number(last) : null,
    typing: !last && /^[\d-]{3}\.[\d-]{3}$/.test(large) ? large : null,
    step: step && Math.round(Number(step) * 100),
    mode: row(/^(FM|AM|USB)$/),
  };
}

// Where the radio ends up when a frequency is typed (FREQUENCY_RoundToStep in the firmware).
function roundToStep(units, step) {
  if (step === 833) {  // typed as an aviation channel name: 118.010 is 118.00833
    const base = Math.floor(units / 2500) * 2500, channel = Math.floor((units - base) / 700);
    return base + channel * 833 + (channel === 3 ? 1 : 0);
  }
  if (step === 1 || !step) return units;
  const part = step >= 1000 ? step / 2 : step;
  return Math.floor((units + Math.floor((part + 1) / 2)) / part) * part;
}

// What to type to get closest: { digits: "145600", off }. off is how far away that is.
function digitsFor(units, step) {
  const near = Math.round(units / 100);
  let best = null;
  for (let khz = near - 15; khz <= near + 15; khz++) {
    const off = Math.abs(roundToStep(khz * 100, step) - units), far = Math.abs(khz - near);
    if (!best || off < best.off || (off === best.off && far < best.far)) best = { digits: String(khz).padStart(6, "0"), off, far };
  }
  return best;
}

class HoldKeys extends QuickKeys {
  readMain() {
    return this.tuner.until(screen => { const vfo = mainVfo(screen); return vfo?.label && vfo.units && vfo; }, "The main screen's frequency can't be read, so try again");
  }

  // EXIT wipes a digit at a time.
  async wipeTyping() {
    const typing = screen => { const vfo = mainVfo(screen); return vfo && vfo.typing; };
    for (let i = 0; i < 12; i++) {
      const there = await this.tuner.until(screen => mainVfo(screen), "", 600).catch(this.tuner.unlessLost);
      if (!there?.typing) return;
      await this.tuner.changed(KEY.EXIT, typing);
    }
  }

  // Types six digits. A digit that doesn't show up in time is left to the caller, which looks at what the radio made of it.
  async type(digits) {
    const { tuner } = this;
    await this.wipeTyping();
    for (let i = 1; i < digits.length; i++) {
      const shown = digits.slice(0, i).padEnd(6, "-"), want = `${shown.slice(0, 3)}.${shown.slice(3)}`;
      await tuner.press(Number(digits[i - 1]));
      if (!await tuner.until(screen => mainVfo(screen)?.typing === want, "", RETRY_AFTER_MS).catch(tuner.unlessLost)) return;
    }
    await tuner.press(Number(digits.at(-1)));
    await sleep(SETTLE_MS / 2);
    await tuner.until(screen => mainVfo(screen)?.units, "", TYPED_WITHIN_MS).catch(tuner.unlessLost);
  }

  async setMainStep(wanted) {
    this.tuner.onStep(`${wanted / 100} kHz step`);
    for (let i = 0; i < 2 * MAIN_STEPS.length; i++) {
      const { step } = await this.readMain();
      if (step === wanted) return;
      if (!step) break;
      await this.withF(step < wanted ? KEY.SIDE1 : KEY.SIDE2, screen => { const now = mainVfo(screen)?.step; return now && now !== step; }, "The radio's step didn't change");
    }
    throw new Error("The radio didn't take the step");
  }

  // Puts the main screen on a frequency. The step is changed only if the radio couldn't get there with the one it has.
  // Resolves to what it shows. before(vfo) is called first for each step that is changed.
  async tuneMain(units, likeStep = null, before = () => {}) {
    const { tuner } = this;
    for (let attempt = 0; attempt < 6; attempt++) {
      await this.wipeTyping();
      let vfo = await this.readMain();
      if (vfo.label === bandLabel(units) && Math.abs(vfo.units - units) <= HOLD_CLOSE) {
        await sleep(SETTLE_MS);  // a key that arrives late may still change it
        const now = mainVfo(this.screen) ?? await this.readMain();
        if (now.units === vfo.units) return now;
        continue;
      }
      if (vfo.label === bandLabel(units) && vfo.step && digitsFor(units, vfo.step).off > HOLD_CLOSE) {
        const at = MAIN_STEPS.indexOf(vfo.step), nearest = MAIN_STEPS.map((_, i) => i).sort((a, b) => Math.abs(a - at) - Math.abs(b - at)).map(i => MAIN_STEPS[i]);
        const step = [likeStep, ...nearest].find(s => MAIN_STEPS.includes(s) && digitsFor(units, s).off <= HOLD_CLOSE);
        before(vfo);
        await this.setMainStep(step);
        vfo = await this.readMain();
      }
      tuner.onStep(`${(units / 1e5).toFixed(3)} MHz`);
      await this.type(digitsFor(units, vfo.label === bandLabel(units) ? vfo.step : null).digits);
    }
    throw new Error(`The radio didn't take ${(units / 1e5).toFixed(3)} MHz on its main screen`);
  }

  setMainMode(mode) {
    this.tuner.onStep(mode);
    return this.menuSetting(MODE_ITEM, MODE_TITLE, MODE_CHOICES, mode);
  }

  setReceiveMode(value) {
    this.tuner.onStep(value === RX_MODES[0] ? "one frequency only" : "dual watch as before");
    return this.menuSetting(RX_MODE_ITEM, RX_MODE_TITLE, RX_MODES, value);
  }

  // Goes from the spectrum to one frequency: { units, mode, step }. last is what an earlier hold still has to put back.
  // Resolves to { units, mode, step, band, undo }, for back().
  async start({ units, mode, step }, last) {
    if (units >= HOLD_BELOW) throw new Error("Hold works below 1000 MHz only");
    if (Number(readSpectrum(this.screen).step ?? 99) < CENTRED_BELOW) throw new Error("Hold needs steps of 2.5k or more. Press 1 for a bigger step, then try again");
    const band = await this.readBand(true);
    this.tuner.onStep("main screen");
    await this.main();
    const label = await this.tuner.until(vfoLabel, "The main screen can't be read, so try again");
    if (!label.startsWith("F")) throw await this.after(band, new Error("The main screen shows a saved channel. Click Freq / Channel, then try again"));
    if (label.endsWith("+")) throw await this.after(band, new Error("The main screen is above 1000 MHz. Put it on a lower frequency, then try again"));
    let undo = null;
    try {
      const shown = await this.readMain();
      if (last && Math.abs(last.units - shown.units) <= 1) await this.putBack(last.undo);
      const { units: home } = await this.readMain();
      undo = { home, label: bandLabel(units), step: null, mode: null, receive: null };
      if (!statusShows(this.screen, ONE_VFO_ICON)) undo.receive = await this.setReceiveMode(RX_MODES[0]);
      const there = await this.tuneMain(units, step, vfo => { undo.step ??= vfo.step; });
      if (there.mode !== mode) {
        undo.mode = there.mode;
        const was = await this.setMainMode(mode);
        undo.mode ??= was === mode ? null : was;
      }
      const now = await this.tuneMain(units, step);
      return { units: now.units, mode, step, band, undo };
    } catch (error) {
      if (!this.tuner.link.connected) throw error;
      if (undo) await this.putBack(undo).catch(this.tuner.unlessLost);
      throw await this.after(band, error);
    }
  }

  // Back on the spectrum after something went wrong. Resolves to that error.
  async after(band, error) {
    await this.band(band).catch(this.tuner.unlessLost);
    return error;
  }

  // One thing that can't be put back doesn't stop the rest.
  async putBack({ home, label, step, mode, receive }) {
    let problem = null;
    const put = job => job().catch(error => { this.tuner.unlessLost(error); problem ??= error; });
    await this.main();
    if ((await this.readMain()).label === label) {
      if (mode) await put(() => this.setMainMode(mode));
      if (step) await put(() => this.setMainStep(step));
    }
    await put(() => this.tuneMain(home));
    if (receive && receive !== RX_MODES[0]) await put(() => this.setReceiveMode(receive));
    if (problem) throw problem;
  }

  async back({ band, undo }) {
    let problem = null;
    await this.putBack(undo).catch(error => { this.tuner.unlessLost(error); problem = error; });
    const text = await this.band({ ...band, name: "Spectrum" });
    if (problem) throw new Error(`Back on the spectrum, but the main screen couldn't be put back as it was: ${problem.message}`);
    return text;
  }
}

const holdKeys = new HoldKeys(tuner);
let hold = loadHold();     // what start() gave, with active: the radio is still held there. Otherwise only undo still matters.
let holdJob = false;       // the button's job is running
let holdSeen = false;      // the radio has shown the held frequency since the page was opened
let holdMoved = "";        // another frequency on the last check, to skip half-updated screens

function loadHold() {
  try {
    const saved = JSON.parse(localStorage.getItem(HOLD_STORE));
    return Number.isFinite(saved?.units) && saved.band?.squelch && Number.isFinite(saved.undo?.home) ? saved : null;
  } catch {
    return null;
  }
}

function setHold(next) {
  hold = next;
  if (hold) localStorage.setItem(HOLD_STORE, JSON.stringify(hold)); else localStorage.removeItem(HOLD_STORE);
}

const heardOnHold = () => ({ units: hold.units, step: hold.step, mode: hold.mode, now: false, at: new Date(),
  stations: mergeSites(stationsOn(hold.units, hold.mode, hold.step)) });

// Called for every check of the names. True while the radio is held on a frequency.
function checkHold(screen) {
  if (!hold?.active || !link.connected) return false;
  if (holdJob || tuner.busy) return true;
  if (isSpectrum(screen)) {  // opened another way
    setHold({ ...hold, active: false });
    if (heard) showNames();
    return false;
  }
  if (isFmRadio(screen)) return false;
  const vfo = mainVfo(screen);
  if (!vfo?.units) return true;
  const mode = vfo.mode ?? hold.mode, key = `${vfo.units} ${mode}`;
  if (vfo.units !== hold.units || mode !== hold.mode) {
    if (key !== holdMoved) { holdMoved = key; return true; }
    if (!holdSeen) { setHold(null); return false; }  // changed while the page was away
    setHold({ ...hold, units: vfo.units, mode });  // tuned with the radio's keys
    heard = heardOnHold();
  } else if (!holdSeen) heard = heardOnHold();
  holdSeen = true;
  holdMoved = "";
  return true;
}

function sayHold(text, ok = true) {
  $("holdStatus").textContent = text;
  $("holdStatus").classList.toggle("problem", !ok);
}

async function toggleHold() {
  if (link.app) return live.hold();
  if (tuner.busy || !link.connected) return;
  const going = !hold?.active;
  if (going && !heard) return;
  releaseAll();
  const { units, mode, step } = heard ?? hold;
  holdJob = true;
  tuner.onStep = step => sayHold(`${going ? "Holding" : "Back to spectrum"}: ${step}…`);
  tuner.onStep(going ? "leaving the spectrum" : "putting the main screen back");
  const pending = tuner.run(async () => {
    if (!going) return holdKeys.back(hold);
    const next = await holdKeys.start({ units, mode, step }, hold);
    setHold({ ...next, active: true });
    return "";
  });
  updateButtons();
  const result = await pending;
  holdJob = false;
  if (going && result.ok) {
    holdSeen = true;
    heard = heardOnHold();
  } else if (!going && link.connected && isSpectrum(link.frame.screen)) setHold(null);
  sayHold(result.ok ? "" : result.text, result.ok);
  updateButtons();
  if (link.frame) { nextCheck = 0; checkHeard(link.frame); }
  if (heard) showNames();
}

$("hold").addEventListener("click", event => {
  event.currentTarget.blur();  // so Enter goes to the radio afterwards
  toggleHold();
});
