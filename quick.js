// Quick buttons under the help text. Each presses the radio's own keys, checking its screen on the way.
// None of them transmits, or changes anything only used for transmitting.
"use strict";

const LOCK_ICON = "7c464545454545467c", SCAN_ICON = "264949494932", ONE_VFO_ICON = "007f021c027f003e4141413e";
const LIGHT_ICONS = { on: "0c12216d796d21120c", off: "0c122161616121120c" };
const RX_MODE_ITEM = [5, 3], RX_MODE_TITLE = "RxMode";  // its number in the radio's full menu list
const RX_MODES = ["MAIN ONLY", "DUAL RX RESPOND", "CROSS BAND", "MAIN TX DUAL RX", "FULL RX RESPOND", "MAIN TX FULL RX"];
const MAIN_WIDTHS = { WIDE: "25", NAR: "12.5", "NAR+": "6.25" };
// Enough for FM voice and data, with less static than 25k.
const FM_LISTEN = "12.5";
const AIRBAND = { from: 118, to: 137, step: "8.33", mode: "AM", listen: "25" };
const HOLD_TIMEOUT_MS = 3000;
const MENU_READY_MS = 650;  // within half a second of opening, the menu forgets the first digit of a number
const FIRST_SWEEP_MS = 1500;  // after this automatic has set its squelch line
const CENTRED_BELOW = 2.5;  // kHz: with steps smaller than this the radio writes the middle frequency, not the left edge
const RADIO_RANGE = [18e5, 1300e5];  // what the spectrum's frequency entry takes, in units of 10 Hz
const NUDGES = {
  count: { name: n => `${n} steps`, values: [16, 32, 64, 128], key: () => KEY.N4 },
  step: { name: n => `${Number(n)}k step`, values: SPECTRUM_STEPS, key: (tuner, now, wanted) => tuner.stepKey(now, wanted) },
  mode: { name: n => n, values: ["FM", "AM", "USB"], round: true, key: () => KEY.N0 },
  listen: { name: n => `${n}k bandwidth`, values: ["6.25", "12.5", "25"], key: () => KEY.N6 },
};
const SLOW_ENTRY_MS = 3000;  // typing a frequency takes less, unless a key came late or was lost
const SENSES = ["WEAK", "NORM", "STRG"];  // automatic squelch; key 3 goes up, 9 down
const JUMP_RANGE = [100, 2000];  // kHz, where the radio stops
const SQUELCH_DB = 3;  // what the quick buttons move the spectrum's line by

const isLocked = screen => statusShows(screen, LOCK_ICON);
const isScanning = screen => columns(screen, 0, 9, 6) === SCAN_ICON;
const lightState = screen => Object.keys(LIGHT_ICONS).find(state => statusShows(screen, LIGHT_ICONS[state])) ?? "normal";
const hasRun = (screen, test) => findText(screen).runs.some(run => test(run, run.text.trim()));
const isFmRadio = screen => arrowPage(screen) === null && hasRun(screen, (run, text) => text === "FM" && run.x <= 3 && run.y >> 3 === 1 && run.cap > 8);
const isAuto = screen => columns(screen, 0, 0, 7) === SPECTRUM_AUTO;
// The box around the chosen name in Fusion's list of apps.
const APP_BOXES = [[19, 102], [24, 105]];  // from and to, in v7 and v8
const APP_NAME_LENGTH = 11;  // v8 shows no more
// The chosen app's name as the list shows it, or null.
function chosenApp(screen) {
  if (!isAppList(screen)) return null;
  for (const [from, to] of APP_BOXES) {
    const page = [2, 3, 4, 5, 6].find(p => [from, to].every(x => Array.from({ length: 8 }, (_, y) => pixelOn(screen, x, p * 8 + y)).join("") === "11111110"));
    if (!page) continue;
    // The name is drawn in reverse, so turn it back first.
    const plain = screen.slice();
    for (let y = page * 8; y < page * 8 + 8; y++) for (let x = from + 1; x < to; x++) plain[y * 16 + (x >> 3)] ^= 1 << (x & 7);
    for (let y = page * 8; y < page * 8 + 8; y++) for (const x of [from, to]) plain[y * 16 + (x >> 3)] &= ~(1 << (x & 7));
    const run = findText(plain).runs.find(r => r.y >> 3 === page && r.x > from && r.x < from + 6);
    return run?.text.trim() || null;
  }
  return null;
}
const isFinder = screen => hasRun(screen, (run, text) => run.x <= 3 && run.y >> 3 === 4 && text.startsWith("Freq:"));

// Where the menu is: { level: "categories" | "list" | "setting", title, value }, or null. The selected
// name is in the middle of a list, and at the top once its setting is open.
function readMenu(screen) {
  const found = findShapes(findText(screen));
  const menu = found.shapes.find(s => s.type === "menu");
  if (!menu) return null;
  const large = found.runs.filter(r => r.cap > 8);
  const nameAt = page => large.find(r => r.x <= 1 && r.y >> 3 === page)?.text.trim() ?? null;
  const top = nameAt(1), middle = nameAt(3);
  if (menu.separator === 64) return { level: "categories", title: middle, value: "" };
  const value = large.filter(r => r.x > 48).sort((a, b) => a.y - b.y || a.x - b.x).map(r => r.text.trim()).join(" ");
  return { level: top ? "setting" : "list", title: top ?? middle, value };
}

function whichScreen(screen) {
  if (arrowPage(screen) !== null) return "main";
  if (readSpectrumEntry(screen) !== null) return "entry";
  if (isSpectrum(screen)) return isCloseUp(screen) ? "close-up" : "spectrum";
  return readMenu(screen)?.level ?? (isFmRadio(screen) ? "FM radio" : isFinder(screen) ? "finder" : "other");
}

// The main screen's squelch level, or null.
function squelchLevel(screen) {
  const run = findText(screen).runs.find(r => /^SQL\d$/.test(r.text.trim()));
  return run ? Number(run.text.trim()[3]) : null;
}

// "F3" (a frequency, in band 3) or "0012" (a channel): what the VFO with the arrow shows.
function vfoLabel(screen) {
  const page = arrowPage(screen);
  return findText(screen).runs.find(r => r.x <= 3 && r.y >> 3 === page + 1 && /^(F\d\+?|\d{4})$/.test(r.text.trim()))?.text.trim() ?? null;
}

// The tuning step and bandwidth the main screen shows for the VFO with the arrow, as the spectrum would write
// them: { step: "8.33", listen: "25" }. Either is null if it isn't there: with a tone set, the tone replaces the step.
function mainSettings(screen) {
  const row = arrowPage(screen) + 2;
  const texts = findText(screen).runs.filter(r => r.y >> 3 === row).map(r => r.text.trim());
  const step = texts.map(t => t.match(/^(\d+\.\d\d)K$/)?.[1]).find(Boolean);
  // The spectrum has fewer steps. Below 2.5 kHz it would show almost nothing around the frequency.
  const nearest = step && SPECTRUM_STEPS.filter(s => Number(s) >= 2.5)
    .reduce((best, s) => Math.abs(s - step) < Math.abs(best - step) ? s : best);
  const width = texts.find(t => MAIN_WIDTHS[t]);
  return { step: nearest ?? null, listen: MAIN_WIDTHS[width] ?? null };
}

// The spectrum's squelch: { auto: true, sense: "NORM" } or { auto: false, level: -122 }, in dBm. sense and level are null
// if they can't be read, or for level if there is no line.
function spectrumSquelch(screen) {
  const find = pattern => findText(screen).runs.filter(r => r.y < 8).map(r => r.text.trim().match(pattern)?.[1]).find(Boolean) ?? null;
  if (isAuto(screen)) return { auto: true, sense: find(/^A:(WEAK|NORM|STRG)/) };
  const level = find(/^M .*\/(-?\d+)$/);
  return { auto: false, level: level && Number(level) };
}

// With one VFO shown the arrow stays put, and a small "VFO A" or "VFO B" changes instead.
const vfoShown = screen => statusShows(screen, ONE_VFO_ICON) ? columns(screen, 7, 105, 23) : arrowPage(screen);

class QuickKeys {
  constructor(tuner) {
    this.tuner = tuner;
    this.upLowers = arrows.turned;
  }

  get screen() { return this.tuner.link.frame.screen; }

  // EXIT goes back one step at a time. On the main screen it only stops a scan.
  async main() {
    const { tuner } = this;
    for (let i = 0; i < 10; i++) {
      // The arrow blinks while the radio receives.
      const there = await tuner.until(screen => arrowPage(screen) !== null, "", i ? 600 : 300).catch(tuner.unlessLost);
      if (there) {
        if (isLocked(this.screen)) throw new Error("The radio's keys are locked. Click Lock keys to unlock them");
        if (!isScanning(this.screen)) return "On the main screen";
        await tuner.changed(KEY.EXIT, isScanning);
      } else {
        await tuner.changed(KEY.EXIT, whichScreen);
      }
    }
    throw new Error("The radio didn't go back to its main screen");
  }

  // F, then a key. F turns itself off if pressed twice, so it is only pressed while it is off.
  async withF(key, check, problem, timeout = KEY_TIMEOUT_MS) {
    const { tuner } = this;
    const armed = screen => statusShows(screen, F_KEY_ICON);
    for (let i = 0; i < 3; i++) {
      if (!armed(this.screen) && !await tuner.pressUntil(KEY.F, armed, "").catch(tuner.unlessLost)) continue;
      const result = await tuner.pressUntil(key, check, "", timeout).catch(tuner.unlessLost);
      if (result) return result;
      if (whichScreen(this.screen) !== "main") break;
    }
    throw new Error(problem);
  }

  async hold(key, check, problem) {
    await this.tuner.press(key, true);
    return this.tuner.until(check, problem, HOLD_TIMEOUT_MS);
  }

  // The radio opens the spectrum with the main frequency in the middle and its FM or AM, but with the step, count
  // and bandwidth the spectrum had last time. This carries the main screen's over, or on airband the settings that suit it.
  // FM gets 12.5k at most. The radio also keeps its last squelch; this always starts on automatic, NORM.
  async spectrum() {
    const text = await this.openLikeMain();
    this.tuner.onStep("squelch");
    await this.setSquelchMode(true);
    await this.setSense("NORM");
    return `${text}, squelch automatic`;
  }

  async openLikeMain() {
    const { tuner } = this;
    await this.main();
    const main = mainSettings(this.screen);
    await tuner.openSpectrum();
    const problem = "The spectrum opened, but its settings can't be read. A signal may be covering them, so try again";
    const now = await tuner.until(screen => {
      const { count, step, mode, listen } = readSpectrum(screen), start = baseFrequency(screen) / 1e5;
      return count && step && mode && start && { count, step, mode, listen, start };
    }, problem);
    const middle = now.start + now.count / 2 * Number(now.step) / 1000;
    const air = middle >= AIRBAND.from && middle < AIRBAND.to;
    const { step, mode, listen } = air ? AIRBAND : { step: main.step ?? now.step, mode: now.mode, listen: now.mode === "FM" && main.listen !== "6.25" ? FM_LISTEN : main.listen };
    if (Number(step) < 2.5) return "Spectrum open";  // no step on the main screen, and the spectrum's own is a very fine one
    const from = (middle - SPECTRUM_COUNTS[0] / 2 * Number(step) / 1000).toFixed(5);
    return `Spectrum: ${await tuner.reach({ from, count: SPECTRUM_COUNTS[0], step, mode, listen })}`;
  }

  async menu() {
    if (readMenu(this.screen)?.level === "categories") return "Menu open";
    await this.main();
    await this.tuner.pressUntil(KEY.MENU, screen => readMenu(screen), "The menu didn't open");
    return "Menu open. Main screen closes it";
  }

  async receiveMode(value, done) {
    await this.menuSetting(RX_MODE_ITEM, RX_MODE_TITLE, RX_MODES, value);
    return done;
  }

  // Changes a setting in the radio's menu. item: its number in the full list; choices: its values, in the radio's order.
  // Nothing is saved unless the screen shows that setting with the wanted value. Resolves to the value it had.
  async menuSetting(item, title, choices, value) {
    const { tuner } = this;
    let was = null;
    const shows = (level, wanted) => screen => {
      const menu = readMenu(screen);
      return menu?.level === level && menu.title === title && (!wanted || menu.value === wanted);
    };
    for (let attempt = 0; ; attempt++) {
      await this.main();
      try {
        await tuner.pressUntil(KEY.MENU, screen => readMenu(screen)?.level === "categories", "The menu didn't open");
        await sleep(MENU_READY_MS);
        await tuner.pressUntil(item[0], screen => readMenu(screen)?.level === "list", "The menu's list didn't open");
        await tuner.pressUntil(item[1], shows("list"), `${title} wasn't where it should be in the menu, so nothing was changed`);
        await sleep(SETTLE_MS / 2);  // the value can be drawn after the name
        was ??= choices.find(choice => shows("list", choice)(this.screen)) ?? null;
        if (!shows("list", value)(this.screen)) {
          await tuner.pressUntil(KEY.MENU, shows("setting"), `The ${title} setting didn't open`);
          await tuner.pressUntil(choices.indexOf(value), shows("setting", value), "The radio didn't take the choice");
          await tuner.pressUntil(KEY.MENU, shows("list", value), "The radio didn't save the choice");
        }
        await this.main();
        return was;
      } catch (error) {
        if (!tuner.link.connected || attempt === 2) {
          await this.main().catch(() => {});
          throw error;
        }
        tuner.note(`${error.message}: trying again`);
      }
    }
  }

  async frequencyOrChannel() {
    await this.main();
    const before = vfoLabel(this.screen);
    const now = await this.hold(KEY.N3, screen => { const label = vfoLabel(screen); return label !== null && label !== before && label; }, "")
      .catch(this.tuner.unlessLost);
    if (now) return now.startsWith("F") ? "Showing a frequency" : "Showing saved channels";
    throw new Error(before?.startsWith("F") ? "Still on a frequency. The radio has no saved channels to switch to" : "The radio didn't switch");
  }

  async swap() {
    await this.main();
    const before = vfoShown(this.screen);
    await this.hold(KEY.N2, screen => ![null, before].includes(vfoShown(screen)), "The radio didn't swap A and B");
    return "Swapped A and B";
  }

  async scan() {
    if (arrowPage(this.screen) !== null && isScanning(this.screen)) {
      await this.main();
      return "Scan stopped";
    }
    await this.main();
    await this.hold(KEY.STAR, isScanning, "The radio doesn't show that it is scanning");
    return "Scanning. Click Scan again to stop";
  }

  async lock() {
    const locked = isLocked(this.screen);
    if (!locked) await this.main();
    await this.hold(KEY.F, screen => arrowPage(screen) !== null && isLocked(screen) !== locked, `The radio didn't ${locked ? "unlock" : "lock"} its keys`);
    return locked ? "Keys unlocked" : "Keys locked. Click Lock keys again to unlock them";
  }

  async fmRadio() {
    if (isFmRadio(this.screen)) return "FM radio is on";
    await this.main();
    await this.withF(KEY.N0, isFmRadio, "The FM radio didn't open. If RX is lit, the radio is receiving on its main frequency, so try again when that stops. (Fusion firmware needs the FM app: install it from Apps in UV Studio)", OPEN_TIMEOUT_MS);
    return "FM radio on. Main screen turns it off";
  }

  async finder() {
    await this.main();
    await this.withF(KEY.N4, isFinder, "The signal finder didn't open");
    return "Looking for a strong signal nearby. Main screen stops it";
  }

  // Starts an app on the radio. F 7 opens the list of apps on Fusion, but on the Service edition it switches VOX on, and then the radio
  // could transmit. So it is only pressed after the radio has said that the app is there, which Service can't.
  // Returns the app's version, such as "1.0.1".
  async startApp(name) {
    const { tuner } = this, { link } = tuner;
    await this.main();
    tuner.onStep(`looking for ${name} on the radio`);
    let place = 0, found = null;
    for (; place < APP_PLACES && !found; place++) {
      let answer = null;
      for (let i = 0; i < 3 && !answer; i++) answer = await link.askPlace(place);
      if (!link.connected) throw new Error("The connection was lost before that was finished");
      if (!answer) throw Object.assign(new Error(place ? "The radio stopped answering, so try again" : "This radio's firmware can't run apps, so it is probably the Service edition. The Fusion edition can, and works with the rest of this page too"), { missing: !place });
      if (answer.name.toLowerCase() === name.toLowerCase()) found = answer;
    }
    if (!found) throw Object.assign(new Error(`${name} isn't on the radio yet. Install it with UV Studio`), { missing: true });
    tuner.onStep(`starting ${name}`);
    await sleep(SETTLE_MS);
    await this.main();
    await this.withF(KEY.N7, isAppList, "The radio's list of apps didn't open");
    // The list's numbers aren't the places in v8, so go by the names. It goes round, so one direction reaches them all.
    const cut = text => text?.slice(0, APP_NAME_LENGTH).toLowerCase(), chosen = () => cut(chosenApp(this.screen));
    for (let presses = 0, sure = false; !sure;) {
      if (chosen() === cut(name)) {
        await sleep(SETTLE_MS);  // a key that arrives late may still change it
        sure = chosen() === cut(name);
        continue;
      }
      if (!isAppList(this.screen) || ++presses > 2 * APP_PLACES) throw new Error(`${name} couldn't be chosen in the radio's list of apps`);
      const before = chosen();
      await tuner.press(KEY.DOWN);
      await tuner.until(screen => cut(chosenApp(screen)) !== before, "", RETRY_AFTER_MS).catch(tuner.unlessLost);
    }
    await tuner.press(KEY.MENU);
    // The screen stops while the app runs. If it is still being sent, the key was lost or the app didn't start.
    const from = performance.now();
    let { frame } = link, frameAt = from, checkAt = from + 3000;
    while (!link.app) {
      const now = performance.now();
      if (now - from > 10000) throw new Error(`${name} didn't start on the radio`);
      if (link.frame !== frame) { frame = link.frame; frameAt = now; }
      if (link.connected && now > checkAt && now - frameAt < 700) {
        if (!isAppList(this.screen)) throw new Error(`The radio couldn't start ${name}. Install it again with UV Studio`);
        await tuner.press(KEY.MENU);
        checkAt = now + 4000;
      }
      await sleep(50);
    }
    return found.version;
  }

  async squelch(up) {
    const { tuner } = this;
    if (whichScreen(this.screen) === "spectrum") {
      const changes = [up ? SQUELCH_DB : -SQUELCH_DB];
      return this.shiftSquelch(() => changes.shift() ?? 0);
    }
    await this.main();
    const level = () => tuner.until(screen => { const now = squelchLevel(screen); return now !== null && { now }; }, "The squelch level isn't on the radio's screen");
    const start = (await level()).now, wanted = start + (up ? 1 : -1);
    if (wanted < 0 || wanted > 9) return `Squelch is already ${start}, the ${up ? "highest" : "lowest"}`;
    for (let i = 0; i < 6; i++) {
      const { now } = await level();
      if (now === wanted) return `Squelch ${wanted}`;
      const raise = wanted > now;
      const { changed } = await this.withF(raise !== this.upLowers ? KEY.UP : KEY.DOWN, screen => {
        const changed = squelchLevel(screen);
        return ![null, now].includes(changed) && { changed };
      }, "The squelch didn't change");
      if (changed > now !== raise) arrows.learn(this.upLowers = !this.upLowers);
    }
    throw new Error("The squelch didn't settle");
  }

  // On the spectrum MENU switches between setting the squelch line itself (A) and leaving it where it is put (M).
  async squelchMode() {
    if (whichScreen(this.screen) !== "spectrum") await this.tuner.openSpectrum();
    return this.setSquelchMode(!isAuto(this.screen));
  }

  // WEAK, NORM and STRG in turn. From manual it first goes back to automatic as it was.
  async nextSense() {
    await this.tuner.openSpectrum();
    const { auto, sense } = spectrumSquelch(this.screen);
    if (!auto) await this.setSquelchMode(true);
    else if (!sense) throw new Error("The automatic squelch setting can't be read, so try again");
    else await this.setSense(SENSES[(SENSES.indexOf(sense) + 1) % SENSES.length]);
    return `Automatic squelch ${spectrumSquelch(this.screen).sense ?? ""}`.trim();
  }

  // Moves the spectrum's squelch line by next(), in dB, until that gives 0. In automatic the radio keeps the line a
  // fixed distance above the noise, so there it goes to the next of its three distances.
  async shiftSquelch(next) {
    await this.tuner.openSpectrum();
    let text = "";
    for (let by = next(); by; by = next()) {
      const now = spectrumSquelch(this.screen);
      if (now.auto) {
        const at = SENSES.indexOf(now.sense), wanted = SENSES[at - Math.sign(by)];
        if (at < 0) throw new Error("The automatic squelch setting can't be read, so try again");
        if (wanted) await this.setSense(wanted);
        text = `Automatic squelch ${wanted ?? now.sense}, ${SENSE_DB[wanted ?? now.sense]} dB above the noise${wanted ? "" : ". For more, switch to manual (M)"}`;
        continue;
      }
      if (now.level === null) await this.setSquelchMode(false);  // gets a line
      const { level } = spectrumSquelch(this.screen);
      if (level === null) throw new Error("The squelch level can't be read, so try again");
      const reached = await this.setLevel(level + by, 1);
      text = `Squelch line at ${reached}${reached === level + by ? "" : `, as ${by < 0 ? "low" : "high"} as the radio allows now`}`;
    }
    return text;
  }

  // Changes how far the radio's own up and down keys move the spectrum: four steps more (1) or less (-1).
  async jumpSize(by) {
    const { tuner } = this;
    await tuner.openSpectrum();
    const read = screen => findText(screen).runs.filter(r => r.y === 57).map(r => r.text.trim().match(/(?:^|[ ±])(\d+\.\d\d)k$/)?.[1]).find(Boolean) ?? null;
    const now = await tuner.until(read, "The ± value can't be read, so try again");
    if (by < 0 ? Number(now) <= JUMP_RANGE[0] : Number(now) >= JUMP_RANGE[1]) return `±${now}k is the ${by < 0 ? "smallest" : "largest"}`;
    for (let i = 0; i < 3; i++) {
      const changed = await tuner.changed(by < 0 ? KEY.N8 : KEY.N2, read);
      if (changed) return `▲ and ▼ now move ${changed}k`;
    }
    throw new Error("The ± value didn't change");
  }

  async setSquelchMode(wantAuto) {
    const { tuner } = this;
    const set = async auto => {
      for (let i = 0; i < 4; i++) {
        if (isAuto(this.screen) !== auto) await tuner.changed(KEY.MENU, isAuto);
        await sleep(SETTLE_MS);  // a key that arrives late may still change it
        if (!isSpectrum(this.screen)) throw new Error("The radio left the spectrum, so try again");
        if (isAuto(this.screen) === auto) return;
      }
      throw new Error("The radio didn't switch");
    };
    await set(wantAuto);
    if (wantAuto) return "Automatic: the radio keeps the squelch line above the noise";
    // Manual starts from the line automatic had. If there wasn't one yet, the radio would never stop on a signal.
    const noLine = screen => hasRun(screen, (run, text) => run.y < 8 && /^M .*\/--$/.test(text));
    for (let i = 0; i < 3 && noLine(this.screen); i++) {
      await set(true);
      await sleep(FIRST_SWEEP_MS);
      await set(false);
    }
    if (noLine(this.screen)) throw new Error("Manual, but with no squelch line yet. Click Squelch + to get one");
    return "Manual: move the squelch line with Squelch − and Squelch +";
  }

  // What the spectrum shows now, as a band with its squelch. From another screen it opens the spectrum
  // first, or with onlyHere it stops, so a saved band isn't replaced by something nobody has seen.
  async readBand(onlyHere = false) {
    const { tuner } = this;
    if (isFmRadio(this.screen)) throw new Error("That is the FM radio. Its stations are saved with Add to list");
    if (["spectrum", "close-up", "entry"].includes(whichScreen(this.screen))) await tuner.openSpectrum();
    else if (onlyHere) throw new Error("The spectrum isn't open, so nothing was changed. Click the favourite, adjust it, then click Save over");
    else await this.spectrum();
    if (Number(readSpectrum(this.screen).step ?? 99) < 2.5) throw new Error("Steps below 2.5k can't be saved. Press 1 for a bigger step, then try again");
    const { start, count, step, mode, listen } = await tuner.until(screen => {
      const s = readSpectrum(screen);
      return s.start && s.count && s.step && s.mode && s.listen && s;
    }, "Some of the spectrum's settings can't be read. A signal may be covering them, so try again");
    let squelch = spectrumSquelch(this.screen);
    if (!squelch.auto && squelch.level === null) {
      await this.setSquelchMode(false);  // gets a line
      squelch = spectrumSquelch(this.screen);
      if (squelch.level === null) throw new Error("The squelch level can't be read, so try again");
    }
    return { from: start.replace(/(\.\d+?)0+$/, "$1"), count, step, mode, listen, squelch };
  }

  // Puts the radio on a band that readBand gave.
  async band(band) {
    const { tuner } = this, { auto, sense, level } = band.squelch;
    const range = await tuner.reach(band);
    tuner.onStep("squelch");
    await this.setSquelchMode(auto);
    if (auto) {
      if (sense) await this.setSense(sense);
      return `${band.name}: ${range}, squelch automatic`;
    }
    const reached = await this.setLevel(level);
    return `${band.name}: ${range}, squelch ${reached}${reached === level ? "" : `, the nearest to ${level} the radio allows now`}`;
  }

  // Types the frequency that the spectrum starts at, or is centred on with steps below 2.5 kHz. In units of 10 Hz.
  async enterBase(units) {
    const { tuner } = this;
    for (let attempt = 0; ; attempt++) {
      try {
        await tuner.openSpectrum();
        return await tuner.enterFrequency((units / 1e5).toFixed(5));
      } catch (error) {
        // As in tuner.reach: a late key can leave the graph or open the entry line.
        await sleep(SETTLE_MS);
        const knockedOff = !isSpectrum(this.screen) || readSpectrumEntry(this.screen) !== null;
        if (!knockedOff || !tuner.link.connected || attempt === 2) throw error;
      }
    }
  }

  // enterBase, then checks that no digit that came late, after the entry line had closed, changed a setting instead.
  async enterSafely(units, settings) {
    const { tuner } = this;
    for (let attempt = 0; attempt < 4; attempt++) {
      const started = performance.now();
      await tuner.openSpectrum();
      for (const what of Object.keys(NUDGES)) {
        const wanted = settings[what];
        if (wanted) await tuner.adjust(NUDGES[what].name(wanted), s => s[what], wanted, now => NUDGES[what].key(tuner, now, wanted));
      }
      await this.enterBase(units);
      if (performance.now() - started > SLOW_ENTRY_MS) await sleep(2 * SETTLE_MS);
      const shown = readSpectrum(this.screen);
      if (baseFrequency(this.screen) === units && Object.keys(NUDGES).every(what => !settings[what] || [null, settings[what]].includes(shown[what]))) return;
    }
    throw new Error("Stopped: the radio's settings keep changing. Click the button to try again");
  }

  // What the spectrum covers, in units of 10 Hz: base is what the radio shows and takes, half is half the width.
  async readSpan() {
    await this.tuner.openSpectrum();
    return this.tuner.until(screen => {
      const settings = readSpectrum(screen), { step, count } = settings, base = baseFrequency(screen);
      if (!step || !count || !base) return null;
      const half = Math.floor(count * Math.round(Number(step) * 100) / 2), centred = Number(step) < CENTRED_BELOW;
      return { settings, base, half, centred, middle: centred ? base : base + half };
    }, "The spectrum's settings can't be read, so try again");
  }

  // Changes the number or size of the steps by next(), { what, by }, until that gives null, then puts the frequency that
  // was in the middle back there. By itself the radio keeps the left edge.
  async resize(next) {
    const { middle } = await this.readSpan();
    let text = "";
    for (let change = next(); change; change = next()) text = await this.nudge(change.what, change.by);
    const { settings, base, half, centred } = await this.readSpan();
    const wanted = this.withinRange(centred ? middle : middle - half, centred ? 0 : 2 * half);
    if (wanted === base) return text;
    this.tuner.onStep(`${text}, centring`);
    await this.enterSafely(wanted, settings);
    return `${text}, ${(middle / 1e5).toFixed(3)} MHz in the middle`;
  }

  withinRange(base, width) {
    return Math.min(Math.max(base, RADIO_RANGE[0]), RADIO_RANGE[1] - width);
  }

  // Changes one of the spectrum's settings to the value before (-1) or after (1). FM, AM and USB go round.
  async nudge(what, by) {
    const { tuner } = this, { name, values, round, key } = NUDGES[what];
    await tuner.openSpectrum();
    const read = s => s[what];
    const now = await tuner.until(screen => read(readSpectrum(screen)), "That setting can't be read. A signal may be covering it, so try again");
    const at = values.indexOf(now) + by, wanted = round ? values[(at + values.length) % values.length] : values[at];
    if (wanted === undefined) return `${name(now)} is the ${by < 0 ? "smallest" : "largest"}`;
    const started = performance.now();
    await tuner.adjust(name(wanted), read, wanted, shown => key(tuner, shown, wanted));
    if (performance.now() - started > RETRY_AFTER_MS) {
      await sleep(SETTLE_MS);  // a key was pressed again, and the first one may only have been late
      await tuner.adjust(name(wanted), read, wanted, shown => key(tuner, shown, wanted));
    }
    return name(wanted);
  }

  // Moves the spectrum by next(), in units of 10 Hz, again and again until that gives 0.
  async move(next) {
    const { settings, base, half, centred } = await this.readSpan();
    let at = base, limit = false;
    for (let by = next(); by; by = next()) {
      const wanted = this.withinRange(at + by, centred ? 0 : 2 * half);
      limit = wanted !== at + by;
      at = wanted;
      await this.enterSafely(at, settings);
    }
    const left = centred ? at - half : at;
    return `${(left / 1e5).toFixed(3)} to ${((left + 2 * half) / 1e5).toFixed(3)} MHz${limit ? ", as far as the radio goes" : ""}`;
  }

  async setSense(wanted) {
    for (let i = 0; i < 6; i++) {
      let { sense } = spectrumSquelch(this.screen);
      if (sense === wanted && i) {
        await sleep(SETTLE_MS);  // a key that arrives late may still change it
        ({ sense } = spectrumSquelch(this.screen));
      }
      if (sense === wanted) return;
      if (sense) await this.tuner.changed(SENSES.indexOf(sense) < SENSES.indexOf(wanted) ? KEY.N3 : KEY.N9, screen => spectrumSquelch(screen).sense);
      else await sleep(SETTLE_MS);
    }
    throw new Error("The radio didn't take the automatic squelch setting");
  }

  // Moves the manual squelch line, 1 dB a press. The radio keeps it above the noise, so it may not get all the way.
  // Resolves to the level reached.
  async setLevel(wanted, tries = 2) {
    const { tuner } = this;
    const read = () => tuner.until(screen => { const { level } = spectrumSquelch(screen); return level !== null && level !== undefined && { level }; }, "The squelch level can't be read");
    let { level } = await read();
    for (let i = 0, stuck = 0; i < 10 && level !== wanted && stuck < tries; i++) {
      const before = level, key = wanted > level ? KEY.STAR : KEY.F;
      for (let left = Math.min(40, Math.abs(wanted - level)); left > 0; left--) await tuner.press(key);
      // A key that arrives late still counts, so give it time before pressing more.
      await tuner.until(screen => spectrumSquelch(screen).level === wanted, "").catch(tuner.unlessLost);
      if (i) await sleep(SETTLE_MS);
      ({ level } = await read());
      stuck = level === before ? stuck + 1 : 0;
    }
    return level;
  }

  async light() {
    await this.main();
    const before = lightState(this.screen);
    await this.withF(KEY.N8, screen => !statusShows(screen, F_KEY_ICON) && lightState(screen) !== before, "The backlight didn't change");
    return `Backlight ${lightState(this.screen)}`;
  }
}

// [name, the radio's own way, what it does, action]
const QUICK_BUTTONS = [
  ["Main screen", "EXIT", "Leaves the menu, spectrum or FM radio, and stops a scan", q => q.main()],
  ["Spectrum with PC Sound", "with PC Sound", "Opens the live spectrum around the main screen's frequency, with the sound on this computer. Without the KScope-PC app on the radio, it opens the radio's own spectrum", q => openSpectrum(q)],
  ["Spectrum", "F 5", "Opens the radio's own spectrum around the main screen's frequency, with the sound on the radio", q => q.spectrum()],
  ["Single VFO", "RxMode", "Shows and listens to one frequency", q => q.receiveMode("MAIN ONLY", "Single VFO")],
  ["Dual watch", "RxMode", "Listens to A and B in turn", q => q.receiveMode("DUAL RX RESPOND", "Dual watch")],
  ["Cross band", "RxMode", "Listens to the one without the arrow", q => q.receiveMode("CROSS BAND", "Cross band: you hear the one without the arrow")],
  ["Freq / Channel", "hold 3", "Switches between a frequency and your saved channels", q => q.frequencyOrChannel()],
  ["Swap A / B", "hold 2", "Moves the arrow to the other one", q => q.swap()],
  ["Scan", "hold *", "Starts scanning, or stops it", q => q.scan()],
  ["Lock keys", "hold F", "Locks the radio's keys, or unlocks them", q => q.lock()],
  ["Scan my channels", "with PC Sound", "Sweeps the channels saved in the radio, and plays what it hears on this computer. AM on the aircraft bands, FM on the others. Needs the KScope-PC app on the radio", q => openChannels(q)],
  ["Find signal", "F 4", "Finds the frequency of a strong signal close by", q => q.finder()],
  ["Squelch −", "F ▼", "Lets weaker signals through. On the spectrum it lowers the yellow line", q => q.squelch(false)],
  ["Squelch +", "F ▲", "Blocks more noise. On the spectrum it raises the yellow line", q => q.squelch(true)],
  ["Backlight", "F 8", "Turns the radio's own light on or off", q => q.light()],
  ["Key map", "settings", "Shows what every key and menu number does, and how the radio is set now. It only reads. On the radio's spectrum, FM radio or with Computer sound it goes to the main screen first", q => openKeyMap(q)],
  ["Save channels", "to a .csv file", "Saves the channels stored in the radio as a .csv file in your Downloads folder. That is a table, which you can open and change in a spreadsheet such as Excel, or in the program CHIRP. It only reads the radio. On the radio's spectrum, FM radio or with Computer sound it goes to the main screen first", q => saveChannels(q)],
  ["Load channels", "from a .csv file", "Puts the channels of a .csv file in the radio. The window also gives you a file to start from. It shows what will change first, and saves what is in the radio now", () => openLoadChannels()],
];

const quick = new QuickKeys(tuner);

function sayQuick(text, ok = true) {
  $("quickStatus").textContent = text;
  $("quickStatus").classList.toggle("problem", !ok);
  $("quickDetails").hidden = ok;
}

async function useQuick(name, action, button, say = sayQuick) {
  if (tuner.busy) return;
  releaseAll();
  say(`${name}…`);
  tuner.onStep = step => say(`${name}: ${step}`);
  button.classList.add("down");
  const pending = link.app ? runLive(() => action(liveKeys)) : tuner.run(() => action(quick));
  updateButtons();
  const result = await pending;
  button.classList.remove("down");
  updateButtons();
  say(result.text, result.ok);
}

$("quick").append(...QUICK_BUTTONS.map(([name, keys, about, action]) => {
  const button = document.createElement("button");
  const hint = document.createElement("small");
  hint.textContent = keys;
  button.dataset.name = name;
  button.append(name.endsWith(keys) ? name.slice(0, -keys.length).trim() : name, hint);  // "Spectrum", and small "with PC Sound"
  button.title = about;
  button.addEventListener("click", () => {
    button.blur();  // so Enter goes to the radio afterwards
    if (link.app) liveQuick(name, action, button); else useQuick(name, action, button);
  });
  return button;
}));
$("quickDetails").addEventListener("click", saveDetails);
updateButtons();
