// The Save channels button: the channels stored in the radio, as a CSV file that the program CHIRP opens. It only reads the radio.
// The layout is that of the F4HWN driver for CHIRP, v8.0.0 (v7 has the same), and so are the names of the modes.
"use strict";

const CHANNEL_READ = 64;            // bytes at once, the most the radio gives
const CHANNEL_NAMES_AT = 0x4000, CHANNEL_MARKS_AT = 0x8000;  // the channels themselves are at 0, 16 bytes each, and so are the names; the marks have 2
const CHIRP_HEAD = "Location,Name,Frequency,Duplex,Offset,Tone,rToneFreq,cToneFreq,DtcsCode,DtcsPolarity,RxDtcsCode,CrossMode,Mode,TStep,Skip,Power,Comment";
const CHIRP_MODES = ["FM", "NFM", "AM", "NAM", "USB", "USB"];
const CHIRP_POWERS = ["0.02W", "0.02W", "0.125W", "0.25W", "0.5W", "1.0W", "2.0W", "5.0W"];  // the first is SetPwr, which CHIRP's files don't have: the least instead

const noChannel = mark => (mark & 7) === 7;  // the radio's bands are 0 to 6, and 7 means that nothing is stored there

// One line of the file, or null if nothing is stored there. number counts from 1.
function chirpLine(number, record, nameBytes, marks) {
  const long = at => (record[at] | record[at + 1] << 8 | record[at + 2] << 16 | record[at + 3] << 24) >>> 0;
  const units = long(0), shift = long(4), [receive, send, kinds, way, bits, , step] = record.slice(8);
  if (!units || units === 0xFFFFFFFF || noChannel(marks[0])) return null;
  const mhz = n => `${Math.floor(n / 1e5)}.${String(n % 1e5).padStart(5, "0")}0`;
  const tone = (kind, n) => kind === 1 && n < TONE_HERTZ.length ? { kind: "Tone", value: (TONE_HERTZ[n] / 10).toFixed(1) }
    : (kind === 2 || kind === 3) && n < TONE_CODES.length ? { kind: "DTCS", value: String(TONE_CODES[n]).padStart(3, "0"), way: kind === 3 ? "R" : "N" } : { kind: "" };
  const tx = tone(kinds >> 4, send), rx = tone(kinds & 15, receive), same = tx.value === rx.value && tx.kind === rx.kind;
  const name = String.fromCharCode(...nameBytes.slice(0, nameBytes.findIndex(b => b === 0 || b === 255) >>> 0)).replace(/[^ -~]/g, "").trim();
  const list = marks[1], plain = shift >= 1e8;  // never set
  const fields = [number, name, mhz(units), plain ? "" : ["", "+", "-"][way & 15] ?? "", plain ? "0.000000" : mhz(shift),
    !tx.kind && !rx.kind ? "" : same ? (tx.kind === "Tone" ? "TSQL" : "DTCS") : tx.kind === "Tone" && !rx.kind ? "Tone" : "Cross",
    tx.kind === "Tone" ? tx.value : "88.5", rx.kind === "Tone" ? rx.value : "88.5", tx.kind === "DTCS" ? tx.value : "023", `${tx.way ?? "N"}${rx.way ?? "N"}`,
    rx.kind === "DTCS" ? rx.value : "023", tx.kind || rx.kind ? `${tx.kind}->${rx.kind}` : "Tone->Tone",
    CHIRP_MODES[(way >> 4) * 2 + (bits & 2 ? 1 : 0)] ?? "FM", (DIAL_STEPS[step] ?? 2.5).toFixed(2), "", CHIRP_POWERS[bits >> 2 & 7],
    list >= 1 && list <= 24 ? `Scan list ${list}` : list === 25 ? "All scan lists" : ""];
  return fields.map(field => /[",]/.test(field) ? `"${String(field).replaceAll('"', '""')}"` : field).join();
}

// { firmware, lines }, lines being null if they can't be read, or null if the radio doesn't answer. Places that were marked as empty aren't read.
async function readStoredChannels(link, onPart = () => {}) {
  const firmware = await link.askVersion();
  if (!firmware) return null;
  if (!(Number(firmware.match(/^F4HWN v(\d+)/)?.[1]) >= 7)) return { firmware, lines: null };
  const bytes = new Map(), read = async (from, size) => {
    const data = await link.readMemory(from, size);
    data?.forEach((byte, i) => bytes.set(from + i, byte));
    return !!data;
  };
  const slice = (from, size) => Array.from({ length: size }, (_, i) => bytes.get(from + i));
  for (let at = 0; at < STORED_CHANNELS * 2; at += CHANNEL_READ) if (!await read(CHANNEL_MARKS_AT + at, CHANNEL_READ)) return { firmware, lines: null };
  const used = Array.from({ length: STORED_CHANNELS }, (_, k) => k).filter(k => !noChannel(bytes.get(CHANNEL_MARKS_AT + k * 2)));
  const parts = [...new Set(used.map(k => k * 16 - k * 16 % CHANNEL_READ))];
  for (const [i, at] of parts.entries()) {
    onPart(i / parts.length);
    if (!await read(at, CHANNEL_READ) || !await read(CHANNEL_NAMES_AT + at, CHANNEL_READ)) return { firmware, lines: null };
  }
  return { firmware, lines: used.map(k => chirpLine(k + 1, slice(k * 16, 16), slice(CHANNEL_NAMES_AT + k * 16, 16), slice(CHANNEL_MARKS_AT + k * 2, 2))).filter(Boolean) };
}

// For the quick button.
async function saveChannels(keys) {
  const { tuner } = keys, { link } = tuner;
  const read = await askOnMain(keys, "reading the channels", () => readStoredChannels(link, part => tuner.onStep(`reading the channels, ${Math.round(part * 100)}%`)));
  if (read && !read.lines && link.connected && !/^F4HWN v([7-9]|\d\d)/.test(read.firmware)) throw new Error(`This radio has ${read.firmware}. The channels can only be read from F4HWN v7 or newer`);
  if (!read?.lines) throw new Error("The radio didn't send all its channels. Nothing was saved. Try again");
  const { lines } = read;
  if (!lines.length) return "There are no channels saved in this radio, so there is nothing to save";
  const now = new Date(), two = n => String(n).padStart(2, "0");
  const name = `uvk1-channels-${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}-${two(now.getHours())}${two(now.getMinutes())}.csv`;
  download(new Blob([[CHIRP_HEAD, ...lines].join("\r\n"), "\r\n"], { type: "text/csv" }), name);
  return `Saved ${lines.length} channel${lines.length === 1 ? "" : "s"} to ${name}, in your downloads. Open it with CHIRP`;
}
