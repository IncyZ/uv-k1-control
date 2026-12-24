# The Morse panel in headless Edge, with a made-up recording. Prints what the panel shows.
# Usage: python morse-check.py OUTPUT_FOLDER panel|input   (the two can run at the same time)
#   panel: the example, a recording, a bad file, no sound input      input: a pretend sound input
import sys, json, math, time, wave, array, base64, pathlib, random, subprocess, tempfile, urllib.request, websocket
folder, mode = sys.argv[1:3]
port = {"panel": 9861, "input": 9862}[mode]
page = (pathlib.Path(__file__).resolve().parents[2] / "index.html").as_uri()
sound_file = pathlib.Path(folder).resolve() / f"morse-{mode}.wav"

# VVV DE BHD BHD at 12 words a minute and 1020 Hz, with a little static.
CODES = dict(V="...-", D="-..", E=".", B="-...", H="....")
random.seed(1)
keys = [0] * 5
for word in "VVV DE BHD BHD".split():
    for letter in word:
        for mark in CODES[letter]: keys += [1] * (3 if mark == "-" else 1) + [0]
        keys += [0] * 2
    keys += [0] * 4
keys += [0] * 40
samples = array.array("h", (int(32767 * (0.3 * keys[i // 800] * math.sin(2 * math.pi * 1020 * i / 8000) + random.gauss(0, 0.03))) for i in range(len(keys) * 800)))
with wave.open(str(sound_file), "wb") as w:
    w.setparams((1, 2, 8000, 0, "NONE", "")); w.writeframes(samples.tobytes())

flags = [] if mode == "panel" else ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", f"--use-file-for-fake-audio-capture={sound_file}"]
browser = subprocess.Popen([r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe", "--headless=new", f"--remote-debugging-port={port}", "--remote-allow-origins=*",
    f"--user-data-dir={tempfile.mkdtemp(dir=folder)}", "--window-size=1980,1230", "--no-first-run", "--mute-audio", "--autoplay-policy=no-user-gesture-required", *flags, page])
errors, number = [], 0

def call(method, **params):
    global number
    number += 1
    ws.send(json.dumps({"id": number, "method": method, "params": params}))
    while True:
        d = json.loads(ws.recv())
        if d.get("method") == "Runtime.exceptionThrown": errors.append(d["params"]["exceptionDetails"].get("exception", {}).get("description"))
        if d.get("id") == number: return d.get("result", d)

def ev(js):
    return call("Runtime.evaluate", expression=js, awaitPromise=True, returnByValue=True, userGesture=True)["result"].get("value")

def look(name):
    print(f"{name}:", ev("""JSON.stringify([$('morseStatus').textContent, $('morseStart').textContent, $('morseLevel').value.toFixed(2),
      [...document.querySelectorAll('#morseText li')].map(l => l.innerText.replace(/\\n/g, ' > '))])"""), flush=True)

def wait_for(js, seconds=30):
    end = time.time() + seconds
    while not ev(js):
        if time.time() > end: raise SystemExit(f"FAILED: waited {seconds} s for {js}")
        time.sleep(0.25)

def picture():
    (pathlib.Path(folder) / f"morse-{mode}.png").write_bytes(base64.b64decode(call("Page.captureScreenshot")["data"]))

try:
    for _ in range(120):
        try: target = next(x for x in json.load(urllib.request.urlopen(f"http://127.0.0.1:{port}/json", timeout=2)) if x["type"] == "page"); break
        except Exception: time.sleep(0.25)
    else: raise SystemExit("FAILED: the browser did not start")
    ws = websocket.create_connection(target["webSocketDebuggerUrl"], timeout=20)
    call("Runtime.enable")
    wait_for("document.readyState === 'complete' && typeof startMorse === 'function'")
    ev("$('morse').open = true")
    if mode == "panel":
        ev("$('morseInput').value = 'example'; $('morseStart').click()")
        wait_for("$('morseText').innerText.includes('CQ CQ DE')")
        look("example, part way"); picture()
        PITCH = "[$('morsePitch').textContent, $('morsePitch').hidden, $('morseAuto').hidden, Math.round(morse.decoder.fixed ?? 0)].join(' | ')"
        CLICK = "(hz => { const box = $('morsePicture').getBoundingClientRect(); $('morsePicture').dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: box.left + 50, clientY: box.top + box.height * (1 - (hz / BIN_HZ - FIRST_BIN + 0.5) / PICTURE_HEIGHT) })); })"
        ev(CLICK + "(1000)"); print("picture clicked at 1000 Hz:", ev(PITCH))
        ev("$('morseAuto').click()"); print("any pitch:", ev(PITCH))
        ev("$('morseStart').click()"); look("stopped")
        ev(f"startMorse(new File([Uint8Array.from(atob('{base64.b64encode(sound_file.read_bytes()).decode()}'), c => c.charCodeAt(0))], 'x.wav'))")
        wait_for("$('morseText').innerText.includes('VVV DE BHD BHD')"); look("recording"); ev("$('morseStart').click()")
        ev("startMorse(new File(['nonsense'], 'x.wav'))"); time.sleep(1); look("bad file")
        ev("$('morseInput').value = ''; $('morseStart').click()"); time.sleep(1.5); look("no sound input")
    else:
        # With a pretend radio on its main screen, so that the lines get its frequency.
        root = pathlib.Path(__file__).resolve().parents[1]
        fake = "\n".join((root / f).read_text(encoding="utf-8").replace('"use strict";', "") for f in ("spectrum-screen.js", "menu-screen.js", "fake-fm.js", "fake-radio.js"))
        ev("(0, eval)(" + json.dumps(fake + """; globalThis.fakeRadio = new FakeRadio({ delay: 60, tuned: { units: 14550000 } });
          fakeRadio.onFrame = () => { link.frame = fakeRadio.frame; link.onChange(); };
          fakeRadio.view = 'main'; fakeRadio.show(); link.running = true; link.set(true, 'Connected');""") + ")")
        print("the radio's frequency:", ev("morseMhz(radioFrequency())"))
        ev("$('morseInput').value = ''; $('morseStart').click()")
        wait_for("$('morseText').innerText.includes('DE BHD BHD')", 45)
        look("sound input"); picture()
        ev("$('morseStart').click()"); look("stopped")
    print("errors:", errors)
finally:
    browser.terminate()
