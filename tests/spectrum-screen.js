// Draws a spectrum graph with known values the way the firmware does (App/app/spectrum.c),
// to check that findSpectrum() gets them back. Rows are screen rows, 16 to 48.
"use strict";
// A null in tops is a column the radio hasn't measured yet. sparse: squelch dots keep a column clear
// of the trace and the held peaks, as in the radio's own spectrum app (App/apps/spectrum/leaf0.c).
function spectrumScreen({ tops, holds, squelch, marker, centre = false, sparse = false }) {
  const screen = new Uint8Array(SCREEN_BYTES);
  const set = (x, y) => { if (x >= 0 && x < WIDTH) screen[y * 16 + (x >> 3)] |= 1 << (x & 7); };
  const lit = (x, y) => pixelOn(screen, x, y);
  const scale = Array.from({ length: WIDTH }, (_, x) => 1 | (x % 8 === 0) << 1 | (x % 40 === 0) << 2 | (x % 80 === 0 ? 0x18 : 0));
  if (centre) { scale.fill(0x80, 62, 67); scale[64] = 0xFF; }
  else { scale.fill(0x80, 1, 4); scale.fill(0x80, 124, 127); scale[0] = scale[127] = 0xFF; }
  for (let i = -2; i <= 2; i++) if (marker + i >= 0 && marker + i < WIDTH) scale[marker + i] |= 0x78 << Math.abs(i) & 0x78;
  scale.forEach((bits, x) => { for (let r = 0; r < 8; r++) if (bits >> r & 1) set(x, 48 + r); });
  const crest = (rows, x) => {
    if (rows[x] == null) return [1, 0];
    const mids = [rows[x - 1], rows[x + 1]].filter(n => n != null).map(n => rows[x] + n + 1 >> 1);
    return [Math.min(rows[x], ...mids), Math.max(rows[x], ...mids)];
  };
  const crests = tops.map((_, x) => crest(tops, x));
  crests.forEach(([top, bottom], x) => {
    if (tops[x] === null) return;
    for (let y = top; y <= bottom; y++) set(x, y);
    for (let y = bottom + 1; y <= 48; y++) if ((x + y) % 2 === 0) set(x, y);
    const [first, last] = crest(holds, x);
    for (let y = first; y <= last; y++) if ((x + y) % 2 === 0) set(x, y);
  });
  if (squelch) for (let x = 0; x < WIDTH; x += 2) {
    const blocked = sparse && [x - 1, x, x + 1].some(n => tops[n] != null && Math.min(tops[n], holds[n] ?? 99) <= squelch + 1);
    if (!blocked && (tops[x] === null || crests[x][0] > squelch) && !lit(x, squelch)) set(x, squelch);
  }
  // The small battery, full.
  for (let x = 117; x < WIDTH; x++) for (let y = 1; y < 6; y++) set(x, y);
  for (let y = 2; y < 5; y++) set(116, y);
  return { screen, crests: crests.map(c => c[0]) };
}
const hump = (x, at, height, width) => height * Math.exp(-(((x - at) / width) ** 2));
const SPECTRUM_CASES = [27, 30, null].map((squelch, i) => {
  const tops = Array.from({ length: 128 }, (_, x) => Math.round(42 - hump(x, 30, 22, 3) - hump(x, 80, 12, 6) - hump(x, 110, 5, 1) + (x * 7 % 3 - 1)));
  const holds = tops.map((y, x) => Math.max(16, y - (x > 50 && x < 100 ? 8 : 0)));
  return { tops, holds, squelch, marker: [30, 1, 126][i], centre: i === 1 };
});

// Noise with the squelch line down in it, and the right-hand end only partly measured.
const NOISY_CASE = (() => {
  const noise = Array.from({ length: 128 }, (_, x) => Math.round(45 + 1.5 * Math.sin(x / 3) + Math.sin(x * 1.7) - hump(x, 30, 20, 3)));
  const holds = noise.map((y, x) => y - (x % 23 < 7 ? 5 : 0));
  const tops = noise.map((y, x) => x > 95 && x < 124 && x % 4 > 1 ? null : y);
  return { tops, holds, squelch: 41, marker: 30, sparse: true };
})();

// Sweeps of noise with some signals coming and going, and the held peaks the radio (App/app/spectrum.c) would have
// after them. smooth: as in automatic. Gives one screen for each sweep.
function spectrumSweeps({ seed, squelch, noise = 3, floor = 45, smooth = false, sweeps = 40 }) {
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const signals = Array.from({ length: 4 }, () => ({ at: Math.floor(random() * 128), height: 6 + random() * 24 }));
  const holds = Array(WIDTH).fill(null), ages = Array(64).fill(0);
  return Array.from({ length: sweeps }, () => {
    const on = signals.filter(() => random() < 0.4);
    const raw = holds.map((_, x) => Math.max(16, Math.min(48, Math.round(floor + (random() + random() - 1) * noise
      - on.reduce((sum, s) => sum + hump(x, s.at, s.height, 1), 0)))));
    const tops = smooth ? raw.map((y, x) => x && x < 127 ? Math.floor((raw[x - 1] + y + raw[x + 1] + 1) / 3) : y) : raw;
    tops.forEach((y, x) => {
      if (holds[x] === null || y <= holds[x]) { holds[x] = y; ages[x >> 1] = 0; }
      else if (ages[x >> 1] < 15) ages[x >> 1] += x & 1 ? 0 : 1;
      else holds[x] = holds[x] + 2 <= 48 ? holds[x] + 2 : null;
    });
    const wanted = { tops, holds: [...holds], marker: 64, sparse: true };
    const { screen } = spectrumScreen({ ...wanted, squelch }), without = spectrumScreen({ ...wanted, squelch: null }).screen;
    let dots = 0;
    for (let x = 0; x < WIDTH; x++) if (pixelOn(screen, x, squelch) && !pixelOn(without, x, squelch)) dots++;
    return { screen, without, dots };
  });
}

// The close-up of a single frequency (RenderStill in the firmware), second setting selected.
function closeUpScreen({ value, squelch, strength, dbm }) {
  const { screen } = spectrumScreen({ ...SPECTRUM_CASES[0], tops: Array(WIDTH).fill(48), holds: Array(WIDTH).fill(48), squelch: null });
  screen.fill(0, 7 * 16);
  const set = (x, y, on) => { const at = y * 16 + (x >> 3); screen[at] = screen[at] & ~(1 << (x & 7)) | on << (x & 7); };
  const write = (text, x, y, on = 1) => [...text].forEach((c, k) => (TINY[c] ?? "000000").match(/../g).forEach((hex, i) => {
    for (let r = 0; r < 6; r++) if (parseInt(hex, 16) >> r & 1) set(x + k * 4 + i, y + r, on);
  }));
  for (let i = 0; i < 121; i++) {
    let bits = i % 10 === 0 ? 0x70 : i % 5 === 0 ? 0x30 : 0x10;
    if (i < value && i % 5) bits |= 7;
    if (i === squelch) bits = 0xFF;
    for (let r = 0; r < 8; r++) set(3 + i, 24 + r, bits >> r & 1);
  }
  write(`S: ${strength}`, 4, 33);
  write(`${dbm} dBm`, 28, 33);
  [["LNAs", "0dB"], ["LNA", "-4dB"], ["PGA", "-6dB"]].forEach(([name, gain], i) => {
    const x = 4 + i * 30, selected = i === 1;
    if (selected) for (let y = 40; y < 56; y++) for (let k = 0; k < 30; k++) set(x + k, y, 1);
    write(name, x + 2, 42, selected ? 0 : 1);
    write(gain, x + 2, 49, selected ? 0 : 1);
  });
  return screen;
}
