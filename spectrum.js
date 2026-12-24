// Reads the spectrum graph back out of the screen's dots and draws it as smooth lines.
// The firmware (App/app/spectrum.c) draws, per column: a solid trace with a checkerboard
// below it, a dotted peak-hold trace, a dotted squelch level, a scale and a peak marker.
"use strict";

const GRAPH = { top: 16, bottom: 48, scalePage: 6 };
const LONGEST_GAP = 8;  // columns
const FEWEST_DOTS = 12;  // of the squelch line, to tell it from a held peak
const GRAPH_ROWS = 32, MANUAL_SCALE_DB = 31;  // the radio's scale when it opens the spectrum is -128 to -97 dBm
const SMOOTHED_AWAY = 1.3;  // in automatic the radio smooths the graph, so the strongest signal is drawn too low
const SENSE_DB = { WEAK: 12, NORM: 8, STRG: 5 };  // how far above the noise automatic keeps the line
const GLIDE_MS = 200;  // a row, for a line that is only worked out
const NOISE_FORGET_MS = 10000;  // a dB
const FEW_DOTS = 4;  // the same, once it is known that there is a line
const SQUELCH_KEPT_MS = 5000;
let lastSquelch = { row: null, at: 0, seen: false };  // seen: from its dots, not worked out
let noiseFloor = { dbm: null, at: 0 };
const TRACE_COLOUR = "#e8f0ff", FILL_TOP = "rgba(125, 180, 255, .75)", FILL_BOTTOM = "rgba(125, 180, 255, .12)";
const SQUELCH_COLOUR = "#e8c02e", MARKER_COLOUR = "#e8c02e";

// What the status text says about the squelch line: { auto, above }, with above in dB over the noise, or null if there is no
// line. In manual the text is "M now/line", and now is mostly the weakest noise, because that is when the radio rewrites it.
function squelchStatus(runs) {
  const shown = runs.find(run => run.y < 8 && run.x <= 3)?.text.trim() ?? "";
  const text = strength.shownInstead(shown) ?? shown;
  const sense = text.match(/^A:(WEAK|NORM|STRG)/)?.[1];
  if (sense) return { auto: true, above: SENSE_DB[sense] };
  const [, level, line] = text.match(/^M (-?\d+|--)\/(-?\d+)$/) ?? [];
  if (line === undefined) return null;
  const now = performance.now();
  if (level !== "--") {
    const risen = noiseFloor.dbm + (now - noiseFloor.at) / NOISE_FORGET_MS;
    if (noiseFloor.dbm === null || Number(level) <= risen) noiseFloor = { dbm: Number(level), at: now };
    else noiseFloor = { dbm: risen, at: now };
  }
  return { auto: false, above: noiseFloor.dbm === null ? 0 : Math.max(0, Number(line) - noiseFloor.dbm) };
}

// How high the radio draws a level (Rssi2PX), in rows above the bottom: part is how far up its scale it is, 0 to 1.
function rowsUp(part) {
  const linear = Math.round(Math.min(1, Math.max(0, part)) * GRAPH_ROWS);
  return Math.floor((linear + Math.floor(Math.sqrt(linear * GRAPH_ROWS))) / 2);
}

// Where the line should be. The bottom of the scale is the weakest noise. In automatic the top is 5 dB above the strongest
// signal, so how high that is drawn gives the scale; in manual the radio leaves the top alone.
function squelchRow(tops, { auto, above }) {
  let scale = MANUAL_SCALE_DB;
  if (auto) {
    const up = GRAPH.bottom - Math.min(...tops.map(top => top ?? GRAPH.bottom));
    let part = 0;
    while (part < 0.95 && rowsUp(part) < up) part += 0.01;
    scale = Math.max(15, 5 / (1 - Math.min(0.92, part * SMOOTHED_AWAY)));
  }
  return Math.min(GRAPH.bottom - 1, GRAPH.bottom - rowsUp(above / scale));
}

// The row of the squelch level, or null. The radio puts a dot in every second column, but leaves out those where
// the trace or a held peak, in that column or one beside it, is at that row, above it or just below it. So on the
// right row every column with nothing in the way has a dot; on a row that only crosses held peaks many don't.
// status: what the radio's status text says about the line, from squelchStatus(). With it a line the radio has is always given a
// row: close to the noise the radio may leave out every dot, and then the row is worked out from how far above the noise it is.
function findSquelch(on, tops, status = null) {
  const lit = tops.map((top, x) => {
    const rows = [];
    for (let y = GRAPH.top; y < (top ?? GRAPH.bottom); y++) if (on(x, y)) rows.push(y);
    return rows;
  });
  const inTheWay = (x, y, dot) => tops[x] !== undefined && ((tops[x] !== null && tops[x] <= y + 1) || lit[x].some(row => row <= y + 1 && row !== dot));
  lastSquelch.seen = true;
  let best = null, most = FEWEST_DOTS - 1;
  const now = performance.now(), last = now - lastSquelch.at < SQUELCH_KEPT_MS ? lastSquelch.row : null;
  let lastShows = false;
  const rows = [];
  for (let y = GRAPH.top; y < GRAPH.bottom; y++) {
    let dots = 0, missing = 0;
    // Beside the graph's first rows are the step and the bandwidth.
    for (let x = y > 20 ? 0 : 34; x < (y > 20 ? WIDTH : 96); x += 2) {
      if (inTheWay(x, y, y) || inTheWay(x - 1, y) || inTheWay(x + 1, y)) continue;
      if (on(x, y)) dots++; else missing++;
    }
    rows.push({ y, dots, missing });
    if (y === last && dots) lastShows = true;
    // A held peak can be there without a dot to show for it, so a few may be missing.
    if (dots - 4 * missing > most) { most = dots - 4 * missing; best = y; }
  }
  if (best !== null) {
    lastSquelch = { row: best, at: now, seen: true };
    return best;
  }
  if (status) {
    // Rows where hardly any dot is missing that should have been there.
    const possible = rows.filter(({ dots, missing }) => missing <= Math.max(1, dots / 4));
    const showing = Math.max(...possible.map(row => row.dots));
    const seen = showing >= FEW_DOTS;
    let wanted = seen ? possible.find(({ dots }) => dots === showing).y : squelchRow(tops, status);
    if (!seen && last !== null) wanted = now - lastSquelch.at < GLIDE_MS ? last : last + Math.sign(wanted - last);
    const nearest = possible.reduce((best, { y }) => best === null || Math.abs(y - wanted) < Math.abs(best - wanted) ? y : best, null);
    if (nearest !== null) lastSquelch = { row: nearest, at: nearest === last && now - lastSquelch.at < GLIDE_MS ? lastSquelch.at : now, seen };
    return nearest;
  }
  // Too few dots to be sure, but it was on this row a moment ago.
  if (lastShows) return last;
  // Down in the noise the radio leaves most of its dots out. On an odd row the ones that are left
  // can't belong to anything else, because the held peaks have no dots there.
  for (let y = 21; y < GRAPH.bottom; y += 2) {
    for (let x = 0; x < WIDTH; x += 2) {
      if (y < (tops[x] ?? GRAPH.bottom) && on(x, y) && !on(x, y - 1) && !on(x, y + 1) && !(x > 0 && on(x - 1, y)) && !on(x + 1, y)) return y;
    }
  }
  return null;
}

// Returns the graph, with its dots taken out of the screen, or null if there isn't one:
// tops and holds: row of the trace and of the held peak per column, or null where not drawn;
// squelch: row or null; ticks: [column, length]; marker: column or null; centre: which scale.
// A held peak within two rows of the trace can't be told apart from it.
function findSpectrum(on, byte, erase, status = null) {
  const scale = Array.from({ length: WIDTH }, (_, x) => byte(x, GRAPH.scalePage));
  const ends = scale[0] === 0xFF && scale[127] === 0xFF && [1, 2, 3, 124, 125, 126].every(x => scale[x] & 0x80);
  const centre = scale[64] === 0xFF && [62, 63, 65, 66].every(x => scale[x] & 0x80);
  if (!ends && !centre) return null;

  const columns = Array.from({ length: WIDTH }, (_, x) => x);
  const inBody = (x, y) => ((x + y) & 1) === 0;  // where the checkerboard has its dots
  const tops = columns.map(x => {
    let y = 48 - (x & 1);
    // The lowest row is shared with the scale, so look above it.
    if (!on(x, y - (x & 1 ? 0 : 2))) return !(x & 1) && on(x, 47) ? 47 : null;
    while (y - 2 >= GRAPH.top && on(x, y - 2)) y -= 2;
    for (let solid = y - 1; solid < GRAPH.bottom; solid += 2) {
      if (solid >= GRAPH.top && on(x, solid)) return solid > y && on(x, solid - 1) ? solid - 1 : solid;
    }
    return y;
  });
  const above = (x, y) => y < (tops[x] ?? GRAPH.bottom);

  const squelch = findSquelch(on, tops, status);
  if (squelch !== null && lastSquelch.seen) {
    for (let x = 0; x < WIDTH; x += 2) {
      // A squelch dot right on top of the trace was taken for part of it.
      if (tops[x] === squelch && !(tops[x - 1] <= squelch) && !(tops[x + 1] <= squelch)) {
        tops[x] += on(x, squelch + 1) || !inBody(x, squelch) ? 1 : 2;
      }
    }
  }

  const holds = columns.map(x => {
    let hold = null, letters = false;
    for (let y = GRAPH.top; above(x, y); y++) {
      if (!on(x, y) || (y === squelch && x % 2 === 0)) continue;
      if (!inBody(x, y)) {
        if (!besideGraph(x, y)) return null;  // not a dotted trace
        letters = true;  // a label the peak has made unreadable; restoreLabels() puts it back
        hold = null;
      } else if (!(letters && besideGraph(x, y))) hold ??= y;
    }
    return hold;
  });
  const drawn = holds.map(hold => hold !== null);
  // A level stretch has a dot in every second column only.
  for (let x = 1; x < WIDTH - 1; x++) {
    if (!drawn[x] && drawn[x - 1] && drawn[x + 1]) holds[x] = Math.min((holds[x - 1] + holds[x + 1]) / 2, tops[x] ?? GRAPH.bottom);
  }

  const near = [-2, -1, 0, 1, 2];
  // At the very edge a tick can complete a second match; the inner one is the marker.
  const marker = columns.filter(x => near.every(i => {
    const wanted = 0x78 << Math.abs(i) & 0x78;
    return x + i < 0 || x + i >= WIDTH || (scale[x + i] & wanted) === wanted;
  })).sort((a, b) => Math.abs(a - 64) - Math.abs(b - 64))[0] ?? null;
  const ticks = [];
  columns.forEach(x => {
    if ((ends && (x === 0 || x === 127)) || (centre && x === 64) || !(scale[x] & 2)) return;
    ticks.push([x, scale[x] & 4 ? (scale[x] & 0x18) === 0x18 && x !== marker ? 4 : 2 : 1]);
  });

  for (const x of columns) {
    const top = tops[x] ?? GRAPH.bottom;
    for (let y = top; y < GRAPH.bottom; y++) erase(x, y);
    if (drawn[x]) for (let y = GRAPH.top; y < top; y++) if (inBody(x, y)) erase(x, y);
    if (squelch !== null && x % 2 === 0) erase(x, squelch);
    for (let y = GRAPH.bottom; y < GRAPH.bottom + 8; y++) erase(x, y);
  }
  return { type: "spectrum", tops, holds, drawn, squelch, ticks, marker, centre };
}

// The step and the listening bandwidth, beside the graph. A strong signal is drawn right over them.
const SIDE_LABELS = [
  { x: 0, texts: ["0.01", "0.10", "0.50", "1.00", "2.50", "5.00", "6.25", "8.33", "10.00", "12.50", "15.00", "20.00", "25.00", "50.00", "100.00"].map(t => `${t}k`) },
  { x: 108, texts: ["6.25k", "12.5k", "  25k"] },
];
const LABEL_TOP = 15, LABEL_ROWS = 6, LETTER_PITCH = 4;
const besideGraph = (x, y) => y < LABEL_TOP + LABEL_ROWS && SIDE_LABELS.some(side => x >= side.x && x < side.x + 7 * LETTER_PITCH);

// The label under a signal, or null. The signal only adds dots, so all of the label's own are there.
function coveredLabel(screen, { x, texts }) {
  let best = null, most = 0;
  for (const text of texts) {
    let dots = 0, whole = true;
    [...text].forEach((char, k) => {
      if (char === " ") return;
      TINY[char].match(/../g).forEach((hex, i) => {
        for (let r = 0; r < 8; r++) {
          if (!(parseInt(hex, 16) >> r & 1)) continue;
          dots++;
          whole &&= pixelOn(screen, x + k * LETTER_PITCH + i, LABEL_TOP + r);
        }
      });
    });
    if (whole && dots > most) { best = text; most = dots; }
  }
  return best;
}

// Puts back the labels that a signal has made unreadable. Returns the runs with them in.
function restoreLabels(runs, screen, erase) {
  for (const side of SIDE_LABELS) {
    const right = side.x + Math.max(...side.texts.map(t => t.length)) * LETTER_PITCH;
    const beside = run => run.y >= LABEL_TOP - 1 && run.y < LABEL_TOP + LABEL_ROWS && run.x >= side.x && run.x < right;
    const text = coveredLabel(screen, side);
    // With a peak on its first digit, 12.50k can still be read, but as 2.50k.
    if (!text || runs.some(run => beside(run) && run.text.trim() === text.trim())) continue;
    const shown = text.trim(), x = side.x + (text.length - shown.length) * LETTER_PITCH, width = shown.length * LETTER_PITCH;
    runs = [...runs.filter(run => !beside(run)), { text: shown, x, y: LABEL_TOP, width, cap: 5, weight: 700, inverse: false, outline: true }];
    for (let i = x; i < Math.min(WIDTH, x + width); i++) for (let y = LABEL_TOP; y < LABEL_TOP + LABEL_ROWS; y++) erase(i, y);
  }
  return runs;
}

// Adds a smooth line through the points that never overshoots them.
function curveThrough(ctx, points) {
  const slopes = points.slice(1).map(([x, y], i) => (y - points[i][1]) / (x - points[i][0]));
  const tangents = points.map((_, i) => {
    const before = slopes[i - 1] ?? 0, after = slopes[i] ?? 0;
    return before * after <= 0 ? 0 : 2 * before * after / (before + after);
  });
  points.slice(1).forEach(([x, y], i) => {
    const [px, py] = points[i], third = (x - px) / 3;
    ctx.bezierCurveTo(px + third, py + tangents[i] * third, x - third, y - tangents[i + 1] * third, x, y);
  });
}

// Neighbouring columns that have a value, as lists of canvas points.
function stretches(rows, unitX, unitY) {
  const found = [];
  let current = null;
  rows.forEach((y, x) => {
    if (y === null) { current = null; return; }
    if (!current) found.push(current = []);
    current.push([(x + 0.5) * unitX, (y + 0.5) * unitY]);
  });
  return found;
}

// Fills short gaps between columns: ones the radio hasn't measured yet, or that are on the floor.
function bridge(rows) {
  const filled = [...rows];
  let last = -1;
  rows.forEach((y, x) => {
    if (y === null) return;
    if (last >= 0 && x - last <= LONGEST_GAP + 1) {
      for (let i = last + 1; i < x; i++) filled[i] = rows[last] + (y - rows[last]) * (i - last) / (x - last);
    }
    last = x;
  });
  return filled;
}

// The held peaks are not drawn, which keeps the graph clear.
function drawSpectrum(ctx, { tops, squelch, ticks, marker, centre }, unitX, unitY) {
  const line = (points, colour, width) => {
    ctx.strokeStyle = colour;
    ctx.lineWidth = width * unitX;
    ctx.beginPath();
    for (const [[x0, y0], ...rest] of points) {
      ctx.moveTo(x0 * unitX, y0 * unitY);
      for (const [x, y] of rest) ctx.lineTo(x * unitX, y * unitY);
    }
    ctx.stroke();
  };
  const floor = GRAPH.bottom + 0.5;
  ctx.save();
  ctx.lineJoin = ctx.lineCap = "round";

  const measured = bridge(tops);
  const highest = Math.min(...tops.map(y => y ?? floor));
  const fill = ctx.createLinearGradient(0, highest * unitY, 0, floor * unitY);
  fill.addColorStop(0, FILL_TOP);
  fill.addColorStop(1, FILL_BOTTOM);
  for (const points of stretches(measured, unitX, unitY)) {
    const left = points[0], right = points.at(-1), half = unitX / 2;
    const trace = () => {
      ctx.lineTo(...left);
      curveThrough(ctx, points);
      ctx.lineTo(right[0] + half, right[1]);
    };
    ctx.beginPath();
    ctx.moveTo(left[0] - half, floor * unitY);
    ctx.lineTo(left[0] - half, left[1]);
    trace();
    ctx.lineTo(right[0] + half, floor * unitY);
    ctx.fillStyle = fill;
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(left[0] - half, left[1]);
    trace();
    ctx.strokeStyle = TRACE_COLOUR;
    ctx.lineWidth = 0.6 * unitX;
    ctx.stroke();
  }

  if (squelch !== null) {
    ctx.setLineDash([1.5 * unitX, 1.5 * unitX]);
    line([[[0.5, squelch + 0.5], [WIDTH - 0.5, squelch + 0.5]]], SQUELCH_COLOUR, 0.4);
    ctx.setLineDash([]);
  }

  line([[[0.4, floor], [WIDTH - 0.4, floor]]], INK, 0.5);
  line(ticks.map(([x, length]) => [[x + 0.5, floor], [x + 0.5, floor + length]]), INK, 0.4);
  if (centre) line([[[64.5, floor], [64.5, 55.4]], [[62.3, 55.4], [66.7, 55.4]]], INK, 0.5);
  else line([[[0.4, floor], [0.4, 55.4], [3.6, 55.4]], [[127.6, floor], [127.6, 55.4], [124.4, 55.4]]], INK, 0.5);
  if (marker !== null) {
    ctx.fillStyle = MARKER_COLOUR;
    ctx.beginPath();
    ctx.moveTo((marker + 0.5) * unitX, 51 * unitY);
    ctx.lineTo((marker + 3) * unitX, 55 * unitY);
    ctx.lineTo((marker - 2) * unitX, 55 * unitY);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();
}

// ---- Close-up of a single frequency: a level bar on a ruler, with the squelch level ----

const LEVEL = { page: 3, x: 3, length: 121 };

// Returns the bar with its dots taken out of the screen, or null. `strength` is the
// S number shown below it, which sets the colours.
function findLevel(byte, erase, runs) {
  const bits = Array.from({ length: LEVEL.length }, (_, i) => byte(LEVEL.x + i, LEVEL.page));
  const squelch = bits.indexOf(0xFF);
  const isRuler = bits.every((b, i) => i === squelch || (b & 0xF8) === (i % 10 === 0 ? 0x70 : i % 5 === 0 ? 0x30 : 0x10));
  if (!isRuler) return null;
  const value = bits.findLastIndex((b, i) => i !== squelch && (b & 7) === 7) + 1;
  const shown = runs.map(run => run.text.match(/^S: ?(\d+)/)).find(Boolean);
  for (let i = 0; i < LEVEL.length; i++) for (let y = 0; y < 8; y++) erase(LEVEL.x + i, LEVEL.page * 8 + y);
  return { type: "level", value, squelch: squelch < 0 ? null : squelch, strength: shown ? Number(shown[1]) : 9 };
}

function drawLevel(ctx, { value, squelch, strength }, unitX, unitY) {
  const top = LEVEL.page * 8;
  const bar = (x, y, width, height, radius) => {
    ctx.beginPath();
    ctx.roundRect(x * unitX, y * unitY, width * unitX, height * unitY, radius * unitX);
    ctx.fill();
  };
  // Runs up to the colour the main screen's meter ends on for the same S number.
  const last = Math.max(0, Math.min(strength, METER_COLOURS.length) - 1);
  for (let i = 1; i < value; i += 5) {
    ctx.fillStyle = METER_COLOURS[Math.round(last * i / value)];
    bar(LEVEL.x + i, top - 0.2, Math.min(4, value - i), 3.4, 0.7);
  }
  ctx.fillStyle = INK;
  bar(LEVEL.x, top + 4.25, LEVEL.length, 0.5, 0);
  for (let i = 0; i < LEVEL.length; i += 5) bar(LEVEL.x + i + 0.3, top + 4.25, 0.4, i % 10 === 0 ? 2.75 : 1.75, 0);
  if (squelch !== null) {
    ctx.fillStyle = PAPER;  // an edge, to stand out from the bar
    bar(LEVEL.x + squelch - 0.6, top - 0.6, 2.2, 4.4, 0);
    ctx.fillStyle = SQUELCH_COLOUR;
    bar(LEVEL.x + squelch, top - 0.5, 1, 8.5, 0.4);
  }
}
