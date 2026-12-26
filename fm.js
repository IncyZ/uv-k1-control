// The FM radio panel: broadcast stations, tuned by pressing the keys of the radio's own FM radio. That is built in
// in the Service edition of the firmware and an app in Fusion. They look the same and differ in
// a few ways, noted below. Frequencies are in units of 0.1 MHz, as in the radio: 955 is 95.5 MHz.
"use strict";

const FM_OPEN_STORE = "uvk1-fm-open", FM_STORE = "uvk1-fm-stations";  // [{ units, name }], in this browser
const FM_LOW = 760, FM_HIGH = 1080;
const FM_BAND = [875, 1080];  // the right one of the radio's four for the UK
const FM_CHECK_MS = 100;
const FM_FOUND_MS = 1500;    // a seek that stays this long on one frequency has found a station
const FM_PAUSE_MS = 7000;    // the built-in FM radio comes back 5 s after a signal on the main frequency ends
const FM_CONFIRM_MS = 5000;  // how long "Scan & store" waits for its second click
// The parts of the band each national network keeps to, for a guess at a station without a name.
const FM_NETWORKS = [[881, 902, "BBC Radio 2"], [903, 924, "BBC Radio 3"], [925, 946, "BBC Radio 4"], [977, 998, "BBC Radio 1"], [999, 1019, "Classic FM"]];

const fmMhz = units => (units / 10).toFixed(1);
const fmGuess = units => FM_NETWORKS.find(([from, to]) => units >= from && units <= to)?.[2] ?? "";
// "95.5" to 955, or null if it isn't a frequency in the FM band.
function fmUnits(text) {
  const clean = text.trim().replace(",", ".").replace(/\s*mhz$/i, "");
  const units = Math.round(Number(clean) * 10);
  return /^\d+(\.\d+)?$/.test(clean) && units >= FM_LOW && units <= FM_HIGH ? units : null;
}

// ---- Reading the FM radio's screen ----

const isFmBand = band => !!band && band[0] === FM_BAND[0] && band[1] === FM_BAND[1];

// What the FM radio shows, or null if it isn't open or its screen is only half drawn.
// typed: the digits typed so far. scan: "one" (looking for the next station) or "all" (storing every one).
function readFm(screen) {
  if (!isFmRadio(screen)) return null;
  const line = fmLine(screen);
  if (!line) return null;
  const { runs } = findText(screen);
  const large = runs.find(r => r.cap === 14 && r.y >> 3 === 2)?.text ?? "";
  const channel = Number(line.match(/\(CH(\d\d)\)/)?.[1] ?? 0);
  const band = runs.find(r => r.x <= 3 && r.y >> 3 === 7)?.text.trim().match(/^([\d.]+)-(\d+)M$/);
  return {
    units: /^\d+\.\d$/.test(large) ? Math.round(Number(large) * 10) : null,
    typed: large.includes("-") ? large.replace(/\D/g, "") : "",
    stored: line.startsWith("MR"), channel,
    scan: line === "M-SCAN" ? "one" : line.startsWith("A-SCAN") ? "all" : "",
    found: Number(line.match(/^A-SCAN\((\d+)\)/)?.[1] ?? 0),
    asking: line.endsWith("?"),
    armed: statusShows(screen, F_KEY_ICON),
    band: band ? [Number(band[1]) * 10, Number(band[2]) * 10] : null,
  };
}

// The next key towards a goal, or null once it is reached. The goal is a frequency in units, "stored" (stepping
// through the radio's stations), "free" (any frequency), "band" (the right band set), or "scan all".
// Working it out afresh from the screen each time means a lost or late key puts itself right.
function fmNextKey(shown, goal) {
  const { units, typed, stored, scan, asking, armed, band } = shown;
  if (scan) return goal === "scan all" && scan === "all" ? null : KEY.STAR;  // stops it
  if (asking) return KEY.EXIT;
  const wanted = typeof goal === "number" ? String(goal).padStart(4, "0") : "";
  if (typed && (!wanted || stored || !wanted.startsWith(typed))) return KEY.EXIT;
  if (units === null && !typed) return KEY.EXIT;  // a channel number is half typed
  const withF = key => armed ? key : KEY.F;
  if ((goal === "scan all" || goal === "band") && band && !isFmBand(band)) return withF(KEY.N1);
  if (goal === "scan all") return withF(KEY.STAR);
  if (goal === "band") return armed ? KEY.F : null;
  if (stored !== (goal === "stored")) return withF(KEY.N3);
  if (wanted && units !== goal && band && (goal < band[0] || goal > band[1])) return withF(KEY.N1);
  if (armed) return KEY.F;  // a digit would be a function now
  if (!wanted || units === goal) return null;
  // The radio puts in the first 0 of a frequency below 100 MHz itself.
  return Number(typed || wanted[0] !== "0" ? wanted[typed.length] : wanted[1]);
}

class FmKeys {
  constructor(quick) {
    this.quick = quick;
    this.tuner = quick.tuner;
    this.steppedAt = -Infinity;
  }

  get slow() { return this.tuner.link.kind === "cable"; }

  async open() {
    await this.quick.fmRadio();
    return this.shown();
  }

  shown() {
    return this.tuner.until(readFm, "The FM radio's screen can't be read");
  }

  // Presses a key and waits for the screen to change. The FM app acts when a key is let go, about 0.3 s after it was
  // sent, except for the arrows: those act at once and must not be followed too soon.
  async press(key) {
    const { tuner } = this;
    // While it scans, the frequency changes by itself.
    const look = () => {
      const shown = readFm(tuner.link.frame.screen);
      return JSON.stringify(shown?.scan ? { ...shown, units: 0, found: 0 } : shown);
    };
    const before = look();
    await sleep(this.steppedAt + (this.slow ? 1000 : 450) - performance.now());
    await tuner.press(key);
    if (key === KEY.UP || key === KEY.DOWN) this.steppedAt = performance.now();
    // * both starts and stops a scan, so pressing it again while the first is only late would undo it.
    const patience = this.slow || key === KEY.STAR ? 3000 : RETRY_AFTER_MS;
    return tuner.until(() => look() !== before, "", patience).catch(tuner.unlessLost);
  }

  async reach(goal, problem) {
    const { tuner } = this;
    let retune = false;
    for (let i = 0, modeTries = 0; i < 40; i++) {
      if (!isFmRadio(this.quick.screen)) await this.open();
      const shown = await this.shown(), key = fmNextKey(shown, goal);
      if (key === null) {
        if (goal === "scan all") return this.shown();
        await sleep(this.slow ? 1000 : SETTLE_MS);  // a key that arrives late may still change it
        const now = readFm(this.quick.screen);
        if (!now || fmNextKey(now, goal) !== null) continue;
        if (!retune) return now;
        // The built-in FM radio only uses a new band once it tunes again, so step one way and back.
        retune = false;
        await this.press(KEY.UP);
        await this.press(KEY.DOWN);
        continue;
      }
      // With nothing stored the app stays on a frequency.
      if (goal === "stored" && key === KEY.N3 && ++modeTries > 3) break;
      if (key === KEY.N1 && shown.armed) retune = true;
      else if (key <= 9 && !shown.armed) retune = false;  // typing tunes it
      await this.press(key);
    }
    throw new Error(problem);
  }

  async tune(units) {
    if (link.app) return live.playFm(units);
    await this.open();
    this.tuner.onStep(`${fmMhz(units)} MHz`);
    await this.reach(units, `The radio didn't take ${fmMhz(units)} MHz. Try again`);
    return `Playing ${fmMhz(units)} MHz`;
  }

  // The FM app also moves to the start of each band it passes, so it is put back.
  async setBand() {
    const before = await this.open();
    if (isFmBand(before.band)) return "The FM band is already 87.5–108 MHz";
    const now = await this.reach("band", "The radio didn't change its FM band. Try again");
    if (!isFmBand(now.band)) throw new Error("The FM band can't be read off the radio's screen");
    const { units } = before;
    if (units >= FM_BAND[0] && units <= FM_BAND[1] && now.units !== units) await this.reach(units, `The band is set, but the radio didn't go back to ${fmMhz(units)} MHz`);
    return "FM band set to 87.5–108 MHz";
  }

  // The built-in FM radio still says it is scanning after it has found a station.
  async settle() {
    const { units } = await this.reach("free", "The radio didn't stop on the station");
    return `Found ${fmMhz(units ?? 0)} MHz`;
  }

  // Looks upwards for the next station. The radio carries on by itself, so this only starts it, or stops it.
  async seek() {
    const before = await this.open();
    // From a stored station, carry on from that one and not from the last free frequency.
    const goal = before.stored && before.units ? before.units : "free";
    const start = await this.reach(goal, "The radio didn't get ready to seek. Try again");
    if (before.scan) return "Stopped";
    for (let i = 0; i < 3; i++) {
      await this.tuner.press(KEY.STAR);
      const moved = await this.tuner.until(screen => {
        const now = readFm(screen);
        return now && (now.scan || now.units !== start.units);
      }, "").catch(this.tuner.unlessLost);
      if (moved) return "Looking for the next station. Click Seek again to stop";
    }
    throw new Error("The radio didn't start looking");
  }

  // Starts the radio's own scan, which replaces every station stored in it.
  async scanAll() {
    await this.open();
    await this.reach("scan all", "The radio didn't start its scan");
    return "Scanning the whole band. This takes about a minute";
  }

  // Steps through the stations stored in the radio, reading each off the screen. Resolves to their frequencies.
  async readStored() {
    const { tuner } = this;
    const before = await this.open();
    const first = await this.reach("stored", "The radio has no FM stations stored. Scan & store finds them");
    const found = new Map(), collect = now => { if (now?.stored && now.units) found.set(now.channel, now.units); };
    collect(first);
    let now = first;
    let again = false;  // after a lost or late key one may have been passed unseen, so go round once more
    for (let presses = 0, misses = 0; presses < 120 && misses < 3; presses++) {
      tuner.onStep(`reading station ${found.size}`);
      const was = now.channel;
      await sleep(this.steppedAt + (this.slow ? 1000 : 450) - performance.now());
      await tuner.press(KEY.UP);
      this.steppedAt = performance.now();
      const next = await tuner.until(screen => {
        const s = readFm(screen);
        collect(s);
        return s?.stored && s.channel !== was && s;
      }, "", this.slow ? 3000 : RETRY_AFTER_MS).catch(tuner.unlessLost);
      if (!next) { misses++; again = true; continue; }
      misses = 0;
      now = next;
      if (now.channel !== first.channel) continue;
      if (!again) break;
      again = false;
    }
    if (found.size > 1 && now.channel !== first.channel) throw new Error("Stopped before all the stations were read. Try again");
    if (!before.stored && !before.scan && before.units) await this.reach(before.units, "The stations were read, but the radio didn't go back to where it was");
    return [...found.values()];
  }
}

// ---- The panel ----

const fm = new FmKeys(quick);
let fmShown = null;       // what the FM app shows, or null when it is off
let fmCheck = 0;          // the timer of the next look at the screen
let fmSeeking = false;    // this page started a seek
let fmFound = 0;          // the timer that decides a seek has found something
let fmPaused = 0;         // when a signal on the main frequency last kept FM off, or 0
let fmStoring = false;    // the radio is on its Scan & store
let fmList = loadFmStations();

function loadFmStations() {
  try {
    const list = JSON.parse(localStorage.getItem(FM_STORE));
    if (Array.isArray(list)) return list.filter(s => Number.isInteger(s?.units) && typeof s.name === "string");
  } catch {}
  return Object.entries(FM_STATIONS).map(([mhz, name]) => ({ units: Math.round(mhz * 10), name })).sort((a, b) => a.units - b.units);
}

function saveFmStations() {
  fmList.sort((a, b) => a.units - b.units);
  localStorage.setItem(FM_STORE, JSON.stringify(fmList));
  showFmList();
}

const fmStation = units => fmList.find(s => s.units === units);

// Adds the frequencies that aren't listed yet. Resolves to how many that was.
function addFmStations(frequencies) {
  const added = [...new Set(frequencies)].filter(units => !fmStation(units));
  fmList.push(...added.map(units => ({ units, name: "" })));
  saveFmStations();
  return added.length;
}

function sayFm(text, ok = true) {
  $("fmStatus").textContent = text;
  $("fmStatus").classList.toggle("problem", !ok);
  $("fmDetails").hidden = ok;
}

// Called for every new screen. It looks a moment later, so that the last of several screens is never missed.
function checkFm() {
  fmCheck ||= setTimeout(() => {
    fmCheck = 0;
    const on = link.connected && link.frame && isFmRadio(link.frame.screen);
    const now = on ? readFm(link.frame.screen) ?? fmShown : null;
    const changed = JSON.stringify(now) !== JSON.stringify(fmShown), was = fmShown;
    fmShown = now;
    const receiving = link.connected && link.frame && link.frame.flags & FLAG.GREEN, wasPaused = !!fmPaused;
    if (now || tuner.busy || !link.connected) fmPaused = 0;
    else if (receiving && (was || fmPaused)) fmPaused = performance.now();
    else if (fmPaused && performance.now() - fmPaused > FM_PAUSE_MS) fmPaused = 0;
    if (fmPaused) setTimeout(checkFm, 1000);
    if (changed || wasPaused !== !!fmPaused) showFm();
    if (now?.scan !== "one") {
      clearTimeout(fmFound);
      fmFound = 0;
    } else if (fmSeeking && !tuner.busy && (!fmFound || was?.units !== now.units)) {
      clearTimeout(fmFound);
      fmFound = setTimeout(() => { fmFound = 0; if (fmShown?.scan === "one" && !tuner.busy) useFm("Seek", () => fm.settle()); }, FM_FOUND_MS);
    }
    if (was?.scan && now && !now.scan && !tuner.busy) {
      if (!fmStoring) sayFm(`Found ${fmMhz(now.units ?? was.units ?? 0)} MHz`);
      else if (now.stored) readFmStations();
      else sayFm("The radio found no stations", false);
    }
    if (!now?.scan) fmSeeking = false;
    if (now?.scan === "all") sayFm(`Scanning the band: ${now.found} stations found so far`);
    else fmStoring = false;
  }, FM_CHECK_MS);
}

// The station's name from the list, for the empty corner at the bottom right of the radio's FM screen.
function fmLabel() {
  const text = fmShown?.units && !fmShown.scan && !fmShown.asking ? fmStation(fmShown.units)?.name : "";
  return text ? [{ text, x: 54, y: 56, width: 73, cap: 7, weight: 600, align: "right", shrink: true }] : [];
}

function showFm() {
  const units = fmShown?.units ?? null;
  $("fmPower").classList.toggle("on", !!fmShown);
  $("fmPower").textContent = fmShown ? "Turn off" : "Turn on";
  $("fmBand").classList.toggle("right", isFmBand(fmShown?.band));
  $("fmBand").classList.toggle("wrong", !!fmShown?.band && !isFmBand(fmShown.band));
  $("fmBand").textContent = isFmBand(fmShown?.band) ? "87.5–108M ✓" : "Set 87.5–108M";
  $("fmMhz").textContent = !fmShown ? (fmPaused ? "Paused" : "Off") : units ? `${fmMhz(units)} MHz` : fmShown.typed ? "Typing…" : "–";
  const name = units && !fmShown.scan ? fmStation(units)?.name || fmGuess(units) : "";
  $("fmName").textContent = fmPaused ? "Signal on the main frequency" : fmShown?.scan ? "Looking for stations…" : name && !fmStation(units)?.name ? `${name} ?` : name;
  $("fmState").textContent = [$("fmMhz").textContent, units ? name : ""].filter(Boolean).join(" · ");
  $("fmState").classList.toggle("on", !!fmShown);
  for (const item of $("fmList").children) item.classList.toggle("on", !!units && !fmShown.scan && item.dataset.units === String(units));
  updateButtons();
  update();  // the name on the radio's screen
}

function editFmName(station, item) {
  const input = document.createElement("input");
  input.value = station.name || fmGuess(station.units);
  input.maxLength = 40;
  input.setAttribute("aria-label", `Name of ${fmMhz(station.units)} MHz`);
  let finished = false;
  const finish = save => {
    if (finished) return;
    finished = true;
    if (save) station.name = input.value.trim();
    saveFmStations();
  };
  input.addEventListener("keydown", event => {
    if (event.key === "Enter" || event.key === "Escape") finish(event.key === "Enter");
  });
  input.addEventListener("blur", () => finish(true));
  item.replaceChildren(input);
  input.select();
  input.focus();
}

function showFmList() {
  const make = (tag, className, text, title) => {
    const element = document.createElement(tag);
    element.className = className;
    element.textContent = text;
    if (title) { element.title = title; element.setAttribute("aria-label", title); }
    return element;
  };
  $("fmList").replaceChildren(...fmList.map(station => {
    const mhz = fmMhz(station.units), item = document.createElement("li");
    item.dataset.units = station.units;
    const play = make("button", "play", "");
    const guess = fmGuess(station.units);
    play.append(make("span", "mhz", mhz), make("span", station.name ? "name" : "name guess", station.name || (guess ? `${guess} ?` : "No name yet")));
    play.addEventListener("click", () => { play.blur(); useFm(`${mhz} MHz`, () => fm.tune(station.units)); });
    const edit = make("button", "edit", "✎", `Rename ${mhz}`);
    edit.addEventListener("click", () => editFmName(station, item));
    const remove = make("button", "remove", "×", `Remove ${mhz} from this list. The radio keeps it`);
    remove.addEventListener("click", () => { fmList = fmList.filter(s => s !== station); saveFmStations(); });
    item.append(play, edit, remove);
    return item;
  }));
  $("fmCount").textContent = fmList.length ? `${fmList.length} station${fmList.length === 1 ? "" : "s"}, click to listen` : "No stations yet";
  showFm();
}

async function useFm(name, action) {
  if (tuner.busy) return null;
  releaseAll();
  sayFm(`${name}…`);
  tuner.onStep = step => sayFm(`${name}: ${step}`);
  let value;
  const pending = (link.app ? runLive : job => tuner.run(job))(async () => { value = await action(); return typeof value === "string" ? value : ""; });
  updateButtons();
  const result = await pending;
  updateButtons();
  sayFm(result.text, result.ok);
  return result.ok ? value : null;
}

async function readFmStations() {
  const found = await useFm("Read from radio", () => fm.readStored());
  if (!found) return;
  const added = addFmStations(found);
  sayFm(`${found.length} stations in the radio, ${added || "none"} new to this list`);
}

// The station before or after the one playing, round the ends of the list.
function fmNeighbour(up) {
  const units = fmShown?.units ?? 0;
  const past = up ? fmList.find(s => s.units > units) : fmList.findLast(s => s.units < units);
  return past ?? fmList.at(up ? 0 : -1);
}

function stepFmList(up) {
  const station = fmNeighbour(up);
  if (station) useFm(`${fmMhz(station.units)} MHz`, () => fm.tune(station.units));
}

function nudgeFm(by) {
  const units = Math.min(FM_HIGH, Math.max(FM_LOW, (fmShown?.units ?? 0) + by));
  if (fmShown?.units) useFm(`${fmMhz(units)} MHz`, () => fm.tune(units));
}

// The first click only asks, because the radio forgets its stored stations.
let fmConfirm = 0;
function askScanAll(reset = false) {
  const button = $("fmScan"), sure = !!fmConfirm && !reset;
  clearTimeout(fmConfirm);
  fmConfirm = 0;
  button.classList.toggle("sure", !sure && !reset);
  button.textContent = sure || reset ? "Scan & store" : "Click again";
  if (reset) return;
  if (!sure) {
    sayFm("This replaces the stations stored in the radio with what it finds now. Your list here is kept. Click again to go ahead");
    fmConfirm = setTimeout(() => { askScanAll(true); sayFm(""); }, FM_CONFIRM_MS);
    return;
  }
  useFm("Scan & store", async () => {
    const text = await fm.scanAll();
    fmStoring = true;
    return text;
  });
}

const FM_BUTTONS = {
  fmPower: () => useFm(fmShown ? "Turn off" : "Turn on", async () => {
    if (link.app) { if (fmShown) live.again(); else await stepFmList(true); return ""; }
    if (fmShown) { await quick.main(); return "FM radio off"; }
    await fm.open();
    return "FM radio on";
  }),
  fmPrevious: () => stepFmList(false),
  fmNext: () => stepFmList(true),
  fmSeek: () => useFm("Seek", async () => {
    const text = await fm.seek();
    fmSeeking = text !== "Stopped";
    checkFm();
    return text;
  }),
  fmBand: () => useFm("FM band", () => fm.setBand()),
  fmDown: () => nudgeFm(-1),
  fmUp: () => nudgeFm(1),
  fmScan: () => askScanAll(),
  fmRead: () => readFmStations(),
  fmAdd: () => {
    const { units } = fmShown ?? {};
    if (!units || fmStation(units)) return;
    addFmStations([units]);
    editFmName(fmStation(units), $("fmList").querySelector(`[data-units="${units}"]`));
  },
};
const FM_ON_RADIO = ["fmSeek", "fmBand", "fmRead", "fmScan"];  // these close KScope first
for (const [id, action] of Object.entries(FM_BUTTONS)) {
  $(id).addEventListener("click", () => {
    $(id).blur();  // so Enter goes to the radio afterwards
    if (link.app && FM_ON_RADIO.includes(id)) leaveApp(action); else action();
  });
}
$("fmTune").addEventListener("submit", event => {
  event.preventDefault();
  const units = fmUnits($("fmInput").value);
  if (!units) { sayFm(`Type a frequency from ${fmMhz(FM_LOW)} to ${fmMhz(FM_HIGH)} MHz`, false); $("fmDetails").hidden = true; return; }
  $("fmInput").blur();
  useFm(`${fmMhz(units)} MHz`, () => fm.tune(units)).then(done => { if (done) $("fmInput").value = ""; });
});
$("fmDetails").addEventListener("click", saveDetails);
showFmList();

$("fmOpen").open = localStorage.getItem(FM_OPEN_STORE) === "1";
$("fmOpen").addEventListener("toggle", () => localStorage.setItem(FM_OPEN_STORE, $("fmOpen").open ? "1" : "0"));
