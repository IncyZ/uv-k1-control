// A radio's memory for testing the key map, as the firmware stores it. Made up, not read from a radio. Everything else is 0xFF: never set.
"use strict";

function fakeMemory(changes = {}) {
  const memory = new Uint8Array(0xC000).fill(0xFF);
  const put = (address, ...bytes) => memory.set(bytes, address);
  const word = n => [n & 255, n >> 8], long = n => [...word(n & 0xFFFF), ...word(n >>> 16)];
  put(0xA000, 0x23, 4, 11, 0, 0, 0, 0, 1, 0x1A, 3, 0, 4, 1, 61, 1, 0);  // AM OPEN, FM BOOST, squelch 4
  put(0xA010, ...word(1026), ...word(0), ...word(1026), ...word(11), ...word(11), ...word(1026));  // A: band 3, B: channel 12
  put(0xA0A8, 8 << 1 | 1, 3, 6, 4, 1, 14, 2, 3);
  put(0xA0B0, 1, 2, 3, 4);  // a password, which is never asked for
  put(0xA0C0, 1, 0, 0, 0, 3);
  put(0xA0E8, 0);
  put(0xA130, 0x80 | 25, ...word(11), ...word(1024), ...word(11));
  put(0xA150, 9, 0, 0, 0, 0, 0, 0, 0x88);
  put(0xA158, 0, 0, 0, 2, 30 << 1 | 1, 0x4B, 0x10, 0x20);
  put(0xA18E, 1, 0xA8, ...[..."M0ABC"].map(c => c.charCodeAt(0)), 0, 0, 0, 0, 0, 1, 0xC1);
  put(0xB18E, 50);
  put(0x9000 + 2 * 32, ...long(14550000), ...long(60000), 0, 12, 0x10, 2, 0x02 | 7 << 2, 0, 4, 0);  // 145.500, narrow, 12.5k
  put(11 * 16, ...long(11800833), ...long(0), 4, 0, 2, 0x10, 0x40, 0, 6, 0);                          // 118.00833, AM
  put(0x8000 + 11 * 2, 0x11, 5);
  for (const [address, byte] of Object.entries(changes)) memory[address] = byte;
  return memory;
}
