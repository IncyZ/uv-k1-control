// Shared by the groups of buttons.
"use strict";

// "134.000–135.066", for a band: from is the left edge in MHz, step in kHz; from + count x step is the right edge.
function bandRange({ from, count, step }) {
  const digits = Math.min(3, from.split(".")[1].length);
  return `${Number(from).toFixed(digits)}–${(Number(from) + count * Number(step) / 1000).toFixed(digits)}`;
}

// The buttons that press the radio's keys are off while a job is doing that, and without a radio.
function updateButtons() {
  const off = tuner.busy || (!link.connected && !link.app);  // KScope takes the same clicks: see scope.js
  for (const button of document.querySelectorAll("#quick button, #bands .radio, #fm .radio, #fmList .play, #hold, #readHere, #skip")) button.disabled = off || button.classList.contains("waiting");  // for a first signal
  for (const button of document.querySelectorAll("#liveSweep, #soundListen")) button.disabled = off || (!link.app && link.kind !== "usb");  // from the main screen they start KScope
  for (const button of document.querySelectorAll(".move, .nudge")) button.disabled = off && !(tuner.moving && (link.connected || link.app));
  for (const button of document.querySelectorAll("#fm .playing")) button.disabled = off || !$("fmPower").classList.contains("on");
}

// For the "Save details" buttons, which are there after something went wrong.
function saveDetails(event) {
  event.currentTarget.blur();
  download(new Blob([tuner.log.join("\n")], { type: "text/plain" }), "uv-k1-details.txt");
}
