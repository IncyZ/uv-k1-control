// The buttons around the radio's screen while the spectrum is open: arrows under the graph that move it down or up,
// and controls beside the settings at the top corners.
"use strict";

const MOVES = [-1, -0.5, -0.1, 0.1, 0.5, 1];  // MHz, from left to right

const clicks = [];  // { what, by } not sent yet. Clicks while the radio is still busy with the last one wait here

function sayMove(text, ok = true) {
  $("moveStatus").textContent = ok ? "" : text;  // the graph itself shows when it worked
  sayQuick(text, ok);
}

// The clicks on the arrows up to the next one on something else, added up, in units of 10 Hz.
function takeMoves() {
  let units = 0;
  while (clicks[0]?.what === "move") units += Math.round(clicks.shift().by * 1e5);
  return units;
}

// The next click if it is on the number or size of the steps, or null.
function takeResize() {
  return ["count", "step"].includes(clicks[0]?.what) ? clicks.shift() : null;
}

// The clicks on the squelch arrows up to the next one on something else, added up, in dB.
function takeSquelch() {
  let by = 0;
  while (clicks[0]?.what === "squelch") by += clicks.shift().by;
  return by;
}

async function sendClicks(keys) {
  let text = "";
  while (clicks.length) {
    if (clicks[0].what === "move") text = await keys.move(takeMoves);
    else if (["count", "step"].includes(clicks[0].what)) text = await keys.resize(takeResize);
    else if (clicks[0].what === "squelch") text = await keys.shiftSquelch(takeSquelch);
    else if (clicks[0].what === "auto") { clicks.shift(); text = await keys.squelchMode(); }
    else if (clicks[0].what === "sense") { clicks.shift(); text = await keys.nextSense(); }
    else if (clicks[0].what === "jump") text = await keys.jumpSize(clicks.shift().by);
    else {
      const { what, by } = clicks.shift();
      text = await keys.nudge(what, by);
    }
  }
  return text;
}

async function clicked(what, by, button) {
  if (tuner.busy && !tuner.moving) return;
  clicks.push({ what, by });
  if (tuner.moving) return;
  tuner.moving = true;
  try {
    await useQuick("Spectrum", sendClicks, button, sayMove);
  } finally {
    clicks.length = 0;
    tuner.moving = false;
    updateButtons();
  }
}

function arrowIcon(count, left) {
  const width = 11 * count + 5, chevrons = Array.from({ length: count }, (_, i) => `M${11 * i + 3} 3l7 8-7 8`).join("");
  return `<svg width="${width}" height="22" viewBox="0 0 ${width} 22" aria-hidden="true"><path d="${chevrons}"${left ? ` transform="matrix(-1 0 0 1 ${width} 0)"` : ""}/></svg>`;
}

for (const mhz of MOVES) {
  const button = document.createElement("button"), label = document.createElement("small"), size = Math.abs(mhz);
  button.className = "move";
  button.innerHTML = arrowIcon(size === 1 ? 3 : size === 0.5 ? 2 : 1, mhz < 0);
  label.textContent = `${size.toFixed(1)} MHz`;
  button.append(label);
  button.title = `${size.toFixed(1)} MHz ${mhz < 0 ? "down" : "up"}`;
  button.setAttribute("aria-label", button.title);
  button.addEventListener("click", () => {
    button.blur();
    clicked("move", mhz, button);
  });
  $(mhz < 0 ? "moveDown" : "moveUp").append(button);
}

// The columns of the radio's screen where the buttons beside the +/- value go, and those with steps below 2.5 kHz, where
// the frequency is written in front of it.
const JUMP_SPOTS = { usual: [42, 88.5], centred: [31, 110], live: [42, 86] };
let jumpSpot = JUMP_SPOTS.usual;

function checkJumpSpot(screen) {
  const { step } = readSpectrum(screen);
  if (step) jumpSpot = Number(step) < CENTRED_BELOW ? JUMP_SPOTS.centred : JUMP_SPOTS.usual;
}

// [setting, name when below the screen, side, row of its text on the radio's screen, [label, change, what it does, setting if another]...]
const CONTROLS = [
  ["count", "Steps shown", "left", 11.5, ["−", -1, "Fewer steps: a narrower view"], ["+", 1, "More steps: a wider view"]],
  ["step", "Step size", "left", 17.5, ["−", -1, "Smaller steps: a narrower, finer view"], ["+", 1, "Bigger steps: a wider, coarser view"]],
  ["mode", "FM / AM", "right", 11.5, ["Mode", 1, "FM, AM and USB in turn. For your channels also Auto: AM on the aircraft bands, FM on the others"]],
  ["listen", "Bandwidth", "right", 17.5, ["−", -1, "Narrower listening bandwidth"], ["+", 1, "Wider listening bandwidth"]],
  ["auto", "Squelch", "left", 3.5, ["A / M", 1, "Automatic or manual squelch"], ["W / N / S", 1, "Automatic squelch: WEAK, NORM and STRG in turn. WEAK keeps the line furthest above the noise, STRG closest", "sense"]],
  ["squelch", "Squelch 1 dB", "left", 25, ["▼", -1, "Squelch line 1 dB down. In automatic: closer to the noise"], ["▲", 1, "Squelch line 1 dB up. In automatic: further above the noise"]],
  ["squelch", "Squelch 5 dB", "right", 25, ["▼", -5, "Squelch line 5 dB down. In automatic: closer to the noise"], ["▲", 5, "Squelch line 5 dB up. In automatic: further above the noise"]],
  ["jump", "▲▼ key jump", "inside", 59.5, ["−", -1, "▲ and ▼ on the keypad move it less"], ["+", 1, "▲ and ▼ on the keypad move it more"]],
];
const LIVE_JUMP = { row: 61.2, high: 5 };  // on the live spectrum: the strip below its waterfall
const SIDE_GAP = 8, SIDE_ROOMY = 116, SIDE_TIGHT = 71;  // px free beside the screen
const LOWEST_DOT = 5;  // px; on a smaller screen the buttons beside it would be too low to click

for (const [what, name, , , ...parts] of CONTROLS) {
  const control = document.createElement("div"), label = document.createElement("small");
  control.className = `control ${what}`;
  label.textContent = name;
  control.append(label, ...parts.map(([text, by, about, other]) => {
    const button = document.createElement("button");
    button.className = "nudge";
    button.textContent = text;
    button.title = about;
    button.setAttribute("aria-label", about);
    button.addEventListener("click", () => {
      button.blur();
      clicked(other ?? what, by, button);
    });
    return button;
  }));
  $("controls").append(control);
}

// Puts each control beside its setting, or all of them below the screen if there is no room. Sizes are in px;
// unitY is the height of one of the radio's dots.
function placeControls(boxWidth, screenWidth, unitX, unitY) {
  const side = (boxWidth - screenWidth) / 2, beside = side >= SIDE_TIGHT && unitY >= LOWEST_DOT;
  const rows = 6 * unitY, roomy = side >= SIDE_ROOMY && rows >= 42;  // rows: from one setting to the next
  $("controls").style.setProperty("--low", `${Math.min(34, rows - 3)}px`);
  // The two squelch buttons, one above the other, share what is free above the next control.
  const above = (11.5 * unitY - (roomy ? 40 : Math.min(34, rows - 3)) / 2) / 2;
  $("controls").style.setProperty("--pair", `${Math.min(40, above - 3)}px`);
  $("controls").style.setProperty("--jump", `${Math.min(roomy ? 40 : Math.min(34, rows - 3), link.app ? LIVE_JUMP.high * unitY : 40)}px`);
  $("controls").className = beside ? (roomy ? "beside" : "beside tight") : "";
  [...$("controls").children].forEach((control, i) => {
    const [what, , edge, row] = CONTROLS[i];
    control.style.top = beside ? `${FRAME + (what === "auto" ? above - 3 : (what === "jump" && link.app ? LIVE_JUMP.row : row) * unitY)}px` : "";
    if (edge === "inside") {
      control.querySelectorAll("button").forEach((button, n) => { button.style.left = beside ? `${side + FRAME + (link.app ? JUMP_SPOTS.live : jumpSpot)[n] * unitX}px` : ""; });
      return;
    }
    control.style[edge === "left" ? "right" : "left"] = beside ? `${side + screenWidth + (roomy ? SIDE_GAP : 4)}px` : "";
  });
}
updateButtons();
