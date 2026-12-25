// Draws the radio's screen: smooth text, battery, signal bars, labels, arrows and spectrum.
// Anything not recognised is still drawn pixel for pixel.
"use strict";

const INK = "#e8f0ff", PAPER = "#15366f", GRID = "rgba(255, 255, 255, .025)";
const BATTERY_COLOURS = [[15, "#dc2626"], [35, "#d97706"], [100, "#16a34a"]];  // up to this percentage
const ARROW = [0x3E, 0x3E, 0x1C, 0x1C, 0x08, 0x08, 0], HOLLOW_ARROW = [0x22, 0x22, 0x14, 0x14, 0x08, 0x08, 0];
const BATTERY = { x: 101, width: 26.5 };  // with room for the percentage
const PADLOCK = [0x3C, 0x26, 0x25, 0x25, 0x25, 0x26, 0x3C], PADLOCK_X = 24;
const LAST_HEARD = { x: 8, rows: [9, 41] };  // ">>" beside the frequency last heard
// Signal bars from weak to strong; bars past the end use the last colour.
const METER_COLOURS = ["#e07b28", "#e89a2a", "#e8c02e", "#b9cc30", "#7fc636", "#4fbf3a"];
const METER = { pages: [4, 6], x: 62, bars: 13, pitch: 5, width: 4 };  // where the radio puts them

// Takes the shapes out of what findText() left. Returns { runs, pixels, shapes };
// positions are in radio pixels.
function findShapes({ runs, pixels, cursor, screen }) {
  const shapes = [];
  const on = (x, y) => x >= 0 && x < WIDTH && y >= 0 && y < HEIGHT && pixels[y * WIDTH + x] === 1;
  const byte = (x, page) => {
    let bits = 0;
    for (let i = 0; i < 8; i++) bits |= on(x, page * 8 + i) << i;
    return bits;
  };
  const clear = (x, y, width, height) => {
    for (let j = y; j < y + height; j++) pixels.fill(0, j * WIDTH + x, j * WIDTH + x + width);
  };

  // White-on-black labels: the filled box around the text. Its corners may be missing.
  for (const run of runs) {
    if (!run.inverse) continue;
    let left = run.x, right = run.x + run.width - 2, top = run.y, bottom = run.y + run.cap - 1;
    const columnOn = x => { for (let y = top; y <= bottom; y++) if (!on(x, y)) return false; return true; };
    const rowOn = y => { for (let x = left + 1; x < right; x++) if (!on(x, y)) return false; return true; };
    if (!columnOn(left)) continue;  // shares a box that was already found
    while (columnOn(left - 1)) left--;
    while (columnOn(right + 1)) right++;
    while (rowOn(top - 1)) top--;
    while (rowOn(bottom + 1)) bottom++;
    const box = { type: "label", x: left, y: top, width: right - left + 1, height: bottom - top + 1 };
    shapes.push(box);
    clear(box.x, box.y, box.width, box.height);
  }

  const erase = (x, y) => { pixels[y * WIDTH + x] = 0; };
  const menu = findMenu(on, byte, erase);
  if (menu.length) {
    shapes.push(...menu);
    if (cursor !== null) shapes.push({ type: "editor", cursor });
    // The names in the list all start at the left edge; centred, they would look uneven.
    runs = runs.map(run => run.x <= 1 && run.y >= 8 ? { ...run, align: "left" } : run);
  }

  // The same for the names in the list of apps.
  if (isAppList(screen)) runs = runs.map(run => run.y >= 16 && run.y < 56 && run.x > 20 && run.x < 30 ? { ...run, align: "left" } : run);

  const battery = findBattery(byte, runs);
  if (battery) {
    shapes.push(battery.shape);
    clear(battery.from, 0, WIDTH - battery.from, 7);
    if (battery.spectrum) {
      const graph = findSpectrum(on, byte, erase, squelchStatus(runs)) ?? findLevel(byte, erase, runs);
      if (graph) {
        shapes.push(graph);
        // The radio puts the big frequency right of the middle; here it is central.
        runs = runs.map(run => run.y >= 8 && run.y < 12 && /^\d+\.\d{5}$/.test(run.text.trim())
          ? { ...run, x: (WIDTH - run.width) / 2, align: "centre" } : run);
      }
      if (graph?.type === "spectrum") runs = restoreLabels(runs, screen, erase);
    }
    runs = runs.filter(run => run !== battery.run);
  }

  for (const page of METER.pages) {
    const cells = [];
    for (let i = 0; i < METER.bars; i++) {
      const x = METER.x + i * METER.pitch;
      const [before, a, b, c, d, after] = [-1, 0, 1, 2, 3, 4].map(n => byte(x + n, page));
      // Full columns, or an outline: only its top and bottom rows in the middle.
      const hollow = b !== a;
      const outline = a === 0x3E ? 0x22 : a === 0x7F ? 0x41 : -1;
      if (!a || before || after || d !== a || c !== b || (hollow && b !== outline)) break;
      const top = Math.log2(a & -a), bottom = 31 - Math.clz32(a);
      if (a !== (2 << bottom) - (1 << top)) break;
      cells.push({ x, y: page * 8 + top, height: bottom - top + 1 });
    }
    for (const cell of cells) clear(cell.x, cell.y, METER.width, cell.height);
    // The radio's bars can rise in steps; here they are the same level ones as on the spectrum.
    if (cells.length) shapes.push(...meterBars(METER.x, METER.x + SIGNAL.right - SIGNAL.left, page * 8 + SIGNAL.mainY, cells.length));
  }

  for (let page = 1; page < 8; page++) {
    const shown = ARROW.map((_, x) => byte(x, page) & 0x7F);
    for (const [pattern, hollow] of [[ARROW, false], [HOLLOW_ARROW, true]]) {
      if (!pattern.every((bits, x) => bits === shown[x])) continue;
      shapes.push({ type: "arrow", x: 0, y: page * 8 + 1, width: 6, height: 5, hollow });
      clear(0, page * 8, 7, 7);
    }
    if (PADLOCK.every((bits, i) => bits === byte(PADLOCK_X + i, page))) {
      shapes.push({ type: "padlock", x: PADLOCK_X, y: page * 8, width: 7, height: 6 });
      clear(PADLOCK_X, page * 8, 7, 6);
    }
  }

  const chevron = TINY[">"].match(/../g).map(hex => parseInt(hex, 16));
  for (const y of LAST_HEARD.rows) {
    const { x } = LAST_HEARD;
    // Two ">" with a blank column between them and nothing touching.
    const wanted = [0, ...chevron, 0, ...chevron, 0];
    if (!wanted.every((bits, i) => [0, 1, 2, 3, 4, 5].every(row => on(x - 1 + i, y + row) === !!(bits >> row & 1)))) continue;
    shapes.push({ type: "chevrons", x, y, width: 7, height: 5 });
    clear(x, y, 7, 6);
  }
  return { runs, pixels, shapes };
}

// The battery at the right of the status line: { shape, from, run }, or null.
// `percent` is null where the radio shows only an icon; `level` (0 to 100) fills it.
function findBattery(byte, runs) {
  const at = Array.from({ length: 17 }, (_, i) => byte(111 + i, 0) & 0x7F);

  // Spectrum: a small icon at x = 116, filled from the right in ten steps.
  if (at[5] === 0x1C && at[6] === 0x3E && at.slice(7).every(b => b === 0x22 || b === 0x3E)) {
    const filled = at.slice(7).reverse().findIndex(b => b !== 0x3E);
    const steps = filled < 0 ? 9 : Math.max(0, filled - 1);
    // The percentages that fill this many steps (DrawStatus in the firmware).
    const range = [steps, steps + 1].map((step, i) => Math.min(100, Math.max(0, Math.ceil(step * 100 / 9) - 5 - i)));
    // A saved channel's name can reach the space the full-size icon needs.
    const room = !runs.some(r => r.y < 8 && r.x + r.width > BATTERY.x);
    const place = room ? BATTERY : { x: 116, width: 11.5 };
    return { shape: { type: "battery", ...place, percent: null, level: steps * 100 / 9, range, room }, from: 116, spectrum: true };
  }

  const inner = at.slice(3, 16);
  const icon = at[0] === 0 && at[1] === 0x3E && at[2] === 0x22 && at[16] === 0x7F && inner.every(b => b === 0x41 || b === 0x5D);
  const blank = at.every(b => b === 0);  // a low battery blinks
  const run = runs.find(r => r.y === 0 && !r.inverse && r.x > 64 && /^\s*\d{1,3}%$/.test(r.text));
  if (!icon && !(blank && run)) return null;
  if (run) {
    const percent = Math.min(100, parseInt(run.text, 10));
    return { shape: { type: "battery", ...BATTERY, percent, level: percent }, from: 111, run };
  }
  const bars = inner.filter(b => b === 0x5D).length / 2;
  return { shape: { type: "battery", x: 111, width: 16.5, percent: null, level: bars * 25 }, from: 111 };
}

function drawShapes(ctx, shapes, unitX, unitY) {
  const rounded = (x, y, width, height, radius) => {
    ctx.beginPath();
    ctx.roundRect(x * unitX, y * unitY, width * unitX, height * unitY, radius * unitX);
  };
  ctx.lineJoin = "round";
  for (const shape of shapes) {
    const { x, y, width, height, hollow } = shape;
    ctx.fillStyle = ctx.strokeStyle = INK;
    if (["menu", "slider", "editor"].includes(shape.type)) {
      drawMenuShape(ctx, shape, unitX, unitY);
    } else if (shape.type === "spectrum") {
      drawSpectrum(ctx, shape, unitX, unitY);
    } else if (shape.type === "level") {
      drawLevel(ctx, shape, unitX, unitY);
    } else if (shape.type === "label") {
      rounded(x, y, width, height, 1.8);
      ctx.fill();
    } else if (shape.type === "bar") {
      ctx.fillStyle = shape.colour;
      rounded(x, y, width, height, 0.9);
      ctx.fill();
    } else if (shape.type === "arrow") {
      ctx.lineWidth = 0.8 * unitX;
      ctx.beginPath();
      ctx.moveTo((x + 0.6) * unitX, (y + 0.3) * unitY);
      ctx.lineTo((x + width - 0.4) * unitX, (y + height / 2) * unitY);
      ctx.lineTo((x + 0.6) * unitX, (y + height - 0.3) * unitY);
      ctx.closePath();
      if (!hollow) ctx.fill();
      ctx.stroke();
    } else if (shape.type === "padlock") {
      ctx.lineWidth = 0.9 * unitX;
      ctx.beginPath();
      ctx.moveTo((x + 1.9) * unitX, (y + 3) * unitY);
      ctx.lineTo((x + 1.9) * unitX, (y + 2) * unitY);
      ctx.ellipse((x + 3.5) * unitX, (y + 2) * unitY, 1.6 * unitX, 1.6 * unitY, 0, Math.PI, 0);
      ctx.lineTo((x + 5.1) * unitX, (y + 3) * unitY);
      ctx.stroke();
      rounded(x + 0.5, y + 2.7, width - 1, height - 2.4, 0.8);
      ctx.fill();
    } else if (shape.type === "chevrons") {
      ctx.lineWidth = unitX;
      ctx.lineCap = "round";
      for (const left of [x + 0.5, x + 4]) {
        ctx.beginPath();
        ctx.moveTo(left * unitX, (y + 0.5) * unitY);
        ctx.lineTo((left + 2.3) * unitX, (y + height / 2) * unitY);
        ctx.lineTo(left * unitX, (y + height - 0.5) * unitY);
        ctx.stroke();
      }
    } else {
      drawBattery(ctx, shape, unitX, unitY, rounded);
    }
  }
}

const BATTERY_SCALE = 0.75;  // against the radio's own, kept in the top right corner

function drawBattery(ctx, { x, width, percent, level, about }, unitX, unitY, rounded) {
  const top = 0.4, height = 7.2, nub = 1.3, line = 0.6;
  ctx.save();
  ctx.translate((x + width) * unitX * (1 - BATTERY_SCALE), (top + height / 2) * unitY * (1 - BATTERY_SCALE));
  ctx.scale(BATTERY_SCALE, BATTERY_SCALE);
  rounded(x, top + height * 0.3, nub + 0.5, height * 0.4, 0.5);
  ctx.fill();
  const left = x + nub + line / 2, body = width - nub - line;
  // The fill stops at the right-hand end, as on the radio.
  const gap = line / 2 + 0.4, full = body - 2 * gap;
  const fill = Math.max(level > 0 ? 1 : 0, full * level / 100);
  ctx.save();
  rounded(left + gap, top + line / 2 + gap, full, height - line - 2 * gap, 1);
  ctx.clip();
  ctx.fillStyle = BATTERY_COLOURS.find(([upTo]) => level <= upTo)[1];
  ctx.fillRect((left + gap + full - fill) * unitX, 0, fill * unitX, 8 * unitY);
  ctx.restore();
  ctx.lineWidth = line * unitX;
  rounded(left, top + line / 2, body, height - line, 1.7);
  ctx.stroke();
  if (percent !== null) {
    drawText(ctx, [{ text: `${about ? "~" : ""}${percent}%`, x: left + 1.5, y: 1.75, width: body - 3, cap: 4.5, weight: 700, align: "centre" }], unitX, unitY);
  }
  ctx.restore();
}

// The spectrum screen only sends the battery in steps of about 11%. Show the last percentage
// seen on another screen, moved into that step if it has changed since; without one, the
// middle of the step, marked "~".
const PERCENT_STORE = "uvk1-battery";
let lastPercent = parseInt(localStorage.getItem(PERCENT_STORE), 10);

function settleBattery(shape) {
  if (shape.percent !== null) {
    if (shape.percent !== lastPercent) localStorage.setItem(PERCENT_STORE, lastPercent = shape.percent);
    return shape;
  }
  if (!shape.range) return shape;
  const [low, high] = shape.range;
  const known = !Number.isNaN(lastPercent);
  const level = known ? Math.min(high, Math.max(low, lastPercent)) : Math.round((low + high) / 2);
  return { ...shape, level, percent: shape.room ? level : null, about: !known };
}

// `extra`: runs of text to add to what the radio shows. receiving: the green light is on.
function paint(canvas, screen, unitX, unitY, extra = [], receiving = false) {
  canvas.width = WIDTH * unitX;
  canvas.height = HEIGHT * unitY;
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = PAPER;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  if (unitX >= 4) {
    ctx.fillStyle = GRID;
    for (let x = 1; x < WIDTH; x++) ctx.fillRect(x * unitX, 0, 1, canvas.height);
    for (let y = 1; y < HEIGHT; y++) ctx.fillRect(0, y * unitY, canvas.width, 1);
  }
  const { runs, pixels, shapes } = findShapes(findText(screen));
  addSignalMeter({ runs, shapes }, receiving);
  ctx.fillStyle = INK;
  for (let y = 0; y < HEIGHT; y++) {
    for (let x = 0; x < WIDTH; x++) {
      if (pixels[y * WIDTH + x]) ctx.fillRect(x * unitX, y * unitY, unitX, unitY);
    }
  }
  drawShapes(ctx, shapes.map(shape => shape.type === "battery" ? settleBattery(shape) : shape), unitX, unitY);
  drawText(ctx, [...runs, ...extra], unitX, unitY);
}
