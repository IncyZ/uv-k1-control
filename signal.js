// The signal meter at the top of the spectrum screen. The radio has none there, so it is worked out from what the screen shows.
// Manual squelch: the status text has the strength in dBm, so it reads like the main screen's meter.
// Automatic: there is no number, only the graph, on a scale that keeps changing. The bars are then an estimate of how far the
// signal is above the noise, and no S number is shown.
"use strict";

// In radio pixels. It is as wide as the big frequency below it, which is central; the S number, if there is one, is inside that width.
const SIGNAL = { left: 43, right: 85, text: 11, bars: 13, gap: 0.8, y: 1.9, height: 4.2 };
const S9_DBM = -93, S_UNIT_DB = 6, TOP_OVER_DB = 40;  // as in DisplayRSSIBar in the firmware
const NOISE_DB_PER_BAR = 3, UNSEEN_SCALE_DB = 30;
const EMPTY_BAR = "rgba(232, 240, 255, .16)";
const FRESH_MS = 400;  // the radio measures every 320 ms while it listens; until the first time the text has the noise
let receivingSince = null;

// What the main screen shows for a level: { text, bars }.
function strengthOf(dbm) {
  const over = Math.min(TOP_OVER_DB, Math.max(0, dbm - S9_DBM));
  const s = dbm >= S9_DBM ? 9 : Math.max(0, Math.floor((dbm - S9_DBM) / S_UNIT_DB) + 9);
  return { text: over >= 10 ? `+${over}` : `S${s}`, bars: s + Math.floor(over / 10) };
}

// In automatic each column drawn is the average of three. This gets back how high the one at x was, in rows, from both sides.
function unsmoothed(up, x) {
  const from = direction => {
    const at = i => up[Math.min(WIDTH - 1, Math.max(0, i))];
    let i = x - 5 * direction, before = at(i - direction), here = at(i);
    for (; i !== x; i += direction) [before, here] = [here, Math.min(GRAPH_ROWS, Math.max(0, 3 * at(i) - here - before))];
    return here;
  };
  return Math.min(GRAPH_ROWS, Math.max(up[x], (from(1) + from(-1)) / 2));
}

// How far up the radio's scale a height in rows is, 0 to 1: rowsUp the other way round.
function partOf(rows) {
  let part = 0;
  while (part < 1 && rowsUp(part) < rows) part += 0.01;
  return Math.min(1, part);
}

// Automatic: roughly how many dB the signal at column x is above the noise. line: the row of the squelch line if it was seen, and
// above how many dB that is over the noise, which gives the scale. Without it, the top is 5 dB above the strongest signal; near
// the top a row more or less changes that a lot, so it is limited. The dots are only missing when the line is close to the noise
// on the graph, or the signals are weak.
function aboveNoise(tops, x, line, above) {
  const up = tops.map(top => GRAPH.bottom - (top ?? GRAPH.bottom));
  const part = partOf(unsmoothed(up, x));
  const scale = line !== null ? above / Math.max(0.05, partOf(GRAPH.bottom - line)) : Math.min(UNSEEN_SCALE_DB, 5 / (1 - Math.min(0.9, part)));
  return part * Math.min(80, Math.max(10, scale));
}

// Adds the meter to what findShapes() found on a spectrum screen. receiving: the green light is on.
function addSignalMeter({ runs, shapes }, receiving, now = performance.now()) {
  const graph = shapes.find(shape => shape.type === "spectrum");
  if (!receiving || !graph) receivingSince = null; else receivingSince ??= now;
  // A saved channel's name goes in the same place.
  if (!graph || runs.some(run => run.y < 8 && run.x > 35)) return;
  const status = runs.find(run => run.y < 8 && run.x <= 3)?.text.trim() ?? "";
  const dbm = status.match(/^M (-?\d+)\//)?.[1], sense = status.match(/^A:(WEAK|NORM|STRG)/)?.[1];
  let bars = 0, left = SIGNAL.left;
  if (status.startsWith("M ")) {
    // The S number keeps its place when there is nothing to show, so that the bars don't change width with every signal.
    const strength = receiving && dbm !== undefined && now - receivingSince >= FRESH_MS ? strengthOf(Number(dbm)) : { text: "S–", bars: 0 };
    bars = strength.bars;
    runs.push({ text: strength.text, x: left, y: 1.5, width: SIGNAL.text - 1, cap: 5, weight: 600, align: "left", shrink: true });
    left += SIGNAL.text;
  } else if (receiving && sense && graph.marker !== null) {
    const line = lastSquelch.seen ? graph.squelch : null;
    bars = Math.min(SIGNAL.bars, Math.max(1, Math.round(aboveNoise(graph.tops, graph.marker, line, SENSE_DB[sense]) / NOISE_DB_PER_BAR)));
  }
  const pitch = (SIGNAL.right - left + SIGNAL.gap) / SIGNAL.bars;
  for (let i = 0; i < SIGNAL.bars; i++) {
    shapes.push({ type: "bar", x: left + i * pitch, y: SIGNAL.y, width: pitch - SIGNAL.gap, height: SIGNAL.height, hollow: false,
      colour: i < bars ? METER_COLOURS[Math.min(i, METER_COLOURS.length - 1)] : EMPTY_BAR });
  }
}
