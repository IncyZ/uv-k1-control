// Says when a newer version of the page is there. version.js holds a number that grows with every change; tools/make_public.py writes it.
// It is loaded again now and then as a script, because a page opened from disk may not read files in another way.
"use strict";

const LOOK_MS = location.protocol === "file:" ? 60000 : 15 * 60000;
const runningVersion = globalThis.pageVersion ?? 0;

function lookForVersion() {
  if (document.hidden) return;
  const script = document.createElement("script");
  script.src = `version.js?t=${Date.now()}`;
  script.onload = () => {
    script.remove();
    $("newVersion").hidden = !(globalThis.pageVersion > runningVersion);
  };
  script.onerror = () => script.remove();  // no internet, or the file is being written: the next time
  document.head.append(script);
}

$("newVersion").addEventListener("click", () => location.reload());
document.addEventListener("visibilitychange", lookForVersion);
setInterval(lookForVersion, LOOK_MS);
