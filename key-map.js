// The Key map button: what every key and menu number of the radio does, with how this radio is set now. It reads the settings and never
// writes any. The addresses follow the firmware's settings.c (v8.0.0, and v7 has the same ones), and so do the values used for what was never set.
"use strict";

// What to read: [address, size]. Left out on purpose: the power-on password, at 0xA0B0.
const SETTING_BLOCKS = [[0xA000, 0x20], [0xA0A8, 8], [0xA0B8, 16], [0xA0E8, 16], [0xA110, 0x20], [0xA130, 8], [0xA150, 16], [0xA18E, 14], [0xB188, 8]];
const STORED_CHANNELS = 1024;
const APRS_MARK = 0xA8, APRS_OLD_MARK = 0xA7, LOG_MARK = 0xC1;  // behind these settings only if they were ever saved
const DIALS = 7;  // bands, each with a frequency for A and for B

// What a side key can be set to, in the radio's order: [name, what it does]. In front: "!" only matters for transmitting, "?" can transmit.
const KEY_JOBS = [
  ["Nothing", "Nothing set"], ["Torch", "Torch"], ["Power", "!Changes the transmit power"], ["Monitor", "Monitor: opens the squelch so you hear everything"],
  ["Scan", "Scan on or off"], ["VOX", "?VOX: a sound can make it transmit"], ["FM radio", "FM radio"], ["1750 Hz", "?Transmits a 1750 Hz tone"],
  ["Lock keys", "Locks or unlocks the keys"], ["A / B", "Swaps A and B"], ["Freq / Channel", "Frequency or stored channel"], ["Mode", "FM, AM or USB"],
  ["RxMode", "The next RxMode: one frequency, or two in turn"], ["Main only", "One frequency only, or back"], ["PTT mode", "!Changes how PTT works"], ["Wide / narrow", "Wide or narrow bandwidth"],
  ["Mute", "Sound off or on"], ["RxA", "The next tone of the sound (SetRxA)"], ["RF log", "Opens the list of what it heard"], ["Beam", "?Sends a channel to another radio"],
  ["Power high", "!Full transmit power on or off"], ["Remove offset", "!Transmits without the repeater shift"], ["Fox hunt", "Opens the fox hunt app"], ["Beacon", "?Opens the beacon, which transmits"],
  ["Tone call", "?Opens the tone call app, which transmits"], ["APRS", "Opens the APRS app"],
];

// The keys. p: press, h: hold, f: F and then the key. In front as above. "@27": what menu 27 is set to.
const KEY_PADS = {
  main: [
    ["MENU", { p: "Opens the menu", h: "@27" }],
    ["▲", { p: "Up one step, or the next channel", h: "Keeps going up", f: "Squelch up: blocks more noise" }],
    ["▼", { p: "Down one step, or the channel before", h: "Keeps going down", f: "Squelch down: lets weaker signals in" }],
    ["EXIT", { p: "Deletes a digit, or stops a scan", h: "Undoes a frequency you were typing" }],
    ["1", { p: "Digit 1", h: "Next band", f: "Next band" }], ["2", { p: "Digit 2", h: "Swaps A and B", f: "Swaps A and B" }],
    ["3", { p: "Digit 3", h: "Frequency or stored channel", f: "The same" }],
    ["*", { p: "Tone code entry. EXIT leaves it", h: "Scan on or off", f: "Finds a signal's hidden tone (CTCSS or DCS)" }],
    ["4", { p: "Digit 4", h: "Finds a strong signal close by", f: "The same" }],
    ["5", { p: "Digit 5", h: "Sets a scan from A to B; then hold *. On a channel: changes its scan list", f: "Spectrum" }],
    ["6", { p: "Digit 6", h: "!Transmit power", f: "!Transmit power" }], ["0", { p: "Digit 0", h: "FM radio", f: "FM radio" }],
    ["7", { p: "Digit 7", h: "?VOX: a sound can make it transmit", f: "List of apps" }],
    ["8", { p: "Digit 8", h: "Listens on the repeater's other frequency", f: "Screen light: brightest or dimmest" }],
    ["9", { p: "Digit 9", h: "@44", f: "Screen light back to normal" }],
    ["# / F", { p: "F: gets the next key ready", h: "Locks or unlocks the keys" }],
    ["SIDE 1 (F1)", { p: "@23", h: "@24", f: "Larger step. Held: pick any job from a list and run it once" }, 1],
    ["SIDE 2 (F2)", { p: "@25", h: "@26", f: "Smaller step. Held: the same list as F1" }, 1],
  ],
  spectrum: [
    ["MENU", { p: "Squelch line automatic (A) or manual (M)" }], ["▲", { p: "Moves the view up" }], ["▼", { p: "Moves the view down" }], ["EXIT", { p: "Back to the main screen" }],
    ["1", { p: "Larger step" }], ["2", { p: "▲ ▼ move further" }], ["3", { p: "Automatic: closer to the noise (towards STRG). Manual: graph less tall" }], ["*", { p: "Yellow line up" }],
    ["4", { p: "How many steps: 128, 64, 32 or 16" }], ["5", { p: "Type a frequency. * is the point, MENU accepts" }], ["6", { p: "Bandwidth: 25k, 12.5k or 6.25k" }], ["0", { p: "FM, AM or USB" }],
    ["7", { p: "Smaller step" }], ["8", { p: "▲ ▼ move less" }], ["9", { p: "Automatic: further from the noise (towards WEAK). Manual: graph taller" }], ["# / F", { p: "Yellow line down" }],
    ["SIDE 1 (F1)", { p: "Skips the frequency it is on" }, 1], ["SIDE 2 (F2)", { p: "Screen light" }, 1],
  ],
  fm: [
    ["MENU", { p: "Stores the station, or removes a stored one" }], ["▲", { p: "Up 0.1 MHz, or the next station" }], ["▼", { p: "Down 0.1 MHz, or the station before" }], ["EXIT", { p: "Turns the FM radio off" }],
    ["1", { p: "Digit 1", h: "Changes the band", f: "Changes the band" }], ["3", { p: "Digit 3", h: "Frequency or stored stations", f: "The same" }],
    ["*", { p: "Looks for the next station", h: "Stores every station. Replaces the old ones", f: "The same" }], ["0", { p: "Digit 0", h: "Turns the FM radio off", f: "The same" }],
  ],
};

// [number, name, what it does]. "!" in front: only for transmitting.
const KEY_MENU = {
  "This frequency": [[1, "Step", "How far ▲ ▼ go"], [2, "!Power", "Transmit power"], [55, "!SetPwr", "Your own transmit power"], [3, "RxDCS", "Only open for this digital tone"], [4, "RxCTCS", "Only open for this tone"], [5, "!TxDCS", "Digital tone to send"], [6, "!TxCTCS", "Tone to send"], [7, "!TxODir", "Repeater: transmit above or below"], [8, "!TxOffs", "Repeater: how far"], [9, "W/N", "Wide or narrow bandwidth"], [68, "SetNFM", "How narrow \"narrow\" is"], [10, "!BusyCL", "No transmitting while busy"], [11, "Compnd", "Compander: less hiss, if the sender uses it"], [12, "Mode", "FM, AM or USB"], [13, "!TXLock", "Blocks transmitting on this channel"], [47, "!PTT ID", "Sends a code with each transmission"], [14, "ChList", "The channel's scan list"], [15, "ChSave", "Stores the frequency as a channel"], [16, "ChDele", "Deletes a channel"], [17, "ChName", "Names a channel"], [73, "SetCfg", "Loads another set of settings"]],
  "Scan": [[18, "ScList", "Which scan list to scan"], [19, "ScPri", "Checks two channels more often"], [20, "PriCh1", "The first of them"], [21, "PriCh2", "The second"], [22, "ScnRev", "How long it stays on a signal"], [71, "SetScn", "Normal or fast scan"]],
  "Keys": [[23, "F1Shrt", "Side 1, press"], [24, "F1Long", "Side 1, hold"], [25, "F2Shrt", "Side 2, press"], [26, "F2Long", "Side 2, hold"], [27, "M Long", "MENU, hold"], [28, "KeyLck", "Locks the keys by itself"], [61, "SetLck", "What the lock covers"], [70, "SetKey", "Key for rescue mode"], [56, "!SetPTT", "How PTT works"], [44, "1 Call", "Your call channel"]],
  "Power": [[30, "BatSav", "Saves battery between signals"], [31, "BatTxt", "Battery in % or volts"], [67, "SetOff", "Switches off by itself"], [72, "SetSav", "Screen saver"]],
  "Display": [[34, "ChDisp", "Channel shown as name or frequency"], [35, "POnMsg", "What it shows when switched on"], [36, "BLTime", "How long the light stays on"], [37, "BLMin", "Dimmest light"], [38, "BLMax", "Brightest light"], [39, "BLTxRx", "Light on when it receives"], [59, "SetCtr", "Contrast"], [60, "SetInv", "Dark on light, or the other way"], [62, "SetMet", "Signal meter style"], [63, "SetGUI", "Main screen style"], [52, "SysInf", "Firmware and battery"], [74, "SetFnt", "Font"]],
  "Timers": [[29, "!TxTOut", "Longest transmission"], [57, "!SetTOT", "Warning before that"], [58, "!SetEOT", "Signal at the end"], [66, "SetTmr", "Shows how long a signal lasts"]],
  "Audio": [[32, "!Mic", "Microphone level"], [33, "!MicBar", "Microphone meter"], [40, "Beep", "Beep at each key"], [69, "SetVol", "Sound level inside the radio"], [64, "SetRxA", "Tone of the sound, one for AM and one for FM"], [65, "SetRxG", "Mutes hiss between words. Off lets very weak voices through"]],
  "Radio": [[54, "Sql", "Squelch, 0 to 9"], [42, "STE", "No crackle at the end of a call"], [43, "RP STE", "The same, through a repeater"], [41, "!Roger", "Beep at the end"], [51, "!VOX", "Transmits when it hears you"], [53, "RxMode", "One frequency, or two in turn"], [75, "!MyCall", "Your call sign"], [76, "AprsRx", "Receives APRS in the background"], [77, "!AprsAk", "Answers APRS messages"], [78, "!AprsBn", "Sends your position"], [79, "RfLog", "Notes what it heard"]],
  "DTMF (tone codes)": [[45, "!UPCode", "Code sent at the start"], [46, "!DWCode", "Code sent at the end"], [48, "!D ST", "You hear the tones you send"], [49, "!D Prel", "Pause before the code"], [50, "D Live", "Shows tone codes it hears"]],
  "Service (hidden, best left alone)": [[80, "!F Lock", "Where it may transmit"], [81, "350 En", "Allows 350 to 400 MHz"], [82, "BatCal", "Battery reading"], [83, "BatTyp", "Battery type"], [84, "SetNav", "Which way ▲ ▼ go"], [85, "Reset", "Back to factory settings"]],
};

const TONE_HERTZ = [670, 693, 719, 744, 770, 797, 825, 854, 885, 915, 948, 974, 1000, 1035, 1072, 1109, 1148, 1188, 1230, 1273, 1318, 1365, 1413, 1462, 1514, 1567, 1598, 1622, 1655, 1679, 1713, 1738, 1773, 1799, 1835, 1862, 1899, 1928, 1966, 1995, 2035, 2065, 2107, 2181, 2257, 2291, 2336, 2418, 2503, 2541];
const TONE_CODES = [23, 25, 26, 31, 32, 36, 43, 47, 51, 53, 54, 65, 71, 72, 73, 74, 114, 115, 116, 122, 125, 131, 132, 134, 143, 145, 152, 155, 156, 162, 165, 172, 174, 205, 212, 223, 225, 226, 243, 244, 245, 246, 251, 252, 255, 261, 263, 265, 266, 271, 274, 306, 311, 315, 325, 331, 332, 343, 346, 351, 356, 364, 365, 371, 411, 412, 413, 423, 431, 432, 445, 446, 452, 454, 455, 462, 464, 465, 466, 503, 506, 516, 523, 526, 532, 546, 565, 606, 612, 624, 627, 631, 632, 654, 662, 664, 703, 712, 723, 731, 732, 734, 743, 754];
const DIAL_STEPS = [2.5, 5, 6.25, 10, 12.5, 25, 8.33, 0.01, 0.05, 0.1, 0.25, 0.5, 1, 1.25, 9, 15, 20, 30, 50, 100, 125, 200, 250, 500];  // kHz
const WATTS = ["under 20 mW", "125 mW", "250 mW", "500 mW", "1 W", "2 W", "5 W"];
const LIGHT_WHEN = ["Off", "TX", "RX", "TX and RX"];

const onOff = value => value ? "On" : "Off";
const timeText = seconds => seconds < 60 ? `${seconds} s` : `${Math.floor(seconds / 60)} min${seconds % 60 ? ` ${seconds % 60} s` : ""}`;

// The settings as { menu number: text }, with `jobs`: what the five settable keys do, as { menu number: place in KEY_JOBS }.
// at(address) gives a byte.
function decodeSettings(at) {
  const below = (value, limit, otherwise) => value < limit ? value : otherwise;
  const word = address => at(address) | at(address + 1) << 8;
  const string = (address, length, allowed) => {
    const bytes = Array.from({ length }, (_, i) => at(address + i)), end = bytes.findIndex(b => b === 0 || b === 255);
    const text = String.fromCharCode(...bytes.slice(0, end < 0 ? length : end)).trim();
    return allowed.test(text) ? text : "";
  };
  const list = n => n === 25 ? "All" : n === 26 ? "Mix" : String(n);
  const channel = n => n < STORED_CHANNELS ? `Channel ${n + 1}` : "None";
  const jobs = {
    23: below(at(0xA0A9), KEY_JOBS.length, 3), 24: below(at(0xA0AA), KEY_JOBS.length, 0),
    25: below(at(0xA0AB), KEY_JOBS.length, 4), 26: below(at(0xA0AC), KEY_JOBS.length, 0),
    27: below(at(0xA0A8) >> 1, KEY_JOBS.length, 0),
  };
  const brightest = below(at(0xA008) & 15, 11, 10), light = below(at(0xA00D), 62, 12), resume = below(at(0xA0AD), 105, 14), lock = below(at(0xA0AE), 41, 0);
  const cross = at(0xA00A) === 1 || at(0xA00A) === 2, dual = below(at(0xA00C), 4, 0);
  const flags = at(0xA157), last = at(0xA15F), more = last === 255 ? 2 : last & 15;  // bit 1 means normal scanning, not fast
  const look = at(0xA15D) & 0x20 ? 10 : at(0xA15D), off = at(0xA15C) >> 1, list1 = at(0xA130) & 127;
  const aprs = at(0xA18F) === APRS_MARK ? at(0xA18E) : at(0xA18F) === APRS_OLD_MARK && at(0xA18E) ? 1 : 0;
  const code = address => string(address, 16, /^[0-9A-D*#]+$/i) || "Default";
  return {
    jobs,
    ...Object.fromEntries(Object.entries(jobs).map(([number, job]) => [number, KEY_JOBS[job][0]])),
    18: list(list1 >= 1 && list1 <= 26 ? list1 : 1), 19: onOff(at(0xA130) & 128), 20: channel(word(0xA131)), 21: channel(word(0xA133)), 44: channel(word(0xA135)),
    22: resume === 0 ? "Stops there" : resume < 81 ? `Until it ends, and ${resume / 4} s more` : `${timeText((resume - 80) * 5)}, then on`,
    28: lock ? `After ${timeText(lock * 15)}` : "Off",
    29: timeText((at(0xA002) > 4 && at(0xA002) < 180 ? at(0xA002) : 11) * 5 + 5),
    30: ["Off", "1:1", "1:2", "1:3", "1:4", "1:5"][below(at(0xA00B), 6, 4)], 31: ["None", "Volts", "Percent", "Percent"][flags >> 2 & 3],
    32: `+${[1.5, 4, 8, 12, 16, 20, 24, 28, 31.5][below(at(0xA007), 9, 4)]} dB`, 33: onOff(flags & 16),
    34: ["Frequency", "Number", "Name", "Name and frequency"][below(at(0xA009), 4, 0)],
    35: ["Everything", "Two beeps", "Your message", "Battery volts", "Logo", "Nothing"][below(at(0xA0AF), 6, 3)],
    36: light === 0 ? "Off" : light === 61 ? "Always on" : timeText(light * 5), 37: String(at(0xA008) >> 4 < brightest ? at(0xA008) >> 4 : 0), 38: String(brightest), 39: LIGHT_WHEN[flags >> 6],
    40: onOff(at(0xA0A8) & 1), 41: ["Off", "Roger beep", "MDC"][below(at(0xA0C1), 3, 0)], 42: onOff(at(0xA00E) & 1),
    43: below(at(0xA0C2), 11, 0) ? `${at(0xA0C2) * 100} ms` : "Off", 45: code(0xA110), 46: code(0xA120), 48: onOff(at(0xA0E8) !== 0),
    49: `${at(0xA0ED) < 101 ? at(0xA0ED) * 10 : 300} ms`, 50: onOff(flags & 2),
    51: at(0xA005) === 1 ? `Level ${below(at(0xA006), 10, 1) + 1}` : "Off",
    53: ["One frequency", "Dual watch, answers on either", "Cross band", "Dual watch, answers on main", "Watches all, answers on any", "Watches all, answers on main"][dual === 3 ? (cross ? 5 : 4) : cross * 2 + (dual > 0)],
    54: String(below(at(0xA001), 10, 1)), 55: WATTS[below(last >> 4, 7, 0)], 56: more & 1 ? "One press" : "Classic",
    57: ["Off", "Sound", "Light", "Both"][below(at(0xA15E) >> 4, 4, 0)], 58: ["Off", "Sound", "Light", "Both"][below(at(0xA15E) & 15, 4, 0)],
    59: String(look & 15 || 10), 60: onOff(look & 16), 61: ["Keys", "Keys and side keys", "Keys and PTT", "Everything"][below(at(0xA15A), 4, 0)],
    62: look & 64 ? "Classic" : "Tiny", 63: look & 128 ? "Classic" : "Tiny",
    64: `AM ${["SHARP", "STOCK", "OPEN"][below(at(0xA000) >> 4, 3, 0)]}, FM ${["FLAT", "CLEAN", "MID", "BOOST", "MAX"][below(at(0xA000) & 15, 5, 0)]}`, 65: onOff(at(0xA0C0) !== 0),
    66: onOff(at(0xA15C) & 1), 67: off ? `After ${timeText((off > 120 ? 60 : off) * 60)}` : "Off", 68: at(0xA00E) & 2 ? "Narrower" : "Narrow",
    69: `${below(at(0xB18E), 64, 58)} of 63`, 70: ["MENU", "▲", "▼", "EXIT", "*"][below(at(0xA004) >> 2 & 15, 5, 0)], 71: more & 2 ? "Normal" : "Fast",
    72: ["Off", "Logo", "Logo+", "Matrix"][more >> 2], 74: (n => `${["Normal", "Caps", "Block"][n >> 2]}, ${["Terminus", "Alt", "7 segment", "Original"][n & 3]}`)(below(at(0xA15B), 12, 0)),
    75: string(0xA190, 10, /^[A-Z0-9/]+$/i) || "None", 76: onOff(aprs & 1), 77: onOff(aprs & 2), 78: onOff(aprs & 4), 79: onOff(at(0xA19A) === 1 && at(0xA19B) === LOG_MARK),
    80: ["Default+", "FCC ham", "CA ham", "CE ham", "GB ham", "137-174, 400-430", "137-174, 400-438", "PMR 446", "GMRS, FRS, MURS", "Nowhere", "Everywhere"][below(at(0xA150), 11, 0)],
    81: onOff(at(0xA155) !== 0), 83: ["1600 mAh K5", "2200 mAh K5", "3500 mAh K5", "1400 mAh K1", "2500 mAh K1"][below(at(0xA0C4), 5, 0)],
    84: at(0xA004) & 64 ? "Up/down (UV-K5)" : "Left/right (UV-K1)",
  };
}

// Where the frequency or channel in use is stored: { vfo: "A", channel: its number or null, record, attributes }.
function dialPlace(at) {
  const b = at(0xA0C3) === 1 ? 1 : 0, shown = at(0xA010 + b * 6) | at(0xA011 + b * 6) << 8;
  const place = shown < STORED_CHANNELS + DIALS ? shown : STORED_CHANNELS + 5, channel = place < STORED_CHANNELS ? place : null;
  return { vfo: "AB"[b], channel, record: channel !== null ? place * 16 : 0x9000 + (place - STORED_CHANNELS) * 32 + b * 16, attributes: 0x8000 + place * 2 };
}

// The settings that go with one frequency, as { menu number: text }, with its `mhz`. Null if nothing is stored there.
function readDial(record, attributes, channel) {
  const units = (record[0] | record[1] << 8 | record[2] << 16 | record[3] << 24) >>> 0, shift = (record[4] | record[5] << 8 | record[6] << 16 | record[7] << 24) >>> 0;
  if (!units || units === 0xFFFFFFFF) return null;
  const [receive, send, kinds, way, bits, codes, step] = record.slice(8), blank = bits === 255, direction = ["None", "+", "−"][way & 15] ?? "None";
  const tone = (kind, n) => kind === 1 && n < TONE_HERTZ.length ? `${(TONE_HERTZ[n] / 10).toFixed(1)} Hz` : "Off";
  const digital = (kind, n) => (kind === 2 || kind === 3) && n < TONE_CODES.length ? `D${String(TONE_CODES[n]).padStart(3, "0")}${kind === 2 ? "N" : "I"}` : "Off";
  const power = blank ? 1 : bits >> 2 & 7;
  return {
    mhz: (units / 1e5).toFixed(5).replace(/0{1,2}$/, ""),
    1: `${DIAL_STEPS[step] ?? 12.5} kHz`, 2: power ? `${["Low 1", "Low 2", "Low 3", "Low 4", "Low 5", "Mid", "High"][power - 1]}, ${WATTS[power - 1]}` : "SetPwr",
    3: digital(kinds & 15, receive), 4: tone(kinds & 15, receive), 5: digital(kinds >> 4, send), 6: tone(kinds >> 4, send),
    7: direction, 8: shift < 1e8 ? `${shift / 1e5} MHz` : "", 9: !blank && bits & 2 ? "Narrow" : "Wide", 10: onOff(!blank && bits & 32),
    11: LIGHT_WHEN[attributes[0] >> 3 & 3], 12: ["FM", "AM", "USB"][way >> 4] ?? "FM", 13: onOff(blank || bits & 64),
    47: codes === 255 ? "Off" : ["Off", "Start", "End", "Start and end", "Quindar"][codes >> 1 & 7] ?? "Off",
    ...(channel === null ? {} : { 14: attributes[1] === 0 ? "None" : attributes[1] === 25 ? "All" : String(attributes[1]) }),
  };
}

// Asks the radio for all of it. Resolves to { firmware, settings, dial, vfo, channel }; settings is null if they can't be read.
async function readRadioSettings(link) {
  const firmware = await link.askVersion();
  if (!firmware) return null;
  if (!(Number(firmware.match(/^F4HWN v(\d+)/)?.[1]) >= 7)) return { firmware, settings: null };
  const bytes = new Map();
  for (const [address, size] of SETTING_BLOCKS) {
    const data = await link.readMemory(address, size);
    if (!data) return { firmware, settings: null };
    data.forEach((byte, i) => bytes.set(address + i, byte));
  }
  const at = address => bytes.get(address), { vfo, channel, record, attributes } = dialPlace(at);
  const stored = await link.readMemory(record, 16), marks = await link.readMemory(attributes & ~7, 8);
  const dial = stored && marks && readDial(stored, marks.slice(attributes & 7), channel);
  return { firmware, settings: decodeSettings(at), dial, vfo, channel };
}

// ---- The window ----

const keyMapBox = document.createElement("dialog");
keyMapBox.id = "keyMap";
keyMapBox.setAttribute("aria-labelledby", "keyMapTitle");

function mapElement(tag, text = "", style = "", ...children) {
  const element = document.createElement(tag);
  element.textContent = text;
  if (style) element.className = style;
  element.append(...children);
  return element;
}

// [text, style] of what a key does.
function jobText(text, read) {
  if (text === "@44") text = `Goes to your call channel${!read?.settings ? "" : read.settings[44] === "None" ? " (none stored)" : ` (${read.settings[44].toLowerCase()})`}`;
  else if (text[0] === "@") {
    const job = read?.settings?.jobs[text.slice(1)];
    text = job === undefined ? `Whatever menu ${text.slice(1)} is set to` : KEY_JOBS[job][1] + (text === "@27" && !job ? ". While scanning: skips this one from now on" : "");
  }
  return "!?".includes(text[0]) ? [text.slice(1), text[0] === "!" ? "tx" : "no"] : [text, ""];
}

function showKeyMap(read, when = new Date()) {
  const { settings = null, dial = null, vfo, channel } = read ?? {};
  const pad = (title, keys, note) => [mapElement("h3", title), ...(note ? [mapElement("p", note)] : []), mapElement("div", "", "pad", ...keys.map(([name, jobs, wide]) =>
    mapElement("div", "", wide ? "key wide" : "key", mapElement("b", name), ...Object.entries(jobs).map(([how, text]) =>
      mapElement("div", "", "", mapElement("i", { p: "Press", h: "Hold", f: "F, then" }[how], how), mapElement("span", ...jobText(text, read)))))))];
  const groups = Object.entries(KEY_MENU).map(([group, items]) => {
    const table = document.createElement("table"), here = group === "This frequency" && dial;
    for (const [number, name, about] of items) {
      const row = table.insertRow();
      if (name[0] === "!") row.className = "tx";
      const value = settings?.[number] ?? dial?.[number] ?? "";
      for (const [text, style] of [[String(number).padStart(2, "0"), "n"], [name.replace("!", ""), ""], [about, ""], [value, "v"]]) row.append(mapElement("td", text, style));
    }
    return mapElement("section", "", "", mapElement("h4", here ? `${group}: ${vfo}, ${channel === null ? "" : `channel ${channel + 1}, `}${dial.mhz} MHz` : group), table);
  });
  const time = when.toLocaleString("en-GB", { day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" });
  const about = settings ? `Read from the radio (${read.firmware}) on ${time}. Green is how it is set now.`
    : read ? `This radio has ${read.firmware || "other firmware"}, and its settings can't be read. So this is the map without them.`
    : "The radio didn't tell its settings, so this is the map without them. Click Key map to try again.";
  const differs = read?.firmware && !/^F4HWN v8\.0\./.test(read.firmware) ? " The map is for F4HWN v8.0.0 Fusion, so some keys and menu numbers can be different on this radio." : "";
  const print = mapElement("button", "Print"), close = mapElement("button", "Close", "primary");
  print.addEventListener("click", () => window.print());
  close.addEventListener("click", () => keyMapBox.close());
  const title = mapElement("h2", "Key map");
  title.id = "keyMapTitle";
  keyMapBox.replaceChildren(
    mapElement("header", "", "", title, print, close),
    mapElement("p", about + differs),
    mapElement("div", "", "legend",
      ...[["p", "Press", "a short press"], ["h", "Hold", "half a second or longer"], ["f", "F, then", "press # first, let go, then the key"]].map(([style, name, how]) =>
        mapElement("span", "", "", mapElement("i", name, style), ` ${how}`)),
      mapElement("span", "Grey: only for transmitting", "tx"), mapElement("span", "Red: can transmit, avoid", "no")),
    ...pad("Main screen", KEY_PADS.main), ...pad("Spectrum (the radio's own)", KEY_PADS.spectrum, "Press only. These don't need F."), ...pad("FM radio", KEY_PADS.fm),
    mapElement("h3", "The menu"),
    mapElement("p", "MENU opens the groups. ▲ ▼ move, MENU goes in and saves, EXIT goes back. Quicker: MENU and then the number, such as MENU 6 4 for SetRxA."),
    mapElement("div", "", "cols", ...groups));
  if (!keyMapBox.isConnected) document.body.append(keyMapBox);
  if (!keyMapBox.open) keyMapBox.showModal();
  keyMapBox.scrollTop = 0;
}

// A click beside the window closes it too.
keyMapBox.addEventListener("click", event => { if (event.target === keyMapBox) keyMapBox.close(); });

// Asks the radio something. It doesn't answer while an app such as its spectrum is open, and only then is the main screen needed.
async function askOnMain(keys, step, question) {
  const { tuner } = keys, { link } = tuner;
  tuner.onStep(step);
  let answer = whichScreen(link.frame.screen) === "main" ? await question() : null;
  if (!answer) {
    await keys.main();
    tuner.onStep(step);
    await sleep(SETTLE_MS);
    answer = await question();
  }
  if (!link.connected) throw new Error("The connection was lost before that was finished");
  return answer;
}

// For the quick button.
async function openKeyMap(keys) {
  const { link } = keys.tuner, read = await askOnMain(keys, "reading the settings", () => readRadioSettings(link));
  showKeyMap(read);
  return read?.settings ? "Key map open, with the settings read from the radio" : "Key map open, but the settings couldn't be read";
}
