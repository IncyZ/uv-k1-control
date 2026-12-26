// The page: live screen, keypad and keyboard shortcuts.
"use strict";

const MADE_FOR = ["F4HWN v8.0.0", "F4HWN v7.0.0"];  // the firmware this page is set up for, and one it also works with
const LONG_PRESS_MS = 500;
const NAMES_ROOM = 236;  // height kept free below the screen for a full list of station names
const ARROWS_BESIDE_NAMES = 1150;  // narrower screens have the arrow buttons above the names
const SMALLEST_FOR_CONTROLS = 0.78;  // how far the screen may shrink so that its controls fit beside it
const FRAME = 12;  // width of the border around the screen, as in style.css
const $ = id => document.getElementById(id);

// [label, hint, key, columns it spans], in reading order. Each row is 4 columns.
const KEYPAD = [
  ["MENU", "", KEY.MENU], ["▲", "", KEY.UP], ["▼", "", KEY.DOWN], ["EXIT", "", KEY.EXIT],
  ["1", "Band", KEY.N1], ["2", "A/B", KEY.N2], ["3", "VFO/MR", KEY.N3], ["*", "Scan", KEY.STAR],
  ["4", "FC", KEY.N4], ["5", "Spectrum", KEY.N5], ["6", "H/L", KEY.N6], ["0", "FM", KEY.N0],
  ["7", "Apps / VOX", KEY.N7], ["8", "R", KEY.N8], ["9", "Call", KEY.N9], ["#", "F / Lock", KEY.F],
  ["SIDE 1", "F1", KEY.SIDE1, 2], ["SIDE 2", "F2", KEY.SIDE2, 2],
];

const SHORTCUTS = {
  Enter: KEY.MENU, m: KEY.MENU, Escape: KEY.EXIT, Backspace: KEY.EXIT,
  ArrowUp: KEY.UP, ArrowLeft: KEY.DOWN, ArrowDown: KEY.DOWN, ArrowRight: KEY.UP,
  "*": KEY.STAR, "#": KEY.F, f: KEY.F, F1: KEY.SIDE1, F2: KEY.SIDE2, "[": KEY.SIDE1, "]": KEY.SIDE2,
};
for (let n = 0; n <= 9; n++) SHORTCUTS[n] = n;

const link = new RadioLink(update);
const tuner = new Tuner(link);
const strength = new StrengthReader(tuner, () => !held.size && !link.keys.length, () => !!heard?.now && meterFits(findText(link.frame.screen).runs));
const buttons = new Map();  // key -> button
const held = new Map();     // key -> long-press timer, or null once sent
const pcKeys = new Map();   // physical PC key -> radio key
let drawQueued = false;
let lastCount = 0;
let wasUsable = null;

link.idle = () => !tuner.busy && !held.size;
link.still = () => !!link.frame && isFmRadio(link.frame.screen);
link.inApp = () => link.still() || (!!link.frame && isSpectrum(link.frame.screen));

// ---- Screen ----

const isFull = () => document.fullscreenElement === $("screenBox");

function toggleFull() {
  if (document.fullscreenElement) document.exitFullscreen();
  else $("screenBox").requestFullscreen().catch(() => {});
}

const receiving = () => link.connected && !!link.frame && !!(link.frame.flags & FLAG.GREEN);

function draw() {
  drawQueued = false;
  // Whole device pixels only, slightly taller than wide like the real display.
  const dpr = window.devicePixelRatio || 1;
  const box = $("screenBox");
  const full = isFull();
  const top = box.getBoundingClientRect().top + window.scrollY;
  const roomX = (box.clientWidth - 2 * FRAME) * dpr, below = full ? 0 : top + 20 + Math.min(NAMES_ROOM, window.innerHeight / 4);
  const groups = !full && $("groups").offsetHeight;  // the buttons for a sweep of channels
  const roomY = Math.max(200, window.innerHeight - 2 * FRAME - below - (groups ? groups + 12 : 0)) * dpr;
  const largest = Math.max(1, Math.floor(Math.min(roomX / WIDTH, roomY * 6 / (HEIGHT * 7))));
  const withControls = Math.floor((roomX - 2 * SIDE_TIGHT * dpr) / WIDTH);
  const fits = Math.round(withControls * 7 / 6) / dpr >= LOWEST_DOT;
  const unitX = !full && fits && withControls >= largest * SMALLEST_FOR_CONTROLS ? Math.min(largest, withControls) : largest;
  const unitY = Math.max(1, Math.round(unitX * 7 / 6));
  const canvas = $("screen");
  if (link.app) placeLive(unitX, unitY, dpr);
  paint(canvas, link.frame ? link.frame.screen : new Uint8Array(SCREEN_BYTES), unitX, unitY, fmLabel(), receiving());
  canvas.style.width = `${canvas.width / dpr}px`;
  canvas.style.height = `${canvas.height / dpr}px`;
  const width = canvas.width / dpr + 2 * FRAME;
  $("under").style.width = `${width}px`;
  placeControls(box.clientWidth, width, unitX / dpr, unitY / dpr);
  $("under").classList.toggle("narrow", width < ARROWS_BESIDE_NAMES);
  canvas.classList.toggle("stale", !link.connected);
}

// The radio doesn't say which edition it has, Service or Fusion.
function showFirmware() {
  const version = link.connected ? link.firmware : null, same = MADE_FOR.includes(version), label = $("radioFirmware");
  const text = !version ? "" : same ? `Your radio has ${version.split(" ").pop()} ✓` : `Your radio has ${version}, so some buttons may not work`;
  if (label.textContent === text) return;
  label.textContent = text;
  label.title = same ? "The radio doesn't say if it is the Service or Fusion edition" : `This page is made for ${MADE_FOR.join(" and ")}`;
  label.classList.toggle("differs", !same);
  label.hidden = !version;
}

function update() {
  if (link.frame && !link.app) checkHeard(link.frame);  // not in draw(), which stops while the tab is in the background
  if (!link.app) checkFm();
  if (link.frame && !link.app) arrows.check(link.frame.screen);
  if (link.frame) strength.check(receiving());
  if (!drawQueued) {
    drawQueued = true;
    requestAnimationFrame(draw);
  }
  const flags = link.connected && link.frame ? link.frame.flags : 0;
  const status = link.status + (flags & FLAG.SLEEP ? " (radio asleep)" : "");
  if ($("status").textContent !== status) $("status").textContent = status;
  $("status").classList.toggle("on", link.connected || !!link.app);
  showFirmware();
  $("tx").classList.toggle("on", !!(flags & FLAG.RED));
  $("rx").classList.toggle("on", !!(flags & FLAG.GREEN) || (!!link.app && live.open));
  $("connect").disabled = link.connected || !!link.app || !("serial" in navigator);
  $("disconnect").disabled = !link.running;
  $("kind").disabled = link.running;
  $("save").disabled = !link.frame && !link.app;
  const usable = link.connected || !!link.app;
  if (!usable) releaseAll();
  if (wasUsable !== usable) {
    wasUsable = usable;
    for (const button of buttons.values()) button.disabled = !usable;
    updateButtons();
  }
}

function saveScreenshot() {
  if (!link.frame && !link.app) return;
  const canvas = link.app ? $("live") : document.createElement("canvas");
  if (!link.app) paint(canvas, link.frame.screen, 6, 7, fmLabel(), receiving());
  canvas.toBlob(blob => download(blob, `uvk1-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-")}.png`));
}

function download(blob, name) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

// ---- Keys: short press is sent on release, long press once the hold time passes ----

// To the radio, or to the live spectrum while KScope runs there.
function sendKey(key, long) {
  if (link.app) liveKey(key, long); else if (!strength.beforeKey(key, long)) link.press(arrows.forRadio(key, link.frame.screen), long);
}

function press(key) {
  if ((!link.connected && !link.app) || tuner.busy || held.has(key)) return;
  buttons.get(key).classList.add("down");
  held.set(key, setTimeout(() => {
    held.set(key, null);
    sendKey(key, true);
  }, LONG_PRESS_MS));
}

function release(key, send = true) {
  if (!held.has(key)) return;
  const timer = held.get(key);
  held.delete(key);
  buttons.get(key).classList.remove("down");
  if (timer !== null) {
    clearTimeout(timer);
    if (send) sendKey(key, false);
  }
}

function releaseAll() {
  pcKeys.clear();
  for (const key of [...held.keys()]) release(key, false);
}

for (const [label, hint, key, span = 1] of KEYPAD) {
  const button = document.createElement("button");
  button.append(label);
  if (hint) {
    const small = document.createElement("small");
    small.textContent = hint;
    button.append(small);
  }
  if (key === KEY.MENU) button.className = "menu";
  if (key === KEY.EXIT) button.className = "exit";
  if (span > 1) button.className = "side";
  button.tabIndex = -1;  // the keyboard has its own shortcuts
  button.addEventListener("pointerdown", event => {
    if (event.button !== 0) return;
    event.preventDefault();
    button.setPointerCapture(event.pointerId);
    press(key);
  });
  button.addEventListener("pointerup", () => release(key));
  button.addEventListener("pointercancel", () => release(key, false));
  button.addEventListener("contextmenu", event => event.preventDefault());
  buttons.set(key, button);
  $("keypad").append(button);
}

document.addEventListener("keydown", event => {
  if (event.ctrlKey && event.key.toLowerCase() === "s") {
    event.preventDefault();
    saveScreenshot();
    return;
  }
  if (event.ctrlKey || event.altKey || event.metaKey || (!link.connected && !link.app) || document.querySelector("dialog[open]")) return;
  if (event.key === "Escape" && document.fullscreenElement) return;  // leaves full screen, and isn't EXIT then
  // Leave typing, and Enter on a button the user tabbed to, to the page.
  if (event.target.closest("input, select")) return;
  if (event.key === "Enter" && event.target.closest("button, summary")) return;
  let key = SHORTCUTS[event.key.length === 1 ? event.key.toLowerCase() : event.key];
  if (key === undefined) return;
  if (/^Arrow(Left|Right)$/.test(event.key) && !link.app && link.frame && inRadioList(link.frame.screen)) key = otherArrow(key);  // left is back
  event.preventDefault();
  if (event.repeat || pcKeys.has(event.code)) return;
  pcKeys.set(event.code, key);
  press(key);
});

document.addEventListener("keyup", event => {
  const key = pcKeys.get(event.code);
  if (key === undefined) return;
  event.preventDefault();
  pcKeys.delete(event.code);
  release(key);
});

window.addEventListener("blur", releaseAll);
window.addEventListener("resize", update);
document.addEventListener("fullscreenchange", update);

// ---- Start ----

$("fullScreen").addEventListener("click", event => {
  event.currentTarget.blur();
  toggleFull();
});
$("screen").addEventListener("dblclick", toggleFull);
$("save").addEventListener("click", event => {
  event.currentTarget.blur();
  saveScreenshot();
});
const KIND_STORE = "uvk1-connection";
if (localStorage.getItem(KIND_STORE) === "cable") $("kind").value = link.kind = "cable";
$("kind").addEventListener("change", event => {
  link.kind = event.target.value;
  localStorage.setItem(KIND_STORE, link.kind);
  event.target.blur();
});

$("connect").addEventListener("click", event => {
  event.currentTarget.blur();  // so Enter goes to the radio, not this button
  link.connect(true);
});
$("disconnect").addEventListener("click", event => {
  event.currentTarget.blur();
  // Leaves the squelch as the user had it. If that doesn't work it is done after the next Connect.
  tuner.run(() => {}).finally(() => link.disconnect());
});

setInterval(() => { if (link.frame) strength.check(receiving()); }, 200);
setInterval(() => {
  $("fps").textContent = link.connected ? `${link.frameCount - lastCount} fps` : "";
  lastCount = link.frameCount;
}, 1000);
