// The F4HWN "K5Viewer" serial protocol. Pure logic, no I/O. See AI-NOTES.md.
"use strict";

const WIDTH = 128, HEIGHT = 64, SCREEN_BYTES = WIDTH * HEIGHT / 8;
const KEEPALIVE = new Uint8Array([0x55, 0xAA, 0x00, 0x00]);
// Makes the radio send an update at once, including the next of its 128 screen chunks in turn.
const NUDGE = new Uint8Array([0x55, 0xAA, 0x05, 0x81]);
const FLAG = { SLEEP: 1, RED: 2, GREEN: 4, FLASHLIGHT: 8 };

// PTT (0x10) is left out on purpose: the firmware refuses it over serial.
const KEY = {
  N0: 0, N1: 1, N2: 2, N3: 3, N4: 4, N5: 5, N6: 6, N7: 7, N8: 8, N9: 9,
  MENU: 0x0A, UP: 0x0B, DOWN: 0x0C, EXIT: 0x0D, STAR: 0x0E, F: 0x0F,
  SIDE2: 0x11, SIDE1: 0x12,
};

function keyPacket(key, long = false) {
  return new Uint8Array([0xAA, 0x55, long ? 0x04 : 0x03, key]);
}

// Turns raw serial bytes into complete screens.
class FrameDecoder {
  constructor() {
    this.buffer = new Uint8Array(0);
    this.screen = new Uint8Array(SCREEN_BYTES);
    this.missing = new Set(Array(128).keys());  // chunks not received yet
  }

  // Returns a list of { screen, flags }.
  feed(data) {
    const buf = new Uint8Array(this.buffer.length + data.length);
    buf.set(this.buffer);
    buf.set(data, this.buffer.length);
    const frames = [];
    let pos = 0;
    for (;;) {
      let start = pos;
      while (start + 1 < buf.length && !(buf[start] === 0xAA && buf[start + 1] === 0x55)) start++;
      if (start + 1 >= buf.length) {
        // Keep a possible marker + first header byte for the next read.
        pos = Math.max(pos, buf.length - 2);
        break;
      }
      if (buf.length < start + 5) { pos = Math.max(pos, start - 1); break; }
      const type = buf[start + 2];
      const size = buf[start + 3] << 8 | buf[start + 4];
      if (size > 128 * 9) { pos = start + 1; continue; }
      const end = start + 5 + size;
      if (buf.length <= end) { pos = Math.max(pos, start - 1); break; }
      if (buf[end] !== 0x0A) { pos = start + 1; continue; }
      const marker = start > pos ? buf[start - 1] : 0;
      if (this.apply(type, buf.subarray(start + 5, end))) {
        frames.push({ screen: this.screen.slice(), flags: (marker & 0xF0) === 0xF0 ? marker & 0x0F : 0 });
      }
      pos = end + 1;
    }
    this.buffer = buf.slice(pos);
    return frames;
  }

  apply(type, payload) {
    if (type === 0x01 && payload.length === SCREEN_BYTES) {
      this.screen.set(payload);
      this.missing.clear();
      return true;
    }
    if (type === 0x02 && payload.length % 9 === 0) {
      for (let i = 0; i < payload.length; i += 9) {
        if (payload[i] >= 128) continue;
        this.screen.set(payload.subarray(i + 1, i + 9), payload[i] * 8);
        this.missing.delete(payload[i]);
      }
      return true;
    }
    return false;
  }
}

// Three questions of the radio's other protocol, which change nothing in the radio: which firmware it has (0x0514, ready packed),
// which app is in one of its places for apps (0x0730), and what is in a part of its memory (0x051B, only answered after a 0x0514 with the
// same four bytes at its end). And two commands, for Load channels only: write in the memory (0x051D), nowhere but in the stored
// channels, and start the radio again (0x05DD), so that it reads them. Nothing else from that protocol belongs here: it can also erase the radio.
const ASK_VERSION = new Uint8Array([0xAB, 0xCD, 0x08, 0x00, 0x02, 0x69, 0x10, 0xE6, 0x44, 0xA8, 0x5A, 0x24, 0xB9, 0xA9, 0xDC, 0xBA]);
const REPLY_MASK = [22, 108, 20, 230, 46, 145, 13, 64, 33, 53, 213, 64, 19, 3, 233, 128];

const askAppPacket = place => packQuestion([0x30, 0x07, 2, 0, place, 0]);
const askMemoryPacket = (address, size) => packQuestion([0x1B, 0x05, 8, 0, address & 255, address >> 8, size, 0, 0x6A, 0x39, 0x57, 0x64]);

// Where the stored channels are: the channels and their names, their marks without those of the radio's own dials, and the names of the scan lists.
const CHANNEL_MEMORY = [[0, 0x8800], [0x880E, 0x886E]];
const RESTART = packQuestion([0xDD, 0x05, 0, 0]);

// Anywhere else are settings, the password and the calibration, so there it refuses. The radio writes 8 bytes at a time.
function writeChannelsPacket(address, bytes) {
  if (!Number.isInteger(address) || !bytes.length || bytes.length % 8 || bytes.length > 64 || !CHANNEL_MEMORY.some(([from, to]) => address >= from && address + bytes.length <= to)) {
    throw new Error("That isn't where the channels are, so nothing was written");
  }
  return packQuestion([0x1D, 0x05, bytes.length + 8, 0, address & 255, address >> 8, bytes.length, 1, 0x6A, 0x39, 0x57, 0x64, ...bytes]);
}

function packQuestion(message) {
  let crc = 0;
  for (const byte of message) {
    crc ^= byte << 8;
    for (let i = 0; i < 8; i++) crc = (crc & 0x8000 ? crc << 1 ^ 0x1021 : crc << 1) & 0xFFFF;
  }
  return new Uint8Array([0xAB, 0xCD, message.length, 0, ...[...message, crc & 255, crc >> 8].map((b, i) => b ^ REPLY_MASK[i % 16]), 0xDC, 0xBA]);
}

// Finds an answer among the screens: AB CD, size (2 bytes), masked message, CRC (2 bytes, not used by the radio), DC BA.
class ReplyReader {
  constructor() {
    this.buffer = [];
    this.least = 16;  // bytes in an answer
  }

  // Returns what read() makes of the first answer it takes, or null.
  feed(data) {
    const buf = this.buffer.concat(...data);
    let start = 0;
    for (; start < buf.length; start++) {
      if (buf[start] !== 0xAB || (start + 1 < buf.length && buf[start + 1] !== 0xCD)) continue;
      if (buf.length < start + 4) break;
      const size = buf[start + 2] | buf[start + 3] << 8, end = start + size + 8;
      if (size < this.least || size > 80) continue;
      if (buf.length < end) break;
      if (buf[end - 2] !== 0xDC || buf[end - 1] !== 0xBA) continue;
      const message = buf.slice(start + 4, start + 4 + size).map((b, i) => b ^ REPLY_MASK[i % 16]);
      const answer = this.read(message);
      if (answer) return answer;
    }
    this.buffer = buf.slice(start);
    return null;
  }

  text(message, from, length = 16) {
    return String.fromCharCode(...message.slice(from, from + length)).split("\0")[0].trim();
  }
}

class VersionReader extends ReplyReader {
  // The version, such as "F4HWN v7.0.0".
  read(message) {
    const text = message[0] === 0x15 && message[1] === 0x05 ? this.text(message, 4) : "";
    return /^[ -~]+$/.test(text) ? text : null;
  }
}

class AppReader extends ReplyReader {
  // { place, name, version }, with an empty name if no app is there. v8 adds the app's position in its list at the end.
  read(message) {
    if (message[0] !== 0x31 || message[1] !== 0x07 || message.length < 70) return null;
    const there = message[5] === 0 && message[24] & 1;  // a whole app
    return { place: message[4], name: there ? this.text(message, 26) : "", version: there ? this.text(message, 42, 12) : "" };
  }
}

class MemoryReader extends ReplyReader {
  // { address, bytes }
  read(message) {
    if (message[0] !== 0x1C || message[1] !== 0x05 || message.length !== message[6] + 8) return null;
    return { address: message[4] | message[5] << 8, bytes: message.slice(8) };
  }
}

class WrittenReader extends ReplyReader {
  constructor() {
    super();
    this.least = 6;
  }

  // Where it has written.
  read(message) {
    return message[0] === 0x1E && message[1] === 0x05 ? { address: message[4] | message[5] << 8 } : null;
  }
}

function pixelOn(screen, x, y) {
  return (screen[y * 16 + (x >> 3)] >> (x & 7)) & 1;
}
