// The Activity log: who was heard, when and for how long, with the sound of each if Computer sound is on. It stays in this browser (IndexedDB).
"use strict";

const LOG_RATE = 8000;            // samples a second in what is kept, enough for speech
const LOG_GAP_MS = 2000;          // quiet for this long ends a call
const LOG_SHORTEST = 0.5;         // seconds; shorter is a click
const LOG_TAIL = 0.5;             // seconds that the squelch stays open after a signal
const LOG_LONGEST = 300;          // seconds of sound kept of one call
const LOG_CALLS = 5000;           // calls kept
const LOG_BYTES = 200e6;          // of sound kept, about 3.5 hours. The oldest sound goes first, and its line in the list stays
const LOG_SHOWN = 200;            // lines on the page
const LOG_STORE = "uvk1-log-on";

// Puts what is heard together into calls. Pure logic. done(call) gets { at, units, mode, name, level, seconds, sound: Int16Array or null }.
class CallJoiner {
  constructor(done) { this.done = done; this.call = null; }

  // about(): { mode, name }, asked at the start. samples: -1 to 1 at `rate`, or null when there is only time to go by.
  hear(units, now, { about, level = null, samples = null, rate = 0 }) {
    if (this.call && (this.call.units !== units || now - this.call.last > LOG_GAP_MS)) this.end();
    this.call ??= { at: Date.now(), units, level: null, ...about(), first: now, last: now, count: 0, rate: 0, parts: [], kept: 0, resampler: null };
    const { call } = this;
    call.last = now;
    if (level !== null) call.level = Math.max(call.level ?? -200, level);
    if (!samples) return;
    if (call.rate !== rate) { call.rate = rate; call.resampler = new Resampler(rate, LOG_RATE); }
    call.count += samples.length / rate;
    if (call.kept >= LOG_LONGEST * LOG_RATE) return;
    const part = Int16Array.from(call.resampler.feed(samples), v => Math.max(-1, Math.min(1, v)) * 32767);
    call.parts.push(part);
    call.kept += part.length;
  }

  tick(now) { if (this.call && now - this.call.last > LOG_GAP_MS) this.end(); }

  end() {
    const { call } = this;
    this.call = null;
    if (!call) return;
    const seconds = call.rate ? call.count - LOG_TAIL : (call.last - call.first) / 1000;
    if (seconds < LOG_SHORTEST) return;
    const sound = call.kept ? new Int16Array(call.kept) : null;
    let at = 0;
    for (const part of call.parts) { sound.set(part, at); at += part.length; }
    this.done({ at: call.at, units: call.units, mode: call.mode, name: call.name, level: call.level, seconds: Math.round(seconds * 10) / 10, sound });
  }
}

// ---- Where it is kept ----

// Without a database, such as in a private window, it lasts until the page is closed.
const logSounds = new Map();  // id -> Int16Array, only then
let logBase = null;

function openLogBase() {
  return new Promise(resolve => {
    try {
      const request = indexedDB.open("uvk1-log", 1);
      request.onupgradeneeded = () => { request.result.createObjectStore("calls", { keyPath: "id" }); request.result.createObjectStore("sounds"); };
      request.onsuccess = () => resolve(request.result);
      request.onerror = request.onblocked = () => resolve(null);
    } catch { resolve(null); }
  });
}

// Runs work(calls, sounds) in one go. Resolves to what the request it returns gives; rejects if it wasn't stored.
function inLogBase(way, work) {
  return new Promise((resolve, reject) => {
    const job = logBase.transaction(["calls", "sounds"], way), request = work(job.objectStore("calls"), job.objectStore("sounds"));
    job.oncomplete = () => resolve(request?.result);
    job.onerror = job.onabort = () => reject(job.error);
  });
}

// ---- The log ----

const activity = { on: false, calls: [], heard: null, playing: null, player: null, queue: false, problem: "" };  // calls: the newest first, without their sound
const joiner = new CallJoiner(call => keepCall(call));

const logMhz = units => (units / 1e5).toFixed(5).replace(/00$/, "");
const logLength = seconds => `${Math.floor(Math.round(seconds) / 60)}:${String(Math.round(seconds) % 60).padStart(2, "0")}`;

function whoIsOn(units, mode, step) {
  const names = heard?.units === units ? heard.stations : mergeSites(stationsOn(units, mode, step));
  const channel = channelName(units);
  return stationOfChannel(channel, names)?.name ?? (channel || null) ?? ukUse(units, step)?.name ?? "";
}

async function keepCall({ sound: samples, ...call }) {
  call.id = Math.max(call.at, (activity.calls[0]?.id ?? 0) + 1);
  call.bytes = samples?.byteLength ?? 0;
  call.played = false;
  activity.calls.unshift(call);
  const gone = activity.calls.splice(LOG_CALLS);
  let bytes = 0;
  const silent = activity.calls.filter(c => c.bytes && (bytes += c.bytes) > LOG_BYTES);
  for (const c of silent) c.bytes = 0;
  showLog();
  if (!logBase) {
    if (samples) logSounds.set(call.id, samples);
    for (const { id } of [...gone, ...silent]) logSounds.delete(id);
    return;
  }
  try {
    await inLogBase("readwrite", (calls, sounds) => {
      calls.put(call);
      if (call.bytes) sounds.put(samples, call.id);
      for (const { id } of gone) { calls.delete(id); sounds.delete(id); }
      for (const c of silent) { calls.put(c); sounds.delete(c.id); }
    });
    activity.problem = "";
  } catch {
    call.bytes = 0;
    activity.problem = "The browser couldn't store the last call. Its disk space may be full";
    showLog();
  }
}

const soundOfCall = async ({ id }) => (logBase ? await inLogBase("readonly", (_, sounds) => sounds.get(id)) : logSounds.get(id)) ?? null;

async function removeCalls(gone) {
  if (gone.includes(activity.playing)) stopCall();
  activity.calls = activity.calls.filter(c => !gone.includes(c));
  showLog();
  for (const { id } of gone) logSounds.delete(id);
  if (logBase) await inLogBase("readwrite", (calls, sounds) => { for (const { id } of gone) { calls.delete(id); sounds.delete(id); } }).catch(() => {});
}

// ---- What is heard ----

// Computer sound: a piece that is played. open: the squelch lets it through.
function logSound(samples, open, rate) {
  if (!activity.on || !canLog()) return joiner.end();
  const { units, mode } = sound;
  if (open && (!live.on || sound.byHand || live.open)) joiner.hear(units, performance.now(), { samples, rate, level: link.app.level, about: () => ({ mode: mode === "WFM" ? "FM" : mode, name: whoIsOn(units, mode === "WFM" ? "FM" : mode, live.on && !sound.byHand ? live.stepUnits : OTHER_STEP) }) });
}

// Not while the squelch can't tell a signal from noise, or for a broadcast station or packets.
const canLog = () => !packets && !link.app?.fm && (sound.byHand ? sound.squelch > SQUELCH_OPEN : live.on && live.line !== null);

// The radio's own spectrum: only who and when, because the sound stays in the radio.
function logRadio() {
  const now = performance.now();
  if (activity.on && !link.app && link.connected && heard?.now) {
    const { units, mode, step } = heard;
    joiner.hear(units, now, { about: () => ({ mode, name: whoIsOn(units, mode, step) }) });
  }
  joiner.tick(now);
  sayLog();
}

// ---- Playing ----

async function playCall(call) {
  stopCall();
  activity.playing = call;
  showLog();
  const samples = await soundOfCall(call).catch(() => null);
  if (activity.playing !== call) return;
  if (!samples?.length) { call.bytes = 0; stopCall(); return showLog(); }
  activity.context ??= new AudioContext();
  await activity.context.resume();
  if (activity.playing !== call) return;
  const buffer = activity.context.createBuffer(1, samples.length, LOG_RATE);
  buffer.copyToChannel(Float32Array.from(samples, v => v / 32768), 0);
  const player = activity.player = new AudioBufferSourceNode(activity.context, { buffer }), volume = new GainNode(activity.context, { gain: soundGain() });
  player.connect(volume).connect(activity.context.destination);
  setSoundVolume();  // what is on the air is silent meanwhile, but still logged
  player.onended = () => {
    if (activity.player !== player) return;
    call.played = true;
    if (logBase) inLogBase("readwrite", calls => { calls.put(call); }).catch(() => {});
    const more = activity.queue;
    stopCall();
    if (more) playNew();
  };
  player.start();
}

function stopCall() {
  const { player } = activity;
  Object.assign(activity, { playing: null, player: null, queue: false });
  player?.stop();
  setSoundVolume();
  showLog();
}

const newCalls = () => activity.calls.filter(c => c.bytes && !c.played);

// One after the other, the oldest first.
function playNew() {
  const next = newCalls().at(-1);
  if (!next) return;
  playCall(next);
  activity.queue = true;
  showLog();
}

// ---- On the page ----

function sayLog() {
  const today = new Date().toDateString(), calls = activity.calls.filter(c => new Date(c.at).toDateString() === today), counts = new Map();
  for (const { units } of calls) counts.set(units, (counts.get(units) ?? 0) + 1);
  const busiest = [...counts].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([units, n]) => `${logMhz(units)} (${n})`).join(", ");
  const count = `${calls.length} call${calls.length === 1 ? "" : "s"} today${calls.length > 1 ? `. Busiest: ${busiest}` : ""}`;
  let text = activity.problem;
  if (!text && activity.on && link.app && sound.on && sound.byHand && !packets && !link.app.fm && sound.squelch <= SQUELCH_OPEN) text = "Nothing is logged while the squelch is off. Move it up until the hiss stops";
  const problem = !!text;
  text ||= activity.on && !link.app && !link.connected ? `Waiting for the radio. ${count}` : activity.on && !link.app ? `Without sound: start Computer sound to record too. ${count}` : count;
  if ($("logStatus").textContent !== text) $("logStatus").textContent = text;
  $("logStatus").classList.toggle("problem", problem);
}

function showLog() {
  const { calls, playing } = activity, waiting = newCalls().length, today = new Date().toDateString();
  $("logStart").textContent = activity.on ? "Stop" : "Start";
  $("logStart").classList.toggle("on", activity.on);
  $("logPlay").textContent = playing ? "Stop playing" : waiting ? `Play new (${waiting})` : "Play new";
  $("logPlay").disabled = !playing && !waiting;
  $("logSave").disabled = $("logClear").disabled = !calls.length;
  $("logList").hidden = !calls.length;
  sayLog();
  $("logList").replaceChildren(...calls.slice(0, LOG_SHOWN).map(call => {
    const row = document.createElement("li"), at = new Date(call.at), add = (tag, name, text, title, action) => {
      const element = document.createElement(tag);
      element.className = name;
      element.textContent = text;
      if (title) { element.title = title; element.setAttribute("aria-label", title); }
      if (action) element.addEventListener("click", () => { element.blur(); action(); });
      row.append(element);
    };
    const time = at.toLocaleTimeString("en-GB"), day = at.toDateString() === today ? "" : `${at.toLocaleDateString("en-GB", { day: "numeric", month: "short" })} `;
    row.classList.toggle("new", !!call.bytes && !call.played);
    row.classList.toggle("on", call === playing);
    if (call.bytes) add("button", "play", call === playing ? "■" : "▶", call === playing ? "Stop" : `Play ${logMhz(call.units)} at ${time}`, () => call === activity.playing ? stopCall() : playCall(call));
    else add("span", "play", "");
    add("span", "time", day + time);
    add("span", "mhz", logMhz(call.units));
    add("span", "name", call.name || "No name listed", call.name);
    add("span", "length", logLength(call.seconds), "Minutes and seconds");
    if (call.bytes) add("button", "save", "⤓", "Save this sound as a WAV file", () => saveCall(call));
    else add("span", "save", "");
    add("button", "remove", "×", `Remove ${logMhz(call.units)} at ${time}`, () => removeCalls([call]));
    return row;
  }));
}

const fileTime = at => { const d = new Date(at), two = n => String(n).padStart(2, "0"); return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}-${two(d.getHours())}${two(d.getMinutes())}${two(d.getSeconds())}`; };

async function saveCall(call) {
  const samples = await soundOfCall(call).catch(() => null);
  if (!samples) return;
  const wav = new WavFile(LOG_RATE);
  wav.add(Float32Array.from(samples, v => v / 32768));
  download(wav.blob(), `uvk1-${logMhz(call.units)}-MHz-${fileTime(call.at)}.wav`);
}

function saveLog() {
  const quote = text => `"${String(text).replace(/"/g, '""')}"`;
  const lines = [...activity.calls].reverse().map(c => [fileTime(c.at).slice(0, 10), new Date(c.at).toLocaleTimeString("en-GB"), logMhz(c.units), c.mode, c.seconds, c.level ?? "", quote(c.name)].join(","));
  download(new Blob(["\ufeff", ["Date,Time,MHz,Mode,Seconds,dBm,Name", ...lines].join("\r\n"), "\r\n"], { type: "text/csv" }), `uv-k1-activity-${fileTime(Date.now())}.csv`);
}

$("logStart").addEventListener("click", event => {
  event.currentTarget.blur();
  activity.on = !activity.on;
  if (!activity.on) joiner.end();
  localStorage.setItem(LOG_STORE, activity.on ? "1" : "");
  showLog();
});
$("logPlay").addEventListener("click", event => {
  event.currentTarget.blur();
  if (activity.playing) stopCall(); else playNew();
});
$("logSave").addEventListener("click", event => { event.currentTarget.blur(); saveLog(); });
let logSure = 0;
$("logClear").addEventListener("click", event => {
  const button = event.currentTarget, sure = !!logSure, reset = () => { clearTimeout(logSure); logSure = 0; button.textContent = "Clear"; button.classList.remove("sure"); };
  button.blur();
  reset();
  if (sure) return removeCalls([...activity.calls]);
  button.textContent = "Delete all?";
  button.classList.add("sure");
  logSure = setTimeout(reset, 4000);
});

activity.on = !!localStorage.getItem(LOG_STORE);
showLog();
openLogBase().then(async base => {
  logBase = base;
  const stored = base ? await inLogBase("readonly", calls => calls.getAll()).catch(() => []) : [];
  activity.calls = [...activity.calls, ...stored.reverse()];
  showLog();
});
setInterval(logRadio, 250);
window.addEventListener("pagehide", () => joiner.end());
