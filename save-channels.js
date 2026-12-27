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
function chirpLine(number, record, nameBytes, marks, listName = "") {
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
    list >= 1 && list <= 24 ? `Scan list ${list}${listName ? ` (${listName})` : ""}` : list === ALL_LISTS ? "All scan lists" : ""];
  return fields.map(field => /[",]/.test(field) ? `"${String(field).replaceAll('"', '""')}"` : field).join();
}

const ALL_LISTS = 25;  // a channel that is in all of them
const LIST_TITLES_STORE = "uvk1-list-titles";  // what the scan lists' three letters stand for, by the last file that said so
const LIST_NAMES_AT = 0x880E, LIST_NAMES = 24, MEMORY_END = LIST_NAMES_AT + LIST_NAMES * 4;  // 4 bytes each, 3 letters

// { list name: what it is }
function listTitles() {
  try { return JSON.parse(localStorage.getItem(LIST_TITLES_STORE)) ?? {}; } catch { return {}; }
}

const listNameOf = (memory, n) => { const at = LIST_NAMES_AT + (n - 1) * 4; return String.fromCharCode(...memory.slice(at, at + 3).filter(b => b > 32 && b < 127)); };

// { firmware, memory }, with the part of the radio's memory that holds the channels, or memory null if it can't be read. Null if the radio
// doesn't answer. Places that are marked as empty aren't read, and stay 255, unless all is true.
async function readChannelMemory(link, onPart = () => {}, all = false) {
  const firmware = await link.askVersion();
  if (!firmware) return null;
  if (!(Number(firmware.match(/^F4HWN v(\d+)/)?.[1]) >= 7)) return { firmware, memory: null };
  const memory = new Uint8Array(MEMORY_END).fill(255), read = async (from, size) => {
    const data = await link.readMemory(from, size);
    if (data) memory.set(data, from);
    return !!data;
  };
  for (let at = 0; at < STORED_CHANNELS * 2; at += CHANNEL_READ) if (!await read(CHANNEL_MARKS_AT + at, CHANNEL_READ)) return { firmware, memory: null };
  if (!await read(LIST_NAMES_AT, 64) || !await read(LIST_NAMES_AT + 64, 32)) return { firmware, memory: null };
  const used = Array.from({ length: STORED_CHANNELS }, (_, k) => k).filter(k => all || !noChannel(memory[CHANNEL_MARKS_AT + k * 2]));
  const parts = [...new Set(used.map(k => k * 16 - k * 16 % CHANNEL_READ))];
  for (const [i, at] of parts.entries()) {
    onPart(i / parts.length);
    if (!await read(at, CHANNEL_READ) || !await read(CHANNEL_NAMES_AT + at, CHANNEL_READ)) return { firmware, memory: null };
  }
  return { firmware, memory };
}

// The lines of the file for all channels in that memory.
function chirpLines(memory) {
  const part = (from, size) => Array.from(memory.slice(from, from + size));
  return Array.from({ length: STORED_CHANNELS }, (_, k) => {
    const marks = part(CHANNEL_MARKS_AT + k * 2, 2), name = marks[1] >= 1 && marks[1] <= LIST_NAMES ? listNameOf(memory, marks[1]) : "";
    return chirpLine(k + 1, part(k * 16, 16), part(CHANNEL_NAMES_AT + k * 16, 16), marks, name);
  }).filter(Boolean);
}

// Saves them, and gives the file's name.
function downloadChannels(lines, what = "channels") {
  const now = new Date(), two = n => String(n).padStart(2, "0");
  const name = `uvk1-${what}-${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}-${two(now.getHours())}${two(now.getMinutes())}.csv`;
  // Lines that start with # are remarks, also for CHIRP.
  const titles = listTitles(), remarks = Object.keys(titles).map(t => [t, lines.map(l => l.match(/\bScan list (\d+) \((.{1,3})\)/)).find(m => m?.[2] === t)?.[1]]).filter(([, n]) => n).map(([t, n]) => `# Scan list ${n} (${t}): ${titles[t]}`);
  download(new Blob([[...remarks, CHIRP_HEAD, ...lines].join("\r\n"), "\r\n"], { type: "text/csv" }), name);
  return name;
}

const channelCount = n => `${n} channel${n === 1 ? "" : "s"}`;

// Asks for the memory from the main screen, and explains if that fails.
async function askChannelMemory(keys, all) {
  const { tuner } = keys, { link } = tuner;
  const read = await askOnMain(keys, "reading the channels", () => readChannelMemory(link, part => tuner.onStep(`reading the channels, ${Math.round(part * 100)}%`), all));
  if (read && !read.memory && !/^F4HWN v([7-9]|\d\d)/.test(read.firmware)) throw new Error(`This radio has ${read.firmware}. The channels can only be read from F4HWN v7 or newer`);
  return read;
}

// For the quick button.
async function saveChannels(keys) {
  const read = await askChannelMemory(keys, false);
  if (!read?.memory) throw new Error("The radio didn't send all its channels. Nothing was saved. Try again");
  const lines = chirpLines(read.memory);
  if (!lines.length) return "There are no channels saved in this radio, so there is nothing to save";
  return `Saved ${channelCount(lines.length)} to ${downloadChannels(lines)}, in your Downloads folder. Open it with a spreadsheet such as Excel, or with CHIRP`;
}
