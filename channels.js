// Scan my channels: the live spectrum over the channels saved in the radio instead of a band. KScope sweeps them itself; the page says which,
// and how strong each must be. `live.list` is set meanwhile (scope.js). Only the radio's own list is used, and nothing is written in it.
"use strict";

const CHANNELS_WAIT_MS = 2500;   // without another channel coming
const CHANNELS_TRIES = 3;
const PACE_MS = 60;              // between long commands: the radio has room for 256 bytes
const LINES_AT_ONCE = 64;
const UPPER_INPUT = 28000000;    // from here the radio uses its other input, and KScope sweeps those channels last
const GROUP_GAP = 500000;        // 5 MHz: channels closer together have the same kind of noise
const GROUP_LEAST = 5;           // fewer can't tell noise from a signal
const NOISIER = 10;              // dB: a channel this far over its group has a signal, and not more noise
const CHANNEL_SKIPPED = 255;

// The levels of a list of channels. Each has its own noise, so a level is kept as if that were the same everywhere: one squelch line fits all.
class ChannelSweep extends Sweep {
  constructor(channels) {
    super({ first: channels[0].units, step: 833, count: channels.length });
    this.channels = channels;
    this.places = new Map(channels.map((c, k) => [c.units, k]));
    this.raw = Array(channels.length).fill(null);
    this.floors = null;
    this.early = [];  // the sweeps from before the noise was known
    this.groups = [];
    [...channels.keys()].sort((a, b) => channels[a].units - channels[b].units).forEach((k, i, all) => {
      if (!i || channels[k].units - channels[all[i - 1]].units > GROUP_GAP) this.groups.push([]);
      this.groups.at(-1).push(k);
    });
  }

  units(k) { return this.channels[between(k, [0, this.count - 1])].units; }
  place(units) { return this.places.get(units) ?? -1; }
  apart(units) { const floor = this.floors?.[this.place(units)]; return floor == null ? 0 : floor - this.noise; }

  feed({ first, levels, last }) {
    levels.forEach((level, i) => {
      const k = first + i;
      if (k >= this.count) return;
      this.raw[k] = level;
      this.levels[k] = level === null ? null : level - this.apart(this.units(k));
    });
    if (!last) return false;
    this.sweeps++;
    this.learn();
    return true;
  }

  learn() {
    if (!this.floors) {
      this.early.push([...this.raw]);
      this.noise = middleOf(this.raw.filter(l => l !== null));
      if (this.early.length < LEARN_SWEEPS || this.noise === null) return;
      this.floors = this.raw.map((_, k) => middleOf(this.early.map(sweep => sweep[k]).filter(l => l !== null)) ?? this.noise);
    }
    for (const group of this.groups) {
      const known = group.filter(k => this.raw[k] !== null), many = known.length >= GROUP_LEAST;
      const moved = many ? middleOf(known.map(k => this.raw[k] - this.floors[k])) * 0.2 : 0;  // the noise of them all
      for (const k of known) {
        const over = this.raw[k] - this.floors[k] - moved;
        this.floors[k] += moved + (over < 0 ? over * 0.2 : over < NOISIER ? over * 0.05 : 0.02);
      }
      if (!many) continue;
      const most = middleOf(known.map(k => this.floors[k])) + NOISIER;
      for (const k of known) this.floors[k] = Math.min(this.floors[k], most);
    }
    this.noise = middleOf(this.floors);
    this.raw.forEach((level, k) => { this.levels[k] = level === null ? null : level - this.floors[k] + this.noise; });
  }
}

// ---- Reading them ----

// In the order in which KScope sweeps them, and each frequency once.
function sortChannels(all) {
  const seen = new Set(), known = all.filter(({ units }) => kscopeTunes(units) && !seen.has(units) && seen.add(units));
  return known.sort((a, b) => (a.units >= UPPER_INPUT) - (b.units >= UPPER_INPUT) || a.number - b.number);
}

let channelsComing = null;       // { found: number -> channel, names: scan list -> its name, at: when the last one came, done } while they are read
link.onChannel = ({ number, list, units, name, listName, end }) => {
  if (!channelsComing) return;
  channelsComing.at = performance.now();
  if (end) channelsComing.done = true;
  else if (listName) channelsComing.names.set(listName.list, listName.name);
  else channelsComing.found.set(number, { number, list, units, name });
};

async function readChannels() {
  for (let i = 0; i < CHANNELS_TRIES && link.app; i++) {
    const coming = channelsComing = { found: new Map(), names: new Map(), at: performance.now(), done: false };
    link.sendApp(KSCOPE.stop(), KSCOPE.channels());
    while (link.app && !coming.done && channelsComing === coming && performance.now() - coming.at < CHANNELS_WAIT_MS) await sleep(20);
    if (channelsComing !== coming) throw new Error("The channels were asked for twice");
    channelsComing = null;
    if (coming.done) return { channels: sortChannels([...coming.found.values()]), names: coming.names };
  }
  throw new Error("The radio didn't send its channels. Try again");
}

// ---- Groups ----

const GROUP_STORE = "uvk1-channel-group";
const MANY_GROUPS = 12;  // more get smaller buttons
const EVERY_LIST = 25;  // a channel that is in all of the radio's scan lists
// Codes of military airfields in the UK, and words for the others who are military.
const MILITARY_CODE = /\bEG[DOQUVWXY][A-Z]\b/, MILITARY_WORD = /\b(?:Mil|Military|RAF|RAFAT|Nato|Red Arrows)\b/i;

// Military airfields use the civil airband too, so that goes by who is listed there, nearest first. Without a list of stations only 225-400 MHz counts.
function militaryCheck(stations = STATIONS) {
  const airfields = new Set(stations.map(([, name]) => name.match(/^(.+) \S+ EG[DOQUVWXY][A-Z]\b/)?.[1]).filter(Boolean));
  const military = ({ fullName, place }) => MILITARY_CODE.test(`${fullName} ${place}`) || MILITARY_WORD.test(fullName) || [...airfields].some(name => fullName.startsWith(`${name} `));
  return units => {
    if (units > CIVIL_AIR_END) return true;
    const [first, ...others] = stationsOn(units, "AM", 833, stations);
    return !!first && [first, ...others.filter(s => s.off === first.off && s.rank === first.rank)].some(military);
  };
}

// The groups that divide these channels, with the radio's own scan lists at the end: [{ name, about, channels }], all of them first.
function groupChannels(channels, names = new Map()) {
  const military = militaryCheck(), within = (from, to) => ({ units }) => units >= from && units < to, air = ({ units }) => inAirband(units);
  const own = channels.filter(air).map(c => [c, military(c.units)]), split = own.some(([, m]) => m) && own.some(([, m]) => !m);
  const bands = [["2 metres", "Radio amateurs, 144 to 146 MHz", within(14400000, 14600001)], ["Marine", "Ships and coastguard, 156 to 163 MHz", within(15600000, 16300000)],
    ["70 cm", "Radio amateurs, 430 to 440 MHz", within(43000000, 44000001)], ["PMR446", "Licence-free walkie-talkies", within(44600000, 44620000)]];
  const groups = [["Airband", "All aircraft channels, civil and military", air]];
  if (split) groups.push(["Civil air", "Aircraft channels that aren't military", c => own.some(([o, m]) => o === c && !m)],
    ["Military air", STATIONS.length ? "225 to 400 MHz, and the channels of military airfields and controllers between 118 and 137 MHz" : "225 to 400 MHz. Load a list of station names to find the military ones between 118 and 137 MHz too", c => own.some(([o, m]) => o === c && m)]);
  groups.push(...bands, ["Others", "All that is in none of the other groups", c => !air(c) && !bands.some(([, , test]) => test(c))]);
  const titles = listTitles();
  for (let n = 1; n < EVERY_LIST; n++) {
    if (channels.some(c => c.list === n)) groups.push([names.get(n) || `List ${n}`, `${titles[names.get(n)] ? `${titles[names.get(n)]}. ` : ""}The radio's own scan list ${n}`, c => c.list === n || c.list === EVERY_LIST]);
  }
  const made = groups.map(([name, about, test]) => ({ name, about, channels: channels.filter(test) })).filter(g => g.channels.length && g.channels.length < channels.length);
  return [{ name: "All", about: "Every channel saved in the radio", channels }, ...made];
}

function useGroup(group) {
  live.startChannels({ ...live.list, group, channels: group.channels, mode: "AUTO" });
  localStorage.setItem(GROUP_STORE, group.name);
  return `Sweeping ${live.what}. Click one to stay on it`;
}

let shownGroups = null;
function showGroups() {
  const { list } = live;
  if (shownGroups === (list?.group ?? null)) return;
  shownGroups = list?.group ?? null;
  $("groups").hidden = !list || list.groups.length < 2;
  $("groups").classList.toggle("many", list?.groups.length > MANY_GROUPS);
  $("groups").replaceChildren(...(list?.groups ?? []).map(group => {
    const button = document.createElement("button"), count = document.createElement("small");
    count.textContent = `${group.channels.length} channel${group.channels.length === 1 ? "" : "s"}`;
    button.append(group.name, count);
    button.title = group.about;
    button.classList.toggle("on", group === list.group);
    button.setAttribute("aria-pressed", group === list.group);
    button.addEventListener("click", async () => {
      const { ok, text } = await runLive(() => useGroup(group));
      sayQuick(text, ok);
      $("quickDetails").hidden = true;
    });
    return button;
  }));
  update();  // they take some of the screen's room
}

// ---- What KScope is told ----

// Which channels to sweep: one bit each.
function tickFrames(channels) {
  const bits = new Uint8Array(128);
  for (const { number } of channels) bits[number >> 3] |= 1 << (number & 7);
  return [0, 64].map(at => KSCOPE.pickChannels(at, bits.subarray(at, at + 64)));
}

let channelQueue = Promise.resolve();
// One after the other, with time for the radio in between. wanted: false once they are out of date.
function sendInTurn(frames, wanted) {
  return channelQueue = channelQueue.then(async () => {
    for (const frame of frames) {
      if (!wanted()) return;
      if (frame.length) link.sendApp(frame);
      await sleep(PACE_MS);
    }
  });
}

// ---- The button ----

const channelName = units => { const c = live.list?.channels[live.sweep?.place(units)]; return c ? c.name || `Channel ${c.number + 1}` : ""; };

async function scanChannels() {
  live.halt();
  saySound("");
  const { channels, names } = await readChannels();
  if (!channels.length) throw new Error("The radio has no saved channels yet. The guide says how to put them in");
  const groups = groupChannels(channels, names), wanted = localStorage.getItem(GROUP_STORE), group = groups.find(g => g.name === wanted) ?? groups[0];
  live.startChannels({ groups, group, channels: group.channels, listen: live.list?.listen ?? "12.5", mode: "AUTO" });
  return `Sweeping ${live.what}. Click one to stay on it`;
}

async function openChannels(q) {
  if (link.kind !== "usb") throw new Error("This needs the USB-C cable");
  const { wanted } = await startKscope(q);
  if (wanted) live.band = live.fit(wanted);  // for Spectrum with PC Sound afterwards
  return scanChannels();
}
