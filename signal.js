// The signal meter at the top of the spectrum screen. The radio has none there. While the squelch is manual the status text has the
// strength in dBm, so it reads like the main screen's meter; strength.js sees to it that the number is there in automatic too.
"use strict";

// In radio pixels. It is as wide as the big frequency below it, which is central; the S number, if there is one, is inside that width.
const SIGNAL = { left: 43, right: 85, text: 11, bars: 13, gap: 0.8, y: 1.9, height: 4.2, mainY: 1.4 };
const S9_DBM = -93, S_UNIT_DB = 6, TOP_OVER_DB = 40;  // as in DisplayRSSIBar in the firmware
const EMPTY_BAR = "rgba(232, 240, 255, .16)";
const FRESH_MS = 400;  // the radio measures every 320 ms while it listens; until the first time the text has the noise
let receivingSince = null;

// What the main screen shows for a level: { text, bars }.
function strengthOf(dbm) {
  const over = Math.min(TOP_OVER_DB, Math.max(0, dbm - S9_DBM));
  const s = dbm >= S9_DBM ? 9 : Math.max(0, Math.floor((dbm - S9_DBM) / S_UNIT_DB) + 9);
  return { text: over >= 10 ? `+${over}` : `S${s}`, bars: s + Math.floor(over / 10) };
}

// Level bars from left to right, `lit` of them coloured. The main screen's meter uses them too.
function meterBars(left, right, y, lit) {
  const pitch = (right - left + SIGNAL.gap) / SIGNAL.bars;
  return Array.from({ length: SIGNAL.bars }, (_, i) => ({ type: "bar", x: left + i * pitch, y, width: pitch - SIGNAL.gap, height: SIGNAL.height,
    colour: i < lit ? METER_COLOURS[Math.min(i, METER_COLOURS.length - 1)] : EMPTY_BAR }));
}

// A saved channel's name goes in the same place.
const meterFits = runs => !runs.some(run => run.y < 8 && run.x > 35 && run.x < 100);

// Adds the meter to what findShapes() found on a spectrum screen. receiving: the green light is on.
function addSignalMeter({ runs, shapes }, receiving, now = performance.now()) {
  const graph = shapes.some(shape => shape.type === "spectrum");
  if (!receiving || !graph) receivingSince = null; else receivingSince ??= now;
  if (!graph) return;
  const status = runs.find(run => run.y < 8 && run.x <= 3), text = status?.text.trim() ?? "";
  if (meterFits(runs)) {
    // The S number keeps its place when there is nothing to show, so that the bars don't change width with every signal.
    const dbm = text.match(/^(?:M|A:\w+) (-?\d+)(?:\/|$)/)?.[1];
    const { text: level, bars } = receiving && dbm !== undefined && now - receivingSince >= FRESH_MS ? strengthOf(Number(dbm)) : { text: "S–", bars: 0 };
    runs.push({ text: level, x: SIGNAL.left, y: 1.5, width: SIGNAL.text - 1, cap: 5, weight: 600, align: "left", shrink: true });
    shapes.push(...meterBars(SIGNAL.left + SIGNAL.text, SIGNAL.right, SIGNAL.y, bars));
  }
  const instead = strength.shownInstead(text);
  if (instead) Object.assign(status, { text: instead, width: instead.length * 4 });
}
