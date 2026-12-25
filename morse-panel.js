// The Morse panel: takes sound from an input of the computer, an example or a recording, and shows what morse.js reads in it.
"use strict";

const MORSE_OPEN_STORE = "uvk1-morse-open", MORSE_INPUT_STORE = "uvk1-morse-input";
const MORSE_LINES = 300;           // kept in the list
const SILENT = 0.0008, SILENT_MS = 6000, TOO_LOUD = 0.985;
const RECORDING_MAX_BYTES = 60e6;
const EXAMPLE = "CQ CQ DE TEST TEST THIS IS MORSE CODE 73";
const PICTURE_WIDTH = 350, PICTURE_HEIGHT = LAST_BIN - FIRST_BIN + 1;
// Runs beside the page, and passes the sound on in pieces of 64 ms.
const TAP = `registerProcessor("tap", class extends AudioWorkletProcessor {
  constructor() { super(); this.piece = new Float32Array(512); this.size = 0; }
  process([input], [output]) {
    const sound = input[0];
    if (!sound) return true;
    for (let i = 0; i < sound.length; i++) {
      let sum = 0;
      for (const channel of input) sum += channel[i];
      this.piece[this.size++] = sum / input.length;
      if (this.size === 512) { this.port.postMessage(this.piece.slice()); this.size = 0; }
    }
    output.forEach((channel, i) => channel.set(input[Math.min(i, input.length - 1)]));
    return true;
  }
});`;

let morse = null;        // what is running: { context, stream, decoder, startedAt, quietSince }
let morseStarting = false;
let morseLines = [];     // [{ at, units, text, pitch, wpm, row }], oldest first
let morseFloor = 0;      // the noise in the picture
const picture = $("morsePicture").getContext("2d", { alpha: false });

// The frequency the radio is on, in units of 10 Hz, or null.
function radioFrequency() {
  if (sound.on) return sound.units;
  if (!link.connected || !link.frame || fmShown) return null;
  if (isSpectrum(link.frame.screen) || hold?.active) return heard?.units ?? null;
  return mainVfo(link.frame.screen)?.units ?? null;
}

function sayMorse(text, problem = false) {
  if ($("morseStatus").textContent !== text) $("morseStatus").textContent = text;
  $("morseStatus").classList.toggle("problem", problem);
}

function showMorse() {
  const running = !!morse;
  $("morseStart").textContent = running ? "Stop" : "Start";
  $("morseStart").classList.toggle("on", running);
  $("morseStart").disabled = morseStarting;
  $("morseInput").disabled = running || morseStarting;
  $("morseAuto").hidden = !running || morse.decoder.fixed === null;
  $("morseClear").disabled = $("morseSave").disabled = !morseLines.length;
}

// ---- The text ----

const morseTime = at => at.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
const morseMhz = units => units ? (units / 1e5).toFixed(5).replace(/0{1,2}$/, "") : "";

function addMorse(decoder, line, startedAt) {
  let entry = morseLines.find(l => l.decoder === decoder && l.start === line.start);
  const list = $("morseText"), atEnd = list.scrollHeight - list.scrollTop - list.clientHeight < 30;
  if (!entry) {
    const row = document.createElement("li"), detail = document.createElement("small"), text = document.createElement("span");
    row.append(detail, text);
    list.append(row);
    entry = { decoder, start: line.start, at: new Date(startedAt + line.start * 1000), units: morse?.live ? radioFrequency() : null, row };
    morseLines.push(entry);
    if (morseLines.length > MORSE_LINES) morseLines.shift().row.remove();
  }
  Object.assign(entry, { text: line.text, pitch: Math.round(line.pitch), wpm: line.wpm });
  entry.row.firstChild.textContent = [morseTime(entry.at), entry.units && `${morseMhz(entry.units)} MHz`, `${line.wpm} wpm`].filter(Boolean).join(" · ");
  entry.row.lastChild.textContent = line.text;
  entry.row.classList.toggle("on", !line.done);
  if (atEnd) list.scrollTop = list.scrollHeight;
  $("morseClear").disabled = $("morseSave").disabled = false;
}

// ---- The picture: time goes left to right, pitch goes up ----

function clearPicture() {
  picture.fillStyle = "#0f172a";
  picture.fillRect(0, 0, PICTURE_WIDTH, PICTURE_HEIGHT);
  morseFloor = 0;
}

const SHADES = Array.from({ length: 64 }, (_, i) => {
  const v = i / 63, part = (from, to) => Math.round(255 * Math.max(0, Math.min(1, (v - from) / (to - from))));
  return [Math.max(15, part(0.55, 0.95)), Math.max(23, part(0.2, 0.9)), Math.max(42, Math.min(255, part(0, 0.5) + 42) - Math.round(part(0.75, 1) * 0.6))];
});

function drawColumn(power) {
  if (!$("morse").open || document.hidden) return;
  const strengths = power.subarray(FIRST_BIN, LAST_BIN + 1), now = middle(strengths);
  morseFloor = morseFloor ? morseFloor + (now - morseFloor) * 0.05 : now;
  picture.drawImage(picture.canvas, -1, 0);
  const column = picture.createImageData(1, PICTURE_HEIGHT);
  strengths.forEach((p, i) => {
    const above = 10 * Math.log10((p + 1e-10) / (morseFloor + 1e-8));
    column.data.set([...SHADES[Math.max(0, Math.min(63, Math.round((above - 2) * 2.6)))], 255], (PICTURE_HEIGHT - 1 - i) * 4);
  });
  picture.putImageData(column, PICTURE_WIDTH - 1, 0);
}

const pictureY = hz => (LAST_BIN + 0.5 - hz / BIN_HZ) / PICTURE_HEIGHT;

function checkMorse() {
  if (!morse) return;
  const { decoder, live } = morse, now = performance.now();
  $("morseLevel").value = Math.max(0, Math.min(1, 1 + Math.log10(decoder.level + 1e-6) / 3));  // -60 dB to full
  if (decoder.level > SILENT) morse.quietSince = now;
  const { pitch, fixed } = decoder;
  $("morsePitch").hidden = pitch === null;
  if (pitch !== null) $("morsePitch").style.top = `${pictureY(pitch) * 100}%`;
  if (morse.radio && !sound.on) stopMorse("The radio's sound was stopped");
  else if (morse.radio && now - morse.quietSince > SILENT_MS) sayMorse("No sound is coming from the radio", true);
  else if (live && now - morse.quietSince > SILENT_MS) sayMorse("No sound is coming in. Check the cable, the radio's volume and which input is chosen", true);
  else if (live && !morse.radio && decoder.level > TOO_LOUD) sayMorse("Too loud. Turn the radio's volume or the input level down", true);
  else if (fixed !== null) sayMorse(`Listening at ${Math.round(fixed)} Hz only`);
  else sayMorse(pitch === null ? "Listening for Morse…" : `Tone at ${Math.round(pitch)} Hz${decoder.dot ? `, ${Math.round(1200 / decoder.dot)} words a minute` : ""}`);
}

// ---- Sound ----

async function listInputs() {
  const select = $("morseInput"), wanted = select.value || localStorage.getItem(MORSE_INPUT_STORE) || "";
  const devices = navigator.mediaDevices ? (await navigator.mediaDevices.enumerateDevices().catch(() => [])).filter(d => d.kind === "audioinput" && d.deviceId && d.deviceId !== "default" && d.deviceId !== "communications") : [];
  $("morseDevices").replaceChildren(new Option("Usual sound input", ""), ...devices.map((d, i) => new Option(d.label || `Sound input ${i + 1}`, d.deviceId)));
  select.value = wanted;
  if (select.selectedIndex < 0) select.value = "";
}

const morseProblem = error => ({
  NotAllowedError: "The browser wasn't allowed to use a sound input. Click the icon beside the address to allow it, then try again",
  NotFoundError: "No sound input was found. Plug the cable or a microphone in, then try again",
  NotReadableError: "The sound input is in use by another program, or Windows is blocking it (Settings, Privacy, Microphone)",
  EncodingError: "That file can't be played. Try a WAV or MP3 file",
})[error.name] ?? `It didn't start: ${error.message}`;

// The radio's sound as it is: nothing that is meant for calls.
async function openInput(id) {
  const audio = { echoCancellation: false, noiseSuppression: false, autoGainControl: false };
  try {
    return await navigator.mediaDevices.getUserMedia({ audio: id ? { ...audio, deviceId: { exact: id } } : audio });
  } catch (error) {
    if (!id || error.name !== "OverconstrainedError") throw error;
    throw new Error("the chosen input isn't there any more. Choose another");
  }
}

async function startMorse(file = null) {
  if (morse || morseStarting) return;
  const choice = $("morseInput").value, example = !file && choice === "example", live = !file && !example, radio = live && choice === "radio";
  morseStarting = true;
  showMorse();
  sayMorse("Starting…");
  let stream = null, context = null;
  try {
    if (file?.size > RECORDING_MAX_BYTES) throw new Error("the file is too big. 60 MB is the most");
    if (radio) return await startMorseRadio();
    if (live && !navigator.mediaDevices) throw new Error("this browser can't take sound in");
    if (live) stream = await openInput(choice);
    context = new AudioContext({ sampleRate: MORSE_RATE });
    await context.audioWorklet.addModule(`data:text/javascript,${encodeURIComponent(TAP)}`);  // a blob is refused when the page is opened from disk
    const tap = new AudioWorkletNode(context, "tap");
    let source;
    if (live) {
      source = context.createMediaStreamSource(stream);
    } else {
      source = context.createBufferSource();
      if (example) {
        const sound = makeMorse(EXAMPLE, { wpm: 18, pitch: 700, volume: 0.12, noise: 0.02 });
        source.buffer = context.createBuffer(1, sound.length, MORSE_RATE);
        source.buffer.copyToChannel(sound, 0);
      } else {
        source.buffer = await context.decodeAudioData(await file.arrayBuffer());
      }
      tap.connect(context.destination);  // heard as well. Not an input: that would come out of the speakers and back in
    }
    clearPicture();
    const startedAt = Date.now();
    const decoder = new MorseDecoder({ onColumn: drawColumn, onText: line => addMorse(decoder, line, startedAt) });
    const mine = morse = { context, stream, decoder, live, quietSince: performance.now() };
    tap.port.onmessage = ({ data }) => { if (morse === mine) decoder.feed(data); };
    source.connect(tap);
    if (live) stream.getAudioTracks()[0].addEventListener("ended", () => { if (morse === mine) stopMorse("The sound input has gone. Plug it in again, then click Start", true); });
    else {
      source.addEventListener("ended", () => setTimeout(() => { if (morse === mine) stopMorse("Finished"); }, 200));
      source.start();
    }
    if (live) listInputs();  // their names are only given once one is allowed
  } catch (error) {
    stream?.getTracks().forEach(track => track.stop());
    context?.close();
    sayMorse(morseProblem(error), true);
  } finally {
    morseStarting = false;
    showMorse();
  }
}

// Sound that comes over USB-C, from radio-sound.js.
async function startMorseRadio() {
  if (!sound.on) await startSound();
  clearPicture();
  const startedAt = Date.now();
  const decoder = new MorseDecoder({ onColumn: drawColumn, onText: line => addMorse(decoder, line, startedAt) });
  const take = samples => decoder.feed(samples);
  soundTakers.add(take);
  morse = { decoder, live: true, radio: true, end: () => soundTakers.delete(take), quietSince: performance.now() };
}

function stopMorse(text = "", problem = false) {
  if (!morse) return;
  const { decoder, stream, context, end } = morse;
  decoder.onColumn = () => {};
  decoder.finish();  // what was still waiting to be read
  morse = null;
  stream?.getTracks().forEach(track => track.stop());
  context?.close();
  end?.();
  $("morseLevel").value = 0;
  $("morsePitch").hidden = true;
  sayMorse(text, problem);
  showMorse();
}

// ---- Buttons ----

$("morseStart").addEventListener("click", event => {
  event.currentTarget.blur();
  if (morse) stopMorse();
  else if ($("morseInput").value === "file") { $("morseFile").value = ""; $("morseFile").click(); }
  else startMorse();
});
$("morseFile").addEventListener("change", event => { if (event.target.files[0]) startMorse(event.target.files[0]); });
$("morseInput").addEventListener("change", event => {
  localStorage.setItem(MORSE_INPUT_STORE, event.target.value);
  event.target.blur();
  sayMorse("");
});
$("morsePicture").addEventListener("click", event => {
  if (!morse) return;
  const box = event.currentTarget.getBoundingClientRect();
  const hz = (LAST_BIN + 0.5 - (event.clientY - box.top) / box.height * PICTURE_HEIGHT) * BIN_HZ;
  morse.decoder.choose(Math.max(300, Math.min(1500, hz)));
  showMorse();
});
$("morseAuto").addEventListener("click", event => {
  event.currentTarget.blur();
  if (morse) morse.decoder.choose(null);
  showMorse();
});
$("morseClear").addEventListener("click", event => {
  event.currentTarget.blur();
  morseLines = [];
  $("morseText").replaceChildren();
  showMorse();
});
$("morseSave").addEventListener("click", event => {
  event.currentTarget.blur();
  const lines = morseLines.map(l => [l.at.toLocaleString(), l.units ? `${morseMhz(l.units)} MHz` : "", `${l.pitch} Hz`, `${l.wpm} wpm`, l.text].join("\t"));
  download(new Blob([`${lines.join("\r\n")}\r\n`], { type: "text/plain" }), `uvk1-morse-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-")}.txt`);
});
$("morse").open = localStorage.getItem(MORSE_OPEN_STORE) === "1";
$("morse").addEventListener("toggle", () => localStorage.setItem(MORSE_OPEN_STORE, $("morse").open ? "1" : "0"));
navigator.mediaDevices?.addEventListener("devicechange", listInputs);
setInterval(checkMorse, 250);
clearPicture();
listInputs();
showMorse();
