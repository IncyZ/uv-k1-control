// Runs last, once every other script is loaded.
"use strict";

// The help below the keypad starts folded in a low window, to leave room for the buttons. See style.css.
const tallWindow = matchMedia("(min-height: 1121px)");
const foldHelp = () => { $("help").open = tallWindow.matches; };
tallWindow.addEventListener("change", foldHelp);
foldHelp();

update();
if ("serial" in navigator) {
  link.connect(false);  // reconnects by itself if the browser remembers the radio
} else {
  $("status").textContent = "This browser can't talk to USB radios. Open the page in Edge or Chrome";
}
