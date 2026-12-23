// Band buttons below the keypad's help text. Each shows one band on the radio's spectrum screen.
"use strict";

// from is the left edge in MHz, step in kHz; from + count x step is the right edge.
// listen is the listening bandwidth in kHz; without it the radio keeps the one it has.
const PRESETS = [
  { name: "2 m amateur", from: "144.2", count: 128, step: "12.50", mode: "FM", listen: "12.5", about: "Simplex and repeaters, centred on 145.000" },
  { name: "70 cm amateur", from: "433.0", count: 128, step: "12.50", mode: "FM" },
  { name: "4 m amateur", from: "70.0", count: 64, step: "6.25", mode: "FM", about: "UK" },
  { name: "Marine ships", from: "156.0", count: 128, step: "12.50", mode: "FM", listen: "25", about: "Channel 16 is 156.800" },
  { name: "Marine coast", from: "160.6", count: 64, step: "25.00", mode: "FM", about: "Coastguard, coast stations" },
  { name: "PMR446", from: "446.0", count: 32, step: "6.25", mode: "FM", about: "Licence-free walkie-talkies" },
  { name: "Weather sats", from: "137.0", count: 128, step: "6.25", mode: "FM", listen: "25", about: "Weather satellites" },
  { name: "Mil air UHF", from: "240.0", count: 128, step: "25.00", mode: "AM", about: "Military air. 243.000 is the guard frequency" },
  { name: "CB 27 MHz", from: "27.60", count: 64, step: "6.25", mode: "FM" },
];
const REMOVED_STORE = "uvk1-removed-presets";  // names, in this browser

// "134.000–135.066"
function presetRange({ from, count, step }) {
  const digits = Math.min(3, from.split(".")[1].length);
  return `${Number(from).toFixed(digits)}–${(Number(from) + count * Number(step) / 1000).toFixed(digits)}`;
}

function removedPresets() {
  try {
    const names = JSON.parse(localStorage.getItem(REMOVED_STORE) ?? "[]");
    return Array.isArray(names) ? names : [];
  } catch {
    return [];
  }
}

function sayPreset(text, ok = true) {
  $("presetStatus").textContent = text;
  $("presetStatus").classList.toggle("problem", !ok);
  $("presetDetails").hidden = ok;
}

function updatePresets() {
  const off = tuner.busy || !link.connected;
  for (const button of document.querySelectorAll(".preset .tune, #quick button, #bands .radio, #fm .radio, #fmList .play")) button.disabled = off;
  for (const button of document.querySelectorAll(".move, .nudge")) button.disabled = off && !(tuner.moving && link.connected);
  for (const button of document.querySelectorAll("#fm .playing")) button.disabled = off || !$("fmPower").classList.contains("on");
}

async function usePreset(preset, button) {
  if (tuner.busy) return;
  releaseAll();
  sayPreset(preset.name);
  tuner.onStep = step => sayPreset(`${preset.name}: ${step}`);
  button.classList.add("down");
  const pending = tuner.showSpectrum(preset);
  updatePresets();
  const result = await pending;
  button.classList.remove("down");
  updatePresets();
  sayPreset(result.ok ? `${preset.name}: ${result.text}` : result.text, result.ok);
}

function showPresets() {
  const removed = removedPresets();
  $("presets").replaceChildren(...PRESETS.filter(p => !removed.includes(p.name)).map(preset => {
    const item = document.createElement("div");
    item.className = "preset";
    const tune = document.createElement("button");
    tune.className = "tune";
    const details = [presetRange(preset), `${preset.mode} ${preset.count}x ${Number(preset.step)}k`];
    tune.append(preset.name, ...details.map(text => {
      const hint = document.createElement("small");
      hint.textContent = text;
      return hint;
    }));
    if (preset.about) tune.title = preset.about;
    tune.addEventListener("click", () => {
      tune.blur();  // so Enter goes to the radio afterwards
      usePreset(preset, tune);
    });
    const remove = document.createElement("button");
    remove.className = "remove";
    remove.textContent = "×";
    remove.setAttribute("aria-label", `Remove ${preset.name}`);
    remove.addEventListener("click", () => {
      localStorage.setItem(REMOVED_STORE, JSON.stringify([...removedPresets(), preset.name]));
      showPresets();
    });
    item.append(tune, remove);
    return item;
  }));
  const heading = document.createElement("h2");
  heading.textContent = "Amateur, marine and other bands (MHz)";
  $("presets").querySelector(".preset")?.before(heading);  // none if all the buttons were removed
  $("restorePresets").hidden = !PRESETS.some(p => removed.includes(p.name));
  updatePresets();
}

function saveDetails(event) {
  event.currentTarget.blur();
  download(new Blob([tuner.log.join("\n")], { type: "text/plain" }), "preset-details.txt");
}
$("presetDetails").addEventListener("click", saveDetails);

$("restorePresets").addEventListener("click", event => {
  event.currentTarget.blur();
  localStorage.removeItem(REMOVED_STORE);
  showPresets();
});

showPresets();
