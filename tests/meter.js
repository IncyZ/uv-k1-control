// The real "normal" screen with the firmware's signal meter drawn on it, made here
// from the firmware's drawing code (DisplayRSSIBar), not captured from the radio.
"use strict";
function meterScreen(classic) {
  const screen = Uint8Array.from(atob(SCREENS.normal), c => c.charCodeAt(0));
  const set = (x, y, on) => { const i = y * WIDTH + x; screen[i >> 3] = screen[i >> 3] & ~(1 << (i & 7)) | on << (i & 7); };
  const put = (x, y, rows, bytes) => bytes.forEach((b, i) => { for (let r = 0; r < rows; r++) set(x + i, y + r, b >> r & 1); });
  const bytes = hex => hex.match(/../g).map(h => parseInt(h, 16));
  put(0, 32, 8, Array(WIDTH).fill(0));
  [..." -80 dBm"].forEach((c, i) => { if (c !== " ") put(2 + i * 4, 33, 6, bytes(TINY[c])); });
  [..."+13"].forEach((c, i) => put(38 + i * 7, 32, 8, bytes(SMALL[c])));
  for (let i = 0; i < 10; i++) {
    const bar = i >= 9 ? (classic ? [0x7F, 0x41, 0x41, 0x7F] : [0x3E, 0x22, 0x22, 0x3E])
      : Array(4).fill(classic ? ~(0x7F >> (i + 1)) & 0x7F : 0x3E);
    put(62 + i * 5, 32, 7, bar);
  }
  // Padlocks beside both frequencies, and ">>" beside the top one.
  for (const y of [8, 40]) put(24, y, 8, [0x3C, 0x26, 0x25, 0x25, 0x25, 0x26, 0x3C]);
  for (const x of [8, 12]) put(x, 9, 6, bytes(TINY[">"]));
  return screen;
}
