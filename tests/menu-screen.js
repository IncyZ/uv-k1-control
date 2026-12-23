// Settings' pages: a slider, and a name being edited. Made from the firmware's drawing code.
"use strict";
function sliderScreen(filled) {
  return menuScreen("SetVol", ({ medium, put }) => {
    medium("32", 80, 3);
    [0x0C, 0x12, ...Array.from({ length: 65 }, (_, i) => i < filled ? 0x2D : 0x21), 0x12, 0x0C].forEach((b, i) => put(54 + i, 40, b));
  });
}

// UI_MENU_DrawEditBox: `name` is ten characters, `cursor` the one being changed.
function editorScreen(name, cursor) {
  return menuScreen("ChName", ({ set, medium, small }) => {
    medium(name, 50, 3);
    [...name].forEach((c, i) => {
      const x = 49 + i * 8;
      if (i === cursor) for (const [dx, y] of [[2, 38], [3, 38], [4, 38], [3, 37]]) set(x + dx, y, 1);
      else if (c !== "g" && c !== "j") for (let k = 0; k < 7; k++) set(x + k, 37, 1);
    });
    small("abc", 78, 5);
  });
}

function menuScreen(title, draw) {
  const screen = new Uint8Array(SCREEN_BYTES);
  // Like the firmware, a column past the right edge lands at the left, one page down.
  const set = (x, y, on) => {
    if (x >= WIDTH) { x -= WIDTH; y += 8; }
    const at = y * 16 + (x >> 3); screen[at] = screen[at] & ~(1 << (x & 7)) | on << (x & 7); };
  const put = (x, y, bits) => { for (let r = 0; r < 8; r++) set(x, y + r, bits >> r & 1); };
  const bytes = hex => hex.match(/../g).map(h => parseInt(h, 16));
  const small = (text, x, page) => [...text].forEach((c, k) => bytes(SMALL[c]).forEach((b, i) => put(x + k * 7 + i, page * 8, b)));
  const medium = (text, x, page) => [...text].forEach((c, k) => {
    if (c === " ") return;
    const all = bytes(MEDIUM[c]);
    all.forEach((b, i) => put(x + k * 8 + i % 7, (page + (i >= 7)) * 8, b));
  });
  for (let y = 8; y < HEIGHT; y++) set(48, y, 1);
  for (let x = 0; x < 48; x += 2) set(x, 54, 1);
  medium(title, 0, 1);
  small("04/06", 6, 7);
  draw({ set, put, small, medium });
  return screen;
}
