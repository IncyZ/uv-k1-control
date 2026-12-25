// The Packet data panel: reads packet radio from the radio's sound over USB-C. The decoder is in packet.js, the sound in radio-sound.js.
"use strict";

const PACKET_STORE = "uvk1-packet";
const PACKETS_KEPT = 300;
const BURST_DB = 10;        // above the noise, for a signal
const BURST_END_MS = 700;   // the level comes 5 times a second, and a packet is read only once it has ended
const KEPT_S = 60;          // of sound, for the file

let packets = null;         // what is running: { decoder, rate, noise, level, bursts, read, burst, before, kept }
let packetsStarting = false;
let packetLines = [];       // [{ at, units, ...packet }], oldest first

const packetTime = at => at.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });

function sayPackets(text, problem = false) {
  if ($("packetStatus").textContent !== text) $("packetStatus").textContent = text;
  $("packetStatus").classList.toggle("problem", problem);
}

function showPackets() {
  $("packetStart").textContent = packets ? "Stop" : "Start";
  $("packetStart").classList.toggle("on", !!packets);
  $("packetStart").disabled = packetsStarting;
  $("packetClear").disabled = $("packetSave").disabled = !packetLines.length;
  $("packetSound").disabled = !packets?.kept.count;
}

function addPacket(packet) {
  const line = { ...packet, at: new Date(), units: sound.units }, item = document.createElement("li"), head = document.createElement("small"), text = document.createElement("span");
  packetLines.push(line);
  head.textContent = [packetTime(line.at), `${soundMhz(line.units)} MHz`, packet.baud === 9600 ? "9600" : "", packet.kind === "Message" ? "" : packet.kind].filter(Boolean).join(" · ");
  text.textContent = `${packet.from} → ${[packet.to, ...packet.via].join(", ")}${packet.text ? `\n${packet.text}` : ""}`;
  item.append(head, text);
  const list = $("packetText"), atEnd = list.scrollHeight - list.scrollTop - list.clientHeight < 30;
  list.append(item);
  while (packetLines.length > PACKETS_KEPT) { packetLines.shift(); list.firstChild.remove(); }
  if (atEnd) list.scrollTop = list.scrollHeight;
  if (packets) packets.read++;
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
  if (packets.rate !== rate) {
    Object.assign(packets, { rate, decoder: new PacketDecoder(rate, addPacket), kept: new LastSound(rate) });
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
    else if (noticed) { packets.damaged++; packets.last = "The last one was packet radio, but too weak or damaged to read"; }
    else { packets.other++; packets.last = "The last one wasn't a kind this can read"; }
  }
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
    $("soundMode").value = before.mode === "WFM" ? "WFM" : "FM";
    $("soundRaw").checked = true;  // both speeds need the sound from before the radio's filter, 9600 most of all
    packets = { decoder: null, rate: 0, noise: null, open: false, bursts: 0, read: 0, damaged: 0, other: 0, burst: null, last: "", kept: { count: 0 }, before };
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
  const { bursts, read, last } = packets;
  sayPackets([`Listening on ${soundMhz(sound.units)} MHz`, `${bursts} burst${bursts === 1 ? "" : "s"}, ${read} packet${read === 1 ? "" : "s"} read`, last].filter(Boolean).join(". "));
  $("packetSound").disabled = !packets.kept.count;
}, 250);

// ---- Buttons ----

const packetFile = extension => `uvk1-packet-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-")}.${extension}`;
$("packetStart").addEventListener("click", event => {
  event.currentTarget.blur();
  if (packets) stopPackets(); else startPackets();
});
$("packetWhere").addEventListener("change", event => {
  event.target.blur();
  if (!packets || !event.target.value) return;
  $("soundMhz").value = event.target.value;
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
  const lines = packetLines.map(l => `${l.at.toLocaleString()}  ${soundMhz(l.units)} MHz  ${l.baud} baud  ${l.from} > ${[l.to, ...l.via].join(",")}  ${l.kind}${l.text ? `\r\n    ${l.text.replace(/\n/g, "\r\n    ")}` : ""}`);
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
showPackets();
