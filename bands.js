// The list of favourite bands, beside the radio's screen. Each one is what the spectrum showed when it was saved.
"use strict";

const BANDS_STORE = "uvk1-saved-bands";  // [{ name, from, count, step, mode, listen, squelch, live }], in this browser. squelch is that of the radio's own spectrum, live that of the live spectrum, which has other levels

// A band with only the parts the page knows, or null if the radio couldn't be put on it. It may come from somebody else's file.
function cleanBand(band) {
  const { name, from, count, step, mode, listen, squelch, live: own } = band ?? {};
  const known = typeof name === "string" && name.trim() && typeof from === "string" && /^\d{2,4}\.\d{1,5}$/.test(from) && Number(from) * 1e5 >= RADIO_RANGE[0]
    && SPECTRUM_COUNTS.includes(count) && SPECTRUM_STEPS.includes(step) && Number(from) * 1e5 <= RADIO_RANGE[1]
    && ["FM", "AM", "USB"].includes(mode) && Object.values(MAIN_WIDTHS).includes(listen);
  if (!known || !(squelch?.auto === true || Number.isInteger(squelch?.level))) return null;
  return { name: name.trim().slice(0, 30), from, count, step, mode, listen,
    squelch: squelch.auto ? { auto: true, sense: SENSES.includes(squelch.sense) ? squelch.sense : null } : { auto: false, level: squelch.level },
    ...(own?.auto === true && Number.isInteger(own.margin) ? { live: { auto: true, margin: own.margin } } : Number.isInteger(own?.level) ? { live: { auto: false, level: own.level } } : {}) };
}

// What is saved over a band keeps the squelch of the other spectrum.
const mergeBand = (old, read) => ({ ...old, ...read, ...(read.live && old ? { squelch: old.squelch } : {}) });

function loadBands() {
  try {
    const bands = JSON.parse(localStorage.getItem(BANDS_STORE) ?? "[]");
    return Array.isArray(bands) ? bands.map(cleanBand).filter(Boolean) : [];
  } catch {
    return [];
  }
}

const SURE_MS = 5000;         // how long a button waits for its second click
const DOUBLE_CLICK_MS = 300;  // a second click sooner than this was a double-click, not an answer
let notSure = () => {};       // puts back the button that is waiting

let bandToSave = null;  // read from the radio, waiting for a name

const sameName = (a, b) => a.toLowerCase() === b.toLowerCase();

function storeBands(bands) {
  localStorage.setItem(BANDS_STORE, JSON.stringify(bands));
  showBands();
}

// "144.2–145.8 · FM 128x 12.5k · 25k wide · squelch -118". The squelch is that of the spectrum it opens now.
function bandDetails(band) {
  const { auto, sense, level } = link.app ? band.live?.auto ? { auto: true, sense: `${band.live.margin} dB` } : { auto: false, level: `manual ${band.live?.level ?? OPENING_LINE} dBm` } : band.squelch;
  return [bandRange(band), `${band.mode} ${band.count}x ${Number(band.step)}k`, `${band.listen}k wide`,
    `squelch ${auto ? `auto${sense ? ` ${sense}` : ""}` : level}`].join(" · ");
}

function sayBand(text, ok = true) {
  $("bandStatus").textContent = text;
  $("bandStatus").classList.toggle("problem", !ok);
  $("bandDetails").hidden = ok;
}

// Makes a button act only on a second click. question: what it says in between; hint: what the line above the list says.
function askTwice(button, question, hint, action) {
  const text = button.textContent, label = button.getAttribute("aria-label");
  let askedAt = null;
  button.addEventListener("click", () => {
    button.blur();
    if (askedAt !== null && performance.now() - askedAt < DOUBLE_CLICK_MS) return;
    const sure = askedAt !== null;
    notSure();
    if (sure) return action();
    askedAt = performance.now();
    button.textContent = question;
    button.setAttribute("aria-label", hint);
    button.classList.add("sure");
    sayBand(hint);
    const reset = () => {
      clearTimeout(timer);
      askedAt = null;
      button.textContent = text;
      button.setAttribute("aria-label", label);
      button.classList.remove("sure");
      if ($("bandStatus").textContent === hint) sayBand("");
      notSure = () => {};
    };
    const timer = setTimeout(reset, SURE_MS);
    notSure = reset;
  });
}

function showBands() {
  notSure();
  const make = (className, text, title) => {
    const button = document.createElement("button");
    button.className = className;
    button.textContent = text;
    if (title) { button.title = title; button.setAttribute("aria-label", title); }
    return button;
  };
  const bands = loadBands();
  $("bandList").replaceChildren(...bands.map(band => {
    const { name } = band, item = document.createElement("li");
    const play = make("play radio", name), details = document.createElement("small");
    details.textContent = bandDetails(band);
    play.append(details);
    play.addEventListener("click", () => { play.blur(); useQuick(name, keys => keys.band(band), play, sayBand); });
    const over = make("over radio", "Save over", `Save what the spectrum shows now over ${name}`);
    askTwice(over, "Click again", `Click again to save over ${name}`, () => useQuick(name, keys => saveOver(keys, name), over, sayBand));
    const edit = make("edit", "✎", `Rename ${name}`);
    edit.addEventListener("click", () => renameBand(name, item));
    const remove = make("remove", "×", `Remove ${name}`);
    askTwice(remove, "Delete?", `Click again to delete ${name}`, () => {
      storeBands(loadBands().filter(b => b.name !== name));
      sayBand(`Removed ${name}`);
    });
    item.append(play, over, edit, remove);
    return item;
  }));
  $("bandList").hidden = !bands.length;
  $("bandHelp").hidden = !!bands.length;
  updateButtons();
}

async function saveOver(keys, name) {
  const read = await keys.readBand(true), band = { ...mergeBand(loadBands().find(b => b.name === name), read), name };
  storeBands(loadBands().map(b => b.name === name ? band : b));
  return `Saved over ${name}: ${bandDetails(band)}`;
}

function renameBand(name, item) {
  const input = document.createElement("input");
  input.value = name;
  input.maxLength = 30;
  input.setAttribute("aria-label", `Name of ${name}`);
  let finished = false;
  const finish = save => {
    if (finished) return;
    finished = true;
    const wanted = input.value.trim(), bands = loadBands();
    if (!save || !wanted || wanted === name) return showBands();
    if (bands.some(b => b.name !== name && sameName(b.name, wanted))) {
      showBands();
      return sayBand(`There is already a ${wanted}`, false);
    }
    storeBands(bands.map(b => b.name === name ? { ...b, name: wanted } : b));
    sayBand(`Renamed ${name} to ${wanted}`);
  };
  input.addEventListener("keydown", event => {
    if (event.key === "Enter" || event.key === "Escape") finish(event.key === "Enter");
  });
  input.addEventListener("blur", () => finish(true));
  item.replaceChildren(input);
  input.select();
  input.focus();
}

function closeBandForm() {
  bandToSave = null;
  $("bandForm").hidden = true;
  $("bandName").blur();  // so the keyboard works the radio again
}

// "Save band + settings". Reads the radio, then asks for a name.
async function askBandName(keys) {
  closeBandForm();
  const band = await keys.readBand();
  bandToSave = band;
  $("bandForm").hidden = false;
  $("bandName").value = bandRange(band);
  $("bandName").focus();
  $("bandName").select();
  return `${bandDetails(band)}. Type a name, then click Save`;
}
$("saveBand").addEventListener("click", event => {
  event.currentTarget.blur();
  useQuick("Reading the radio", askBandName, event.currentTarget, sayBand);
});

$("bandForm").addEventListener("submit", event => {
  event.preventDefault();
  if (!bandToSave) return;
  const typed = $("bandName").value.trim() || bandRange(bandToSave), bands = loadBands();
  const at = bands.findIndex(b => sameName(b.name, typed)), name = bands[at]?.name ?? typed;
  const band = { ...mergeBand(bands[at], bandToSave), name };
  if (at < 0) bands.push(band); else bands[at] = band;
  closeBandForm();
  storeBands(bands);
  sayBand(at < 0 ? `Saved ${name}` : `Saved over ${name}`);
});
function cancelBand() {
  closeBandForm();
  sayBand("Not saved");
}
$("bandName").addEventListener("keydown", event => { if (event.key === "Escape") cancelBand(); });
$("bandCancel").addEventListener("click", cancelBand);
$("bandDetails").addEventListener("click", saveDetails);

showBands();
