// The Load channels button: puts the channels of a CSV file, from Save channels, CHIRP or a spreadsheet, in the radio. This is the only
// part of the page that writes in the radio's memory. RadioLink.writeChannels refuses every address but those of the channels, their names
// and marks, and the names of the scan lists. What is in the radio is saved to a file first, and all that was written is read back.
"use strict";

const WRITE_AT_ONCE = 32;    // bytes. The radio may erase a piece of its memory for every 8 of them, which takes a while
const LOADS_ON = /^F4HWN v[78]\./;  // where the channels are known to be in these places
const NO_CHANNEL_MARK = 7, TX_LOCK_BIT = 64, KEPT_BITS = 64 | 32 | 1;  // of a channel's settings that a file doesn't have
const RADIO_BAND_STARTS = [108e5, 137e5, 174e5, 350e5, 400e5, 470e5];  // of the radio's bands, in units of 10 Hz
const PROBLEMS_SHOWN = 5;

// Rows of text, with quotes as spreadsheets write them.
function csvRows(text) {
  const rows = [[""]];
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i], row = rows.at(-1);
    if (quoted) {
      if (c !== '"') row[row.length - 1] += c;
      else if (text[i + 1] === '"') { row[row.length - 1] += c; i++; }
      else quoted = false;
    } else if (c === '"') quoted = true;
    else if (c === ",") row.push("");
    else if (c === "\n") rows.push([""]);
    else if (c !== "\r") row[row.length - 1] += c;
  }
  return rows.filter(row => row.some(field => field.trim()));
}

// MHz as text to units of 10 Hz, or null. "118.008330" is 11800833.
function mhzUnits(text) {
  const [, whole, rest = ""] = text.trim().match(/^(\d{1,4})(?:\.(\d*))?$/) ?? [];
  return whole === undefined ? null : Number(whole) * 1e5 + Math.round(Number(`0.${rest || 0}`) * 1e5);
}

// { channels: [{ number, units, name, record, list, listName }], problems: [text], barred: places with a problem, titles: { list name: what it is } }.
// record is 16 bytes, and list null if the file doesn't say.
function readChannelFile(text) {
  const rows = csvRows(text.replace(/^\ufeff/, "")), titles = {}, channels = [], problems = [], barred = new Set(), seen = new Set();
  while (rows[0]?.[0].startsWith("#")) {
    const [, name, title] = rows.shift().join(",").replace(/,+$/, "").match(/^# ?Scan list \d+ \((.{1,3})\): (.+)$/) ?? [];
    if (name) titles[name] = title.slice(0, 80);
  }
  const heads = rows.shift()?.map(h => h.trim()) ?? [];
  if (!heads.includes("Location") || !heads.includes("Frequency")) throw new Error("This isn't a file of channels. It needs a first line with Location, Name, Frequency and so on, as Save channels and CHIRP make it");
  for (const row of rows) {
    if (row[0].startsWith("#")) continue;
    const field = name => (row[heads.indexOf(name)] ?? "").trim(), number = Number(field("Location"));
    try {
      if (!/^\d+$/.test(field("Location")) || number < 1 || number > STORED_CHANNELS) throw new Error(`the radio only has places 1 to ${STORED_CHANNELS}`);
      if (seen.has(number)) throw new Error("that place is in the file twice");
      seen.add(number);
      channels.push({ number, ...channelFields(field) });
    } catch (error) {
      problems.push(`Location ${field("Location") || "missing"}: ${error.message}`);
      if (number >= 1) barred.add(number);
    }
  }
  return { channels, problems, barred, titles };
}

// One line, by the names of its fields.
function channelFields(field) {
  const units = mhzUnits(field("Frequency"));
  if (units === null || !kscopeTunes(units)) throw new Error(`the radio can't tune to ${field("Frequency") || "nothing"} MHz`);
  const mode = field("Mode") || "FM", modes = { ...Object.fromEntries(CHIRP_MODES.map((m, i) => [m, i])), WFM: 0, USB: 5 };
  if (!(mode in modes)) throw new Error(`the radio doesn't have the mode ${mode}`);
  let shift = mhzUnits(field("Offset") || "0"), way = ["", "+", "-"].indexOf(field("Duplex"));
  if (field("Duplex") === "split" && shift !== null) [shift, way] = [Math.abs(shift - units), shift > units ? 1 : 2];
  else if (field("Duplex") === "off") [shift, way] = [0, 0];
  if (shift === null || way < 0) throw new Error("its Duplex or Offset can't be read");
  const hertz = name => TONE_HERTZ.indexOf(Math.round(Number(field(name)) * 10)), code = name => TONE_CODES.indexOf(Number(field(name)));
  const polarity = field("DtcsPolarity") || "NN", kinds = field("Tone") === "Cross" ? field("CrossMode").split("->") : { "": ["", ""], Tone: ["Tone", ""], TSQL: ["Tone", "Tone"], DTCS: ["DTCS", "DTCS"] }[field("Tone")];
  const tone = (kind, place, fields) => kind === "" ? [0, 0] : kind === "Tone" ? [1, hertz(fields[0])] : kind === "DTCS" ? [polarity[place] === "R" ? 3 : 2, code(fields[1])] : [0, -1];
  const cross = field("Tone") === "Cross", [tx, rx] = kinds?.length === 2 ? [tone(kinds[0], 0, [field("Tone") === "TSQL" ? "cToneFreq" : "rToneFreq", "DtcsCode"]), tone(kinds[1], 1, ["cToneFreq", cross ? "RxDtcsCode" : "DtcsCode"])] : [[0, -1], [0, -1]];
  if (tx[1] < 0 || rx[1] < 0) throw new Error("the radio doesn't have its tone");
  const step = DIAL_STEPS.indexOf(Number(field("TStep"))), watts = parseFloat(field("Power")) || 0;
  let power = 1;
  for (let i = 1; i < CHIRP_POWERS.length; i++) if (parseFloat(CHIRP_POWERS[i]) <= watts + 0.001) power = i;
  const long = n => [n & 255, n >> 8 & 255, n >> 16 & 255, n >>> 24];
  const about = field("Comment"), [, list, listName = ""] = about.match(/\bScan list (\d+)(?: \(([!-~]{1,3})\))?/) ?? [];
  return {
    units, name: field("Name").replace(/[^ -~]/g, "").slice(0, 10).trim(),
    record: [...long(units), ...long(shift), rx[1], tx[1], tx[0] << 4 | rx[0], modes[mode] >> 1 << 4 | way, power << 2 | (modes[mode] & 1) << 1, 0, step < 0 ? 4 : step, 0],
    list: list >= 1 && list <= LIST_NAMES ? Number(list) : /\bAll scan lists\b/.test(about) ? ALL_LISTS : null, listName,
  };
}

// What the radio's memory would become: { next, added, changed, same, extra (in the radio but not in the file), lists: [name, count] }.
function planChannels(memory, { channels, barred }, removeExtra) {
  const next = memory.slice(), count = { added: 0, changed: 0, same: 0 }, listed = new Set(channels.map(c => c.number)), lists = new Map(), named = new Map();
  const isThere = k => !noChannel(memory[CHANNEL_MARKS_AT + k * 2]) && memory.slice(k * 16, k * 16 + 4).some(b => b) && memory.slice(k * 16, k * 16 + 4).some(b => b !== 255);
  for (const { number, units, name, record, list, listName } of channels) {
    const k = number - 1, there = isThere(k), old = memory.slice(k * 16, k * 16 + 16), stays = there && record.slice(0, 4).every((b, i) => b === old[i]);
    const fresh = [...record], marks = CHANNEL_MARKS_AT + k * 2;
    if (stays && old[12] !== 255) {
      fresh[12] |= old[12] & KEPT_BITS;
      if ((old[12] >> 2 & 7) === 0 && (record[12] >> 2 & 7) === 1) fresh[12] &= ~(7 << 2);  // SetPwr, which a file doesn't have
      fresh[13] = old[13];
      if (!(record[10] & 15)) fresh[8] = old[8];  // a tone that isn't in use
      if (!(record[10] >> 4)) fresh[9] = old[9];
      if (!record.slice(4, 8).some(b => b) && !(record[11] & 15) && old.slice(4, 8).every(b => b === 255)) fresh.splice(4, 4, 255, 255, 255, 255);
      fresh[15] = old[15];
    } else fresh[12] |= TX_LOCK_BIT;
    const label = Array.from({ length: 16 }, (_, i) => name.charCodeAt(i) || 0), before = memory.slice(CHANNEL_NAMES_AT + k * 16, CHANNEL_NAMES_AT + k * 16 + 16);
    const end = before.findIndex(b => b === 0 || b === 255), text = String.fromCharCode(...before.slice(0, end < 0 ? 16 : end)).trim();
    const list_ = list ?? (stays ? memory[marks + 1] : 0);
    next.set(fresh, k * 16);
    if (!there || text !== name) next.set(label, CHANNEL_NAMES_AT + k * 16);
    next[marks] = (stays ? memory[marks] & ~7 : 0) | RADIO_BAND_STARTS.filter(start => units >= start).length;
    next[marks + 1] = list_;
    if (listName && !named.has(list)) named.set(list, listName);
    if (list_) lists.set(list_, (lists.get(list_) ?? 0) + 1);
    const same = [[k * 16, 16], [CHANNEL_NAMES_AT + k * 16, 16], [marks, 2]].every(([at, size]) => next.slice(at, at + size).every((b, i) => b === memory[at + i]));
    count[!there ? "added" : same ? "same" : "changed"]++;
  }
  for (const [list, name] of named) if (listNameOf(memory, list) !== name) next.set([0, 1, 2, 3].map(i => name.charCodeAt(i) || 0), LIST_NAMES_AT + (list - 1) * 4);
  const extra = Array.from({ length: STORED_CHANNELS }, (_, k) => k).filter(k => isThere(k) && !listed.has(k + 1) && !barred.has(k + 1));
  if (removeExtra) {
    for (const k of extra) {
      next.fill(255, k * 16, k * 16 + 16);
      next.fill(255, CHANNEL_NAMES_AT + k * 16, CHANNEL_NAMES_AT + k * 16 + 16);
      next.set([NO_CHANNEL_MARK, 0], CHANNEL_MARKS_AT + k * 2);
    }
  }
  return { next, ...count, extra: extra.length, lists: [...lists].sort(([a], [b]) => a - b).map(([n, many]) => [named.get(n) ?? (n === ALL_LISTS ? "All lists" : listNameOf(memory, n) || `List ${n}`), many]) };
}

// The pieces that differ, as [address, bytes]. The channels and names come before the marks, so a place is only in use once it is filled.
function changedPieces(memory, next) {
  const pieces = [];
  for (const [from, to] of CHANNEL_MEMORY) {
    for (let at = from; at < to; at += 8) {
      if (next.slice(at, at + 8).every((b, i) => b === memory[at + i])) continue;
      const last = pieces.at(-1);
      if (last && last[0] + last[1].length === at && last[1].length < WRITE_AT_ONCE) last[1].push(...next.slice(at, at + 8));
      else pieces.push([at, [...next.slice(at, at + 8)]]);
    }
  }
  return pieces;
}

// Writes them and reads them back. Throws if that doesn't work out.
async function writePieces(link, pieces, onPart = () => {}) {
  let left = pieces;
  for (let round = 0; round < 2 && left.length; round++) {
    for (const [i, [address, bytes]] of left.entries()) {
      onPart(`writing, ${Math.round(i / left.length * 100)}%. Don't unplug or switch off the radio`);
      if (!await link.writeChannels(address, bytes)) throw new Error("The radio stopped answering, so only a part of the channels is in it. Connect it again and load the same file once more");
    }
    const wrong = [];
    for (const [i, [address, bytes]] of left.entries()) {
      onPart(`checking, ${Math.round(i / left.length * 100)}%`);
      const now = await link.readMemory(address, bytes.length);
      if (!now) throw new Error("The channels were written, but the radio stopped answering while they were checked. Connect it again and load the same file once more");
      if (now.some((b, k) => b !== bytes[k])) wrong.push([address, bytes]);
    }
    left = wrong;
  }
  if (left.length) throw new Error("Some channels didn't get into the radio as they are in the file. Load the same file once more. If that doesn't help, use CHIRP");
}

// Reads the radio, saves what is in it, writes, checks, and starts the radio again: it only looks at its channels then.
async function loadChannels(keys, file, removeExtra) {
  const { tuner } = keys, { link } = tuner, read = await askLoadable(keys);
  const { next, added, changed } = planChannels(read.memory, file, removeExtra), pieces = changedPieces(read.memory, next);
  if (!pieces.length) return "The radio already has these channels, so nothing was written";
  const old = chirpLines(read.memory), kept = old.length ? downloadChannels(old, "channels-before") : "";
  await writePieces(link, pieces, tuner.onStep);
  link.restartRadio();
  return `Done and checked: ${added} new, ${changed} changed. The radio is restarting, and the page connects again by itself${kept ? `. What was in it is in ${kept}, in your downloads` : ""}`;
}

async function askLoadable(keys) {
  const read = await askChannelMemory(keys, true);
  if (read && !LOADS_ON.test(read.firmware)) throw new Error(`This radio has ${read.firmware}. Channels can only be loaded in F4HWN v7 and v8. Use CHIRP`);
  if (!read?.memory) throw new Error("The radio didn't send all its channels, so nothing was written. Try again");
  return read;
}

// ---- The window ----

// A file to start from, with only the columns that matter.
const EXAMPLE_CHANNELS = `Location,Name,Frequency,Mode,Comment
1,Emergency,121.500,AM,Aircraft emergency
2,2m Call,145.500,FM,2 metre calling channel
3,Marine 16,156.800,FM,Ships: distress and calling
4,70cm Call,433.500,FM,70 cm calling channel
5,PMR 1,446.00625,NFM,Walkie-talkies without a licence
`.replace(/\n/g, "\r\n");

const loadBox = document.createElement("dialog");
loadBox.id = "loadChannels";
loadBox.setAttribute("aria-labelledby", "loadChannelsTitle");
let loadedFile = null, loadBusy = false;
const loadPicker = Object.assign(document.createElement("input"), { type: "file", accept: ".csv,text/csv" });
const loadParts = Object.fromEntries([["about", "p"], ["mine", "button"], ["example", "button"], ["choose", "button"], ["status", "p"], ["plan", "div"], ["remove", "input"], ["removeText", "span"], ["go", "button"], ["close", "button"]].map(([name, tag]) => [name, document.createElement(tag)]));

function fillLoadBox() {
  const { about, mine, example, choose, status, plan, remove, removeText, go, close } = loadParts, title = mapElement("h2", "Load channels");
  title.id = "loadChannelsTitle";
  about.textContent = "Puts the channels of a .csv file in the radio. That is a table with one line for each channel.";
  mine.textContent = "Save my radio's channels";
  example.textContent = "Save an example";
  choose.textContent = "Choose a .csv file";
  close.textContent = "Close";
  go.className = "primary";
  remove.type = "checkbox";
  status.setAttribute("role", "status");
  status.className = "loadStatus";
  const label = mapElement("label", "", "", remove, removeText);
  loadBox.replaceChildren(title, about,
    mapElement("h3", "1. Get a file"), mapElement("p", "Either of these puts one in your Downloads folder. Files from CHIRP work too."), mapElement("div", "", "files", mine, example),
    mapElement("h3", "2. Change it"), mapElement("p", "Open it in a spreadsheet such as Excel, or in CHIRP, and save it as .csv again. Location is the place in the radio, 1 to 1024, and Frequency is in MHz. Name has room for 10 characters. Mode is FM, NFM, AM, NAM or USB."),
    mapElement("h3", "3. Put it in the radio"), mapElement("p", "You see what will change before anything is written, and what is in the radio now is saved first. The radio's settings are never touched."),
    choose, status, plan, label, mapElement("div", "", "buttons", go, close));
  mine.addEventListener("click", async () => {
    clearPlan();
    const { ok, text } = await runLoad(() => saveChannels(quick));
    sayLoad(text, ok);
  });
  example.addEventListener("click", () => {
    clearPlan();
    download(new Blob([EXAMPLE_CHANNELS], { type: "text/csv" }), "uvk1-example-channels.csv");
    sayLoad("Saved uvk1-example-channels.csv, with 5 channels, in your Downloads folder");
  });
  choose.addEventListener("click", () => { loadPicker.value = ""; loadPicker.click(); });
  close.addEventListener("click", () => loadBox.close());
  remove.addEventListener("change", () => showPlan());
  go.addEventListener("click", startLoading);
  loadPicker.addEventListener("change", () => { if (loadPicker.files[0]) checkFile(loadPicker.files[0]); });
  // Not while it is writing.
  loadBox.addEventListener("cancel", event => { if (loadBusy) event.preventDefault(); });
  window.addEventListener("beforeunload", event => { if (loadBusy) event.preventDefault(); });
  document.body.append(loadBox);
}

function sayLoad(text, ok = true) {
  loadParts.status.textContent = text;
  loadParts.status.classList.toggle("problem", !ok);
}

// Uses the radio for this window, with what it is doing shown here.
async function runLoad(step) {
  loadBusy = true;
  for (const name of ["mine", "example", "choose", "go", "close", "remove"]) loadParts[name].disabled = true;
  tuner.onStep = text => sayLoad(`${text[0].toUpperCase()}${text.slice(1)}`);
  const pending = tuner.run(step);
  updateButtons();
  const result = await pending;
  updateButtons();
  loadBusy = false;
  for (const name of ["mine", "example", "choose", "go", "close", "remove"]) loadParts[name].disabled = false;
  return result;
}

function clearPlan() {
  loadedFile = null;
  loadParts.plan.replaceChildren();
  loadParts.go.hidden = loadParts.remove.parentElement.hidden = true;
}

async function checkFile(file) {
  clearPlan();
  loadParts.remove.checked = false;
  try {
    const found = readChannelFile(await file.text());
    if (!found.channels.length) throw new Error(`There are no channels in ${file.name} that the radio can use${found.problems.length ? `. ${found.problems[0]}` : ""}`);
    const { ok, text } = await runLoad(async () => { loadedFile = { ...found, name: file.name, memory: (await askLoadable(quick)).memory }; });
    if (!ok) throw new Error(text);
    showPlan();
  } catch (error) {
    clearPlan();
    sayLoad(error.message, false);
  }
}

function showPlan() {
  const { plan, go, remove, removeText } = loadParts, { channels, problems, memory, name } = loadedFile;
  const { next, added, changed, same, extra, lists } = planChannels(memory, loadedFile, remove.checked), pieces = changedPieces(memory, next);
  const twice = channels.length - new Set(channels.map(c => c.units)).size;
  sayLoad(pieces.length ? `${name} has ${channelCount(channels.length)}. Nothing is written yet.` : `The radio already has all ${channelCount(channels.length)} of ${name}.`);
  const table = document.createElement("table");
  for (const [text, many] of [["New", added], ["Changed: what is in that place now is replaced", changed], ["Already in the radio", same], [remove.checked ? "Removed from the radio" : "Only in the radio: these stay", extra], ["More than once in the file, in different places", twice]]) {
    if (many) table.insertRow().append(mapElement("td", String(many), "n"), mapElement("td", text));
  }
  plan.replaceChildren(table,
    ...(lists.length ? [mapElement("p", `Scan lists: ${lists.map(([list, many]) => `${list} ${many}`).join(", ")}`)] : []),
    ...(problems.length ? [mapElement("p", `${problems.length} line${problems.length === 1 ? "" : "s"} of the file can't be used. ${problems.slice(0, PROBLEMS_SHOWN).join(". ")}${problems.length > PROBLEMS_SHOWN ? " and so on" : ""}`, "problem")] : []));
  removeText.textContent = `Also remove the ${channelCount(extra)} that ${extra === 1 ? "isn't" : "aren't"} in this file`;
  remove.parentElement.hidden = !extra;
  go.hidden = !pieces.length;
  go.textContent = "Write to the radio";
}

async function startLoading() {
  const file = loadedFile, removeExtra = loadParts.remove.checked;
  const { ok, text } = await runLoad(() => loadChannels(quick, file, removeExtra));
  if (ok && Object.keys(file.titles).length) localStorage.setItem(LIST_TITLES_STORE, JSON.stringify(file.titles));
  clearPlan();
  sayLoad(text, ok);
  sayQuick(text, ok);
}

// For the quick button.
function openLoadChannels() {
  if (!loadBox.isConnected) fillLoadBox();
  clearPlan();
  sayLoad("");
  if (!loadBox.open) loadBox.showModal();
  return "Choose a file in the window";
}
