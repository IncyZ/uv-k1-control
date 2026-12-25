// The Message decoder panel: reads aircraft messages (ACARS) and packet radio from the radio's sound over USB-C.
// The decoders are in acars.js (acars-words.js explains its messages) and packet.js, the sound in radio-sound.js. On the airband it reads the first, anywhere else the second.
"use strict";

const PACKET_STORE = "uvk1-packet", PACKET_OPEN_STORE = "uvk1-packet-open", LINES_STORE = "uvk1-packet-lines";
const PACKETS_KEPT = 300;
const REPEAT_MS = 10 * 60000;  // the same message again within this is one line with a count: an aircraft repeats it until the ground answers
const BURST_DB = 10;        // above the noise, for a signal
const BURST_END_MS = 700;   // the level comes 5 times a second, and a packet is read only once it has ended
const KEPT_S = 60;          // of sound, for the file

let packets = null;         // what is running: { decoder, aircraft, rate, noise, level, bursts, read, burst, before, kept }
let packetsStarting = false;
let packetLines = [];       // [{ at, last, count, key, units, item, ...packet }], oldest first

// What the places in the list are for, in words for somebody new to radio.
const AIRCRAFT_ABOUT = "Airliners and their airlines send each other short written messages: take-off and landing times, weather, gates. On air each is a rasp of under a second.";
const NETWORK_ABOUT = "Radio amateurs' computers pass on notes and mail by radio. On air it is a short burst of noise.";
const ABOUT = {
  "144.950": NETWORK_ABOUT, "144.9375": NETWORK_ABOUT, "144.925": NETWORK_ABOUT,
  "144.800": "Amateurs' cars, homes and weather stations send where they are, or their weather.",
  "145.825": "The Space Station repeats amateurs' messages. It can be heard for about 10 minutes at a time, a few times a day.",
  "": "Type any frequency in Computer sound. On the airband this reads aircraft messages, anywhere else amateur ones.",
};

const packetTime = at => at.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });

function sayPackets(text, problem = false) {
  if ($("packetStatus").textContent !== text) $("packetStatus").textContent = text;
  $("packetStatus").classList.toggle("problem", problem);
}

function showPackets() {
  if (!packets && !packetsStarting && !$("packetStatus").textContent) sayPackets("Off. Click Start to stay on this channel and read what is sent");
  $("packetStart").textContent = packets ? "Stop" : "Start";
  $("packetStart").classList.toggle("on", !!packets);
  $("packetStart").disabled = packetsStarting;
  $("packetClear").disabled = $("packetSave").disabled = !packetLines.length;
  $("packetSound").disabled = !packets?.kept.count;
  showRead();
}

// The button beside Hold, when the frequency last heard is one of those in the list.
const messagesOn = units => [...$("packetWhere").options].find(o => o.value && Math.abs(readMhz(o.value) - units) < 100);
function showRead() {
  $("readHere").hidden = !heard || !messagesOn(heard.units);
  $("readHere").textContent = packets ? "Stop reading" : "Read messages";
  $("readHere").classList.toggle("on", !!packets);
  $("readHere").title = packets ? "Stops the Message decoder" : "Stays here and turns the bursts of noise into words, in the Message decoder on the right";
}

function readHere() {
  if (packets) return stopPackets();
  $("packetWhere").value = messagesOn(heard.units).value;
  showAbout();
  $("packet").open = true;
  $("packet").scrollIntoView({ block: "nearest" });
  startPackets();
}

// { head: beside the time, who, plain: lines in plain words, text, about: for hovering }
function packetWords(p) {
  if (p.aircraft) {
    const who = p.from || "all aircraft";
    return {
      head: p.fromAircraft ? "From an aircraft" : "From the ground", who: [p.fromAircraft ? p.from : `To ${who}`, p.flight && `flight ${p.flight}`, p.kind].filter(Boolean).join(" · "), plain: acarsWords(p),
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

function addPacket(packet) {
  if (packets) packets.read++;
  const now = new Date(), key = JSON.stringify([sound.units, packet]), before = packetLines.findLast(l => l.key === key);
  if (before && now - before.last < REPEAT_MS) {
    Object.assign(before, { last: now, count: before.count + 1 });
    before.item.querySelector("small").textContent = packetHead(before);
    return showPackets();
  }
  addLine({ ...packet, at: now, last: now, count: 1, key, units: sound.units });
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
  if (!packets) return;
  const aircraft = inAirband(sound.units);
  if (packets.rate !== rate || packets.aircraft !== aircraft) {
    const decoder = aircraft ? new AcarsDecoder(rate, m => addPacket({ ...m, aircraft })) : new PacketDecoder(rate, addPacket);
    Object.assign(packets, { rate, aircraft, decoder, kept: new LastSound(rate), burst: null });
    showPackets();
  }
  packets.kept.add(samples);
  packets.decoder.feed(samples);
}

// Counts the bursts, to tell what couldn't be read from nothing being there. Called with each level the radio sends.
function checkBurst(level) {
  if (!packets || level === null) return;
  const now = performance.now();
  packets.noise = packets.noise === null ? level : Math.min(level, packets.noise + 0.05);
  packets.open = level >= packets.noise + BURST_DB;
  if (packets.open) {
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

// AM for aircraft. FM for the others, and Raw: both speeds need the sound from before the radio's filter, 9600 most of all.
function setPacketMode(units) {
  const aircraft = inAirband(units);
  $("soundMode").value = aircraft ? "AM" : packets.before.mode === "WFM" ? "WFM" : "FM";
  $("soundRaw").checked = !aircraft;
}

async function startPackets() {
  if (packets || packetsStarting) return;
  if (tuner.busy) return sayPackets("The radio is busy. Try again in a moment", true);
  packetsStarting = true;
  showPackets();
  try {
    if (!link.app) {
      sayPackets("Starting Computer sound…");
      await useQuick("Computer sound", openSound, [...$("quick").children].find(b => b.textContent.startsWith("Computer sound")), sayPackets);
      if (!link.app) return;  // it has said why
    }
    const chosen = $("packetWhere").value;
    if (chosen) $("soundMhz").value = chosen;
    const before = { mode: $("soundMode").value, raw: $("soundRaw").checked };
    packets = { decoder: null, aircraft: null, rate: 0, noise: null, open: false, bursts: 0, read: 0, damaged: 0, other: 0, burst: null, last: "", kept: { count: 0 }, before };
    setPacketMode(readMhz($("soundMhz").value));
    await startSound();
    localStorage.setItem(PACKET_STORE, chosen);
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
}

function stopPackets(text = "", problem = false) {
  if (!packets) return;
  endPackets();
  if (sound.on && sound.byHand) { if (live.on) live.back(); else stopSound(); }
  sayPackets(text, problem);
  showPackets();
}

setInterval(() => {
  if (!packets || packetsStarting) return;
  if (!sound.on || !sound.byHand || link.app?.fm) return stopPackets(link.app ? "Stopped, because the radio went to something else" : "The radio's sound was stopped", !link.app);
  if (inAirband(sound.units) !== ($("soundMode").value === "AM")) {  // moved there or away by hand
    setPacketMode(sound.units);
    tryListen();
  }
  const { bursts, read, last } = packets;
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
  if (!packets || !event.target.value) return;
  $("soundMhz").value = event.target.value;
  setPacketMode(readMhz(event.target.value));
  Object.assign(packets, { noise: null, burst: null, last: "" });
  localStorage.setItem(PACKET_STORE, event.target.value);
  tryListen();
});
$("packetClear").addEventListener("click", event => {
  event.currentTarget.blur();
  packetLines = [];
  $("packetText").replaceChildren();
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
// The list stays when the page is refreshed, in this tab.
addEventListener("pagehide", () => {
  try { sessionStorage.setItem(LINES_STORE, JSON.stringify(packetLines.map(({ item, ...line }) => line))); } catch {}  // no room: then it doesn't
});
try {
  for (const line of JSON.parse(sessionStorage.getItem(LINES_STORE)) ?? []) addLine({ ...line, at: new Date(line.at), last: new Date(line.last) });
} catch { packetLines = []; $("packetText").replaceChildren(); }
showPackets();
