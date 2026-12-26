// Shows who is listed on the frequency the spectrum has stopped on, from stations.js.
"use strict";

const NAMES_SHOWN = 5;
const SITES_SHOWN = 3;
const NAMES_CHECK_MS = 150;
const AIRBANDS = [[10800000, 13700000], [22500000, 40000000]];  // civil, military (units of 10 Hz)
// An airband name for the whole UK ranks as if this far away: after the airfields near home, before
// the distant ones. On other bands those are channel names, such as Marine Channel 16, and go first.
const UK_WIDE_AIR_MILES = 60;

// Amateur stations are listed as "GB3BC A RV60": call sign, modes (A is analogue), channel. Only the call sign is shown.
const AMATEUR_NAME = /^((?:[GM][A-Z]?|2[A-Z])\d[A-Z]{2,4}(?:-\w+)?) (?:A|E|DMR|YSF|P25|NXDN)(?:\/\w+)*(?: R[A-Z]?\d+)?$/;

// The lists end many names with the frequency, which the screen shows already. One that isn't
// the frequency it is listed on stays, because then the list itself looks wrong.
// Some also have a word twice, such as "Manchester Manchester Radar".
function plainName(name, units) {
  const amateur = name.match(AMATEUR_NAME);
  if (amateur) return amateur[1];
  name = name.replace(/\b([a-z]{2,})( \1)+\b/gi, "$1").replace(/\bHMCG MSI\b/, "Coastguard weather");
  const [end, mhz] = name.match(/ (\d+\.\d{2,5})$/) ?? [];
  return end && Math.abs(Number(mhz) - units / 1e5) < 0.02 ? name.slice(0, -end.length) : name;
}

// The stations on a frequency: closest frequency first, then nearest to home.
// `step` is the spectrum's, in units of 10 Hz: a signal can be half a step from where it shows.
function stationsOn(units, mode, step, list = STATIONS) {
  const reach = Math.max(step / 2, 320);
  let low = 0, high = list.length;
  while (low < high) {
    const middle = low + high >> 1;
    if (list[middle][0] < units - reach) low = middle + 1; else high = middle;
  }
  const air = AIRBANDS.some(([from, to]) => units >= from && units < to);
  const found = new Map();
  for (let i = low; i < list.length && list[i][0] <= units + reach; i++) {
    const [listed, fullName, place, miles, listedMode, extra] = list[i];
    const name = plainName(fullName, listed);
    if (mode !== "USB" && (listedMode === "AM") !== (mode === "AM")) continue;
    const key = `${listed} ${name} ${place}`.toLowerCase();
    if (found.has(key)) continue;
    found.set(key, { units: listed, fullName, off: Math.abs(listed - units), name, place, miles, mode: listedMode, input: extra === "input",
      rank: miles === null ? Infinity : miles < 0 ? (air ? UK_WIDE_AIR_MILES : 0) : miles });
  }
  return [...found.values()].sort((a, b) => a.off - b.off || (a.rank === b.rank ? 0 : a.rank - b.rank));
}

function stationDetail({ place, miles, mode, name, fullName = name, input }) {
  const parts = [miles === null ? "" : miles < 0 ? "UK-wide" : `${miles < 10 ? miles.toFixed(1) : Math.round(miles)} miles`];
  if (place) parts.unshift(place);
  if (input) parts.push("repeater input");
  if (!["AM", "FM", "NFM"].includes(mode) && !fullName.includes(mode)) parts.push(`${mode} digital`);
  return parts.filter(Boolean).join(" · ");
}

// One line for each name: a controller is often listed once for every transmitter site it uses.
function mergeSites(stations) {
  const merged = new Map();
  for (const station of stations) {
    const key = [station.units, station.name.toLowerCase(), station.mode, station.input].join("|");
    if (merged.has(key)) merged.get(key).sites.push(station); else merged.set(key, { ...station, sites: [station] });
  }
  return [...merged.values()];
}

// Which of the stations on a frequency a saved channel is named after: the one with most of its words, of which a channel has room for the start only. Else the first.
function stationOfChannel(channel, stations) {
  const words = channel.toLowerCase().split(/[^a-z0-9]+/).filter(w => w.length > 1);
  const score = ({ name }) => { const own = name.toLowerCase().split(/[^a-z0-9]+/); return words.filter(w => own.some(o => o.startsWith(w.slice(0, 3)))).length; };
  return stations.reduce((best, s) => best && score(best) >= score(s) ? best : s, null);
}

// What says most of a name in little room: "London Control (S34 Daventry N Low)" becomes "London S34 Daventry N Low". Cut between words.
const SHORTER = [
  [/^(?:London|LON) (?:Terminal )?Control\b/i, "London"], [/^Scottish Control\b/i, "Scottish"], [/^London (?=(?:Heathrow|Gatwick|Stansted|Luton|City|Volmet)\b)/, ""],
  [/\b(?:EG[A-Z]{2}|TC|Sector|Standby|Stby|Analogue|ICF)\b/g, " "], [/^Marine Channel /, "Marine "], [/^UK CB Radio CH/, "CB "], [/^PMR446 +CH/, "PMR "], [/\bAirport\b|\bAirfield\b/g, " "], [/[()]/g, " "], [/\bAir to Air\b|\bAir-Air\b|\bA-A\b/g, "air-air"], [/\bDrop Zone\b/, "DZ"], [/ \d{3}\.\d+$/, ""],
];
function shortName(name, most = 28) {
  const words = SHORTER.reduce((text, [what, by]) => text.replace(what, by), name).split(/\s+/).filter((w, i, all) => w && all.findIndex(o => o.toLowerCase() === w.toLowerCase()) === i);
  let text = words.shift() ?? name;
  for (const word of words) { if (text.length + 1 + word.length > most) break; text += ` ${word}`; }
  return text.slice(0, most).replace(/ (?:and|to|in|on|the|for|of|-|\/)$/i, "");
}

function sitesDetail(station) {
  const { sites } = station;
  if (sites.length === 1) return stationDetail(station);
  const wide = sites.some(s => s.miles !== null && s.miles < 0 && !s.place);
  const places = [...new Set(sites.map(s => s.place).filter(Boolean))];
  const more = places.length - SITES_SHOWN;
  const shown = places.slice(0, SITES_SHOWN).join(", ") + (more > 0 ? ` and ${more} more` : "");
  const rest = stationDetail({ ...station, place: "", miles: null });  // repeater input, digital mode
  return [wide ? "UK-wide" : "", shown, rest].filter(Boolean).join(" · ");
}

let heard = null;      // { units, step, mode, stations, now, at }: the last signal the spectrum stopped on
let seen = "";         // the frequency and mode at the last check, to skip half-updated screens
let nextCheck = 0;
let shownNames = "";   // what showNames last wrote

// Called for every new screen. The green light (RX) is on while the spectrum listens to a signal.
function checkHeard(frame) {
  const now = performance.now();
  if (now < nextCheck) return;
  nextCheck = now + NAMES_CHECK_MS;
  const spectrum = link.connected && isSpectrum(frame.screen);
  const holding = checkHold(frame.screen);
  $("names").hidden = !spectrum && !holding && !holdJob;
  for (const id of ["moveDown", "moveUp", "controls"]) $(id).hidden = !spectrum;
  if (spectrum) checkJumpSpot(frame.screen); else $("moveStatus").textContent = "";
  if (holdJob) return;
  const wasNow = heard?.now;
  if (holding) {
    seen = "";
    if (!heard) return;
    heard.now = !!(frame.flags & FLAG.GREEN);
    showNames();
    return;
  }
  if (!spectrum || !(frame.flags & FLAG.GREEN)) {
    seen = "";
    if (heard) heard.now = false;
  } else {
    const { peak, mode, step } = readSpectrum(frame.screen);
    const key = `${peak} ${mode}`;
    if (!peak || !mode || key !== seen) { seen = key; return; }
    const units = Math.round(Number(peak) * 1e5);
    const width = step ? Math.round(Number(step) * 100) : 0;
    if (skipLockedOut(units, width)) {
      if (heard) heard.now = false;
      if (wasNow) showNames();
      return;
    }
    if (heard?.now && heard.units === units && heard.mode === mode) return;
    heard = { units, step: width, mode, stations: mergeSites(stationsOn(units, mode, width)), now: true, at: new Date() };
    showNames();
    return;
  }
  if (wasNow) showNames();
}

function showNames() {
  showLockouts();
  const mhz = (heard.units / 1e5).toFixed(5).replace(/00$/, "");
  const holding = link.app ? live.staying : !!hold?.active;
  $("hold").classList.remove("waiting");
  $("hold").textContent = holding ? (live.list ? "Back to channels" : "Back to spectrum") : "Hold";
  $("hold").title = link.app ? (holding ? live.list ? "Sweeps your channels again" : "Sweeps the band again" : "Stays on this frequency") : holding ? "Opens the spectrum as it was, and puts the main screen's frequency back" : "Stays on this frequency, on the radio's main screen";
  showRead();
  // A channel goes by the full name in the list, if it is there: the radio only has room for 10 characters.
  const saved = link.app && channelName(heard.units), titled = saved ? stationOfChannel(saved, heard.stations) : null, channel = titled?.name ?? saved, where = channel ? `${channel}, ${mhz}` : mhz;
  const title = holding ? `Holding ${where} MHz` : heard.now ? `Listening to ${where} MHz`
    : `Last heard: ${where} MHz at ${heard.at.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`;
  const key = JSON.stringify([title, heard.now, heard.units, heard.mode]);
  if (key === shownNames) return;
  shownNames = key;
  if (heard.now) followHeard();
  $("namesTitle").textContent = title;
  $("namesTitle").title = titled ? `Saved in the radio as ${saved}` : "";
  $("namesTitle").classList.toggle("on", heard.now);
  updateButtons();
  const { stations } = heard, use = ukUse(heard.units, heard.step);
  // With nobody listed, what the frequency is for takes the place of a name.
  const rows = stations.length || !use ? [...(titled ? [titled] : []), ...stations.filter(s => s !== titled)].slice(0, NAMES_SHOWN) : [{ name: use.name, fullName: "What this frequency is for in the UK", use }];
  $("namesList").replaceChildren(...rows.map(station => {
    const item = document.createElement("li");
    const name = document.createElement("span");
    name.className = "name";
    name.textContent = station.name;
    name.title = station.fullName;
    const detail = document.createElement("span");
    detail.className = "detail";
    if (station.use) {
      detail.textContent = station.use.detail;
      item.append(name, detail);
      return item;
    }
    // Only worth saying when the list's frequency isn't the one shown.
    const listed = station.off > 50 ? `listed on ${(station.units / 1e5).toFixed(4)}` : "";
    detail.textContent = [sitesDetail(station), listed].filter(Boolean).join(" · ");
    item.append(...(station === titled ? [detail] : [name, detail]));  // its name is above already
    return item;
  }));
  const more = stations.length - NAMES_SHOWN;
  $("namesNote").textContent = !stations.length ? (STATIONS.length ? "" : "No list of station names is loaded.")
    : [more > 0 ? `and ${more} more` : "", use && `UK use: ${use.name}`].filter(Boolean).join(" · ");
}
