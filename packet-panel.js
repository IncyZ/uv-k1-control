// The Message decoder panel: reads aircraft messages (ACARS) and packet radio from the radio's sound over USB-C.
// The decoders are in acars.js (acars-words.js explains its messages) and packet.js, the sound in radio-sound.js. On the airband it reads the first, anywhere else the second.
"use strict";

const PACKET_STORE = "uvk1-packet", PACKET_OPEN_STORE = "uvk1-packet-open", LINES_STORE = "uvk1-packet-lines";
const PACKETS_KEPT = 300, KEPT_MS = 24 * 3600000;
const REPEAT_MS = 10 * 60000;  // the same message again within this is one line with a count: an aircraft repeats it until the ground answers
const PART_MS = 60000;      // the next part of a long message comes within this
const ROUND = ["131.725", "131.825", "131.525", "131.850", "131.550", "136.750", "136.900"];  // the choice "round": one after the other
const ROUND_QUIET_MS = 8000;                              // on a channel without any message in the list, which has those of a day
const ROUND_MS = 15000, ROUND_MOST_MS = 60000;           // on each, and this long after a burst there, but no longer in all than the second
const BURST_DB = 10;        // above the noise, for a signal
const NOISY = -110;         // dBm: more background noise than this hides weak aircraft. In a quiet place it is about -120
const NO_BURST_MS = 30000;     // without any burst, before it says why
const BURST_END_MS = 700;   // the level comes 5 times a second, and a packet is read only once it has ended
const KEPT_S = 60;          // of sound, for the file

let packets = null;         // what is running: { decoder, aircraft, rate, noise, level, bursts, read, burst, before, kept }
let packetsStarting = false;
let along = null;           // while it isn't: { units, rate, decoder }, which tries whatever the radio stops on
let packetLines = [];       // [{ at, last, count, key, units, item, ...packet }], oldest first

// What the places in the list are for, in words for somebody new to radio.
const AIRCRAFT_ABOUT = "Airliners and their airlines send each other short written messages: take-off and landing times, weather, gates. On air each is a rasp of under a second.";
const NETWORK_ABOUT = "Radio amateurs' computers pass on notes and mail by radio. On air it is a short burst of noise.";
const ABOUT = {
  "144.950": NETWORK_ABOUT, "144.9375": NETWORK_ABOUT, "144.925": NETWORK_ABOUT,
  "144.800": "Amateurs' cars, homes and weather stations send where they are, or their weather.",
  "145.825": "The Space Station repeats amateurs' messages. It can be heard for about 10 minutes at a time, a few times a day.",
  round: "Listens to all the aircraft channels one after the other, and stays longer where it has read messages or something is being sent. The radio can hear only one at a time.",
  "": "The frequency heard last, or typed in Computer sound. On the airband this reads aircraft messages, anywhere else amateur ones.",
};
const OFF_TEXT = "Off. Click Start to stay on this channel and read what is sent";
const ALONG_TEXT = "Tries to read every signal the spectrum stops on. The stop often comes too late for a whole message: Start stays on this channel and misses nothing";

const packetTime = at => at.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });

function sayPackets(text, problem = false) {
  if ($("packetStatus").textContent !== text) $("packetStatus").textContent = text;
  $("packetStatus").classList.toggle("problem", problem);
}

function showPackets() {
  if (!packets && !packetsStarting && !$("packetStatus").textContent) sayPackets(OFF_TEXT);
  $("packetStart").textContent = packets ? "Stop" : "Start";
  $("packetStart").classList.toggle("on", !!packets);
  $("packetStart").disabled = packetsStarting;
  $("packetClear").disabled = $("packetSave").disabled = !packetLines.length;
  $("packetSound").disabled = !packets?.kept.count;
  showRead();
}

// The one in the list for a frequency, if there is one.
const messagesOn = units => [...$("packetWhere").options].find(o => o.value && Math.abs(readMhz(o.value) - units) < 100);
function showRead() {
  $("readHere").classList.toggle("waiting", !heard);
  if (!heard) return;
  $("readHere").textContent = packets ? "Stop decoding" : "Decode message";
  $("readHere").classList.toggle("on", !!packets);
  $("readHere").title = packets ? "Stops the Message decoder" : "Stays here and turns the bursts of noise into words, in the Message decoder on the right";
}

// From names.js, when the spectrum stops on a signal: the list goes along to its channel, so that Start reads what was just heard.
// One that isn't in the list is in Computer sound by now. Not while it runs, nor while somebody is choosing.
function followHeard() {
  const option = messagesOn(heard.units);
  if (packets || packetsStarting || document.activeElement === $("packetWhere") || (!option && !link.app)) return;
  if ($("packetWhere").value === "round" && ROUND.includes(option?.value)) return;  // that is one of them
  chooseChannel(option?.value ?? "");
}

function chooseChannel(value) {
  showTyped();
  if ($("packetWhere").value === value) return;
  $("packetWhere").value = value;
  showAbout();
}

// The last in the list says which frequency it means.
function showTyped() {
  const units = readMhz($("soundMhz").value), text = units === null ? "The frequency in Computer sound" : `${soundMhz(units)} · heard last, or typed`;
  const option = [...$("packetWhere").options].at(-1);
  if (option.textContent !== text) option.textContent = text;
}

function readHere() {
  if (packets) return stopPackets();
  const { units } = heard;
  chooseChannel(messagesOn(units)?.value ?? "");
  $("packet").open = true;
  $("packet").scrollIntoView({ block: "nearest" });
  startPackets(soundMhz(units));
}

// { head: beside the time, who, plain: lines in plain words, text, about: for hovering }
function packetWords(p) {
  if (p.aircraft) {
    const who = p.from || "all aircraft", explained = acarsWords(p);
    return {
      head: p.fromAircraft ? "From an aircraft" : "From the ground", who: [p.fromAircraft ? p.from : `To ${who}`, p.flight && `flight ${p.flight}`, p.kind].filter(Boolean).join(" · "), plain: explained.length || !p.follows ? explained : [`The rest of its message of ${p.follows}`],
      text: p.text + (p.more ? " (continues)" : ""),
      about: `${p.fromAircraft ? `Sent by the aircraft with registration ${p.from}${p.flight ? `, flying as ${p.flight}` : ""}` : `Sent from the ground to ${p.from ? `the aircraft with registration ${p.from}` : who}`}. Message code ${p.label}: ${p.kind}`,
    };
  }
  return {
    head: [p.baud === 9600 ? "9600" : "", p.kind === "Message" ? "" : p.kind].filter(Boolean).join(" · "), who: `${p.from} → ${[p.to, ...p.via].join(", ")}`, plain: [], text: p.text,
    about: `Sent by the amateur station ${p.from} to ${p.to}${p.via.length ? `, by way of ${p.via.join(", ")}. A * marks a station that has repeated it` : ""}`,
  };
}

const packetHead = l => [packetTime(l.at), `${soundMhz(l.units)} MHz`, packetWords(l).head, l.count > 1 && `×${l.count}, last ${packetTime(l.last)}`].filter(Boolean).join(" · ");

function addPacket(packet, units = sound.units) {
  if (packets) packets.read++;
  const now = new Date(), key = JSON.stringify([units, packet]), before = packetLines.findLast(l => l.key === key);
  if (before && now - before.last < REPEAT_MS) {
    Object.assign(before, { last: now, count: before.count + 1 });
    before.item.querySelector("small").textContent = packetHead(before);
    keepLines();
    return showPackets();
  }
  // A long message comes in parts.
  const part = packet.aircraft && packetLines.findLast(l => l.from === packet.from && l.label === packet.label && l.fromAircraft === packet.fromAircraft && l.units === units);
  const follows = part?.more && now - part.last < PART_MS ? packetTime(part.at) : "";
  addLine({ ...packet, follows, at: now, last: now, count: 1, key, units });
  keepLines();
}

// For the waterfall: what was read in the last ms, the newest first. at is on the clock of performance.now().
const packetSaid = new WeakMap();  // a line of the list -> { who, words }
function messagesSince(ms) {
  const now = Date.now(), found = packetLines.filter(l => now - l.last < ms).sort((a, b) => b.last - a.last);
  return found.map(l => {
    if (!packetSaid.has(l)) {
      const { plain, text } = packetWords(l);
      packetSaid.set(l, { who: l.aircraft ? [l.fromAircraft ? l.from : `To ${l.from || "all aircraft"}`, l.flight].filter(Boolean).join("  ") : `${l.from} → ${l.to}`, words: plain.join(". ") || (l.aircraft ? l.kind : text) });
    }
    const { who, words } = packetSaid.get(l);
    return { line: l, units: l.units, at: performance.now() - (now - l.last), who: l.count > 1 ? `${who}  ×${l.count}` : who, words };
  });
}

// The list stays when the page is refreshed or closed, for a day.
function keepLines() {
  try { localStorage.setItem(LINES_STORE, JSON.stringify(packetLines.map(({ item, ...line }) => line))); } catch {}  // no room: then it doesn't
}

function addLine(line) {
  const item = document.createElement("li"), head = document.createElement("small"), text = document.createElement("span"), words = packetWords(line);
  line.item = item;
  packetLines.push(line);
  head.textContent = packetHead(line);
  // As it was sent below its explanation, in small print.
  text.textContent = [words.who, ...(words.plain.length ? [] : [words.text])].filter(Boolean).join("\n");
  item.title = words.about;
  item.append(head, text);
  if (words.plain.length) {
    const plain = document.createElement("span"), raw = document.createElement("small");
    plain.className = "plain";
    plain.textContent = words.plain.join("\n");
    raw.className = "raw";
    raw.textContent = words.text;
    item.append(plain, raw);
  }
  const list = $("packetText"), atEnd = list.scrollHeight - list.scrollTop - list.clientHeight < 30;
  list.append(item);
  while (packetLines.length > PACKETS_KEPT) { packetLines.shift(); list.firstChild.remove(); }
  if (atEnd) list.scrollTop = list.scrollHeight;
  showPackets();
}

// The last minute of sound as it came, for a file.
class LastSound {
  constructor(rate) {
    Object.assign(this, { rate, ring: new Float32Array(rate * KEPT_S), count: 0 });
  }

  add(samples) { for (const v of samples) this.ring[this.count++ % this.ring.length] = v; }

  wav() {
    const wav = new WavFile(this.rate), at = this.count % this.ring.length;
    if (this.count > this.ring.length) wav.add(this.ring.subarray(at));
    wav.add(this.ring.subarray(0, this.count > this.ring.length ? at : this.count));
    return wav;
  }
}

// From radio-sound.js, with all of the sound.
function takePackets(samples, rate) {
  if (!packets) return readAlong(samples, rate);
  const aircraft = inAirband(sound.units);
  if (packets.rate !== rate || packets.aircraft !== aircraft) {
    const decoder = aircraft ? new AcarsDecoder(rate, m => addPacket({ ...m, aircraft })) : new PacketDecoder(rate, p => addPacket(p));
    Object.assign(packets, { rate, aircraft, decoder, kept: new LastSound(rate), burst: null });
    showPackets();
  }
  packets.kept.add(samples);
  packets.decoder.feed(samples);
}

// A named airband channel that isn't in the list is for talking: say so, or no messages looks like a fault.
function alongText(units) {
  const name = !messagesOn(units) && inAirband(units) && heard?.units === units && heard.stations[0]?.name;
  return name ? `${soundMhz(units)} MHz is ${name}: normally people talking, with no messages to read` : ALONG_TEXT;
}

// Without Start it tries every signal, on any frequency, while the panel is open. The decoders pass on only what has a right check sum, so voices give nothing.
function readAlong(samples, rate) {
  if (link.app?.fm || packetsStarting || !$("packet").open) { along = null; return; }
  const { units } = sound;
  if (along?.units !== units || along.rate !== rate) {
    const aircraft = inAirband(units);
    along = { units, rate, decoder: aircraft ? new AcarsDecoder(rate, m => addPacket({ ...m, aircraft }, units)) : new PacketDecoder(rate, p => addPacket(p, units)) };
    sayPackets(alongText(units));
  }
  along.decoder.feed(samples);
}

const roundStay = mhz => packetLines.some(l => l.units === readMhz(mhz)) ? ROUND_MS : ROUND_QUIET_MS;

// Where a choice in the list starts, and whether it goes on from there.
function startAt(choice) {
  const round = choice === "round", now = performance.now();
  if (choice) $("soundMhz").value = round ? ROUND[0] : choice;
  packets.round = round ? { at: 0, from: now, until: now + roundStay(ROUND[0]) } : null;
}

// The next channel of the round, when nothing has come here for a while.
function goRound() {
  const { round } = packets, now = performance.now();
  if (!round) return;
  if (sound.units !== readMhz(ROUND[round.at])) {  // somebody went to another frequency
    packets.round = null;
    return chooseChannel(messagesOn(sound.units)?.value ?? "");
  }
  if (packets.burst) round.until = Math.min(now + ROUND_MS, round.from + ROUND_MOST_MS);
  if (now < round.until || packets.burst) return;
  const at = (round.at + 1) % ROUND.length;
  Object.assign(round, { at, from: now, until: now + roundStay(ROUND[at]) });
  Object.assign(packets, { noise: null });
  $("soundMhz").value = ROUND[round.at];
  sound.units = readMhz(ROUND[round.at]);
  tryListen();
}

// Counts the bursts, to tell what couldn't be read from nothing being there. Called with each level the radio sends.
function checkBurst(level) {
  if (!packets || level === null) return;
  const now = performance.now();
  packets.noise = packets.noise === null ? level : Math.min(level, packets.noise + 0.05);
  if (level >= packets.noise + BURST_DB) {
    packets.burst ??= { read: packets.read, marks: packets.decoder?.marks ?? [0, 0] };
    packets.burstAt = now;
  } else if (packets.burst && now - packets.burstAt > BURST_END_MS) {
    const { read, marks } = packets.burst, noticed = packets.decoder?.marks.some((m, i) => m > marks[i]);
    packets.burst = null;
    packets.bursts++;
    if (packets.read > read) packets.last = "";
    else if (noticed) { packets.damaged++; packets.last = "The last one was a message, but too weak or damaged to read"; }
    else { packets.other++; packets.last = "The last one wasn't a kind this can read"; }
  }
}

// Why there may be nothing: otherwise it looks like a fault.
function quietText() {
  const { since, bursts, noise } = packets;
  if (bursts || noise === null || performance.now() - since < NO_BURST_MS) return "";
  return noise > NOISY ? `Background noise is high here (${Math.round(noise)} dBm), which hides weak signals. Try the aerial by a window, away from chargers and screens`
    : "Nothing strong enough yet. Minutes without any are normal";
}

// AM for aircraft. FM for the others, and Raw: both speeds need the sound from before the radio's filter, 9600 most of all.
function setPacketMode(units) {
  const aircraft = inAirband(units);
  $("soundMode").value = aircraft ? "AM" : packets.before.mode === "WFM" ? "WFM" : "FM";
  $("soundRaw").checked = !aircraft;
}

async function startPackets(mhz = $("packetWhere").value) {
  if (packets || packetsStarting) return;
  if (tuner.busy) return sayPackets("The radio is busy. Try again in a moment", true);
  packetsStarting = true;
  showPackets();
  try {
    if (!link.app) {
      sayPackets("Starting Computer sound…");
      await useQuick("Computer sound", openSound, $("liveSweep"), sayPackets);
      if (!link.app) return;  // it has said why
    }
    along = null;
    const before = { mode: $("soundMode").value, raw: $("soundRaw").checked };
    packets = { decoder: null, aircraft: null, rate: 0, noise: null, bursts: 0, read: 0, damaged: 0, other: 0, burst: null, last: "", since: performance.now(), kept: { count: 0 }, before };
    startAt(mhz);
    showTyped();
    setPacketMode(readMhz($("soundMhz").value));
    await startSound();
    localStorage.setItem(PACKET_STORE, $("packetWhere").value);
  } catch (error) {
    if (packets) endPackets();
    sayPackets(error.message, true);
  } finally {
    packetsStarting = false;
    showPackets();
  }
}

// Puts the panel's settings back.
function endPackets() {
  const { mode, raw } = packets.before;
  $("soundMode").value = mode;
  $("soundRaw").checked = raw;
  rememberSound();
  packets.kept = { count: 0 };
  packets = null;
  if (live.on && !live.list) followMode(live.band);
}

function stopPackets(text = "", problem = false) {
  if (!packets) return;
  endPackets();
  if (sound.on && sound.byHand) { if (live.on) live.back(); else stopSound(); }
  sayPackets(text, problem);
  showPackets();
}

setInterval(() => {
  if (document.activeElement !== $("packetWhere")) showTyped();
  if (!packets && along && !live.on && !sound.on) { along = null; sayPackets(OFF_TEXT); }
  if (!packets || packetsStarting || sound.moving) return;
  if (!sound.on || !sound.byHand || link.app?.fm) return stopPackets(link.app ? "Stopped, because the radio went to something else" : "The radio's sound was stopped", !link.app);
  if (inAirband(sound.units) !== ($("soundMode").value === "AM")) {  // moved there or away by hand
    setPacketMode(sound.units);
    tryListen();
  }
  goRound();
  const { bursts, read } = packets, last = packets.last || quietText();
  sayPackets([`Listening on ${soundMhz(sound.units)} MHz`, `${bursts} burst${bursts === 1 ? "" : "s"}, ${read} message${read === 1 ? "" : "s"} read`, last].filter(Boolean).join(". "));
  $("packetSound").disabled = !packets.kept.count;
}, 250);

// ---- Buttons ----

$("readHere").addEventListener("click", event => {
  event.currentTarget.blur();
  readHere();
});
const packetFile = extension => `uvk1-messages-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-")}.${extension}`;
$("packetStart").addEventListener("click", event => {
  event.currentTarget.blur();
  if (packets) stopPackets(); else startPackets();
});
const showAbout = () => { $("packetAbout").textContent = ABOUT[$("packetWhere").value] ?? AIRCRAFT_ABOUT; };
$("packetWhere").addEventListener("change", event => {
  event.target.blur();
  showAbout();
  if (!event.target.value) return;
  if (!packets) { if (link.app) startPackets(); return; }  // choosing is enough while Computer sound is on
  startAt(event.target.value);
  setPacketMode(readMhz($("soundMhz").value));
  Object.assign(packets, { noise: null, burst: null, last: "", since: performance.now() });
  localStorage.setItem(PACKET_STORE, event.target.value);
  tryListen();
});
$("packetClear").addEventListener("click", event => {
  event.currentTarget.blur();
  packetLines = [];
  $("packetText").replaceChildren();
  keepLines();
  showPackets();
});
$("packetSave").addEventListener("click", event => {
  event.currentTarget.blur();
  const times = l => l.count > 1 ? `  ×${l.count}, last ${packetTime(l.last)}` : "";
  const lines = packetLines.map(l => l.aircraft ? `${l.at.toLocaleString()}  ${soundMhz(l.units)} MHz  ACARS ${l.label}  ${packetWords(l).head}  ${packetWords(l).who}${times(l)}${packetWords(l).plain.map(w => `\r\n    = ${w}`).join("")}${l.text ? `\r\n    ${packetWords(l).text.replace(/\n/g, "\r\n    ")}` : ""}` : `${l.at.toLocaleString()}  ${soundMhz(l.units)} MHz  ${l.baud} baud  ${l.from} > ${[l.to, ...l.via].join(",")}  ${l.kind}${times(l)}${l.text ? `\r\n    ${l.text.replace(/\n/g, "\r\n    ")}` : ""}`);
  download(new Blob([lines.join("\r\n")], { type: "text/plain" }), packetFile("txt"));
});
$("packetSound").addEventListener("click", event => {
  event.currentTarget.blur();
  if (packets?.kept.count) download(packets.kept.wav().blob(), packetFile("wav"));
});
{
  const chosen = localStorage.getItem(PACKET_STORE);
  if (chosen !== null && [...$("packetWhere").options].some(o => o.value === chosen)) $("packetWhere").value = chosen;
}
$("packet").open = localStorage.getItem(PACKET_OPEN_STORE) === "1";
$("packet").addEventListener("toggle", () => localStorage.setItem(PACKET_OPEN_STORE, $("packet").open ? "1" : "0"));
showAbout();
try {
  for (const line of JSON.parse(localStorage.getItem(LINES_STORE) ?? sessionStorage.getItem(LINES_STORE)) ?? []) if (Date.now() - new Date(line.last) < KEPT_MS) addLine({ ...line, at: new Date(line.at), last: new Date(line.last) });
} catch { packetLines = []; $("packetText").replaceChildren(); }
showPackets();
