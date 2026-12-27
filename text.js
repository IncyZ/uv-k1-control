// Finds the text on the radio's screen and draws it in a normal, smooth font.
// Only exact matches with the radio's own characters count, so anything else
// (icons, lines, the spectrum) is still drawn pixel for pixel.
"use strict";

const TEXT_FACE = 'Bahnschrift, "Segoe UI", system-ui, sans-serif';

// width: columns compared; pitch: columns per character; cap: height of a capital;
// top: rows from the cell's top to the capital's top. One list per letter style.
const PAGE_FONTS = LETTER_STYLES.map(({ small, bold, medium, caps, tall }) => [
  { glyphs: medium, width: 7, pitch: 8, pages: 2, top: tall ? 1 : 2, cap: tall ? 12 : 10, weight: 700, caps },
  { glyphs: small, width: 6, pitch: 7, pages: 1, top: 0, cap: 7, weight: tall ? 700 : 600, inverse: true, caps },
  { glyphs: bold, width: 6, pitch: 7, pages: 1, top: 0, cap: 7, weight: 700, inverse: true, caps },
  { glyphs: STATUS, width: 5, pitch: 6, pages: 1, top: 0, cap: 7, weight: 600, statusOnly: true },
].map(font => ({ ...font, lookup: lookupFor(font.glyphs), covered: lookupFor(font.glyphs, 0x7F) })));
const TINY_LOOKUP = lookupFor(TINY);
// middles: what a digit's middle column can look like, to rule out most places without comparing all of it.
const DIGIT_LOOKUPS = DIGIT_SETS.map(set => {
  const middle = set.count >> 1, byte = (hex, i) => parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  const middles = new Set(Object.values(set.glyphs).map(hex => byte(hex, middle) | byte(hex, set.count + middle) << 8));
  return { ...set, lookup: lookupFor(set.glyphs), middle: set.from + middle, middles };
});

// Glyph -> every character drawn that way. rows: a bit for each row of a page that counts.
function lookupFor(glyphs, rows = 0xFF) {
  const lookup = new Map();
  for (const [char, all] of Object.entries(glyphs)) {
    const hex = rows === 0xFF ? all : all.replace(/../g, byte => (parseInt(byte, 16) & rows).toString(16).padStart(2, "0"));
    lookup.set(hex, (lookup.get(hex) ?? "") + char);
  }
  return lookup;
}

// Letters and digits that only some styles draw this way -> which styles, by size.
const [MEDIUM_CLUES, SMALL_CLUES] = [["medium"], ["small", "bold"]].map(sizes => {
  const clues = new Map();
  LETTER_STYLES.forEach((style, index) => {
    for (const size of sizes) for (const [char, hex] of Object.entries(style[size])) {
      if (/[A-Za-z0-9]/.test(char)) clues.set(hex, (clues.get(hex) ?? new Set()).add(index));
    }
  });
  for (const [hex, styles] of clues) if (styles.size === LETTER_STYLES.length) clues.delete(hex);
  return clues;
});

const HEX = Array.from({ length: 256 }, (_, i) => i.toString(16).padStart(2, "0"));

// Some characters share a shape, such as 0 and O; choose by what is around them.
function settle(options) {
  const digits = options.filter(o => /^[0-9]$/.test(o)).length;
  const letters = options.filter(o => /^[A-Za-z]$/.test(o)).length;
  const lower = options.some(o => /^[a-z]$/.test(o));
  return options.map(o => {
    if (o.length === 1) return o;
    const wanted = letters > digits ? (lower ? /[a-z]/ : /[A-Z]/) : /[0-9]/;
    return o.match(wanted)?.[0] ?? o[0];
  }).join("");
}

// Returns { runs, pixels, cursor }: text runs, the screen's pixels with that text taken out,
// and which letter of a name is being edited, or null.
// Several parts of the page read the same screen, and reading is most of the page's work, so the last few are kept.
// Everyone gets a copy, because findShapes() takes its shapes out of the pixels.
const SCREENS_KEPT = 8;
const screensRead = [];  // newest first

function findText(screen) {
  const at = screensRead.findIndex(kept => kept.screen.every((bits, i) => bits === screen[i]));
  const kept = at < 0 ? { ...readText(screen), screen: screen.slice() } : screensRead.splice(at, 1)[0];
  screensRead.unshift(kept);
  if (screensRead.length > SCREENS_KEPT) screensRead.pop();
  return { runs: kept.runs.map(run => ({ ...run })), pixels: kept.pixels.slice(), cursor: kept.cursor, screen };
}

function readText(screen) {
  const pixels = new Uint8Array(WIDTH * HEIGHT);
  for (let i = 0; i < pixels.length; i++) pixels[i] = (screen[i >> 3] >> (i & 7)) & 1;
  const runs = [];
  // The same pixels again as two 32-bit halves per column, top first, for quick comparing.
  const columns32 = new Uint32Array(WIDTH * 2);
  const setPixel = (x, y, value) => {
    pixels[y * WIDTH + x] = value;
    const at = x * 2 + (y >> 5), bit = 1 << (y & 31);
    if (value) columns32[at] |= bit;
    else columns32[at] &= ~bit;
  };
  for (let i = 0; i < pixels.length; i++) if (pixels[i]) setPixel(i % WIDTH, i >> 7, 1);

  // One column of `rows` pixels, top pixel in the lowest bit; outside the screen is blank.
  const column = (x, y, rows) => {
    if (x < 0 || x >= WIDTH) return 0;
    const word = y >> 5, shift = y & 31;
    let bits = columns32[x * 2 + word] >>> shift;
    if (shift + rows > 32 && word === 0) bits |= columns32[x * 2 + 1] << (32 - shift);
    return bits & ((1 << rows) - 1);
  };
  // Quick test: every letter and digit has a dot in its first three columns.
  // Blank areas can't hold white-on-black text either.
  const isClear = (x, y, rows) => !(column(x, y, rows) | column(x + 1, y, rows) | column(x + 2, y, rows));
  const fill = (x, y, width, rows, value) => {
    for (let j = Math.max(0, y); j < Math.min(HEIGHT, y + rows); j++) {
      for (let i = Math.max(0, x); i < Math.min(WIDTH, x + width); i++) setPixel(i, j, value);
    }
  };

  // Builds a run in both directions from a character at x. read(x) gives the possible
  // characters, " " for an empty cell, or null.
  const grow = (x, pitch, read) => {
    const options = [read(x)];
    let left = x;
    for (const step of [pitch, -pitch]) {
      const found = [];
      for (let at = x + step; at >= 0 && at < WIDTH; at += step) {
        const char = read(at);
        if (char === null || (char === " " && found.at(-1) === " ")) break;
        found.push(char);
      }
      while (found.at(-1) === " ") found.pop();
      if (step > 0) options.push(...found);
      else {
        options.unshift(...found.reverse());
        left -= found.length * pitch;
      }
    }
    return { left, options };
  };

  // The menu's font setting shows samples in another style, so its two sides are read apart.
  const divider = column(48, 8, 8) === 0xFF && column(48, 56, 8) === 0xFF ? 48 : null;
  const style = findStyle(column, 0, divider ?? WIDTH);
  const cursor = findNameEditor(column, fill, runs, style);
  findBigDigits(column, fill, runs);
  if (match("medium", twoPages(screen, 1, 2, 7)) === "F" && match("medium", twoPages(screen, 1, 10, 7)) === "M") {
    for (const page of [2, 4]) {
      const text = fmLine(screen, page), { top, cap, weight, caps } = PAGE_FONTS[style][0];
      if (!text) continue;
      const width = text.length * 10, x = (WIDTH - width) / 2;
      runs.push({ text: text.replace("(", " ("), x, y: page * 8 + top, width, cap, weight, inverse: false, align: "centre", caps });
      fill(x, page * 8, width, 16, 0);
    }
  }

  const areas = divider === null ? [{ style, from: 0, to: WIDTH, first: 0, last: 7 }] : [
    { style, from: 0, to: WIDTH, first: 0, last: 0 },
    { style, from: 0, to: divider, first: 1, last: 7 },
    { style: findStyle(column, divider + 1, WIDTH, 1), from: divider + 1, to: WIDTH, first: 1, last: 7 },
  ];
  for (const area of areas) for (const font of PAGE_FONTS[area.style]) {
    const { from, to } = area;
    // covered: the box around the line below starts in the last row of this one, as in the list of apps.
    for (const kind of font.inverse ? ["plain", "covered", "inverse"] : ["plain"]) {
      const inverse = kind === "inverse", covered = kind === "covered", lookup = covered ? font.covered : font.lookup;
      const blank = inverse ? 0x7F : covered ? 0x80 : 0;
      const rows = inverse ? 7 : 8;
      for (let page = area.first; page + font.pages - 1 <= (font.statusOnly ? 0 : area.last); page++) {
        const read = x => {
          if (x < from || x + font.width > to || (x > from && column(x - 1, page * 8, rows) !== blank)) return null;
          let hex = "", empty = true;
          for (let p = 0; p < font.pages; p++) {
            for (let i = 0; i < font.width; i++) {
              const bits = column(x + i, (page + p) * 8, rows) ^ blank;
              if (bits) empty = false;
              if (covered && bits & 0x80) return null;
              hex += HEX[bits];
            }
          }
          return empty ? " " : lookup.get(hex) ?? null;
        };
        for (let x = from; x + font.width <= to; x++) {
          if (isClear(x, page * 8, font.pages * 8)) continue;
          if (!/[A-Za-z0-9]/.test(read(x) ?? "")) continue;  // punctuation alone may be part of a drawing
          const { left, options } = grow(x, font.pitch, read);
          if ((inverse || covered) && options.length < 2) continue;
          const width = options.length * font.pitch;
          runs.push({ text: settle(options), x: left, y: page * 8 + font.top, width, cap: font.cap, weight: font.weight, inverse, caps: font.caps });
          fill(left, page * 8, width - (font.pitch - font.width), inverse || covered ? 7 : font.pages * 8, inverse ? 1 : 0);
          x = left + width - 1;
        }
      }
    }
  }

  for (const inverse of [false, true]) {
    const rows = inverse ? 5 : 6;
    const blank = inverse ? 0x1F : 0;
    for (let y = 0; y + 5 <= HEIGHT; y++) {
      const read = x => {
        if (x < 0 || x + 3 > WIDTH || (x > 0 && column(x - 1, y, 5) !== blank)) return null;
        let hex = "", empty = true;
        for (let i = 0; i < 3; i++) {
          // The rows around the text must be clear, or this is part of a drawing.
          if (y > 0 && column(x + i, y - 1, 1) !== (inverse ? 1 : 0)) return null;
          if (inverse && column(x + i, y + 5, 1) !== 1) return null;
          const bits = column(x + i, y, rows) ^ blank;
          if (bits) empty = false;
          hex += HEX[bits];
        }
        return empty ? " " : TINY_LOOKUP.get(hex) ?? null;
      };
      for (let x = 0; x + 3 <= WIDTH; x++) {
        if (isClear(x, y, 5)) continue;
        if (!/[A-Za-z0-9]/.test(read(x) ?? "")) continue;
        const { left, options } = grow(x, 4, read);
        // Small shapes turn up by chance in drawings, so ask for a real word or number.
        const size = /^[1-9]+K$/.test(options.map(o => o.match(/\d/)?.[0] ?? o).join(""));  // such as 11K, in the list of apps
        if (!size && options.filter(o => /[A-HJKM-Z02-9]/i.test(o)).length < (options.length > 2 ? 2 : 1) || options.length < 2) continue;
        const width = options.length * 4;
        runs.push({ text: size ? options.map(o => o.match(/\d/)?.[0] ?? o).join("") : settle(options), x: left, y, width, cap: 5, weight: 700, inverse });
        fill(left, y, width - 1, rows, inverse ? 1 : 0);
        x = left + width - 1;
      }
    }
  }
  return { runs, pixels, cursor, screen };
}

// The letter style (SetFnt) that explains most of the letters between two columns.
function findStyle(column, from, to, firstPage = 0) {
  const votes = LETTER_STYLES.map(() => 0);
  const count = (clues, hex) => clues.get(hex)?.forEach(style => votes[style]++);
  for (let page = firstPage; page < 8; page++) {
    const line = (x, y) => HEX[column(x, y, 8)];
    for (let x = from; x + 6 <= to; x++) {
      const y = page * 8;
      // Letters have a blank column before them and a dot in their first two columns.
      if ((x > from && column(x - 1, y, 8)) || !(column(x, y, 8) | column(x + 1, y, 8))) continue;
      let small = "", below = "";
      for (let i = 0; i < 6; i++) small += line(x + i, y);
      count(SMALL_CLUES, small);
      if (page === 7) continue;
      for (let i = 0; i < 7; i++) below += line(x + i, y + 8);
      count(MEDIUM_CLUES, small + line(x + 6, y) + below);
    }
  }
  return votes.indexOf(Math.max(...votes));
}

// A name being edited in the menu (UI_MENU_DrawEditBox in the firmware): ten letters, with a line
// through the bottom of each, or a small arrow under the one being changed.
const EDITOR = { x: 50, page: 3, cells: 10, pitch: 8, underlineY: 38.6 };
const EDITOR_LINE = [0x20, 0x20, 0x20, 0x20, 0x20, 0x20, 0x20, 0];  // from one column before the letter
const EDITOR_ARROW = [0, 0, 0x40, 0x60, 0x40, 0, 0, 0];
const EDITOR_GLYPHS = LETTER_STYLES.map(({ medium }) => [[" ", "00".repeat(14)], ...Object.entries(medium)].map(([char, hex]) => {
  const bytes = hex.match(/../g).map(h => parseInt(h, 16));
  return { char, top: [0, ...bytes.slice(0, 7)], bottom: [0, ...bytes.slice(7)] };
}));

function findNameEditor(column, fill, runs, style) {
  const { x, page, cells, pitch } = EDITOR;
  if (column(48, 8, 8) !== 0xFF || column(48, 56, 8) !== 0xFF) return null;  // the menu's upright line
  // The tenth letter is one column too wide, and the radio puts that column at the left
  // edge, one page down.
  const shown = (at, p) => at < WIDTH ? column(at, p * 8, 8) : column(at - WIDTH, (p + 1) * 8, 8);
  const read = (cell, marks) => {
    const start = x - 1 + cell * pitch;
    const top = marks.map((_, i) => shown(start + i, page));
    const bottom = marks.map((_, i) => shown(start + i, page + 1));
    return EDITOR_GLYPHS[style].filter(glyph => {
      // The radio leaves the line out under g and j.
      const added = marks === EDITOR_LINE && "gj".includes(glyph.char) ? [] : marks;
      return glyph.top.every((b, i) => b === top[i]) && glyph.bottom.every((b, i) => (b | added[i]) === bottom[i]);
    }).map(glyph => glyph.char).join("");
  };
  for (let cursor = 0; cursor < cells; cursor++) {
    if (!(column(x + 2 + cursor * pitch, page * 8 + 8, 8) & 0x40)) continue;
    const options = Array.from({ length: cells }, (_, cell) => read(cell, cell === cursor ? EDITOR_ARROW : EDITOR_LINE));
    if (options.includes("")) continue;
    [...settle(options)].forEach((char, cell) => {
      if (char !== " ") runs.push({ text: char, x: x + cell * pitch, y: page * 8 + 2, width: Math.min(7, WIDTH - x - cell * pitch), cap: 10, weight: 700, inverse: false, align: "centre", squeeze: 0.8, caps: LETTER_STYLES[style].caps });
    });
    fill(x - 1, page * 8, cells * pitch, 16, 0);
    fill(0, page * 8 + 8, 1, 16, 0);
    return cursor;
  }
  return null;
}

// The large digit in the 13 columns from x: { char, segments }, or null.
function readDigit(byteAt, x) {
  for (const { from, count, lookup, segments, middle, middles } of DIGIT_LOOKUPS) {
    if (!middles.has(byteAt(x + middle, 0) | byteAt(x + middle, 1) << 8)) continue;
    let hex = "";
    for (let page = 0; page < 2; page++) for (let i = from; i < from + count; i++) hex += HEX[byteAt(x + i, page)];
    const char = lookup.get(hex);
    if (char) return { char, segments: !!segments };
  }
  return null;
}

// The large frequency: 13-column digits, and a 3-column decimal point.
function findBigDigits(column, fill, runs) {
  for (let page = 0; page < 7; page++) {
    const read = x => {
      if (x < 0 || x + 12 > WIDTH || !(column(x + 5, page * 8, 8) | column(x + 6, page * 8, 8) | column(x + 7, page * 8, 8))) return null;
      return readDigit((at, p) => column(at, (page + p) * 8, 8), x);
    };
    const isPoint = x => [0, 1, 2].every(i => column(x + i, page * 8, 8) === 0 && column(x + i, page * 8 + 8, 8) === 0x60);
    for (let x = 0; x < WIDTH; x++) {
      if (read(x) === null) continue;
      let text = "", at = x, segments = false;
      for (;;) {
        const digit = read(at);
        if (digit !== null) { text += digit.char; segments ||= digit.segments && digit.char !== "-"; at += 13; }
        else if (isPoint(at)) { text += "."; at += 3; }
        else break;
      }
      runs.push({ text, x, y: page * 8 + 1, width: at - x, cap: 14, weight: 700, inverse: false, align: "right", segments });
      fill(x, page * 8, at - x, 16, 0);
      x = at - 1;
    }
  }
}

// Which of the seven segments each digit lights: top, upper right, lower right, bottom,
// lower left, upper left, middle.
const SEGMENTS = {
  0: "1111110", 1: "0110000", 2: "1101101", 3: "1111001", 4: "0110011",
  5: "1011011", 6: "1011111", 7: "1110000", 8: "1111111", 9: "1110011", "-": "0000001",
};

function drawSegments(ctx, run, unitX, unitY) {
  const thick = 2.6, half = thick / 2, gap = 0.25, width = 9.6, top = run.y - 0.8, height = 14.6;
  const centreX = (run.x + run.width / 2) * unitX, centreY = (top + height / 2) * unitY;
  ctx.save();
  ctx.translate(centreX * (1 - TEXT_SCALE), centreY * (1 - TEXT_SCALE));
  ctx.scale(TEXT_SCALE, TEXT_SCALE);
  ctx.fillStyle = INK;
  let left = run.x + 2.2;
  const shape = points => {
    ctx.beginPath();
    for (const [x, y] of points) ctx.lineTo((left + x) * unitX, (top + y) * unitY);
    ctx.closePath();
    ctx.fill();
  };
  const across = y => shape([[half + gap, y], [thick + gap, y - half], [width - thick - gap, y - half], [width - half - gap, y], [width - thick - gap, y + half], [thick + gap, y + half]]);
  const down = (x, from, to) => shape([[x, from + gap], [x + half, from + half + gap], [x + half, to - half - gap], [x, to - gap], [x - half, to - half - gap], [x - half, from + half + gap]]);
  const middle = height / 2, bottom = height - half, right = width - half;
  const draw = [
    () => across(half), () => down(right, half, middle), () => down(right, middle, bottom), () => across(bottom),
    () => down(half, middle, bottom), () => down(half, half, middle), () => across(middle),
  ];
  for (const char of run.text) {
    if (char === ".") {
      const x = left - 2.2;
      ctx.beginPath();
      ctx.roundRect((x + 0.3) * unitX, (top + height - 2.4) * unitY, 2.4 * unitX, 2.4 * unitY, 0.5 * unitX);
      ctx.fill();
      left += 3;
      continue;
    }
    [...SEGMENTS[char]].forEach((lit, i) => { if (lit === "1") draw[i](); });
    left += 13;
  }
  ctx.restore();
}

const TEXT_SCALE = 0.75;  // size of all text on the radio's screen, against the radio's own
const capHeights = new Map();  // weight -> capital height for a 100 px font

function drawText(ctx, runs, unitX, unitY) {
  ctx.textBaseline = "alphabetic";
  for (const run of runs) {
    if (run.segments) {
      drawSegments(ctx, run, unitX, unitY);
      continue;
    }
    if (!capHeights.has(run.weight)) {
      ctx.font = `${run.weight} 100px ${TEXT_FACE}`;
      capHeights.set(run.weight, ctx.measureText("H").actualBoundingBoxAscent);
    }
    // White-on-black labels fill their box on the radio; leave a margin around smooth text.
    let cap = (run.inverse ? run.cap * 0.8 : run.cap) * TEXT_SCALE;
    const setFont = () => { ctx.font = `${run.weight} ${cap * unitY * 100 / capHeights.get(run.weight)}px ${TEXT_FACE}`; };
    setFont();
    ctx.fillStyle = run.inverse ? PAPER : run.colour ?? INK;
    ctx.fontVariantCaps = run.caps ? "small-caps" : "normal";
    // Fit the text to the space it has on the radio, so everything stays lined up:
    // spread the letters if there is room to spare, squeeze them if there isn't.
    const space = run.width * unitX * (run.inverse ? 0.9 : 0.97);
    ctx.letterSpacing = "0px";
    let natural = ctx.measureText(run.text).width;
    if (run.shrink && space / natural < 0.85) {  // squeezed more than that it is hard to read, so make it smaller
      cap *= space / natural / 0.85;
      setFont();
      natural = ctx.measureText(run.text).width;
    }
    const gap = Math.max(0, Math.min((space - natural) / run.text.length, cap * unitY * 0.1));
    ctx.letterSpacing = `${gap}px`;
    const width = natural + gap * (run.text.length - 1);
    const squeeze = Math.min(run.squeeze ?? 1, space / width);
    ctx.save();
    // Text at the screen's edges stays in line with the edge, the rest is centred on its place.
    const atLeft = run.x <= 2, atRight = run.x + run.width >= WIDTH - 2;
    const align = run.align ?? (run.inverse || atLeft === atRight ? "centre" : atLeft ? "left" : "right");
    const spare = run.width * unitX - width * squeeze;
    const left = run.x * unitX + (align === "left" ? 0.5 * unitX : align === "right" ? spare - 0.5 * unitX : spare / 2);
    ctx.translate(left, (run.y + (run.cap + cap) / 2) * unitY);
    ctx.scale(squeeze, 1);
    if (run.outline) {
      ctx.strokeStyle = PAPER;
      ctx.lineWidth = 1.6 * unitX;
      ctx.lineJoin = "round";
      ctx.strokeText(run.text, 0, 0);
    }
    ctx.fillText(run.text, 0, 0);
    ctx.restore();
  }
}
