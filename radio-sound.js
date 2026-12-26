// The Computer sound panel: the radio's sound on this computer over USB-C, while KScope-PC runs on the radio. See kscope.js.
"use strict";

const SOUND_STORE = "uvk1-sound";  // what was chosen last
const SQUELCH_OPEN = -130;         // the lowest place of the squelch: open all the time
const SOUND_STOPPED_MS = 3000;     // no sound for this long isn't right
const RETURN_STORE = "uvk1-return";  // set while the page has KScope open, also through a refresh: then it goes to the main screen afterwards
const VERSION_STORE = "uvk1-kscope";  // the version of the KScope that was started, such as "1.0.1+2". Our own builds have an x or a + in it, and can be closed from here
const LEAVE_MS = 4000;             // for KScope to close
const RETURN_MS = 15000;           // for the radio's screen to come back
const MODES = { FM: [1, 2], WFM: [1, 1], AM: [2, 1], USB: [3, 3] };  // KScope's receiver and filter
const AIR_STEP = 2500, OTHER_STEP = 1250;
// Plays what comes in, about 0.15 s behind. The radio's clock and the computer's never agree, so it runs a little faster or slower to keep that.
const PLAYER = `registerProcessor("player", class extends AudioWorkletProcessor {
  constructor() {
    super();
    this.ring = new Float32Array(1 << 16); this.in = this.out = this.gain = 0; this.rate = 19200; this.on = false;
    this.port.onmessage = ({ data }) => {
      if (data.rate !== this.rate) { this.rate = data.rate; this.in = this.out = 0; this.on = false; }
      for (const v of data.samples) this.ring[this.in++ & 65535] = v;
      if (this.in - this.out > this.rate * 0.6) { this.out = this.in - this.rate * 0.15; this.gain = 0; }
    };
  }
  process(inputs, [[sound]]) {
    const wanted = this.rate * 0.15;
    if (!this.on && this.in - this.out >= wanted) { this.on = true; this.gain = 0; }
    const trim = Math.max(-0.02, Math.min(0.02, ((this.in - this.out) / wanted - 1) * 0.02)), step = this.rate / sampleRate * (1 + trim);
    for (let i = 0; i < sound.length && this.on; i++) {
      const left = this.in - this.out;
      if (left < 2) { this.on = false; break; }
      const at = Math.floor(this.out), a = this.ring[at & 65535], b = this.ring[at + 1 & 65535];
      this.gain = Math.min(1, this.gain + 0.002, left / (this.rate * 0.01));
      sound[i] = (a + (b - a) * (this.out - at)) * this.gain;
      this.out += step;
    }
    return true;
  }
});`;

const sound = { squelch: SQUELCH_OPEN, on: false, units: null, mode: null, gate: null, wav: null, context: null, node: null, volume: null, lastAt: 0, lost: 0, lossAt: 0, names: "", byHand: false, asked: 0, moving: false };  // byHand: on the frequency in the panel, and not where the sweep stopped or was clicked
const soundTakers = new Set();  // functions that get all of the sound, 8000 samples a second: the Morse decoder
let toMorse = null;             // the resampler for them

const soundMhz = units => (units / 1e5).toFixed(5).replace(/0{1,2}$/, "");
const inAirband = units => AIRBANDS.some(([from, to]) => units >= from && units < to);
const soundMode = units => $("soundMode").value === "auto" ? (inAirband(units) ? "AM" : "FM") : $("soundMode").value;
// The panel's AM or FM follows the live spectrum's band. Otherwise Listen would play an FM band as AM after an aircraft channel.
function followMode({ first, count, step, mode }) {
  const middle = first + count * Number(step) * 50;
  if (packets || sound.moving || soundMode(middle) === mode) return;
  $("soundMode").value = "auto";
  if (soundMode(middle) !== mode) $("soundMode").value = mode;
  rememberSound();
}

function saySound(text, problem = false) {
  if ($("soundStatus").textContent !== text) $("soundStatus").textContent = text;
  $("soundStatus").classList.toggle("problem", problem);
}

// "145.5", "145,500" or "145.500 MHz" in units of 10 Hz, or null.
function readMhz(text) {
  const number = text.trim().replace(",", ".").replace(/\s*MHz$/i, "");
  const units = /^\d{2,4}(\.\d{0,6})?$/.test(number) ? Math.round(Number(number) * 1e5) : null;
  return units !== null && kscopeTunes(units) ? units : null;
}

// It listens to the frequency in the panel, and not to one the sweep has stopped on.
const panelListens = () => sound.on && (!live.on || sound.byHand);

function clearLevel() {
  $("soundLevel").value = $("soundLevel").min;
  $("soundLevelText").textContent = "";
}

function showSound() {
  const there = !!link.app;
  $("soundListen").textContent = panelListens() ? "Stop" : "Listen";
  $("soundListen").classList.toggle("on", panelListens());
  $("soundRecord").disabled = !sound.on && !live.on && !sound.wav;
  $("liveSweep").textContent = !there ? "Start" : !live.on ? (live.band || live.list ? `Sweep ${live.what}` : "Sweep") : live.staying ? "Back to the sweep" : "Stop";
  $("liveSweep").classList.toggle("on", live.on && !live.staying);
  $("soundRecord").classList.toggle("on", !!sound.wav);
  if (!sound.wav) $("soundRecord").textContent = "Record";
  showSquelch();
  const names = sound.on && !live.on && !link.app?.fm ? mergeSites(stationsOn(sound.units, sound.mode === "WFM" ? "FM" : sound.mode, OTHER_STEP)).slice(0, 3) : [];
  const use = sound.on && !live.on && !link.app?.fm && !names.length ? ukUse(sound.units, OTHER_STEP) : null;
  const rows = use ? [[use.name, use.detail]] : names.map(s => [s.name, sitesDetail(s)]);
  if (sound.names === JSON.stringify(rows)) return;
  sound.names = JSON.stringify(rows);
  $("soundNames").replaceChildren(...rows.map(([name, detail]) => {
    const row = document.createElement("li"), small = document.createElement("small");
    small.textContent = detail ?? "";
    row.append(name, small);
    return row;
  }));
}

// One slider for both: the sweep's squelch, which is the line in the graph, or that of the frequency in the panel. Both as the Signal meter reads.
const squelchOfSweep = () => live.on && !sound.byHand;
function showSquelch() {
  const level = squelchOfSweep() ? live.heardLine : sound.squelch;
  $("soundSquelch").disabled = level === null || !!link.app?.fm;
  if (level !== null) $("soundSquelch").value = level;
  $("soundSquelchText").textContent = level === null ? "" : !squelchOfSweep() && level <= SQUELCH_OPEN ? "Off" : `${level} dBm`;
}

function setPanelSquelch(level) {
  sound.squelch = between(level, [SQUELCH_OPEN, Number($("soundSquelch").max)]);
  showSquelch();
  rememberSound();
}

function rememberSound() {
  localStorage.setItem(SOUND_STORE, JSON.stringify({ mhz: $("soundMhz").value, mode: $("soundMode").value, volume: $("soundVolume").value, squelch: sound.squelch, wait: live.linger, raw: $("soundRaw").checked }));
}

const soundGain = () => (Number($("soundVolume").value) / 100) ** 2 * 2;
function setSoundVolume() { if (sound.volume) sound.volume.gain.value = activity.player ? 0 : soundGain(); }  // silent while a call from the log is played

async function openPlayer() {
  if (!sound.context) {
    const context = new AudioContext();
    await context.audioWorklet.addModule(`data:text/javascript,${encodeURIComponent(PLAYER)}`);
    sound.node = new AudioWorkletNode(context, "player", { numberOfInputs: 0, outputChannelCount: [1] });
    sound.volume = new GainNode(context, { gain: 0 });
    sound.node.connect(sound.volume).connect(context.destination);
    sound.context = context;
  }
  setSoundVolume();
  await sound.context.resume();
}

// Listens to what is typed. While it is on already, it only moves there. The spectrum is started first if it isn't on; the Message decoder also takes it along.
async function startSound() {
  if (!link.app) throw new Error("click Start under Computer sound first");
  const units = readMhz($("soundMhz").value);
  if (units === null) throw new Error("Type a frequency from 18 to 630 or 840 to 1300 MHz, such as 145.500");
  await openPlayer();
  if (!link.app) throw new Error("click Start under Computer sound first");
  const asked = ++sound.asked;
  if (!live.on || (packets && !live.shows(units))) {
    sound.moving = true;
    saySound("Starting…");
    try { await live.showAround(units); } finally { if (asked === sound.asked) sound.moving = false; }
    if (asked !== sound.asked || !link.app) return;  // something else was asked for meanwhile
  }
  const mode = soundMode(units), raw = $("soundRaw").checked && MODES[mode][0] === 1;
  Object.assign(sound, { on: true, units, mode, lastAt: performance.now(), startedAt: performance.now(), lost: 0, byHand: true });
  $("soundMhz").value = soundMhz(units);
  link.sendApp(KSCOPE.receiver(...(mode === "AM" && live.on && !live.list && live.band.mode === "AM" ? live.receiver : MODES[mode])), KSCOPE.speaker(false), KSCOPE.sound(raw ? 2 : 1, raw), KSCOPE.listen(units, mode === "AM"));
  if (live.on) live.stay(units, true);
  rememberSound();
  saySound("Starting…");
  showSound();
}

function stopSound(text = "", problem = false) {
  if (!sound.on && !live.on) return;
  live.halt();
  sound.on = false;
  link.sendApp(KSCOPE.stop());
  saveRecording();
  sound.context?.suspend();
  clearLevel();
  saySound(text, problem);
  showSound();
}

// Start in the panel. From the radio's spectrum it sweeps that band; from the main screen it plays the frequency there first.
// The Spectrum with PC Sound button. The live spectrum is much the better one: it draws the radio's readings, and not its small screen. The user chose it
// (2026-12-25). The radio's own has its button next to it, and opens here on radios without KScope.
let noKscope = false;
async function openSpectrum(q) {
  if (link.kind !== "usb" || noKscope) return q.spectrum();
  try {
    return await openSound(q, true);
  } catch (error) {
    if (!error.missing) throw error;
    noKscope = true;  // until Connect is clicked again
    return q.spectrum();
  }
}
$("connect").addEventListener("click", () => { noKscope = false; });

// Starts KScope from the radio's screen. Returns the band that was on it, the main screen's frequency, and the band to sweep.
async function startKscope(q) {
  const before = bandBefore(q.screen);
  await q.main();
  const units = mainVfo(q.screen)?.units, middle = before && before.first + before.count * Number(before.step) * 50;
  // On the airband always 128 steps of 8.33 kHz in AM, 12.5 kHz wide, also if the radio's spectrum was set differently.
  const wanted = before ? (inAirband(middle) ? bandAround(middle) : before) : units && kscopeTunes(units) ? bandAround(units) : live.band;
  const version = await q.startApp("KScope-PC");
  sessionStorage.setItem(VERSION_STORE, version ?? "");
  sessionStorage.setItem(RETURN_STORE, "1");
  return { before, units, wanted };
}

// sweepNow: without playing the main screen's frequency first.
async function openSound(q, sweepNow = false) {
  const { before, units, wanted } = await startKscope(q);
  if (wanted) live.start(wanted);
  if (sweepNow || before || !units || !kscopeTunes(units)) return "Computer sound is on. You hear signals when the sweep finds them";
  live.visit(units);
  return `${soundMhz(units)} MHz for ${VISIT_MS / 1000} seconds, then the spectrum. Hold stays on it`;
}

// Closes KScope. goBack() does the rest once the radio's screen comes: next(), if it is given.
let afterLeave = null, leaving = false, leftAt = -Infinity;
async function leaveApp(next = null) {
  const until = performance.now() + LEAVE_MS;
  if (leaving || !link.app) return;
  leaving = true;
  afterLeave = next;
  sessionStorage.setItem(RETURN_STORE, "1");
  sayQuick("Closing KScope…");
  for (let i = 0; link.app && performance.now() < until; i++) {
    if (i % 10 === 0) { link.sendApp(KSCOPE.exit()); leftAt = performance.now(); }
    await sleep(100);
  }
  leaving = false;
  if (link.app) {
    afterLeave = null;
    const version = sessionStorage.getItem(VERSION_STORE);
    sayQuick("");
    link.appStatus = !version ? "Press EXIT on the radio: its KScope-PC can't be closed from here"
      : /[x+]/.test(version) ? `Press EXIT on the radio: KScope-PC ${version} didn't close`
      : `Press EXIT on the radio: it has KScope-PC ${version}, and only the KScope-PC that comes with this page can be closed from here`;
  }
}

// After KScope: to the main screen. The radio itself goes to its list of apps.
async function goBack() {
  const kept = sessionStorage.getItem(RETURN_STORE), next = afterLeave;
  afterLeave = null;
  if (kept === null) return;
  for (const until = performance.now() + RETURN_MS; !link.connected || tuner.busy; await sleep(100)) if (link.app || performance.now() > until) return;
  if (performance.now() - leftAt > LEAVE_MS) await sleep(700);  // closed on the radio: its EXIT key may still be down
  if (!link.connected || link.app || tuner.busy) return;
  sessionStorage.removeItem(RETURN_STORE);
  if (next) return next();
  await useQuick("Main screen", keys => keys.main(), quickButton("Main screen"));
}

// The panel's own Start, and Listen when KScope isn't running yet.
const openFromPanel = button => useQuick("Computer sound", q => openSound(q, button.id === "soundListen"), button, (text, ok = true) => saySound(text, !ok));
async function listenFromPanel() {
  if (!link.app && link.connected && readMhz($("soundMhz").value) !== null) {
    if (tuner.busy) return;
    const mhz = $("soundMhz").value;
    await openPlayer();
    await openFromPanel($("soundListen"));
    if (!link.app) return;  // the panel says why
    $("soundMhz").value = mhz;
  }
  await startSound();
}
const tryListen = () => listenFromPanel().catch(error => saySound(error.message, true));

function saveRecording() {
  const { wav } = sound;
  sound.wav = null;
  if (wav?.count) download(wav.blob(), `uvk1-${wav.units ? soundMhz(wav.units) : "sweep"}-MHz-${new Date(wav.at).toISOString().slice(0, 19).replace(/[:T]/g, "-")}.wav`);
  else if (wav) saySound("Nothing was recorded: the squelch stayed closed", true);
}

// ---- From the radio ----

link.onSound = piece => {
  if (!sound.on) return;
  const { rate, samples, lost } = piece;
  if (sound.gate?.rate !== rate) {
    sound.gate = Object.assign(new SoundGate(rate), { rate });
    sound.loudness = new Loudness(rate);
    toMorse = new Resampler(rate, MORSE_RATE);
    if (sound.wav && sound.wav.rate !== rate) saveRecording();
  }
  sound.lastAt = performance.now();
  sound.lost += lost;
  if (soundTakers.size) {
    const all = toMorse.feed(Float32Array.from(samples, v => v / FULL_SCALE));
    for (const take of soundTakers) take(all);
  }
  takePackets(Float32Array.from(samples, v => v / FULL_SCALE), rate);
  const { squelch } = sound, level = link.app.level;
  const heardNow = packets ? packets.open : link.app.fm ? true : live.on && !sound.byHand ? live.audible : squelch <= SQUELCH_OPEN || (level !== null && level >= squelch);
  for (const { samples: heard, open } of sound.gate.feed(samples, heardNow)) {
    if ((sound.mode === "AM" || sound.mode === "USB") && !link.app.fm) sound.loudness.feed(heard, open);
    sound.node?.port.postMessage({ rate, samples: heard });
    if (sound.wav && open) sound.wav.add(heard);
    logSound(heard, open, rate);
  }
};

link.onSweep = (points, skipped) => { if (points) live.points(points); else live.skipped(skipped); };

let appWas = false;
link.onApp = () => {
  const app = link.app;
  if (!app) {
    if (appWas) { sessionStorage.removeItem(VERSION_STORE); stopSound(); goBack(); }
  } else if (!appWas) {
    $("sound").open = true;
    saySound("");
  }
  if (appWas !== !!app) {
    appWas = !!app;
    live.changed();
    showSound();
  }
  if ((app?.fm || null) !== (fmShown?.units ?? null) && (app || !link.connected)) {
    fmShown = app?.fm ? { units: app.fm } : null;
    showFm();
  }
  if (app) live.state(app);
  if (!app || !sound.on) return;
  if (app.listening && app.level !== null) {
    checkBurst(app.level);
    $("soundLevel").value = app.level;
    $("soundLevelText").textContent = `${app.level} dBm`;
  }
  if (!app.listening && !app.fm && !live.on && performance.now() - sound.startedAt > 1500) stopSound("Stopped with a key on the radio");
};

setInterval(() => {
  if (sound.wav) {
    if (!sound.wav.count && sound.gate) sound.wav.rate = sound.gate.rate;
    const s = Math.floor(sound.wav.seconds);
    $("soundRecord").textContent = `Stop ${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
  }
  if (live.on && !sound.on) {
    return saySound(live.phase === "run" ? `Sweeping ${live.what}. You hear a signal when it finds one` : "Measuring the noise…");
  }
  if (!sound.on) return;
  if (performance.now() - sound.lossAt > 10000) Object.assign(sound, { lost: 0, lossAt: performance.now() });
  if (performance.now() - sound.lastAt > SOUND_STOPPED_MS) return saySound("No sound is coming from the radio. Click Stop, then Listen", true);
  saySound(`Listening to ${soundMhz(sound.units)} MHz, ${sound.mode === "WFM" ? "FM 25k" : sound.mode}${sound.lost > 2000 ? ". Some sound was lost" : ""}`);
}, 250);

// ---- Buttons ----

$("soundTune").addEventListener("submit", event => {
  event.preventDefault();
  document.activeElement.blur();
  if (panelListens() && readMhz($("soundMhz").value) === sound.units) { if (live.on) live.back(); else stopSound(); } else tryListen();
});
$("liveSweep").addEventListener("click", event => {
  event.currentTarget.blur();
  if (!link.app) return openFromPanel($("liveSweep"));
  if (live.on && !live.staying) { stopSound(); return leaveApp(); }
  runLive(() => live.back()).then(({ ok, text }) => { if (!ok) saySound(text, true); });
});
for (const [id, way] of [["soundDown", -1], ["soundUp", 1]]) {
  $(id).addEventListener("click", event => {
    event.currentTarget.blur();
    const units = readMhz($("soundMhz").value);
    if (units === null) return tryListen();
    const next = units + way * (inAirband(units) ? AIR_STEP : OTHER_STEP);
    if (!kscopeTunes(next)) return;
    $("soundMhz").value = soundMhz(next);
    if (sound.on) tryListen(); else rememberSound();
  });
}
for (const id of ["soundMode", "soundRaw"]) {
  $(id).addEventListener("change", event => {
    event.target.blur();
    if (sound.on) tryListen(); else rememberSound();
  });
}
$("soundVolume").addEventListener("input", setSoundVolume);
$("soundSquelch").addEventListener("input", () => {
  const level = Number($("soundSquelch").value);
  if (!squelchOfSweep()) return setPanelSquelch(level);
  live.setFixed(level - (live.heardLine - live.line));
  live.setLine(true);
  sayQuick(live.squelchText());
});
// How long it stays after a signal, on a band and on the channels.
function showWait() {
  live.linger = Number($("soundWait").value);
  $("soundWaitText").textContent = `${live.linger} s`;
}
$("soundWait").addEventListener("input", () => {
  showWait();
  if (live.on) live.setLine(true);  // tells the radio
});
for (const id of ["soundVolume", "soundSquelch", "soundWait"]) {
  $(id).addEventListener("change", event => {
    event.target.blur();
    rememberSound();
  });
}
$("soundRecord").addEventListener("click", event => {
  event.currentTarget.blur();
  if (sound.wav) saveRecording();
  else sound.wav = Object.assign(new WavFile(sound.gate?.rate ?? 19200), { units: live.on && !live.staying ? null : sound.units, at: Date.now() });
  showSound();
});
try {
  const { mhz, mode, volume, squelch, wait, raw } = JSON.parse(localStorage.getItem(SOUND_STORE)) ?? {};
  if (mhz) $("soundMhz").value = mhz;
  if (mode) $("soundMode").value = mode;
  if ($("soundMode").selectedIndex < 0) $("soundMode").value = "auto";
  if (wait) $("soundWait").value = wait;
  if (volume) $("soundVolume").value = volume;
  if (squelch) sound.squelch = between(Number(squelch) || SQUELCH_OPEN, [SQUELCH_OPEN, -40]);
  $("soundRaw").checked = !!raw;
} catch {}  // what was stored can't be read: the usual settings
showWait();
$("sound").addEventListener("toggle", showSound);
showSound();
