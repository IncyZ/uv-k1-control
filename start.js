// Runs last, once every other script is loaded.
"use strict";

update();
if ("serial" in navigator) {
  link.connect(false);  // reconnects by itself if the browser remembers the radio
} else {
  $("status").textContent = "This browser can't talk to USB radios. Open the page in Edge or Chrome";
}
