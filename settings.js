// "Save to file" and "Load from file": everything the page remembers in this browser, so it can be kept safe,
// moved to another browser or computer, or given to somebody else.
"use strict";

const SETTINGS_APP = "UV-K1 Control", SETTINGS_VERSION = 1;
const SETTINGS_MAX_BYTES = 2e6, SETTINGS_MAX_ITEMS = 1000;

let settingsToLoad = null;  // read from a file, waiting for an answer

// Lockouts for 10 minutes are left out, because they would be over by the time the file is used.
function settingsNow() {
  return {
    app: SETTINGS_APP, version: SETTINGS_VERSION, saved: new Date().toISOString(),
    favouriteBands: loadBands(),
    fmStations: fmList.map(({ units, name }) => ({ units, name })),
    lockouts: lockouts.filter(l => l.until === null).map(({ units, name }) => ({ units, name })),
    removedPresets: removedPresets(),
  };
}

const shortText = (text, longest) => typeof text === "string" ? text.trim().slice(0, longest) : "";
const inRange = (value, low, high) => Number.isInteger(value) && value >= low && value <= high;

// Turns a file's text into settings, taking only what the page understands. skipped: how many entries it didn't.
// A part that isn't in the file is null. Throws an error to show if it isn't a settings file.
function readSettings(text) {
  let file;
  try { file = JSON.parse(text); } catch {}
  if (file?.app !== SETTINGS_APP) throw new Error("That isn't a settings file from this page");
  if (!(file.version <= SETTINGS_VERSION)) throw new Error("That file is from a newer version of this page");
  let skipped = 0;
  const take = (list, clean, key) => {
    if (!Array.isArray(list)) return null;
    const kept = new Map();
    for (const entry of list) {
      const good = kept.size < SETTINGS_MAX_ITEMS ? clean(entry) : null;
      if (good && !kept.has(key(good))) kept.set(key(good), good); else skipped++;
    }
    return [...kept.values()];
  };
  const settings = {
    bands: take(file.favouriteBands, cleanBand, b => b.name.toLowerCase()),
    fm: take(file.fmStations, s => inRange(s?.units, FM_LOW, FM_HIGH) ? { units: s.units, name: shortText(s.name, 40) } : null, s => s.units),
    lockouts: take(file.lockouts, l => inRange(l?.units, ...RADIO_RANGE) ? { units: l.units, name: shortText(l.name, 80), until: null, sent: false } : null, l => l.units),
    removed: take(file.removedPresets, name => PRESETS.some(p => p.name === name) ? name : null, name => name),
  };
  return { ...settings, skipped };
}

// Adds a file's favourites to these. The same one twice is left out; a different one with a name in use gets a number.
function addBands(bands, extra) {
  const all = [...bands], added = [];
  for (const band of extra) {
    const same = b => JSON.stringify(cleanBand({ ...b, name: "x" })) === JSON.stringify(cleanBand({ ...band, name: "x" }));
    const base = band.name.replace(/ \(\d+\)$/, "");
    if (all.some(b => sameName(b.name.replace(/ \(\d+\)$/, ""), base) && same(b))) continue;
    let name = band.name;
    for (let n = 2; all.some(b => sameName(b.name, name)); n++) name = `${base.slice(0, 25)} (${n})`;
    all.push({ ...band, name });
    added.push(name);
  }
  return { all, added: added.length };
}

const counted = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

function describeSettings({ bands, fm: stations, lockouts: locked, skipped }) {
  const parts = [bands && counted(bands.length, "favourite band"), stations && counted(stations.length, "FM station"), locked && counted(locked.length, "lockout")].filter(Boolean);
  return `The file has ${parts.join(", ") || "nothing to load"}${skipped ? `. ${counted(skipped, "entry", "entries")} can't be used` : ""}.`;
}

function closeSettings() {
  settingsToLoad = null;
  $("fileAsk").hidden = true;
}

function useSettings(replace) {
  const { bands, fm: stations, lockouts: locked, removed } = settingsToLoad;
  closeSettings();
  try {
    let done;
    if (replace) {
      // Only the parts that are in the file.
      if (locked) {
        endLockouts([...lockouts], "now");
        lockouts = locked;
        saveLockouts();
      }
      if (removed) {
        localStorage.setItem(REMOVED_STORE, JSON.stringify(removed));
        showPresets();
      }
      if (stations) {
        fmList = stations;
        saveFmStations();
      }
      if (bands) storeBands(bands);
      done = "Loaded. Your lists are now the ones in the file";
    } else {
      const more = addBands(loadBands(), bands ?? []);
      const newStations = (stations ?? []).filter(s => !fmStation(s.units));
      const newLocks = (locked ?? []).filter(l => !lockouts.some(old => old.units === l.units && old.until === null));
      if (newLocks.length) {
        lockouts = [...lockouts.filter(old => !newLocks.some(l => l.units === old.units)), ...newLocks];
        saveLockouts();
      }
      if (newStations.length) {
        fmList.push(...newStations);
        saveFmStations();
      }
      if (more.added) storeBands(more.all);
      done = `Added ${counted(more.added, "favourite band")}, ${counted(newStations.length, "FM station")} and ${counted(newLocks.length, "lockout")}`;
    }
    showFm();
    sayBand(done);
  } catch {
    sayBand("The browser had no room to save all of that", false);
    $("bandDetails").hidden = true;
  }
}

async function openSettings(file) {
  closeSettings();
  try {
    if (file.size > SETTINGS_MAX_BYTES) throw new Error("That file is too big to be a settings file");
    settingsToLoad = readSettings(await file.text());
    $("fileText").textContent = `${describeSettings(settingsToLoad)} Add them to yours, or replace yours with them?`;
    $("fileAsk").hidden = false;
    sayBand("");
  } catch (error) {
    sayBand(error.message, false);
    $("bandDetails").hidden = true;  // that is about the radio
  }
}

$("fileSave").addEventListener("click", event => {
  event.currentTarget.blur();
  const settings = settingsNow(), now = new Date();
  const day = [now.getFullYear(), now.getMonth() + 1, now.getDate()].map(n => String(n).padStart(2, "0")).join("-");
  const name = `uv-k1-settings-${day}.json`;
  download(new Blob([JSON.stringify(settings, null, 1)], { type: "application/json" }), name);
  sayBand(`Saved ${counted(settings.favouriteBands.length, "favourite band")} and ${counted(settings.fmStations.length, "FM station")} to ${name}, in your downloads`);
});
$("fileLoad").addEventListener("click", event => {
  event.currentTarget.blur();
  $("fileChoice").value = "";  // so the same file can be chosen again
  $("fileChoice").click();
});
$("fileChoice").addEventListener("change", event => {
  if (event.target.files[0]) openSettings(event.target.files[0]);
});
$("fileAdd").addEventListener("click", () => useSettings(false));
$("fileReplace").addEventListener("click", () => useSettings(true));
$("fileCancel").addEventListener("click", () => {
  closeSettings();
  sayBand("Nothing was loaded");
});
