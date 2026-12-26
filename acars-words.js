// What an aircraft's message says, in plain words. acars.js reads the message; this explains the kinds with a published or evident format:
// position reports (ADS-C, tags of ARINC 745), talk with controllers (CPDLC, FANS 1/A), log-ons, ocean clearances, and some position lines.
// Whatever doesn't fit its format exactly is left alone, so that nothing is made up. Pure logic, no I/O.
"use strict";

const AIRPORTS = Object.fromEntries(`EGLL London Heathrow|EGKK London Gatwick|EGSS London Stansted|EGGW London Luton|EGLC London City|EGCC Manchester|EGBB Birmingham|EGGD Bristol|EGNX East Midlands|EGNT Newcastle|EGNM Leeds Bradford|EGGP Liverpool|EGPH Edinburgh|EGPF Glasgow|EGPK Prestwick|EGPD Aberdeen|EGAA Belfast|EGAC Belfast City|EGFF Cardiff|EGHI Southampton|EGHH Bournemouth|EGTE Exeter|EGHQ Newquay|EGJJ Jersey|EGJB Guernsey|EGVN Brize Norton
EIDW Dublin|EINN Shannon|EICK Cork|LFPG Paris Charles de Gaulle|LFPO Paris Orly|LFPB Paris Le Bourget|LFMN Nice|LFLL Lyon|LFML Marseille|LFBO Toulouse|LFBD Bordeaux|LFRS Nantes|LFSB Basel|LSZH Zurich|LSGG Geneva|EHAM Amsterdam|EBBR Brussels|EBLG Liege|ELLX Luxembourg|EDDF Frankfurt|EDDM Munich|EDDB Berlin|EDDL Dusseldorf|EDDK Cologne|EDDH Hamburg|EDDS Stuttgart|EDDP Leipzig|EKCH Copenhagen|ENGM Oslo|ESSA Stockholm|EFHK Helsinki|BIKF Reykjavik Keflavik|EPWA Warsaw|LKPR Prague|LOWW Vienna|LHBP Budapest|LROP Bucharest|LGAV Athens|LTFM Istanbul|LTFJ Istanbul Sabiha Gokcen
LEMD Madrid|LEBL Barcelona|LEMG Malaga|LEAL Alicante|LEPA Palma|LEIB Ibiza|GCTS Tenerife South|GCXO Tenerife North|GCLP Gran Canaria|GCRR Lanzarote|GCFV Fuerteventura|LPPT Lisbon|LPPR Porto|LPFR Faro|LPMA Madeira|LPPD Ponta Delgada|LPLA Lajes|LIRF Rome|LIMC Milan Malpensa|LIPZ Venice|LMML Malta|LCLK Larnaca|LLBG Tel Aviv|GMMN Casablanca|HECA Cairo|OMDB Dubai|OMAA Abu Dhabi|OTHH Doha|OERK Riyadh|OEJN Jeddah|FAOR Johannesburg|FACT Cape Town|HKJK Nairobi|DNMM Lagos|DGAA Accra
KJFK New York JFK|KEWR Newark|KBOS Boston|KIAD Washington Dulles|KPHL Philadelphia|KATL Atlanta|KMIA Miami|KMCO Orlando|KTPA Tampa|KFLL Fort Lauderdale|KORD Chicago O'Hare|KDTW Detroit|KMSP Minneapolis|KDFW Dallas Fort Worth|KIAH Houston|KDEN Denver|KLAX Los Angeles|KSFO San Francisco|KSEA Seattle|KLAS Las Vegas|KPHX Phoenix|KSAN San Diego|KSLC Salt Lake City|KCLT Charlotte|KPIT Pittsburgh|KBWI Baltimore|KBNA Nashville|KAUS Austin|KMSY New Orleans|KRDU Raleigh|KMEM Memphis|KSDF Louisville|KBGR Bangor
CYYZ Toronto|CYUL Montreal|CYVR Vancouver|CYYC Calgary|CYOW Ottawa|CYHZ Halifax|CYQX Gander|CYYT St John's|CYYR Goose Bay|MMUN Cancun|MMMX Mexico City|MUHA Havana|MUVR Varadero|MDPC Punta Cana|MKJS Montego Bay|MKJP Kingston|TBPB Barbados|TAPA Antigua|TLPL St Lucia|TNCM St Maarten|TTPP Trinidad|MYNN Nassau|TXKF Bermuda|SBGR Sao Paulo|SBGL Rio de Janeiro|SAEZ Buenos Aires|SCEL Santiago|SKBO Bogota|SPJC Lima|MPTO Panama City
VIDP Delhi|VABB Mumbai|VOBL Bangalore|VOMM Chennai|VOHS Hyderabad|OPKC Karachi|OPIS Islamabad|OPLA Lahore|VGHS Dhaka|VCBI Colombo|VRMM Male|WSSS Singapore|WMKK Kuala Lumpur|VTBS Bangkok|VHHH Hong Kong|ZBAA Beijing|ZSPD Shanghai|ZGGG Guangzhou|RJTT Tokyo Haneda|RJAA Tokyo Narita|RKSI Seoul|YSSY Sydney|YPPH Perth|YMML Melbourne`.split(/[|\n]/).map(line => [line.slice(0, 4), line.slice(5)]));
const CENTRES = { EISN: "Shannon", SNNCPXA: "Shannon", EGGX: "Shanwick, for the Atlantic", EGTT: "London", EGPX: "Scottish", EGPZ: "Scottish", LFRR: "Brest", LFFF: "Paris", LFEE: "Reims", LFBB: "Bordeaux", LFMM: "Marseille", EDYY: "Maastricht", LPPO: "Santa Maria, for the Atlantic", CZQX: "Gander, for the Atlantic",
  KZWY: "New York, for the Atlantic", BIRD: "Reykjavik, for the Atlantic", ENOB: "Bodo, for the Atlantic", LECM: "Madrid", LPPC: "Lisbon" };
// To say where a position is: latitude, longitude, name.
const PLACES = `50.72,-3.53,Exeter|50.37,-4.14,Plymouth|50.12,-5.54,Penzance|49.92,-6.30,the Isles of Scilly|51.45,-2.59,Bristol|51.48,-3.18,Cardiff|51.62,-3.94,Swansea|52.41,-4.08,Aberystwyth|50.72,-1.88,Bournemouth|50.90,-1.40,Southampton|50.82,-0.14,Brighton|51.13,1.31,Dover|51.51,-0.13,London|51.75,-1.26,Oxford|52.20,0.12,Cambridge|52.63,1.30,Norwich|52.48,-1.90,Birmingham|52.95,-1.15,Nottingham|53.48,-2.24,Manchester|53.41,-2.98,Liverpool|53.80,-1.55,Leeds|53.74,-0.33,Hull|54.97,-1.61,Newcastle|54.89,-2.93,Carlisle|54.15,-4.48,the Isle of Man
55.95,-3.19,Edinburgh|55.86,-4.25,Glasgow|57.15,-2.09,Aberdeen|57.48,-4.22,Inverness|58.21,-6.39,Stornoway|60.15,-1.14,Shetland|54.60,-5.93,Belfast|53.35,-6.26,Dublin|51.90,-8.47,Cork|52.70,-8.86,Shannon|53.27,-9.05,Galway|52.26,-7.11,Waterford|54.27,-8.47,Sligo|49.21,-2.13,Jersey|49.46,-2.54,Guernsey|48.39,-4.49,Brest|48.11,-1.68,Rennes|49.63,-1.62,Cherbourg|49.18,-0.37,Caen|49.49,0.11,Le Havre|50.95,1.86,Calais|50.63,3.06,Lille|48.86,2.35,Paris|47.22,-1.55,Nantes|44.84,-0.58,Bordeaux|45.76,4.84,Lyon|49.26,4.03,Reims|48.58,7.75,Strasbourg
50.85,4.35,Brussels|51.92,4.48,Rotterdam|52.37,4.90,Amsterdam|50.93,6.96,Cologne|50.11,8.68,Frankfurt|53.55,9.99,Hamburg|48.14,11.58,Munich|47.38,8.54,Zurich|46.20,6.14,Geneva|43.37,-8.40,A Coruna|43.26,-2.93,Bilbao|40.42,-3.70,Madrid|38.72,-9.14,Lisbon|37.74,-25.67,the Azores|64.15,-21.94,Reykjavik|47.56,-52.71,St John's in Newfoundland|48.95,-54.61,Gander`.split(/[|\n]/).map(line => { const [lat, long, name] = line.split(","); return { lat: Number(lat), long: Number(long), name }; });
const COMPASS = ["north", "north-east", "east", "south-east", "south", "south-west", "west", "north-west"];
const compass = degrees => COMPASS[Math.round(((degrees % 360) + 360) % 360 / 45) % 8];

const airport = code => AIRPORTS[code] ?? code;
const feet = value => `${(Math.round(value / 100) * 100).toLocaleString("en-GB")} ft`;
const clock = text => `${text.slice(0, 2)}:${text.slice(2, 4)} UTC`;
const degreesText = (value, plus, minus) => `${Math.abs(value).toFixed(2)}° ${value < 0 ? minus : plus}`;

// "12 miles south of Bournemouth"
function whereabouts(lat, long) {
  if (!(Math.abs(lat) <= 90 && Math.abs(long) <= 180)) return null;
  const rad = Math.PI / 180, far = place => {
    const a = Math.sin((lat - place.lat) * rad / 2) ** 2 + Math.cos(lat * rad) * Math.cos(place.lat * rad) * Math.sin((long - place.long) * rad / 2) ** 2;
    return 2 * 3959 * Math.asin(Math.sqrt(a));
  };
  const [near] = PLACES.map(place => ({ place, miles: far(place) })).sort((a, b) => a.miles - b.miles), { place, miles } = near;
  if (miles > 500) return `${degreesText(lat, "N", "S")}, ${degreesText(long, "E", "W")}`;
  if (miles < 4) return `over ${place.name}`;
  const y = Math.sin((long - place.long) * rad) * Math.cos(lat * rad), x = Math.cos(place.lat * rad) * Math.sin(lat * rad) - Math.sin(place.lat * rad) * Math.cos(lat * rad) * Math.cos((long - place.long) * rad);
  return `${Math.round(miles)} miles ${compass(Math.atan2(y, x) / rad)} of ${place.name}`;
}

// ---- Messages in bits ----

// "/ADDRESS.IMI.REGISTRATION" and hexadecimal, or text with IMI. The last four characters are a check sum. Returns { imi, bytes, text }, or null.
function checkedAcars(text) {
  const [, imi, rest] = /^\/[A-Z0-9]{4,7}\.([A-Z][A-Z0-9]{2})(.+)$/s.exec(text) ?? [];
  if (!imi) return null;
  const body = rest.slice(0, -4), sent = parseInt(rest.slice(-4), 16), name = body.slice(0, 7), hex = body.slice(7);
  const chars = s => [...s].map(c => c.charCodeAt(0));
  if (/^[.A-Z0-9-]{7}$/.test(name) && hex.length % 2 === 0 && /^[0-9A-F]*$/.test(hex)) {
    const bytes = (hex.match(/../g) ?? []).map(h => parseInt(h, 16));
    if (messageSum([...chars(imi + name), ...bytes]) === sent) return { imi, bytes };
  }
  for (const line of [body, body.replace(/\n/g, "\r\n")]) if (messageSum(chars(imi + line)) === sent) return { imi, text: body };
  return null;
}

// CRC-CCITT, highest bit first.
function messageSum(bytes) {
  let crc = 0xFFFF;
  for (const byte of bytes) {
    crc ^= byte << 8;
    for (let k = 0; k < 8; k++) crc = (crc & 0x8000 ? crc << 1 ^ 0x1021 : crc << 1) & 0xFFFF;
  }
  return crc ^ 0xFFFF;
}

class BitReader {
  constructor(bytes) { Object.assign(this, { bytes, at: 0 }); }
  get left() { return this.bytes.length * 8 - this.at; }
  take(count) {
    if (count > this.left) throw new RangeError("too short");
    let value = 0;
    for (; count; count--, this.at++) value = value * 2 + (this.bytes[this.at >> 3] >> 7 - (this.at & 7) & 1);
    return value;
  }
  signed(count) { const value = this.take(count); return value >= 2 ** (count - 1) ? value - 2 ** count : value; }
}

// ADS-C: groups with a number each. The length of those that aren't explained is needed to pass them.
const ADS_BASIC = new Set([7, 9, 10, 18, 19, 20]), ADS_LENGTHS = { 3: 1, 6: 0, 12: 6, 15: 5, 16: 4, 17: 3, 22: 8, 23: 9 };

function adsWords(bytes) {
  const bits = new BitReader(bytes), lines = [], place = () => [bits.signed(21) * 180 / 2 ** 20, bits.signed(21) * 180 / 2 ** 20], height = () => bits.signed(16) * 4;
  while (bits.left >= 8) {
    const tag = bits.take(8);
    if (ADS_BASIC.has(tag)) {
      const at = whereabouts(...place()), high = height();
      bits.take(22);  // the time past the hour, and how exact it is
      if (at) lines.push(`${tag === 9 ? "EMERGENCY. " : ""}Is ${at}, at ${feet(high)}`);
    } else if (tag === 13) {
      const next = whereabouts(...place()), high = height(), seconds = bits.take(14);
      const then = whereabouts(...place());
      bits.take(16 + 6);
      if (next && high) lines.push(`Next point: ${next}, at ${feet(high)}, in ${Math.max(1, Math.round(seconds / 60))} min`);
      if (then && !/^0.00° N, 0.00° E$/.test(then)) lines.push(`Then: ${then}`);
    } else if (tag === 14) {
      const wrong = bits.take(1), track = bits.signed(12) * 180 / 2048, knots = bits.take(13) / 2, climb = bits.signed(12) * 16;
      bits.take(2);
      lines.push(`${wrong ? "" : `Heading ${compass(track)}, `}${Math.round(knots)} knots over the ground${Math.abs(climb) >= 200 ? `, ${climb > 0 ? "climbing" : "descending"} ${feet(Math.abs(climb))} a minute` : ""}`);
    } else if (tag in ADS_LENGTHS) bits.take(8 * ADS_LENGTHS[tag]);
    else break;
  }
  return lines;
}

// CPDLC from the aircraft: the number of each standard sentence -> its words, and what fills the places. ? is something this doesn't read.
const CPDLC = {
  0: "Will do", 1: "Unable to do that", 2: "Stand by", 3: "Roger, understood", 4: "Yes", 5: "No", 6: "Asks for @A", 7: "Asks for @A to @A", 8: "Asks to climb slowly to @A", 9: "Asks to climb to @A", 10: "Asks to descend to @A",
  11: "Asks to climb at @P to @A", 12: "Asks to descend at @P to @A", 13: "Asks to climb at @T to @A", 14: "Asks to descend at @T to @A", 15: "Asks to fly beside its route@?", 18: "Asks for @S", 20: "Asks to talk by voice", 21: "Asks to talk by voice@?", 22: "Asks to fly direct to @P",
  24: "Asks for another route@?", 25: "Asks for a clearance", 26: "Asks to go round weather, to @P@?", 27: "Asks to go round weather@?", 28: "Leaving @A", 29: "Climbing to @A", 30: "Descending to @A", 31: "Passing @P", 32: "Now at @A", 33: "Now at @P", 34: "Speed @S", 37: "Level at @A", 38: "Was given @A", 39: "Was given @S",
  41: "Back on its route", 42: "Next point: @P", 43: "There at @T", 44: "Then: @P", 45: "Passed @P", 46: "At @T", 48: "Position report@?", 49: "When can we have @S?", 51: "When can we go back to our route?", 52: "When can we go lower?", 53: "When can we go higher?", 54: "When can we climb to @A?",
  55: "PAN PAN: an urgent problem", 56: "MAYDAY: an emergency", 58: "The emergency is over", 59: "Diverting to @P@?", 61: "Descending to @A", 62: "Reports an error@?", 63: "Not yet the controller in charge", 65: "because of weather", 66: "because of the aircraft's performance", 67: "“@F”", 68: "“@F”",
  69: "Asks to descend by sight", 72: "Reaching @A", 73: "Connected (version @V)", 74: "Will keep its own distance, by sight", 75: "when the pilot chooses", 80: "Going round something beside its route@?",
};

function cpdlcWords(bytes) {
  const bits = new BitReader(bytes), string = count => Array.from({ length: count }, () => String.fromCharCode(bits.take(7))).join("");
  const more = bits.take(1), hasReference = bits.take(1), hasTime = bits.take(1);
  bits.take(6 + 6 * hasReference + 17 * hasTime);
  const lines = [], stop = Symbol("not read");
  const fill = {
    A: () => {
      const kind = bits.take(3);
      if (kind === 0 || kind === 2) return feet(bits.take(12) * 10);
      if (kind === 6) return feet((bits.take(10) + 30) * 100);
      throw stop;
    },
    P: () => {
      const kind = bits.take(3);
      if (kind === 0) return string(bits.take(3) + 1);
      if (kind === 2) return airport(string(4));
      throw stop;
    },
    S: () => {
      if (bits.take(3) !== 6) throw stop;
      return `Mach 0.${bits.take(5) + 61}`;
    },
    T: () => { const hours = bits.take(5); return `${String(hours).padStart(2, "0")}:${String(bits.take(6)).padStart(2, "0")} UTC`; },
    F: () => string(bits.take(8) + 1).replace(/[^ -~]+/g, " ").trim(),
    V: () => bits.take(4),
    "?": () => { throw stop; },
  };
  const one = () => {
    const sentence = CPDLC[bits.take(8)];
    if (!sentence) throw stop;
    let words = "";
    try {
      for (const part of sentence.split(/(@.)/)) words += part[0] === "@" ? fill[part[1]]() : part;
    } catch (error) {
      if (error === stop && words) lines.push(`${words.trim()}…`);
      throw error;
    }
    lines.push(words);
  };
  try {
    one();
    if (more) for (let count = bits.take(2) + 1; count; count--) one();
  } catch (error) {
    if (error !== stop && !(error instanceof RangeError)) throw error;
  }
  return lines;
}

// ---- Messages in text ----

const minutes = (degrees, tenths) => Number(degrees) + Number(tenths) / 600;  // "48544": 48 degrees 54.4 minutes
const signedBy = (letter, value) => /[SW]/.test(letter) ? -value : value;
const LINKS = { V: "VHF radio", S: "satellite", H: "shortwave radio", G: "satellite", C: "satellite", 2: "the newer VHF system (VDL 2)", X: "satellite", I: "Iridium satellite" };
const mach = digits => `Mach ${(Number(digits) / 100).toFixed(2)}`;

// Each takes a message and gives lines, or nothing.
const EXPLAIN = [
  // Log on: "FMH" and the call sign, "FPO" and the position.
  ({ text }) => {
    // Then it tells the controllers who sent it there: "FCP" and the new address, 0 for done.
    const [, name, next] = /^\/[A-Z0-9]{4,7}\.AFN\/FMH([A-Z0-9]+),.*\/FCP([A-Z0-9]{4,7}),0/s.exec(text) ?? [];
    if (next) return [`Tells its controllers that it has logged on to the next ones${CENTRES[next] ? `, at ${CENTRES[next]}` : ""}, as ${name}`];
    const [, to, callsign] = /^\/([A-Z0-9]{4,7})\.AFN\/FMH([A-Z0-9]+),/.exec(text) ?? [], where = /\/FPO([NS])(\d\d)(\d{3})([EW])(\d{3})(\d{3})/.exec(text);
    if (!callsign) return;
    const at = where && whereabouts(signedBy(where[1], minutes(where[2], where[3])), signedBy(where[4], minutes(where[5], where[6])));
    return [`Logs on${CENTRES[to] ? ` to the controllers at ${CENTRES[to]},` : ""} as ${callsign}`, at && `Is ${at}`];
  },
  ({ text }) => {
    const [, point, time, speed, level] = /[\/.]RCL[^\n]*\n[A-Z0-9]+ *-([A-Z0-9]+)\/(\d{4}) M(\d{3})F(\d{3})/.exec(text) ?? [];
    return point && [`Asks to cross the ocean: from ${point} at ${clock(time)}, at ${feet(level * 100)} and ${mach(speed)}`];
  },
  ({ text }) => {
    const [, to] = /CLRD TO ([A-Z]{4})\b/.exec(text) ?? [], [, point, time, level, speed] = /FM ([A-Z0-9]+)\/(\d{4}) MNTN F(\d{3}) M(\d{3})/.exec(text) ?? [];
    const [, track] = /^NAT ([A-Z])$/m.exec(text) ?? [];
    return to && [`May cross the ocean to ${airport(to)}${track ? `, on track ${track} of the day` : ""}`, point && `From ${point} at ${clock(time)}, at ${feet(level * 100)} and ${mach(speed)}`];
  },
  ({ text, label }) => {
    const [, code, kind] = label === "B9" ? /(?:^|TI2\/)\d{3}([A-Z]{4})([ADEC])/.exec(text) ?? [] : [];
    return code && [`Asks for the ${{ A: "arrival ", D: "departure " }[kind] ?? ""}weather and runway information (ATIS) of ${airport(code)}`];
  },
  // Which links work: E is made, L is lost.
  ({ text, label }) => {
    const [, state, link, time, all] = label === "SA" ? /^0([EL])([VSHGC2XI])(\d{6})([VSHGC2XI]*)/.exec(text) ?? [] : [];
    return state && [`${state === "E" ? "Connected by" : "Lost its connection by"} ${LINKS[link]} at ${clock(time)}`, all && `Working now: ${[...new Set([...all].map(l => LINKS[l]))].join(", ")}`];
  },
  // The flight computer's position: where, the last point, its time, height, the next point, its time, the one after, temperature.
  ({ text }) => {
    const [, ns, lat, latM, ew, long, longM, , , level, next, time] = /POS([NS])(\d\d)(\d{3})([EW])(\d{3})(\d{3}),([^,]*),(\d{6}),(\d{2,3}),([^,]*),(\d{6})/.exec(text) ?? [];
    return ns && [`Is ${whereabouts(signedBy(ns, minutes(lat, latM)), signedBy(ew, minutes(long, longM)))}, at ${feet(level * 100)}`, next && `Next point: ${next} at ${clock(time)}`];
  },
  // Position lines that some airlines use: "141054,N 48.936,W  5.151,34008," and "1410+4937-264/34588" with the height on the next line.
  ({ text }) => {
    const [, ns, lat, ew, long, height] = /^\d{6},([NS]) *(\d+\.\d+),([EW]) *(\d+\.\d+),(\d{3,5}),/.exec(text) ?? [];
    return ns && [`Is ${whereabouts(signedBy(ns, Number(lat)), signedBy(ew, Number(long)))}, at ${feet(height)}`];
  },
  ({ text }) => {
    const [, lat, long, height] = /^\d{4}([+-]\d{3,4})([+-]\d{3,5})\/\d+\n[A-Z]{4}\/[A-Z]{4}\/(\d{4,5})\//.exec(text) ?? [];
    return lat && [`Is ${whereabouts(lat / 100, long / 100)}, at ${feet(height)}`];
  },
  // The flight computer's progress: where it will land, the runway, fuel and time.
  ({ text }) => {
    const [, to, runway, time] = /PRG.*\/DT([A-Z]{4}),(\d\d[LRC]?)?,\d*,(\d{6})/s.exec(text) ?? [];
    return to && [`Expects to land at ${airport(to)}${runway ? `, runway ${runway},` : ""} at ${clock(time)}`];
  },
  // "FST01", from and to, "N516395W0016908": in ten-thousandths of a degree.
  ({ text }) => {
    const [, ns, lat, ew, long] = /^FST\d\d[A-Z]{8}([NS])(\d{6})([EW])(\d{7})/.exec(text) ?? [];
    return ns && [`Is ${whereabouts(signedBy(ns, lat / 1e4), signedBy(ew, long / 1e4))}`];
  },
  ({ text }) => /RESPWI/.test(text) ? ["Its flight computer has the new wind forecast"] : /REQPWI/.test(text) ? ["Asks for the wind forecast for its route"] : /^#M\dB?REJPWI/.test(text) ? ["Its flight computer did not accept a wind forecast"] : null,
  ({ text }) => /^#CFB/.test(text) ? ["Report from the computer that keeps the aircraft's faults, for the airline's engineers", /EXISTING FAULTS/.test(text) && "A list of the faults it has now"] : null,
  ({ text }) => /^#DFB/.test(text) ? ["Automatic report on the engines and systems, for the airline's engineers"] : /^#\d\dB/.test(text) ? ["Automatic report from the aircraft's systems, for computers to read"] : null,
  ({ text }) => {
    const [, what, number] = /\b(GATE|STAND)[ :#]*([A-Z]?\d{1,3}[A-Z]?)\b/.exec(text) ?? [];
    return what && [`${what === "GATE" ? "Gate" : "Stand"} ${number}`];
  },
];

// Two airports next to each other are where the flight goes from and to.
function routeWords(text) {
  for (const [, from, to] of text.replace(/^FST\d\d([A-Z]{8})[NS]/, "$1 ").matchAll(/(?<![A-Z])([A-Z]{4})[-\/, ]?([A-Z]{4})(?![A-Z])/g)) if (from !== to && AIRPORTS[from] && AIRPORTS[to]) return `Flying from ${AIRPORTS[from]} to ${AIRPORTS[to]}`;
  return null;
}

// Lines in plain words, or none. message: from readAcars().
function acarsWords(message) {
  const { fromAircraft } = message, text = message.text.replace(/^#M\dB\/[A-Z0-9]{2} (?=[A-Z0-9]{4,7}\.[A-Z])/, "/");  // the same by way of the flight computer: "#M1B/BA ADDRESS.DR1"
  if (!text) return [];
  const lines = [], checked = checkedAcars(text);
  if (checked?.bytes && fromAircraft) {
    try {
      if (checked.imi === "ADS") lines.push(...adsWords(checked.bytes));
      if (checked.imi === "AT1") lines.push(...cpdlcWords(checked.bytes));
      if (checked.imi === "CC1") lines.push("Accepts the connection to the controllers");
      if (checked.imi === "DR1") lines.push("Closes the connection to the controllers");
    } catch (error) {
      if (!(error instanceof RangeError)) throw error;  // too short to be whole: what was read counts
    }
  }
  for (const explain of EXPLAIN) lines.push(...(explain({ ...message, text }) ?? []));
  lines.push(routeWords(text));
  return lines.filter(Boolean);
}
