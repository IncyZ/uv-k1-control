// Which way the radio's arrow keys go. The UV-K1 has left and right keys where others have up and down, and its firmware counts the left
// one as "up". So there "up" lowers the frequency, and the value of a setting. Only in the menu's lists and the list of apps does it go up.
// On the page ▲ always goes up. A radio set the other way (SetNav: UP/DOWN) is noticed at the first press that goes wrong.
"use strict";

const ARROWS_STORE = "uvk1-arrows";
const ARROW_SEEN_MS = 1200;     // a change later than this has another cause
const ARROW_FURTHEST = 100000;  // 1 MHz: further is a jump from one end of a band to the other

const isArrow = key => key === KEY.UP || key === KEY.DOWN;
const otherArrow = key => ({ [KEY.UP]: KEY.DOWN, [KEY.DOWN]: KEY.UP })[key] ?? key;
const inRadioList = screen => isAppList(screen) || ["categories", "list"].includes(readMenu(screen)?.level);

// The frequency that the arrows change on this screen, as { where, units }, or null.
function arrowValue(screen) {
  if (isSpectrum(screen)) {
    const units = baseFrequency(screen);
    return units && { where: "spectrum", units, furthest: Infinity };
  }
  const fm = readFm(screen);
  if (fm) return fm.units && !fm.typed && !fm.scan && !fm.stored ? { where: "fm", units: fm.units, furthest: 10 } : null;
  const vfo = mainVfo(screen);
  return vfo?.units && vfo.label?.startsWith("F") && !isScanning(screen) ? { where: vfo.label, units: vfo.units, furthest: ARROW_FURTHEST } : null;
}

const arrows = {
  turned: localStorage.getItem(ARROWS_STORE) !== "straight",
  pressed: null,

  // The key to press on the radio for one of the page's.
  forRadio(key, screen) {
    if (!isArrow(key) || inRadioList(screen)) return key;
    const up = key === KEY.UP, now = performance.now(), value = arrowValue(screen);
    // Two ways at once can't be told apart.
    const mixed = this.pressed && this.pressed.up !== up && now - this.pressed.at < ARROW_SEEN_MS;
    this.pressed = value && !mixed ? { ...value, up, at: now } : null;
    return this.turned ? otherArrow(key) : key;
  },

  // Did the frequency go the way it was asked to?
  check(screen) {
    if (!this.pressed) return;
    const { where, units, up, at, furthest } = this.pressed, now = performance.now() - at < ARROW_SEEN_MS ? arrowValue(screen) : null;
    if (performance.now() - at >= ARROW_SEEN_MS || (now && now.where !== where)) { this.pressed = null; return; }
    if (!now || now.units === units) return;
    this.pressed = null;
    if (Math.abs(now.units - units) <= furthest && now.units > units !== up) this.learn(!this.turned);
  },

  learn(turned) {
    this.turned = turned;
    localStorage.setItem(ARROWS_STORE, turned ? "turned" : "straight");
  },
};
