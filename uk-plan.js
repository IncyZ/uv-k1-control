// What frequencies are for in the UK, shown when the spectrum stops on one, whether or not anybody is listed there.
// Amateur bands: the RSGB band plan for 2026 (rsgb.org/bandplans), in our own words. The rest is general use.
"use strict";

const DATA = "Data, not voice", GATEWAY = ["Internet voice gateway", "Amateur. Links local stations over the internet"];

// Single frequencies or channels: MHz, or [first, last, spacing in kHz]. Then the name and a detail.
const UK_SPOTS = [
  [121.5, "Aircraft emergency"], [131.525, "Aircraft text messages (ACARS)", DATA], [131.725, "Aircraft text messages (ACARS)", DATA], [131.825, "Aircraft text messages (ACARS)", DATA], [131.85, "Aircraft text messages (ACARS)", DATA], [136.75, "Aircraft text messages (ACARS)", DATA], [136.9, "Aircraft text messages (ACARS)", DATA], [243, "Military aircraft emergency"],
  [156.525, "Marine channel 70, digital calling", DATA], [156.8, "Marine channel 16", "Distress, safety and calling"],
  [161.975, "Ship positions (AIS)", DATA], [162.025, "Ship positions (AIS)", DATA],
  [51.51, "6 m FM calling"], [[51.41, 51.59, 20], "6 m FM", "Amateurs talking directly to each other"],
  [70.2, "4 m Morse and SSB calling"], [70.26, "4 m AM and FM calling"], [70.325, "4 m DX cluster", DATA],
  [70.3125, "4 m digital modes", DATA], [70.3375, "4 m digital modes", DATA], [70.4375, "4 m digital modes", DATA], [70.4625, "4 m digital modes", DATA], [70.4875, "4 m digital modes", DATA],
  [70.35, ...GATEWAY], [70.3625, ...GATEWAY], [70.3875, ...GATEWAY], [70.4125, ...GATEWAY], [70.425, "4 m FM", "Also amateur news on Sundays (GB2RS)"], [70.45, "4 m FM calling"],
  [144.05, "2 m Morse centre"], [144.25, "2 m SSB", "Amateur news (GB2RS) and slow Morse"], [144.3, "2 m SSB calling"], [144.5, "2 m pictures (slow-scan TV)", "Sounds like warbling tones"],
  [144.55, "2 m AM", "Where amateurs usually use AM"], [144.6, "2 m data centre", DATA], [144.6125, "2 m digital voice calling"], [144.75, "2 m talk for amateur television"],
  [144.8, "Amateur positions and messages (APRS)", "Data in short bursts"], [[144.8125, 144.8625, 12.5], "Digital voice gateway", "Amateur. Buzzing sound"], [[144.875, 144.9125, 12.5], "Amateur internet gateway"],
  [[144.925, 144.95, 12.5], "Amateur digital data", "Data bursts, such as packet radio"], [144.9625, ...GATEWAY], [[144.975, 144.9875, 12.5], "Low-power amateur repeater, input"],
  [145.2, "2 m FM, and calls up to the Space Station"], [[145.2125, 145.2375, 12.5], ...GATEWAY], [145.25, "2 m slow Morse practice"], [[145.2625, 145.3375, 25], ...GATEWAY],
  [145.5, "2 m FM calling", "The place to hear amateurs start a contact"], [145.525, "2 m FM", "Also amateur news on Sundays (GB2RS)"], [145.55, "2 m FM, rally and exhibition talk-in"],
  [[145.575, 145.5875, 12.5], "Low-power amateur repeater, output"], [145.8, "Space Station and satellites", "Voice, and sometimes pictures"],
  [432.2, "70 cm Morse and SSB calling"], [433.4, "70 cm FM", "Also slow-scan TV"], [433.45, "70 cm digital voice"], [433.5, "70 cm FM calling"], [433.55, "70 cm FM, rally and exhibition talk-in"],
  [433.8, "Amateur positions (APRS)", "Data, where 144.800 can't be used"], [433.92, "Remote controls and sensors", "Car keys, doorbells, weather stations. Data bursts"], [438.6125, "70 cm digital voice calling"],
];
// Numbered channels: [first MHz, last MHz, spacing in kHz, number of the first, "name #", detail].
const UK_CHANNELS = [
  [27.60125, 27.99125, 10, 1, "CB channel #", "UK FM channels"],
  [145, 145.1875, 12.5, 48, "2 m repeater input RV#", "You hear the people calling the repeater"], [145.6, 145.7875, 12.5, 48, "2 m repeater output RV#", "You hear the repeater"],
  [145.2, 145.5625, 12.5, 16, "2 m FM, channel V#", "Amateurs talking directly to each other"],
  [433, 433.375, 12.5, 240, "70 cm repeater output RU#", "You hear the repeater"], [434.6, 434.975, 12.5, 240, "70 cm repeater input RU#", "You hear the people calling the repeater"],
  [446.00625, 446.19375, 12.5, 1, "PMR446 channel #", "Licence-free walkie-talkies"],
];
// Stretches, narrowest first where they overlap: [from MHz, up to MHz, name, detail].
const UK_RANGES = [
  [50.7, 50.9, "6 m repeater outputs", "You hear the repeater"], [50, 52, "6 m amateur band"],
  [70, 70.1, "4 m beacons"], [70.1, 70.25, "4 m Morse, SSB and data"], [70.25, 70.5, "4 m amateur band"],
  [87.5, 108, "FM broadcast radio"], [108, 118, "Aircraft navigation beacons", "Tones and Morse, not voice"], [118, 137, "Civil aircraft"], [137, 138, "Satellites", "Mostly data"],
  [144, 144.025, "2 m amateur satellites"], [144.025, 144.15, "2 m Morse and weak-signal data"], [144.15, 144.4, "2 m SSB, Morse and data"], [144.4, 144.5, "2 m beacons"],
  [144.5, 144.794, "2 m amateur band, all modes"], [144.794, 144.99, "2 m digital section", DATA], [145.80625, 146, "2 m amateur satellites"], [144.99, 146, "2 m amateur band", "Mostly FM"],
  [156, 162.05, "Marine"], [225, 400, "Military aircraft"],
  [430, 432, "70 cm repeaters and digital links"], [432, 432.4, "70 cm Morse, SSB and data"], [432.4, 432.5, "70 cm beacons"], [432.5, 433, "70 cm amateur band, all modes"],
  [433, 433.6, "70 cm amateur band", "Mostly FM"], [433.6, 434.6, "70 cm amateur band, all modes", "Also remote controls and sensors, up to 434.790"], [434.6, 435, "70 cm repeater inputs"],
  [435, 438, "70 cm amateur satellites"], [438, 440, "70 cm repeaters and digital links"], [446, 446.2, "PMR446", "Licence-free walkie-talkies"],
];

const planUnits = mhz => Math.round(mhz * 1e5);

// { name, detail } of a frequency in units of 10 Hz, or null if it isn't in the table. step: the spectrum's.
function ukUse(units, step = 0) {
  const reach = Math.min(Math.max(step / 2, 320), 625);
  // The closest channel in [first, last], and how far off it is.
  const closest = (first, last, spacing) => {
    const start = planUnits(first), gap = spacing * 100;
    const n = Math.min(Math.max(Math.round((units - start) / gap), 0), Math.round((planUnits(last) - start) / gap));
    return { n, off: Math.abs(units - start - n * gap) };
  };
  const found = [];
  for (const [mhz, name, detail = ""] of UK_SPOTS) found.push({ name, detail, off: Array.isArray(mhz) ? closest(...mhz).off : Math.abs(units - planUnits(mhz)) });
  for (const [first, last, spacing, number, name, detail] of UK_CHANNELS) {
    const { n, off } = closest(first, last, spacing);
    found.push({ name: name.replace("#", number + n), detail, off });
  }
  const best = found.filter(f => f.off <= reach).sort((a, b) => a.off - b.off)[0];
  if (best) return { name: best.name, detail: best.detail };
  const range = UK_RANGES.find(([from, to]) => units >= planUnits(from) && units < planUnits(to));
  return range ? { name: range[2], detail: range[3] ?? "" } : null;
}
