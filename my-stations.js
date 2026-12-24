// Your own lists of who is on which frequency, from CSV or Excel (.xlsx) files, and how far away they are.
// Everything stays in this browser.
"use strict";

const LIST_STORE = "uvk1-stations";  // [[units, name, place, lat, long, mode, extra, 1 if for the whole country]]
const HOME_STORE = "uvk1-home";      // [lat, long]
const LIST_MAX_BYTES = 20e6, UNPACKED_MAX_BYTES = 100e6, LIST_MAX_STATIONS = 50000;
const WHOLE_COUNTRY = /^(nationwide|countrywide|area uk|area world)$/i;
const HEADINGS = {  // what a column may be called, best first
  mhz: ["frequency", "frequency (mhz)", "freq", "mhz", "output"],
  name: ["user", "name", "station", "callsign", "call sign", "call", "description"],
  owner: ["licence", "license"],
  place: ["place", "town", "city", "site"],
  mode: ["mode"],
  lat: ["lat", "latitude"],
  long: ["long", "lon", "lng", "longitude"],
  group: ["group"],
  way: ["tx/rx"],
};

// ---- Reading files. Each gives a list of rows, and each row a list of texts ----

function readCsv(text) {
  text = text.replace(/^\uFEFF/, "");
  const first = text.split(/\r?\n/).find(line => line.trim()) ?? "";
  const comma = [",", ";", "\t"].map(c => [c, first.split(c).length]).sort((a, b) => b[1] - a[1])[0][0];
  const rows = [];
  let row = [], cell = "", quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c !== '"') cell += c;
      else if (text[i + 1] === '"') { cell += c; i++; }
      else quoted = false;
    } else if (c === '"' && !cell) quoted = true;
    else if (c === comma) { row.push(cell); cell = ""; }
    else if (c === "\n") { row.push(cell); rows.push(row); row = []; cell = ""; }
    else if (c !== "\r") cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

// The files in a zip, as { name: () => text }. An .xlsx is a zip of XML files.
function openZip(buffer) {
  const view = new DataView(buffer), bytes = new Uint8Array(buffer);
  let end = buffer.byteLength - 22;
  while (end >= 0 && view.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0) throw new Error("That isn't a working .xlsx file");
  const files = {};
  let at = view.getUint32(end + 16, true), unpacked = 0;
  for (let n = view.getUint16(end + 10, true); n > 0; n--) {
    const method = view.getUint16(at + 10, true), packed = view.getUint32(at + 20, true);
    const nameLength = view.getUint16(at + 28, true), start = view.getUint32(at + 42, true);
    const name = new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + nameLength));
    files[name] = async () => {
      const from = start + 30 + view.getUint16(start + 26, true) + view.getUint16(start + 28, true);
      const data = bytes.subarray(from, from + packed);
      if (method === 0) return new TextDecoder().decode(data);
      if (method !== 8) throw new Error("That .xlsx file is packed in a way this page can't read");
      const decoder = new TextDecoder();
      let text = "";
      for (const reader = new Blob([data]).stream().pipeThrough(new DecompressionStream("deflate-raw")).getReader(); ;) {
        const { done, value } = await reader.read();
        if (done) return text + decoder.decode();
        if ((unpacked += value.length) > UNPACKED_MAX_BYTES) throw new Error("That .xlsx file is too big");
        text += decoder.decode(value, { stream: true });
      }
    };
    at += 46 + nameLength + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
  }
  return files;
}

// The first sheet.
async function readXlsx(buffer) {
  const files = openZip(buffer);
  const sheets = Object.keys(files).filter(n => /^xl\/worksheets\/sheet\d+\.xml$/.test(n)).sort((a, b) => a.length - b.length || (a < b ? -1 : 1));
  if (!sheets.length) throw new Error("That .xlsx file has no sheet in it");
  const parse = async name => new DOMParser().parseFromString(await files[name](), "application/xml");
  const all = (node, tag) => [...node.getElementsByTagNameNS("*", tag)];
  const texts = node => all(node, "t").map(t => t.textContent).join("");
  const shared = files["xl/sharedStrings.xml"] ? all(await parse("xl/sharedStrings.xml"), "si").map(texts) : [];
  return all(await parse(sheets[0]), "row").map(row => {
    const cells = [];
    for (const cell of all(row, "c")) {
      const letters = cell.getAttribute("r")?.match(/^[A-Z]{1,3}/)?.[0];
      const column = letters ? [...letters].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1 : cells.length;
      const value = all(cell, "v")[0]?.textContent;
      cells[column] = cell.getAttribute("t") === "s" ? shared[Number(value)] ?? "" : value ?? texts(cell);
    }
    return Array.from(cells, c => c ?? "");
  });
}

// ---- From rows to stations ----

// Finds the headings and takes the stations below them. Rows without a frequency or a name are left out.
function rowsToList(rows) {
  let columns = null;
  const list = [];
  for (const row of rows) {
    const cells = row.map(c => String(c).trim().replace(/\s+/g, " "));
    if (!columns) {
      const names = cells.map(c => c.toLowerCase());
      const found = Object.fromEntries(Object.entries(HEADINGS).map(([key, options]) => [key, options.map(o => names.indexOf(o)).find(i => i >= 0) ?? -1]));
      if (found.mhz >= 0 && (found.name >= 0 || found.owner >= 0)) columns = found;
      continue;
    }
    const get = key => cells[columns[key]] ?? "";
    const units = /^\d+([.,]\d+)?$/.test(get("mhz")) ? Math.round(Number(get("mhz").replace(",", ".")) * 1e5) : 0;
    const name = (get("name") || get("owner")).slice(0, 120);
    if (units < 1e5 || units > 1300e5 || !name) continue;
    const wide = WHOLE_COUNTRY.test(get("place")) || (!get("place") && WHOLE_COUNTRY.test(get("group")));
    const lat = Number(get("lat") || NaN), long = Number(get("long") || NaN), known = !wide && Math.abs(lat) <= 90 && Math.abs(long) <= 180;
    const place = wide ? "" : get("place").slice(0, 60);
    list.push([units, name, /[a-z]/.test(place) ? place : place.toLowerCase().replace(/(^|[^a-z'])[a-z]/g, c => c.toUpperCase()),
      known ? lat : null, known ? long : null, get("mode").toUpperCase().slice(0, 10) || "FM",
      get("group") === "Ham" && get("way") === "T" ? "input" : "", wide ? 1 : 0]);
  }
  if (!columns) throw new Error("No headings found. It needs a column called Frequency and one called Name");
  return list;
}

function milesBetween([lat1, long1], [lat2, long2]) {
  const [a, b, c, d] = [lat1, long1, lat2, long2].map(n => n * Math.PI / 180);
  const h = Math.sin((c - a) / 2) ** 2 + Math.cos(a) * Math.cos(c) * Math.sin((d - b) / 2) ** 2;
  return 3958.8 * 2 * Math.asin(Math.min(1, Math.sqrt(h)));
}

// The list in the form names.js uses, nearest first on each frequency.
function stationsFrom(list, home) {
  return list.map(([units, name, place, lat, long, mode, extra, wide]) =>
    [units, name, place, wide ? -1 : home && lat !== null ? Math.round(milesBetween(home, [lat, long]) * 10) / 10 : null, mode, extra])
    .sort((a, b) => a[0] - b[0] || (a[3] ?? 1e9) - (b[3] ?? 1e9));
}

// "51.5, -0.12" to [51.5, -0.12], or null. The two must be apart, so that "51,5" isn't taken for a place.
function readPlace(text) {
  const parts = text.trim().match(/^(-?\d{1,2}(?:\.\d+)?)°?\s*([NS])?\s*[,;\s]\s*(-?\d{1,3}(?:\.\d+)?)°?\s*([EW])?$/i);
  if (!parts) return null;
  const lat = Number(parts[1]) * (/s/i.test(parts[2] ?? "") ? -1 : 1), long = Number(parts[3]) * (/w/i.test(parts[4] ?? "") ? -1 : 1);
  return Math.abs(lat) <= 90 && Math.abs(long) <= 180 ? [lat, long] : null;
}

// ---- Keeping them ----

function stored(key, check) {
  try {
    const value = JSON.parse(localStorage.getItem(key));
    return check(value) ? value : null;
  } catch {
    return null;
  }
}
const loadList = () => (stored(LIST_STORE, Array.isArray) ?? []).filter(s => Array.isArray(s) && Number.isInteger(s[0]) && typeof s[1] === "string");
const loadHome = () => stored(HOME_STORE, v => Array.isArray(v) && v.length === 2 && v.every(Number.isFinite));

// Adds files to the list. Resolves to how many stations were new.
async function addLists(files) {
  const known = new Map(loadList().map(s => [JSON.stringify(s), s])), before = known.size;
  for (const file of files) {
    try {
      if (file.size > LIST_MAX_BYTES) throw new Error("The file is too big");
      const buffer = await file.arrayBuffer(), start = new Uint8Array(buffer, 0, Math.min(2, buffer.byteLength));
      const list = rowsToList(start[0] === 0x50 && start[1] === 0x4B ? await readXlsx(buffer) : readCsv(new TextDecoder().decode(buffer)));
      for (const station of list) known.set(JSON.stringify(station), station);
    } catch (error) {
      throw new Error(`${file.name}: ${error.message}`);
    }
  }
  if (known.size > LIST_MAX_STATIONS) throw new Error(`That is more than ${LIST_MAX_STATIONS} stations. Remove the list first, or load fewer files`);
  try {
    localStorage.setItem(LIST_STORE, `[${[...known.keys()].join()}]`);
  } catch {
    throw new Error("The browser has no room for a list that long. Load fewer files");
  }
  return known.size - before;
}

// ---- The panel, under the favourites ----

function showList() {
  const list = loadList(), home = loadHome();
  STATIONS = stationsFrom(list, home);
  $("listCount").textContent = list.length ? `${list.length.toLocaleString()} station${list.length === 1 ? "" : "s"}. ${!list.some(s => s[3] !== null) ? "No places in it, so no distances" : home ? "Nearest first" : "Set your location to see the nearest first"}` : "None loaded. Load a CSV or Excel file to see who is on a frequency";
  $("listClear").hidden = !list.length;
  $("homeText").value = home ? home.join(", ") : "";
  $("homeClear").hidden = !home;
}

function sayList(text, ok = true) {
  $("listStatus").textContent = text;
  $("listStatus").classList.toggle("problem", !ok);
}

function setHome(place) {
  if (place) localStorage.setItem(HOME_STORE, JSON.stringify(place)); else localStorage.removeItem(HOME_STORE);
  showList();
  sayList(place ? "Location saved, in this browser only" : "Location removed");
}

$("listLoad").addEventListener("click", event => {
  event.currentTarget.blur();
  $("listFile").value = "";
  $("listFile").click();
});
$("listFile").addEventListener("change", async event => {
  const files = [...event.target.files];
  if (!files.length) return;
  sayList("Reading…");
  try {
    const added = await addLists(files);
    showList();
    sayList(added ? `Added ${added.toLocaleString()} station${added === 1 ? "" : "s"}` : "Nothing new in there");
  } catch (error) {
    sayList(error.message, false);
  }
});
askTwice($("listClear"), "Click again", "Click again to remove the station list", () => {
  localStorage.removeItem(LIST_STORE);
  showList();
  sayList("Station list removed");
});
$("homeForm").addEventListener("submit", event => {
  event.preventDefault();
  $("homeText").blur();  // so the keyboard works the radio again
  const place = readPlace($("homeText").value);
  if (place) setHome(place); else sayList("Type it as latitude, longitude, such as 51.48, 0.00", false);
});
$("homeText").addEventListener("keydown", event => { if (event.key === "Escape") event.target.blur(); });
$("homeClear").addEventListener("click", () => setHome(null));

showList();
