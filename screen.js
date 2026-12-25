// Reads text off the radio's screen, by comparing it with the firmware's own characters.
"use strict";

const F_KEY_ICON = "3e7f417575757d7f3e";
const SPECTRUM_AUTO = "3c0a3c00001400", SPECTRUM_MANUAL = "3e0c3e00000000";  // "A:", "M "

// The 8 pixels of a column on one of the screen's 8 pages, as two hex digits each.
function columns(screen, page, x, count) {
  let hex = "";
  for (let i = x; i < x + count; i++) {
    let byte = 0;
    for (let bit = 0; bit < 8; bit++) byte |= pixelOn(screen, i, page * 8 + bit) << bit;
    hex += byte.toString(16).padStart(2, "0");
  }
  return hex;
}

// The character in any letter style (SetFnt). The digits, "." and "-" read here never clash.
const SHAPES = {};  // size -> pixels -> character; the first style that has it counts
function match(size, hex) {
  if (/^0*$/.test(hex)) return " ";
  SHAPES[size] ??= new Map(LETTER_STYLES.flatMap(style => Object.entries(style[size]).map(([char, shape]) => [shape, char])).reverse());
  return SHAPES[size].get(hex) ?? null;
}

const twoPages = (screen, page, x, count) =>
  columns(screen, page, x, count) + columns(screen, page + 1, x, count);

// The FM radio's wide lines, 10 columns to a letter. In the middle: "VFO", "VFO(CH05)", "MR(CH05)", "M-SCAN", "A-SCAN(7)",
// "SAVE?" or "DEL?". On page 2, in place of the frequency: "CH-05".
function fmLine(screen, page = 4) {
  for (let length = 3; length <= 10; length++) {
    const left = (WIDTH - length * 10) / 2;
    const chars = Array.from({ length }, (_, i) => match("medium", twoPages(screen, page, left + i * 10, 7)));
    const text = chars.some(c => c === null) ? "" : chars.join("").replace("VF0", "VFO");
    if (/^(VFO(\(CH\d\d\))?|MR\(CH\d\d\)|M-SCAN|A-SCAN\(\d+\)|SAVE\?|DEL\?|CH-[\d-]{2})$/.test(text)) return text;
  }
  return null;
}

// The spectrum's frequency entry line, such as "145.5-----", or null if it isn't showing.
function readSpectrumEntry(screen) {
  let text = "";
  for (let i = 0; i < 10; i++) {
    const char = match("medium", twoPages(screen, 1, 25 + i * 8, 7));
    if (char === null || char === " ") return null;
    text += char;
  }
  return text;
}

// The frequency the spectrum is set to, in units of 10 Hz, or null: its left edge, or its middle with steps below
// 2.5 kHz, which is written nearer the middle of the screen.
function baseFrequency(screen) {
  const run = findText(screen).runs.find(r => r.y === 57 && r.x <= 40 && /^\d+\.\d{5}/.test(r.text.trim()));
  return run ? Math.round(Number(run.text.trim().match(/^\d+\.\d{5}/)[0]) * 1e5) : null;
}

function isSpectrum(screen) {
  return [SPECTRUM_AUTO, SPECTRUM_MANUAL].includes(columns(screen, 0, 0, 7));
}

function statusShows(screen, icon) {
  const line = columns(screen, 0, 0, WIDTH);
  for (let at = line.indexOf(icon); at >= 0; at = line.indexOf(icon, at + 1)) {
    if (at % 2 === 0) return true;
  }
  return false;
}

// The page of the VFO that has the arrow, or null.
function arrowPage(screen) {
  const arrow = findShapes(findText(screen)).shapes.find(s => s.type === "arrow" && !s.hollow);
  return arrow ? arrow.y >> 3 : null;
}

// The close-up of a single frequency, which has a level bar instead of a graph.
const isCloseUp = screen => isSpectrum(screen) && findShapes(findText(screen)).shapes.some(s => s.type === "level");

const isMenu = screen => findShapes(findText(screen)).shapes.some(s => s.type === "menu");

// The labels around the graph, as text, or null for any that can't be read (a strong signal can still
// cover the step and bandwidth): { count: 128, step: "6.25", mode: "AM", listen: "25", start, end, peak }.
function readSpectrum(screen) {
  const { runs } = findText(screen);
  const at = (y, left, right, pattern) => {
    for (const run of runs) {
      const found = run.y === y && run.x >= left && run.x <= right && run.text.trim().match(pattern);
      if (found) return found[1];
    }
    return null;
  };
  const mhz = /^(\d+\.\d{5})$/;
  const count = Number(at(9, 0, 0, /^(\d+)x$/)) || null;
  const [step, listen] = count ? SIDE_LABELS.map(side => coveredLabel(screen, side)?.trim().slice(0, -1) ?? null) : [null, null];
  return {
    count,
    step,
    mode: at(9, 108, 127, /^(FM|AM|USB)$/),
    listen,
    start: at(57, 0, 0, mhz),
    end: at(57, 90, 100, mhz),
    jump: at(57, 44, 56, /^±?(\d+\.\d\d)k$/),  // kHz that the arrow keys move it
    peak: runs.find(r => r.x >= 40 && r.x <= 46 && r.y >= 8 && r.y < 12 && mhz.test(r.text.trim()))?.text.trim() ?? null,
  };
}

// Fusion's list of apps has a line below its title.
const isAppList = screen => !pixelOn(screen, 1, 11) && Array.from({ length: 124 }, (_, i) => i + 2).every(x => pixelOn(screen, x, 11));
