// Screens in each of the radio's 12 fonts (SetFnt): letter style 0 to 2, digit set 0 to 3.
"use strict";
function fontScreen(style, set, { menu = false } = {}) {
  const { small, bold, medium } = LETTER_STYLES[style];
  const screen = new Uint8Array(SCREEN_BYTES);
  const put = (x, page, bits) => {
    for (let r = 0; r < 8; r++) if (bits >> r & 1 && x < WIDTH) screen[(page * 8 + r) * 16 + (x >> 3)] |= 1 << (x & 7);
  };
  const glyph = (hex, x, page, count) => hex.match(/../g).forEach((h, i) => put(x + i % count, page + (i >= count), parseInt(h, 16)));
  const write = (font, text, x, page, count) => [...text].forEach((c, k) => c === " " || glyph(font[c], x + k * (count + 1), page, count));
  const big = (text, x, page) => [...text].forEach(c => {
    if (c === ".") { for (let i = 0; i < 3; i++) put(x + i, page + 1, 0x60); x += 3; return; }
    const { from, count, glyphs } = DIGIT_SETS[set];
    glyph(glyphs[c], x + from, page, count);
    x += 13;
  });
  if (menu) {
    for (let page = 1; page < 8; page++) put(48, page, 0xFF);
    for (let x = 0; x < 48; x += 2) put(x, 6, 0x40);
    write(LETTER_STYLES[0].medium, "SetFnt", 0, 1, 7);
    write(LETTER_STYLES[0].small, "10/12", 7, 7, 6);
    write(medium, "Font 7", 65, 1, 7);
    write(small, "ABCDabcd", 60, 4, 6);
    big("01234", 55, 5);
    return screen;
  }
  big("145.500", 32, 1);
  write(small, "25", 114, 2, 6);
  write(small, "Wide SQL1", 1, 3, 6);
  write(bold, "Boxer 1", 70, 3, 6);
  write(medium, "Tower Ky 9", 0, 4, 7);
  big("236.789", 32, 6);
  write(small, "00", 114, 7, 6);
  return screen;
}
