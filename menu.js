// The menu's own shapes: the lines around the list on the left, and the slider some
// settings have. Drawn by UI_DisplayMenu and ST7565_Gauge in the firmware.
"use strict";

const MENU_SEPARATORS = [64, 48];  // category list, setting list
const MENU_DOTS_Y = 54;
const SLIDER = { page: 5, from: 56, to: 120 };
const MENU_LINE = "rgba(232, 240, 255, .5)", CURSOR_COLOUR = "#e8c02e";

// Returns the shapes, with their dots taken out of the screen; empty if this isn't a menu.
function findMenu(on, byte, erase) {
  const separator = MENU_SEPARATORS.find(x => [1, 2, 3, 4, 5, 6, 7].every(page => byte(x, page) === 0xFF));
  if (separator === undefined) return [];
  const dots = Array.from({ length: separator / 2 }, (_, i) => i * 2);
  if (!dots.every(x => on(x, MENU_DOTS_Y) && !on(x + 1, MENU_DOTS_Y))) return [];
  for (let y = 8; y < HEIGHT; y++) erase(separator, y);
  for (const x of dots) erase(x, MENU_DOTS_Y);
  const shapes = [{ type: "menu", separator }];

  const { page, from, to } = SLIDER;
  const cells = Array.from({ length: to - from + 1 }, (_, i) => byte(from + i, page));
  const ends = [from - 2, from - 1, to + 1, to + 2].map(x => byte(x, page));
  const filled = cells.findLastIndex(b => b === 0x2D) + 1;
  if (ends.join() === "12,18,18,12" && cells.every((b, i) => b === (i < filled ? 0x2D : 0x21))) {
    shapes.push({ type: "slider", level: Math.max(0, filled - 1) / (to - from) });
    for (let x = from - 2; x <= to + 2; x++) for (let y = 0; y < 8; y++) erase(x, page * 8 + y);
  }
  return shapes;
}

function drawMenuShape(ctx, shape, unitX, unitY) {
  const box = (x, y, width, height, radius) => {
    ctx.beginPath();
    ctx.roundRect(x * unitX, y * unitY, width * unitX, height * unitY, radius * unitY);
  };
  if (shape.type === "menu") {
    ctx.fillStyle = MENU_LINE;
    box(shape.separator + 0.25, 8, 0.5, HEIGHT - 8, 0);
    ctx.fill();
    box(0, MENU_DOTS_Y + 0.25, shape.separator + 0.25, 0.5, 0);
    ctx.fill();
    return;
  }
  if (shape.type === "editor") {
    // A line under each letter; the one being changed is thicker and yellow.
    for (let cell = 0; cell < EDITOR.cells; cell++) {
      const current = cell === shape.cursor;
      ctx.fillStyle = current ? CURSOR_COLOUR : MENU_LINE;
      box(EDITOR.x + cell * EDITOR.pitch, EDITOR.underlineY - (current ? 0.2 : 0), 7, current ? 1 : 0.5, 0.2);
      ctx.fill();
    }
    return;
  }
  const top = SLIDER.page * 8, left = SLIDER.from - 2, width = SLIDER.to - SLIDER.from + 5;
  ctx.fillStyle = ctx.strokeStyle = INK;
  ctx.lineWidth = 0.6 * unitX;
  box(left + 0.3, top + 0.3, width - 0.6, 5.4, 2.7);
  ctx.stroke();
  const room = width - 2.8;
  if (shape.level > 0) {
    box(left + 1.4, top + 1.4, Math.max(3.2, room * shape.level), 3.2, 1.6);
    ctx.fill();
  }
}
