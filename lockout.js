// Frequencies to skip, such as dead carriers. The spectrum app can skip the one it is listening to
// (its SIDE 1 key), but holds only 15 and forgets them on every retune. So the list is kept here, and
// SIDE 1 is pressed whenever the spectrum stops on a listed frequency.
"use strict";

const LOCKOUT_STORE = "uvk1-lockouts";
const LOCKOUT_MINUTES = 10;
const SKIP_RETRY_MS = 1200;      // still listening to it by then: press again
const LOCKOUT_CHECK_MS = 1000;

// { units, name, until, sent }: units of 10 Hz; until in ms, or null to keep it; sent: the radio is skipping it.
let lockouts = loadLockouts();
let radioSkips = "";             // the radio skips one that has ended: "quiet" = clear it when nothing is on, "now"
let lastSkip = -Infinity;
let shownLockouts = null;

function loadLockouts() {
  try {
    const list = JSON.parse(localStorage.getItem(LOCKOUT_STORE) ?? "[]");
    return Array.isArray(list) ? list.filter(l => Number.isFinite(l?.units)) : [];
  } catch {
    return [];
  }
}

function saveLockouts() {
  localStorage.setItem(LOCKOUT_STORE, JSON.stringify(lockouts));
  showLockouts();
}

const isOver = (lockout, now = Date.now()) => lockout.until !== null && lockout.until <= now;

// The lockout for a frequency. Half a step either way is the same place on the graph.
function lockoutFor(units, step, list = lockouts) {
  const reach = step ? Math.max(step / 2, 100) : 320;
  return list.find(l => Math.abs(l.units - units) <= reach && !isOver(l));
}

function lockOut(minutes) {
  if (!heard) return;
  const until = minutes === null ? null : Date.now() + minutes * 60000;
  const old = lockoutFor(heard.units, heard.step);
  if (old) old.until = until;
  else lockouts.push({ units: heard.units, name: heard.stations[0]?.name ?? "", until, sent: false });
  saveLockouts();
  if (link.app) live.locks();
}

// Called while the spectrum listens to a signal. True if it is locked out, after pressing SIDE 1 to leave it.
function skipLockedOut(units, step) {
  const lockout = lockoutFor(units, step);
  if (!lockout) return false;
  const now = performance.now();
  // SIDE 1 does something else in the close-up and while a frequency is typed.
  if (now - lastSkip > SKIP_RETRY_MS && !tuner.busy && !held.size && !isCloseUp(link.frame.screen)) {
    lastSkip = now;
    link.press(KEY.SIDE1);
    if (!lockout.sent) {
      lockout.sent = true;
      saveLockouts();
    }
  }
  return true;
}

function endLockouts(ended, when) {
  if (!ended.length) return;
  if (ended.some(l => l.sent)) radioSkips = when === "now" ? when : radioSkips || when;
  lockouts = lockouts.filter(l => !ended.includes(l));
  saveLockouts();
  if (link.app) live.locks();
  checkLockouts();
}

// Ends the ones whose time is up, and lets the radio listen to them again.
async function checkLockouts() {
  const ended = lockouts.filter(l => isOver(l));
  if (ended.length) { endLockouts(ended, "quiet"); return; }
  showLockouts();
  if (!radioSkips || !link.connected || tuner.busy || held.size) return;
  const { screen, flags } = link.frame;
  if (!isSpectrum(screen) || isCloseUp(screen) || readSpectrumEntry(screen) !== null) return;
  if (radioSkips === "quiet" && flags & FLAG.GREEN) return;
  radioSkips = "";
  $("lockoutStatus").textContent = "";
  const pending = tuner.clearSkipped();
  updateButtons();
  const cleared = await pending;
  updateButtons();
  // The radio can only forget all of them together. Those still listed are skipped again when they come up.
  if (cleared) for (const lockout of lockouts) lockout.sent = false;
  else $("lockoutStatus").textContent = "The radio may still be skipping it. Check the step, then press 1 and 7 on the keypad to clear that.";
  saveLockouts();
}

function lockoutTime({ until }, now = Date.now()) {
  return until === null ? "until you remove it" : `${Math.ceil((until - now) / 60000)} min left`;
}

const lockoutMhz = ({ units }) => (units / 1e5).toFixed(5).replace(/00$/, "");

function showLockouts() {
  const rows = lockouts.map(l => [`${lockoutMhz(l)} MHz`, [l.name, lockoutTime(l)].filter(Boolean).join(" · ")]);
  const target = heard && lockoutFor(heard.units, heard.step);
  const key = JSON.stringify([rows, heard?.units, target?.until]);
  if (key === shownLockouts) return;
  shownLockouts = key;
  $("lockTimed").disabled = !heard || !!target;
  $("lockKeep").disabled = !heard || target?.until === null;
  const hint = !heard ? "no signal heard yet" : target ? `${lockoutMhz(heard)} is locked out` : `${lockoutMhz(heard)} MHz`;
  for (const small of document.querySelectorAll("#lockButtons small")) small.textContent = hint;
  $("lockouts").hidden = !lockouts.length;
  $("lockoutList").replaceChildren(...lockouts.map((lockout, i) => {
    const item = document.createElement("li");
    const mhz = document.createElement("span");
    mhz.className = "mhz";
    mhz.textContent = rows[i][0];
    const detail = document.createElement("span");
    detail.className = "detail";
    detail.textContent = rows[i][1];
    const remove = document.createElement("button");
    remove.textContent = "×";
    remove.setAttribute("aria-label", `Listen to ${rows[i][0]} again`);
    remove.addEventListener("click", () => endLockouts([lockout], "now"));
    item.append(mhz, detail, remove);
    return item;
  }));
}

for (const [id, minutes] of [["lockTimed", LOCKOUT_MINUTES], ["lockKeep", null]]) {
  $(id).addEventListener("click", event => {
    event.currentTarget.blur();  // so Enter goes to the radio afterwards
    lockOut(minutes);
  });
}
$("clearLockouts").addEventListener("click", event => {
  event.currentTarget.blur();
  endLockouts([...lockouts], "now");
});
setInterval(checkLockouts, LOCKOUT_CHECK_MS);
showLockouts();
