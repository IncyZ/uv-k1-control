// The keypad and the quick buttons while KScope-PC runs on the radio, which then takes no keys. What the live spectrum can do too is done
// there. The rest closes KScope first, and then does the usual thing on the radio.
"use strict";

const TYPING_MS = 8000;  // digits are forgotten after this long without another
let typedDigits = "", typedTimer = 0;

const quickButton = name => [...$("quick").children].find(b => b.dataset.name === name);
const needsBand = () => { if (!live.band) throw new Error("Click one of your favourite bands first"); };

// What the quick buttons with the same names do here.
const LIVE_QUICK = {
  "Spectrum with PC Sound": sweepLive,
  "Scan my channels": scanChannels,
  "Scan": () => live.list ? sweepChannels() : sweepLive(),
  "Squelch −": () => moveLiveSquelch(-1),
  "Squelch +": () => moveLiveSquelch(1),
};

function sweepChannels() {
  live.back();
  return `Sweeping ${live.what}`;
}

function sweepLive() {
  needsBand();
  if (live.list) live.start();
  else if (!live.on || live.current !== null) live.back();
  return `Sweeping ${live.range()} MHz`;
}

function moveLiveSquelch(way) {
  const changes = [way * SQUELCH_DB];
  return live.shiftSquelch(() => changes.shift() ?? 0);
}

async function liveQuick(name, action, button) {
  if (!LIVE_QUICK[name]) return leaveApp(() => useQuick(name, action, button));
  const { ok, text } = await runLive(LIVE_QUICK[name]);
  sayQuick(text, ok);
  $("quickDetails").hidden = true;  // those are about the radio's keys
}

// ---- The keypad ----

function forgetDigits() {
  clearTimeout(typedTimer);
  typedDigits = "";
}

function typeLiveDigit(digit) {
  clearTimeout(typedTimer);
  typedDigits += digit;
  if (typedDigits.length === 6) return tuneTyped();
  const shown = typedDigits.padEnd(6, "–");
  sayQuick(`${shown.slice(0, 3)}.${shown.slice(3)} MHz`);
  typedTimer = setTimeout(() => { forgetDigits(); sayQuick(""); }, TYPING_MS);
}

function tuneTyped() {
  const digits = typedDigits.padEnd(6, "0"), enough = typedDigits.length >= 3;
  forgetDigits();
  return listenTo(() => {
    if (!enough) throw new Error("Type at least the three digits before the point, such as 145");
    return Number(digits) * 100;
  });
}

// Like typing it in the Computer sound panel.
async function listenTo(units) {
  const { ok, text } = await runLive(async () => {
    const wanted = units();
    if (!kscopeTunes(wanted)) throw new Error(`KScope can't receive ${soundMhz(wanted)} MHz`);
    $("soundMhz").value = soundMhz(wanted);
    await startSound();
    return `Listening to ${soundMhz(sound.units)} MHz`;
  });
  sayQuick(text, ok);
  $("quickDetails").hidden = true;
}

// The next FM station, the frequency listened to one step along, or the band by the ± value on the screen.
async function stepLive(way) {
  if (link.app.fm) return stepFmList(way > 0);
  if (live.list && live.on && !panelListens()) {
    const { ok, text } = await runLive(() => live.stepChannel(way));
    $("quickDetails").hidden = true;
    return sayQuick(text, ok);
  }
  if (panelListens() || live.staying) return listenTo(() => sound.units + way * (inAirband(sound.units) ? AIR_STEP : OTHER_STEP));
  const steps = [];
  const { ok, text } = await runLive(() => { needsBand(); steps.push(way * live.jump); return live.move(() => steps.shift() ?? 0); });
  sayQuick(text, ok);
  $("quickDetails").hidden = true;
}

function liveKey(key, long) {
  const digit = key >= KEY.N0 && key <= KEY.N9;
  if (digit && !long) return typeLiveDigit(key - KEY.N0);
  const typing = !!typedDigits;
  if (key === KEY.MENU && typing) return tuneTyped();
  forgetDigits();
  if (key === KEY.EXIT) return typing ? sayQuick("") : leaveApp();
  if (key === KEY.UP || key === KEY.DOWN) return stepLive(key === KEY.UP ? 1 : -1);
  if (key === KEY.STAR && !long) return liveQuick("Scan");
  if (key === KEY.MENU) return leaveApp(() => useQuick("Menu", keys => keys.menu(), buttons.get(KEY.MENU)));
  leaveApp(async () => {
    await useQuick("Main screen", keys => keys.main(), quickButton("Main screen"));
    if (whichScreen(link.frame?.screen) === "main" && !strength.beforeKey(key, long)) link.press(arrows.forRadio(key, link.frame.screen), long);
  });
}
