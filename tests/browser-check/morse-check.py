# The Morse and Computer sound panels in headless Edge, with made-up sound. Prints what the panels show.
# Usage: python morse-check.py OUTPUT_FOLDER panel|input|radio|fm|live|live2|channels|load|packet|log   (two can run at the same time)
#   panel: the example, a recording, a bad file, no sound input      input: a pretend sound input
#   radio: a pretend radio with KScope-PC, which sends its sound over USB-C
#   live: the live spectrum, with a pretend radio that sweeps
#   packet: packet radio from the pretend radio
#   live2: the second half of live, from how it opens, so that both can run at the same time
#   channels: Scan my channels, with a pretend radio that has some
#   load: Load channels, with a pretend radio that keeps what is written
#   log: the activity log, with a pretend radio that sweeps
#   fm: Fusion's FM app over a pretend USB port
import sys, json, math, time, wave, array, base64, pathlib, random, subprocess, tempfile, urllib.request, websocket
folder, mode = sys.argv[1:3]
port = {"panel": 9861, "input": 9862, "radio": 9863, "fm": 9864, "live": 9865, "packet": 9866, "log": 9867, "live2": 9868, "channels": 9869, "load": 9870, "acars": 9871}[mode]
FAKES = ["screens.js", "menu-screen.js", "font-screen.js", "spectrum-screen.js", "fake-fm.js", "fake-radio.js"]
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

flags = [] if mode != "input" else ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", f"--use-file-for-fake-audio-capture={sound_file}"]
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
    if mode == "fm":  # Fusion's FM app sends its screen only when it changes
        tests = pathlib.Path(__file__).resolve().parents[1]
        call("Page.enable")
        call("Page.addScriptToEvaluateOnNewDocument", source=(tests / "fake-kscope.js").read_text(encoding="utf-8") + """; globalThis.fakePort = new FakeKscopePort();
          Object.defineProperty(navigator, "serial", { value: { getPorts: async () => [fakePort], requestPort: async () => fakePort } });""")
        call("Page.reload"); time.sleep(1)
        wait_for("document.readyState === 'complete' && typeof startSound === 'function' && link.connected")
        for name in FAKES: call("Runtime.evaluate", expression=(tests / name).read_text(encoding="utf-8"))
        ev("fakePort.radio = new FakeRadio({ apps: { 0: 'KScope-PC' }, tuned: { units: 14550000 } }); fakePort.program = 'radio'"); time.sleep(.5)
        show = lambda name: print(f"{name}:", ev("JSON.stringify([link.connected, $('status').textContent, $('fmMhz').textContent, $('fmStatus').textContent, $('fmPower').disabled, fakePort.radio.view, fakePort.log.length])"), flush=True)
        show("main screen"); ev("$('fmPower').click()"); wait_for("$('fmStatus').textContent === 'FM radio on'"); show("on")
        ev("fakePort.log.length = 0"); time.sleep(6); show("6 s later")
        ev("$('fmList').querySelector('.play').click()"); wait_for("$('fmStatus').textContent.startsWith('Playing')", 15); show("a station from the list"); time.sleep(4); show("4 s later")
        ev("$('fmPower').click()"); wait_for("$('fmStatus').textContent === 'FM radio off'"); show("off")
        ev("fakePort.program = 'off'"); time.sleep(4.5); show("silent on another screen")
        ev("link.disconnect()"); time.sleep(.5); ev("void link.connect(false)"); time.sleep(4.5); show("connected to a silent radio")
    if mode == "packet":
        fake = (pathlib.Path(__file__).resolve().parents[1] / "fake-kscope.js").read_text(encoding="utf-8")
        call("Page.enable")
        call("Page.addScriptToEvaluateOnNewDocument", source=fake + """; globalThis.fakePort = new FakeKscopePort({ program: 'kscope', level: -121 }); fakePort.steady = true;
          Object.defineProperty(navigator, "serial", { value: { getPorts: async () => [fakePort], requestPort: async () => fakePort } });
          { let version, sets = 0; Object.defineProperty(globalThis, "pageVersion", { get: () => version, set: v => { version = sets++ ? v : v - 1; } }); }""")  # the page starts as an older version
        call("Page.reload"); time.sleep(1); wait_for("document.readyState === 'complete' && typeof startPackets === 'function' && link.app")
        def show(name): print(f"{name}:", ev("JSON.stringify([$('packetStart').textContent, $('packetStatus').textContent, [...document.querySelectorAll('#packetText li')].map(l => l.innerText.replace(/^[\\d:]+/, 'time')), sound.on, $('soundRaw').checked, $('soundMode').value, fakePort.config])"), flush=True)
        # One burst: its sound and its level, then noise again.
        burst = lambda js: (ev(f"(() => {{ fakePort.wave = {js}; fakePort.begun = performance.now(); fakePort.sent = 0; const long = fakePort.wave.length / fakePort.rate * 1000; const all = new Float32Array(fakePort.rate * 60); all.set(fakePort.wave); fakePort.wave = all; fakePort.level = -80; setTimeout(() => {{ fakePort.level = -121; }}, long); }})()"), time.sleep(3))
        ev("$('packet').open = true; $('packetWhere').value = '144.950'; $('packetStart').click()"); time.sleep(3.5); show("started"); print("sent:", ev("JSON.stringify(fakePort.log.slice(-4))"))
        ev("void (fakePort.wave = new Float32Array(38400 * 60))"); time.sleep(1)
        burst("packetSound(packetBytes({ from: 'GB7TST', to: 'BEACON', text: 'Test node\\rSecond line' }), 38400, { noise: .02 })"); show("1200 baud")
        burst("packetSound(packetBytes({ from: 'M0TST-9', to: 'APRS', via: ['GB7TST*'], text: '!5130.00N/00007.00W>Test' }), 38400, { fast: true, noise: .02 })"); show("9600 baud")
        burst("Float32Array.from({ length: 38400 }, () => (Math.random() - .5) * .6)"); show("something else")
        burst("(s => s.fill(0, s.length * .7 | 0, s.length * .8 | 0))(packetSound(packetBytes({ from: 'GB7TST', to: 'BEACON', text: 'A longer one that gets damaged' }), 38400, {}))"); show("damaged"); picture()
        ev("globalThis.saved = []; download = (blob, name) => saved.push([name.replace(/\\d/g, '0'), blob.size]); $('packetSound').click(); $('packetSave').click()"); print("saved:", ev("JSON.stringify(saved)"))
        ev("$('packetWhere').value = '144.800'; $('packetWhere').dispatchEvent(new Event('change'))"); time.sleep(3.5); show("moved to APRS"); print("  radio on:", ev("fakePort.units"))
        print("layout, page and panel too high, too wide:", ev("(a => [document.documentElement.scrollHeight - innerHeight, a.scrollHeight - a.clientHeight, a.scrollWidth - a.clientWidth].join())(document.querySelector('aside'))"))
        ev("$('packetClear').click(); $('packetWhere').value = '131.725'; $('packetWhere').dispatchEvent(new Event('change'))"); time.sleep(3.5); ev("void (fakePort.wave = new Float32Array(38400 * 60))"); time.sleep(1); print("  radio on:", ev("[fakePort.units, fakePort.receiver, fakePort.rate].join()"))
        acars = "acarsSound(acarsMessage({ registration: '%s', label: '%s', block: '%s', text: '%s' }), fakePort.rate, { noise: .02 })"
        burst(acars % ("G-TEST", "5U", "1", "M01AXY0123WEATHER PLEASE")); show("from an aircraft"); burst(acars % ("G-TEST", "RA", "A", "GATE 12\\rTHEN 14")); show("from the ground")
        burst(acars % ("G-TEST", "5U", "1", "M02AXY0123WEATHER PLEASE")); show("the first again"); ev("packetLines[0].last = new Date(packetLines[0].last - 11 * 60000)"); burst(acars % ("G-TEST", "5U", "1", "M01AXY0123WEATHER PLEASE")); show("and much later")
        burst(acars % ("G-TEST", "B9", "1", "M03AXY0123046EGLLA")); burst(acars % ("G-TEST", "1P", "1", "M04AXY0123120000,N 50.500,W  1.000,34008,281,")); show("in plain words")
        burst("acarsSound(acarsMessage({ label: 'H1', text: 'M05AXY0123#M1BREQPWI/A', more: true }), fakePort.rate, { noise: .02 })"); burst(acars % ("G-TEST", "H1", "2", "M05BXY0123#M1BN50.N51")); print("  in two parts:", ev("[...document.querySelectorAll('#packetText .plain')].slice(-2).map(e => e.textContent.replace(/[\\d:]{8}/, 'TIME')).join(' | ')"))
        ev("$('packetText').scrollTop = 1e6"); picture()
        ev("$('packetSave').click(); saved.length = 0; download = blob => blob.text().then(t => saved.push(t)); $('packetSave').click()"); time.sleep(.3); print("  file:", ev("JSON.stringify(saved[0].replace(/^.*?  /gm, ''))"), "| hover:", ev("document.querySelector('#packetText li').title")); print("  about:", ev("$('packetAbout').textContent"))
        ev("$('soundMhz').value = '144.95'; tryListen()"); time.sleep(1.5); print("  by hand to 144.95:", ev("[$('soundMode').value, $('soundRaw').checked, packets.aircraft].join()"))
        ev("$('packetStart').click()"); time.sleep(.6); show("stopped"); ev("$('packetClear').click()"); show("cleared")
        ev("live.start(bandAround(14500000))"); wait_for("live.phase === 'run'", 12); ev("$('packetStart').click()"); time.sleep(1.5); show("from the live spectrum"); ev("$('packetStart').click()"); time.sleep(1); print("  back to its sweep:", ev("[live.on, live.staying, fakePort.mode].join()"))
        # The button beside Hold, from the sweep.
        button = lambda name: print(f"  button, {name}:", ev("[$('readHere').disabled, $('readHere').textContent, $('readHere').disabled, $('packet').open, $('packetWhere').value, $('packetStatus').textContent, live.staying].join(' | ')"), flush=True)
        ev("$('packet').open = false; live.start(bandAround(13140000)); fakePort.signals = { 13140000: -80 }"); wait_for("live.phase === 'run' && heard?.units === 13140000", 15); button("on a voice channel")
        ev("fakePort.signals = { 13172500: -80 }"); wait_for("heard?.units === 13172500", 12); time.sleep(.5); button("on ACARS")
        ev("fakePort.signals = { 13152500: -80 }"); wait_for("heard?.units === 13152500", 15); time.sleep(.3); button("the sweep heard 131.525, the list goes along")
        ev("fakePort.signals = { 13140000: -80 }"); wait_for("heard?.units === 13140000", 15); time.sleep(.3); button("then a voice channel, the list goes along")
        ev("$('packet').open = true"); time.sleep(.5); burst(acars % ("G-ANYF", "5U", "1", "M01AXY0123ON A CHANNEL NOT LISTED")); button("read along"); print("  read along:", ev("[live.staying, $('packetWhere').selectedOptions[0].textContent, $('packetText').innerText].join(' | ').replace(/\\n/g, ' / ')")); picture()
        print("  what it says there, and on a named one:", ev("(() => { const was = heard, say = name => { heard = { ...was, stations: name ? [{ name }] : [] }; return alongText(was.units).slice(0, 80); }; const all = [say(''), say('Test Control')]; heard = was; return all.join(' | '); })()"))
        ev("fakePort.signals = {}"); time.sleep(3.5); print("  and it sweeps on:", ev("[live.staying, live.current, $('packetStart').textContent].join()"))
        ev("fakePort.signals = { 13140000: -80 }"); wait_for("heard?.now && heard.units === 13140000", 15); time.sleep(.3); ev("$('readHere').click()"); time.sleep(3); button("Decode message there"); ev("$('packetStart').click(); $('packetClear').click(); $('packet').open = false"); time.sleep(1)
        ev("$('packetWhere').focus(); fakePort.signals = { 13172500: -80 }"); wait_for("heard?.units === 13172500", 15); time.sleep(.3); button("131.725 while choosing, the list stays"); ev("$('packetWhere').blur()")
        ev("$('readHere').click(); fakePort.signals = {}"); time.sleep(8); button("8 s later"); burst(acars % ("G-TEST", "5U", "1", "M01AXY0123WEATHER PLEASE")); print("  read:", ev("$('packetText').innerText.replace(/\\n/g, ' / ')")); ev("$('readHere').click()"); time.sleep(1); button("stopped")
        # As after a refresh of the page: no spectrum yet. Choosing a channel starts it all, and the spectrum goes along.
        around = lambda name: print(f"  spectrum, {name}:", ev("[live.on, live.staying, live.band && live.range(), live.phase, live.sweep?.noise, sound.on && soundMhz(sound.units), sound.byHand, sound.mode, $('packetStart').textContent, $('packetStatus').textContent, $('namesTitle').textContent].join(' | ')"), flush=True)
        choose = lambda mhz: (ev(f"$('packetWhere').value = '{mhz}'; $('packetWhere').dispatchEvent(new Event('change'))"), time.sleep(3.5))
        ev("live.halt(); link.sendApp(KSCOPE.stop()); live.band = null; live.show()"); time.sleep(.5); around("nothing on"); choose("131.825"); around("131.825 chosen"); picture(); choose("131.525"); around("131.525, same band"); choose("144.950"); around("144.950, other band"); choose("131.725"); around("131.725"); ev("packets.since -= 60000; packets.bursts = 0"); time.sleep(.5); around("a minute of nothing"); choose("round"); around("in turn, first")
        hop = "packets.round.until = 0"; ev(hop); time.sleep(1.2); around("in turn, second"); ev("void (fakePort.wave = new Float32Array(38400 * 60))"); burst(acars % ("G-TURN", "5U", "1", "M07AXY0123IN TURN")); print("  read there:", ev("$('packetText').lastChild.innerText.replace(/\\n/g, ' / ')"), "| stays longer:", ev("packets.round.until - performance.now() > 9000"))
        ev(hop); time.sleep(1.2); around("in turn, third")
        for turn in ("fourth", "fifth", "sixth", "seventh", "first again"): ev(hop); time.sleep(1.2); around("in turn, " + turn)
        line = lambda name: print(f"  squelch while decoding, {name}:", ev("[live.fixed === null ? 'A' : 'M', live.line, live.heardLine, $('soundSquelch').value, $('soundSquelchText').textContent, link.app.level, live.audible, !!packets].join(' | ')"), flush=True)
        up = "document.querySelectorAll('.control.squelch .nudge')[3].click()"
        line("before"); ev("document.querySelector('.control.auto .nudge').click()"); time.sleep(.5); line("manual"); ev(up); time.sleep(.5); line("5 dB up"); ev("$('soundSquelch').value = -60; $('soundSquelch').dispatchEvent(new Event('input'))"); time.sleep(.5); line("slider to -60")
        burst(acars % ("G-LINE", "5U", "1", "M08AXY0123BELOW THE LINE")); print("  read below the line:", ev("$('packetText').lastChild.innerText.replace(/\\n/g, ' / ')")); line("after it")
        ev("$('soundSquelch').value = -130; $('soundSquelch').dispatchEvent(new Event('input'))"); time.sleep(.5); line("slider to the left"); ev("document.querySelector('.control.auto .nudge').click()"); time.sleep(.5); line("automatic again"); ev("$('soundMhz').value = '131.55'; tryListen()"); time.sleep(1.5); around("by hand to 131.550"); print("  the round has ended:", ev("[packets.round, $('packetWhere').value].join()")); choose("131.725"); ev("fakePort.level = -103; packets.bursts = 0; packets.since -= 60000; packets.noise = -103"); time.sleep(.6); around("with a lot of noise"); ev("fakePort.level = -121; $('packetStart').click()"); time.sleep(1); around("stopped, sweeps there")
        ev("live.halt(); link.sendApp(KSCOPE.stop()); live.show()"); time.sleep(.5); ev("$('soundMhz').value = '145.5'; $('soundListen').click()"); time.sleep(3.5); around("typed, with Listen")
        ev("$('packetStart').click()"); time.sleep(3); ev("fakePort.program = 'screen'; fakePort.reset()"); wait_for("link.connected"); time.sleep(.5); show("EXIT on the radio")
        note = lambda name: print(f"new version, {name}:", ev("[$('newVersion').hidden, $('newVersion').textContent, document.querySelectorAll('#packetText li').length, packetLines.map(l => l.at instanceof Date && l.count).join('/')].join(' | ')"))
        note("not looked yet"); ev("lookForVersion()"); time.sleep(.7); note("found"); ev("$('newVersion').click()"); time.sleep(1.5); wait_for("document.readyState === 'complete' && typeof startPackets === 'function'"); note("after a click")
    if mode == "log":
        fake = (pathlib.Path(__file__).resolve().parents[1] / "fake-kscope.js").read_text(encoding="utf-8")
        call("Page.enable")
        call("Page.addScriptToEvaluateOnNewDocument", source=fake + """; globalThis.fakePort = new FakeKscopePort({ program: "kscope" });
          Object.defineProperty(navigator, "serial", { value: { getPorts: async () => [fakePort], requestPort: async () => fakePort } });""")
        call("Page.reload"); time.sleep(1); wait_for("document.readyState === 'complete' && typeof logSound === 'function' && link.app")
        def show(name): print(f"{name}:", ev("JSON.stringify([$('logStart').textContent, $('logStatus').textContent, $('logPlay').textContent, activity.calls.map(c => [c.units, c.mode, c.name, c.seconds, c.level, c.bytes, c.played])])"), flush=True)
        def snap(name): (pathlib.Path(folder) / f"log-{name}.png").write_bytes(base64.b64decode(call("Page.captureScreenshot")["data"]))
        def signal(k, long): ev(f"fakePort.signals = {{ [live.sweep.units({k})]: -75 }}"); wait_for("live.current", 6); time.sleep(long); ev("fakePort.signals = { 1: 0 }"); wait_for("live.current === null", 6); time.sleep(.4)
        ev("fakePort.signals = { 1: 0 }; live.start(bandAround(13525000))"); wait_for("live.phase === 'run'", 12); time.sleep(1.5); signal(40, 1); show("not started")
        ev("$('logStart').click()"); signal(40, 2); signal(64, 4); signal(40, 1); time.sleep(.5); show("three calls"); ev("$('log').scrollIntoView({ block: 'end' })"); time.sleep(.3); snap("calls"); ev("scrollTo(0, 0)")
        print("stored:", ev("(async () => { const s = await inLogBase('readonly', (_, sounds) => sounds.getAll()); return JSON.stringify(s.map(x => [x.constructor.name, x.length / 8000, Math.max(...x.slice(4000, 9000))])); })()"))
        ev("$('logPlay').click()"); time.sleep(1); show("playing the oldest"); print("  row lit, what is on the air silent:", ev("[document.querySelectorAll('#logList li.on').length, activity.playing === activity.calls.at(-1), sound.volume.gain.value].join()")); wait_for("!activity.playing", 25); show("all played"); print("  volume back:", ev("sound.volume.gain.value > 0"))
        ev("globalThis.saved = []; download = (blob, name) => saved.push(blob.text().then(t => [name.replace(/\\d{4}-.*\\./, 'TIME.'), blob.size, name.endsWith('csv') ? t : t.slice(0, 4)])); $('logSave').click(); document.querySelector('#logList .save').click()"); time.sleep(.5); print("saved:", ev("Promise.all(saved).then(JSON.stringify)"))
        ev("fakePort.signals = { [live.sweep.units(20)]: -75 }"); wait_for("live.current", 6); time.sleep(1); ev("$('soundMhz').value = '135.6'; startSound()"); time.sleep(1); ev("live.setFixed(-999); live.setLine(true)"); time.sleep(1); show("Listen with the squelch open"); ev("live.setFixed(-100 - live.offset); live.setLine(true); fakePort.signals = { 13560000: -80 }"); time.sleep(2.5); ev("fakePort.signals = { 1: 0 }"); time.sleep(4); show("then with the squelch on")
        ev("live.playFm(885)"); time.sleep(2); show("an FM station isn't logged")
        call("Page.reload"); time.sleep(1.5); wait_for("document.readyState === 'complete' && typeof logSound === 'function' && activity.calls.length"); show("after a refresh")
        ev("document.querySelector('#logList .remove').click()"); time.sleep(.4); show("one removed"); ev("$('logClear').click()"); print("  asks:", ev("$('logClear').textContent")); ev("$('logClear').click()"); time.sleep(.4); show("cleared"); print("  sounds left:", ev("inLogBase('readonly', (_, sounds) => sounds.count())"))
        ev("(async () => { for (let i = 0; i < 30; i++) await keepCall({ at: Date.now() - (30 - i) * 60000, units: 13525000 + (i % 4) * 2500, mode: 'AM', name: ['London Control (S35 Pembroke)', 'London Control', '', 'A very long name of a station that does not fit in here'][i % 4], level: -100, seconds: 5 + i, sound: new Int16Array(8000) }); activity.calls.forEach(c => { c.played = c.id % 2 === 0; }); showLog(); })()"); time.sleep(.6)
        print("limit:", ev("(async () => { const big = new Int16Array(60e6); await keepCall({ at: Date.now(), units: 1, mode: 'FM', name: '', level: null, seconds: 1, sound: big }); await keepCall({ at: Date.now(), units: 2, mode: 'FM', name: '', level: null, seconds: 1, sound: big }); return JSON.stringify([activity.calls.length, activity.calls.filter(c => c.bytes).length, await inLogBase('readonly', (_, s) => s.count())]); })()")); ev("removeCalls(activity.calls.slice(0, 2))")
        for w, h in ((3434, 1284), (1980, 1100), (390, 900)): call("Emulation.setDeviceMetricsOverride", width=w, height=h, deviceScaleFactor=1, mobile=False); time.sleep(.7); snap(str(w)); print(f"{w} wide, page too high, too wide:", ev("[document.documentElement.scrollHeight - innerHeight, document.documentElement.scrollWidth - innerWidth].join()"))
        # The radio's own spectrum, without sound.
        call("Emulation.clearDeviceMetricsOverride"); ev("removeCalls([...activity.calls])")
        ev("fakePort.program = 'screen'; fakePort.reset()"); wait_for("link.connected", 12); ev("globalThis.checkHeard = () => {}; heard = { units: 14550000, step: 1250, mode: 'FM', stations: [], now: true, at: new Date() }"); time.sleep(2); ev("heard.now = false"); time.sleep(2.6); show("the radio's own spectrum")
    if mode == "load":
        fake = (pathlib.Path(__file__).resolve().parents[1] / "fake-kscope.js").read_text(encoding="utf-8") + (pathlib.Path(__file__).resolve().parents[1] / "fake-memory.js").read_text(encoding="utf-8")
        call("Page.enable")
        call("Page.addScriptToEvaluateOnNewDocument", source=fake + """; globalThis.fakePort = new FakeKscopePort({ program: "screen" }); fakePort.memory = fakeMemory(); fakePort.reads = []; fakePort.writes = [];
          Object.defineProperty(navigator, "serial", { value: { getPorts: async () => [fakePort], requestPort: async () => fakePort } });""")
        call("Page.reload"); time.sleep(1); wait_for("document.readyState === 'complete' && typeof checkFile === 'function' && link.connected", 15); time.sleep(.5)
        ev("whichScreen = () => 'main'; void 0")  # this pretend radio has an empty one
        ev("""globalThis.saved = []; download = (blob, name) => blob.text().then(t => saved.push([name.replace(/\\d/g, '0'), t]));
          globalThis.many = n => ['# Scan list 1 (AIR): Aircraft', CHIRP_HEAD, ...Array.from({ length: n }, (_, i) => `${i + 1},Chan ${i + 1},${(118 + i * .025).toFixed(6)},,0.000000,,88.5,88.5,023,NN,023,Tone->Tone,NAM,25.00,,0.02W,Scan list ${i % 23 + 1} (L${String.fromCharCode(65 + i % 23)}): x`)].join('\\r\\n'); void 0""")
        box = lambda name: print(f"{name}:", ev("[loadBox.open, [loadParts.status, loadParts.plan, loadParts.removeText].map(e => e.innerText).join('\\n').split('\\n').filter(Boolean).join(' / '), loadParts.go.hidden, fakePort.writes.length, saved.length, fakePort.restarts ?? 0].join(' | ')"), flush=True)
        def snap(name): (pathlib.Path(folder) / f"load-{name}.png").write_bytes(base64.b64decode(call("Page.captureScreenshot")["data"]))
        ready = "!loadBusy && !tuner.busy"
        ev("quickButton('Load channels').click()"); time.sleep(.5); box("open"); snap("open")
        ev("loadParts.mine.click()"); time.sleep(.3); wait_for(ready, 60); time.sleep(.3); box("my radio's channels"); print("  the file:", ev("JSON.stringify([saved[0]?.[0], saved[0]?.[1].split('\\r\\n').length])"))
        ev("saved.length = 0; loadParts.example.click()"); time.sleep(.4); box("the example"); print("  can be read:", ev("(() => { const f = readChannelFile(saved[0][1]); return JSON.stringify([saved[0][0], f.problems, f.channels.map(c => [c.number, c.units, c.name])]); })()"))
        print("  scan list names after a spreadsheet:", ev("JSON.stringify(readChannelFile('# Scan list 1 (2M): 2 metres,,,,\\r\\nLocation,Name,Frequency,Mode,Comment\\r\\n1,Test,145.5,FM,Scan list 1 (2M): x\\r\\n').titles)"))
        ev("void checkFile(new File([saved[0][1]], 'example.csv'))"); time.sleep(.3); wait_for(ready, 60); time.sleep(.3); box("  chosen"); snap("example"); ev("saved.length = 0")
        ev("void checkFile(new File(['Date,Time\\n1,2'], 'other.csv'))"); time.sleep(.5); box("another kind of file")
        ev("void checkFile(new File([many(1024)], 'all.csv'))"); time.sleep(.3); print("  can't be closed while it is busy:", ev("loadParts.close.disabled === loadBusy")); wait_for(ready, 60); time.sleep(.3); box("1024 channels"); snap("plan")
        began = time.time(); ev("loadParts.go.click()"); time.sleep(2); box("  writing"); print("  can't be closed while writing:", ev("loadBusy && loadParts.close.disabled && loadParts.mine.disabled && loadParts.example.disabled")); snap("writing"); wait_for(ready, 90); print("  took", round(time.time() - began), "s"); box("written")
        print("  as in the file, all else untouched, the copy:", ev("(() => { const now = chirpLines(fakePort.memory.slice(0, MEMORY_END)), clean = fakeMemory(); return [now.length, now[1023], fakePort.memory.slice(0x886E).every((b, i) => b === clean[0x886E + i]), fakePort.memory.slice(0x8800, 0x880E).every((b, i) => b === clean[0x8800 + i]), saved[0].join(' ').split('\\r\\n').slice(-2).join()].join(' | '); })()"))
        ev("void checkFile(new File([many(1024)], 'all.csv'))"); wait_for(ready, 60); time.sleep(.3); box("the same again")
        ev("void checkFile(new File([many(20)], 'few.csv'))"); wait_for(ready, 60); time.sleep(.3); box("fewer"); ev("loadParts.remove.click()"); box("  and remove the others"); snap("remove")
        ev("loadParts.go.click()"); wait_for(ready, 90); print("  left:", ev("chirpLines(fakePort.memory.slice(0, MEMORY_END)).length"))
        # The radio goes away halfway, and the same file finishes the job.
        ev("void checkFile(new File([many(400)], 'more.csv'))"); wait_for(ready, 60); time.sleep(.3); ev("fakePort.writes.length = 10; const pull = fakePort.tell; fakePort.tell = function (m) { pull.call(this, m); if (this.writes.length > 60) { this.tell = pull; this.out.close(); } }; loadParts.go.click()"); time.sleep(1); wait_for(ready, 60); box("unplugged halfway")
        wait_for("link.connected", 15); time.sleep(1); ev("void checkFile(new File([many(400)], 'more.csv'))"); wait_for(ready, 60); time.sleep(.3); box("  the same file again"); ev("loadParts.go.click()"); wait_for(ready, 90); print("  now:", ev("chirpLines(fakePort.memory.slice(0, MEMORY_END)).length"))
        ev("loadParts.close.click()"); print("closed:", ev("!loadBox.open"), "| the buttons are back:", ev("!quickButton('Load channels').disabled"))
        print("errors:", errors); sys.exit()
    if mode == "acars":
        fake = (pathlib.Path(__file__).resolve().parents[1] / "fake-kscope.js").read_text(encoding="utf-8")
        call("Page.enable")
        call("Page.addScriptToEvaluateOnNewDocument", source=fake + """; globalThis.fakePort = new FakeKscopePort({ program: "kscope" }); fakePort.signals = { 1: 0 };
          fakePort.channels = [13152500, 13155000, 13172500, 13182500, 13185000, 13675000, 13690000].map((units, number) => ({ number, units, name: `ACARS ${number}` }));
          Object.defineProperty(navigator, "serial", { value: { getPorts: async () => [fakePort], requestPort: async () => fakePort } });""")
        call("Page.reload"); time.sleep(1); wait_for("document.readyState === 'complete' && typeof scanChannels === 'function' && link.app")
        def snap(name): (pathlib.Path(folder) / f"acars-{name}.png").write_bytes(base64.b64decode(call("Page.captureScreenshot")["data"]))
        ev("quickButton('Scan my channels').click()"); time.sleep(1); wait_for("live.list && live.phase === 'run' && live.line !== null", 12); time.sleep(1)
        acars = lambda name: print(f"  decoding, {name}:", ev("[live.list?.group.name, soundMhz(live.current ?? 0), live.staying, live.fixed === null ? 'A' : 'M', live.line, live.heardLine, $('soundSquelchText').textContent, live.audible, !!packets, $('soundStatus').textContent].join(' | ')"), flush=True)
        ev("$('packet').open = true; $('packetWhere').value = 'round'; $('packetWhere').dispatchEvent(new Event('change'))"); time.sleep(3); acars("started")
        for name, js in (("manual", "document.querySelector('.control.auto .nudge')"), ("5 dB up", "document.querySelectorAll('.control.squelch .nudge')[3]"), ("5 dB down", "document.querySelectorAll('.control.squelch .nudge')[2]")): ev(js + ".click()"); time.sleep(.5); acars(name)
        ev("$('soundSquelch').value = -130; $('soundSquelch').dispatchEvent(new Event('input'))"); time.sleep(.6); acars("slider to the left")
        for _ in range(7): ev("packets.round.until = 0"); time.sleep(1); acars("next")
        call("Emulation.setDeviceMetricsOverride", width=3434, height=1219, deviceScaleFactor=1, mobile=False); time.sleep(.7); snap("decoding"); print("  page too high, panel too high:", ev("(a => [document.documentElement.scrollHeight - innerHeight, a.scrollHeight - a.clientHeight].join())(document.querySelector('aside'))"))
        # What was read, in the waterfall. All made up.
        ev("""globalThis.said = (units, ago, from, flight, kind, text, words, fromAircraft = true) => { addPacket({ aircraft: true, from, flight, kind, label: 'H1', block: '1', fromAircraft, text, more: false }, units); const l = packetLines.at(-1); l.at = l.last = new Date(Date.now() - ago * 1000); if (words) packetSaid.set(l, { who: `${from}  ${flight}`, words }); };
          said(13185000, 150, 'G-AAAA', 'XX11', 'Link test', ''); said(13182500, 140, 'G-BBBB', 'XX22AB', 'Aircraft system or flight plan data', '', 'Is 20 miles west of Swansea, at 32,000 ft. Next point: KOGAD at 00:55 UTC');
          said(13182500, 60, 'G-CCCC', 'XX33', 'Received, thank you', ''); said(13182500, 40, 'G-DDDD', 'XX44', 'Airport information request', '', 'Asks for the arrival weather and runway information (ATIS) of Dublin');
          said(13152500, 20, 'G-EEEE', 'XX55', 'Airline message', '', 'Lands at 10:55'); said(13155000, 5, '', '', 'Ground station announcing itself', '', '', false); said(13185000, 30, 'G-FFFF', 'XX66', 'Weather request', ''); said(13690000, 45, 'G-HHHH', 'XX77', 'Weather request', '', 'Asks for the weather in Dublin'); 0""")
        time.sleep(.6); snap("said")
        ev("live.start({ first: 13120000, count: 128, step: '8.33', mode: 'AM', listen: '12.5' })"); time.sleep(2.5); snap("said-band")
        print("  in the waterfall:", ev("messagesSince(180000).map(m => `${m.who}: ${m.words}`).join(' | ')")); print("errors:", errors); sys.exit()
    if mode == "channels":
        fake = (pathlib.Path(__file__).resolve().parents[1] / "fake-kscope.js").read_text(encoding="utf-8")
        call("Page.enable")
        # 80 saved ones: amateur, airband with more noise, one twice, one that can't be received, and one military.
        call("Page.addScriptToEvaluateOnNewDocument", source=fake + """; globalThis.fakePort = new FakeKscopePort({ program: "kscope" }); fakePort.signals = { 1: 0 };
          fakePort.channels = [{ number: 0, units: 24500000 + 5000000, name: "Mil one" }, { number: 1, units: 14550000, name: "GB3AB" }, { number: 2, units: 14550000, name: "GB3AB again" }, { number: 3, units: 70000000, name: "Too high" },
            ...Array.from({ length: 20 }, (_, i) => ({ number: 10 + i, units: 14500000 + i * 1250 + 60000, name: `Amateur ${i}` })), ...Array.from({ length: 60 }, (_, i) => ({ number: 100 + i, units: 11800000 + i * 2500, name: i === 5 ? "" : `Air ${i}` }))];
          for (const { number, units } of fakePort.channels) if (number >= 100) fakePort.floors[units] = 12 + number % 7;
          Object.defineProperty(navigator, "serial", { value: { getPorts: async () => [fakePort], requestPort: async () => fakePort } });""")
        call("Page.reload"); time.sleep(1); wait_for("document.readyState === 'complete' && typeof scanChannels === 'function' && link.app")
        def show(name): print(f"{name}:", ev("JSON.stringify([live.on, live.phase, live.staying, live.current, live.line, live.offset, sound.mode, $('namesTitle').textContent, $('hold').textContent, $('quickStatus').textContent, $('soundStatus').textContent, fakePort.mode, fakePort.receiver])"), flush=True)
        def snap(name): (pathlib.Path(folder) / f"channels-{name}.png").write_bytes(base64.b64decode(call("Page.captureScreenshot")["data"]))
        def signal(units, level): ev(f"fakePort.signals = {{ {units}: {level} }}"); wait_for(f"live.current === {units}", 8); time.sleep(.6)
        def quiet(): ev("fakePort.signals = { 1: 0 }"); wait_for("live.current === null", 8); time.sleep(.5)
        # These checks need channels of several kinds in one sweep, so there is a first group with all of them, which the page hasn't.
        ev("globalThis.realGroups = groupChannels; groupChannels = (...args) => [{ name: 'All', about: '', was: [], channels: args[0] }, ...realGroups(...args)]")
        ev("quickButton('Scan my channels').click()"); wait_for("live.phase === 'run' && live.line !== null", 15); time.sleep(2.5); show("sweeping")
        print("  swept, first and last, told apart:", ev("[live.sweep.count, live.sweep.channels[0].name, live.sweep.channels.at(-1).name, fakePort.sweep.list.every((c, k) => c.units === live.sweep.units(k)), Math.round(live.sweep.apart(14550000)), Math.round(live.sweep.apart(11812500)), fakePort.lines.slice(0, live.sweep.count).filter(l => l > 0 && l < 255).length].join()")); snap("sweep")
        time.sleep(6); show("static doesn't stop it")
        signal(11820000, -88); show("a weak aircraft"); snap("signal"); quiet()
        signal(14550000, -90); show("an amateur"); quiet(); signal(11812500, -70); show("one without a name"); quiet()
        for wait in (3, 12):
            ev(f"$('soundWait').value = {wait}; $('soundWait').dispatchEvent(new Event('input')); $('soundWait').dispatchEvent(new Event('change'))"); signal(11820000, -80); ev("fakePort.signals = { 1: 0 }"); began = time.time(); wait_for("live.current === null", 20); print(f"waits {wait} s after a signal:", round(time.time() - began, 1), ev("[$('soundWaitText').textContent, JSON.parse(localStorage.getItem('uvk1-sound')).wait].join()"))
        # Static with peaks over the line doesn't make the wait longer, and a stop on one peak is short.
        ev("fakePort.plain = fakePort.level_; fakePort.peaks = 0; fakePort.level_ = function (units) { return this.plain(units) + (this.mode === 3 && this.peaks && Math.random() < .1 ? 25 : 0); }; $('soundWait').value = 3; $('soundWait').dispatchEvent(new Event('input'))")
        signal(11820000, -80); time.sleep(1); ev("fakePort.peaks = 1; fakePort.signals = { 1: 0 }"); began = time.time(); wait_for("live.current === null", 20); print("3 s, with static that has peaks:", round(time.time() - began, 1)); ev("fakePort.peaks = 0")
        print("no signal after all, one peak in the sweep:", ev("(async () => { const all = []; for (let i = 0; i < 4; i++) { await sleep(700); fakePort.signals = { 11820000: -80 }; while (live.current === null) await sleep(5); fakePort.signals = { 1: 0 }; const from = performance.now(); while (live.current !== null) await sleep(5); all.push(Math.round((performance.now() - from) / 100) / 10); } return all.join(); })()"))
        # A small peak is only static, and a weak call that goes on isn't cut off before the wait is over.
        ev("globalThis.stopOn = async (units, level, after) => { while (live.current !== null) await sleep(5); await sleep(700); fakePort.signals = { [units]: level }; while (live.current === null) await sleep(5); if (!after) fakePort.signals = { 1: 0 }; const from = performance.now(), texts = new Set(); while (live.current !== null && performance.now() - from < 9000) { texts.add(live.stopText); await sleep(20); } fakePort.signals = { 1: 0 }; return [Math.round((performance.now() - from) / 100) / 10, ...texts].join(); }")
        ev("document.querySelector('.control.auto .nudge').click(); live.setFixed(live.leastStop); live.setLine(true)"); time.sleep(.5)
        print("lowest place to stop: over the noise", ev("live.stopLine - Math.round(live.sweep.noise)")); print("  small peak:", ev("stopOn(11820000, live.sweep.noise + live.sweep.apart(11820000) + 15 + 8)")); print("  short clear call:", ev("stopOn(11820000, -75)")); print("  weak call that goes on:", ev("stopOn(11820000, live.sweep.noise + live.sweep.apart(11820000) + 15 + 8, true)")); ev("fakePort.signals = { 1: 0 }"); time.sleep(4)
        ev("live.shiftSquelch((all => () => all.shift() ?? 0)([-40]))"); time.sleep(4); print("  squelch open:", ev("[live.wideOpen, live.line - Math.round(live.sweep.noise), live.stopLine - Math.round(live.sweep.noise), live.current, live.squelchText(), $('soundSquelchText').textContent].join(' | ')")); print("    static after a call is heard, but isn't a signal:", ev("(async () => { fakePort.signals = { 11820000: -75 }; while (live.current === null) await sleep(5); await sleep(900); fakePort.signals = { 1: 0 }; await sleep(1200); const now = [live.audible, live.open, live.stopText]; const from = performance.now(); while (live.current !== null && performance.now() - from < 9000) await sleep(20); return [...now, live.current].join(); })()"))
        ev("document.querySelector('.control.auto .nudge').click()"); time.sleep(.5)
        # Skip
        print("Skip, with nothing on:", ev("$('skip').disabled")); signal(11820000, -80); print("  with a signal:", ev("$('skip').disabled")); ev("$('skip').click()"); time.sleep(.3); show("  skipped"); time.sleep(12); print("  still there after 12 s:", ev("[live.current, live.passed.size].join()"))
        ev("fakePort.signals = { 11820000: -80, 14550000: -75 }"); wait_for("live.current === 14550000", 8); time.sleep(.6); quiet(); time.sleep(11); print("  quiet for 10 s:", ev("live.passed.size")); signal(11820000, -80); show("  heard again"); ev("$('hold').click()"); time.sleep(.3); ev("$('skip').click()"); time.sleep(.6); show("  Hold, then Skip"); quiet(); ev("live.passed.clear(); live.locks()")
        ev("$('soundWait').value = 3; $('soundWait').dispatchEvent(new Event('input'))"); time.sleep(.3)
        signal(29500000, -80); time.sleep(1); show("military, in AM"); print("  asked for AM:", ev("JSON.stringify(fakePort.log.filter(l => l[0] === 8).at(-1))")); quiet(); show("  and on")
        # Static much higher than expected, after a call: it doesn't hold the channel for ever.
        signal(11820000, -80); ev("fakePort.more = 19; fakePort.signals = { 1: 0 }"); began = time.time(); wait_for("live.current === null", 25); print("static 19 dB higher than expected, left after:", round(time.time() - began)); ev("fakePort.more = 0; live.own.clear(); live.unsure.clear()"); time.sleep(.5)
        # A late report from another channel, while the radio is still on its way: answering that would go to and fro for ever.
        print("  a late report is left alone, a second later it counts:", ev("(() => { live.left = null; const at = units => { live.state({ units, listening: true, level: -80 }); return live.current; }; const all = [at(29500000), at(11820000)]; live.asked.at -= 5000; all.push(at(11820000)); return all.join(); })()")); quiet()
        signal(11820000, -80); ev("$('hold').click()"); ev("fakePort.signals = { 1: 0 }"); time.sleep(3.5); show("held"); ev("press(KEY.UP); release(KEY.UP)"); time.sleep(.5); show("▲ is the next channel"); ev("$('hold').click()"); time.sleep(.6); show("back")
        signal(11820000, -80); ev("$('lockKeep').click()"); time.sleep(3); show("locked out"); ev("$('clearLockouts').click()"); wait_for("live.current === 11820000", 8); show("and unlocked"); quiet()
        for name, js in (("squelch up", "document.querySelectorAll('.control.squelch .nudge')[3]"), ("manual", "document.querySelector('.control.auto .nudge')"), ("5 dB up", "document.querySelectorAll('.control.squelch .nudge')[3]"), ("more noise everywhere", "fakePort.floor += 4; $('names')"), ("another group", "document.querySelectorAll('#groups button')[4]"), ("all again", "document.querySelector('#groups button')"), ("automatic", "document.querySelector('.control.auto .nudge')"), ("less noise", "fakePort.floor -= 4; $('names')"), ("W / N / S", "document.querySelectorAll('.control.auto .nudge')[1]"), ("narrower", "document.querySelector('.control.listen .nudge')"), ("mode", "document.querySelector('.control.mode .nudge')"), ("mode", "document.querySelector('.control.mode .nudge')"), ("mode", "document.querySelector('.control.mode .nudge')"), ("mode", "document.querySelector('.control.mode .nudge')"), ("save band", "$('saveBand')")):
            wait_for("live.phase === 'run'", 12); ev(js + ".click()"); wait_for("live.phase === 'run'", 12); time.sleep(2 if "noise" in name else .5); print(f"  {name}:", ev("[live.fixed === null ? 'A' : 'M', Math.round(live.sweep.noise), live.margin, live.line, live.heardLine, live.width, JSON.stringify(fakePort.receiver), $('quickStatus').textContent, $('bandStatus').textContent].join(' | ')"))
        # Changed while a signal is on: it goes on.
        wait_for("live.phase === 'run'", 12); signal(14550000, -80); way = lambda name: print(f"  {name}:", ev("[live.current, sound.mode, live.width, JSON.stringify(fakePort.receiver), fakePort.mode, heard.mode].join(' | ')"))
        way("a signal, auto")
        for name in ("FM", "AM", "USB"): ev("document.querySelector('.control.mode .nudge').click()"); time.sleep(.8); way(name)
        snap("usb"); quiet(); time.sleep(1); way("gone"); signal(14550000, -80); way("again, still USB"); quiet(); ev("document.querySelector('#groups button').click()"); time.sleep(.3); print("  after choosing a group:", ev("live.list.mode"))
        wait_for("live.phase === 'run'", 12); ev("$('soundMhz').value = '145.7'; $('soundListen').click()"); time.sleep(1); show("typed in the panel"); ev("$('soundListen').click()"); time.sleep(.6); show("back to the channels")
        # The groups go by frequency.
        groups = lambda name: print(f"{name}:", ev("JSON.stringify([...document.querySelectorAll('#groups button')].map(b => [b.innerText.replace(/\\n/g, ' '), b.className]))"))
        groups("groups")
        ev("fakePort.channels.forEach(c => { if (c.number > 150) c.list = 3; if (c.number === 1) c.list = 25; }); globalThis.kept = [...STATIONS]; STATIONS.splice(0, STATIONS.length, [11800000, 'Testfield Tower EGDZ', 'Test', 5, 'AM', ''], [11802500, 'Testfield Ground', 'Test', 5, 'AM', ''], [11805000, 'Civil Tower EGHZ', 'Civil', 9, 'AM', ''], [11805000, 'Far Mil', '', 90, 'AM', '']); quickButton('Scan my channels').click()"); wait_for("live.phase === 'run'", 12); groups("  with stations and a scan list")
        for name in ("UHF Airband", "2 metres", "VHF Airband"):
            ev(f"[...document.querySelectorAll('#groups button')].find(b => b.textContent.startsWith('{name}')).click()"); wait_for("live.phase === 'run'", 12); time.sleep(.5); print(f"  {name}:", ev("[live.sweep.count, fakePort.sweep.list.map(c => c.name).slice(0, 4), fakePort.sweep.list.length, $('quickStatus').textContent].join(' | ')"))
        ev("quickButton('Scan my channels').click()"); wait_for("live.phase === 'run'", 12); print("  the last group again:", ev("live.list.group.name")); snap("groups")
        for w, h in ((3434, 1284), (390, 900)): call("Emulation.setDeviceMetricsOverride", width=w, height=h, deviceScaleFactor=1, mobile=False); time.sleep(.7); snap(f"groups-{w}"); print(f"  {w} wide, page too high, too wide:", ev("[document.documentElement.scrollHeight - innerHeight, document.documentElement.scrollWidth - innerWidth].join()"))
        call("Emulation.clearDeviceMetricsOverride"); ev("STATIONS.splice(0, STATIONS.length, ...kept); document.querySelector('#groups button').click()"); time.sleep(.5)
        ev("quickButton('Spectrum with PC Sound').click()"); time.sleep(.5); show("no band yet"); ev("live.band = bandAround(13525000); quickButton('Spectrum with PC Sound').click()"); wait_for("live.phase === 'run'", 12); show("to a band"); print("  buttons of a band are back, no groups:", ev("[document.querySelector('.control.count').offsetHeight > 0, live.list, $('groups').hidden].join()"))
        ev("fakePort.signals = { [live.sweep.units(40)]: -70, [live.sweep.units(41)]: -72 }"); wait_for("live.current", 8); time.sleep(.8); ev("$('skip').click()"); time.sleep(5); print("Skip on a band, with its neighbour:", ev("[live.current, live.passed.size, fakePort.skip.size].join()")); ev("fakePort.signals = { 1: 0 }"); time.sleep(12); print("  after it:", ev("[live.passed.size, fakePort.skip.size].join()"))
        ev("fakePort.channels = Array.from({ length: 1024 }, (_, i) => ({ number: i, units: 13600000 + i * 1250, name: `N${i}` })); quickButton('Scan my channels').click()"); wait_for("live.list && live.phase === 'run'", 40); time.sleep(3); show("1024 channels"); print("  lines:", ev("[live.sweep.count, fakePort.lines.filter(l => l > 0).length].join()")); snap("many")
        ev("fakePort.channels.forEach((c, i) => { c.units = 11800000 + i * 2500; c.list = i % 23 + 1; }); quickButton('Scan my channels').click()"); time.sleep(3); wait_for("live.list && live.phase === 'run'", 40); time.sleep(2)
        for w, h in ((3434, 1284), (1980, 1100), (390, 900)): call("Emulation.setDeviceMetricsOverride", width=w, height=h, deviceScaleFactor=1, mobile=False); time.sleep(.7); snap(f"lists-{w}"); print(f"  23 lists, {w} wide, page too high, too wide:", ev("[document.querySelectorAll('#groups button').length, document.documentElement.scrollHeight - innerHeight, document.documentElement.scrollWidth - innerWidth].join()"))
        call("Emulation.clearDeviceMetricsOverride")
        # A scan list named WX never stops talking: only in its own group.
        # One that was on from the start stands out there (39 dB), and in any other list it is taken for the noise.
        print("  on all the time:", ev("[true, false].map(constant => { const s = new ChannelSweep([12860000, 13015000, 13247500, 24455000].map(units => ({ units })), constant); for (let i = 0; i < 20; i++) s.feed({ first: 0, levels: [-120, -121, -119, -75], last: true }); return Math.round(s.levels[3] - s.noise); }).join()"))
        print("  each channel in one group, in order:", ev("(() => { const all = sortChannels([2760125, 5151000, 7045000, 11800000, 13172500, 13699000, 14550000, 16080000, 17000000, 22500000, 39997500, 43300000, 44600625].map((units, number) => ({ number, units, name: '', list: number % 3 }))), g = realGroups(all, new Map([[1, 'LOC']])); return [g.flatMap(x => x.channels).length === all.length, new Set(g.flatMap(x => x.channels)).size === all.length, ...g.map(x => `${x.name} ${x.channels.length}`)].join(); })()"))
        print("  weather apart:", ev("JSON.stringify([new Map([[2, 'WX'], [3, '6M']]), new Map([[2, 'ABC']])].map(names => realGroups([[5151000, 3], [7045000, 0], [12345000, 0], [12860000, 2], [14550000, 0]].map(([units, list], number) => ({ number, units, list, name: '' })), names).map(g => `${g.name} ${g.channels.length}`)).concat([realGroups([{ number: 0, units: 12860000, list: 2, name: '' }], new Map([[2, 'WX']])).map(g => `${g.name} ${g.channels.length}`)]))"))
        ev("fakePort.channels = []; quickButton('Scan my channels').click()"); time.sleep(1); show("none saved")
        ev("fakePort.channels = [{ number: 6, units: 14550000, name: 'Only one' }]; quickButton('Scan my channels').click()"); wait_for("live.list && live.phase === 'run'", 12); signal(14550000, -80); show("only one"); snap("one")
        for w, h in ((3434, 1284), (390, 900)): call("Emulation.setDeviceMetricsOverride", width=w, height=h, deviceScaleFactor=1, mobile=False); time.sleep(.7); snap(str(w)); print(f"{w} wide, page too high, too wide:", ev("[document.documentElement.scrollHeight - innerHeight, document.documentElement.scrollWidth - innerWidth].join()"))
        ev("fakePort.program = 'screen'; fakePort.reset()"); wait_for("link.connected"); time.sleep(.5); print("after EXIT:", ev("[live.list, live.on, $('screenBox').className].join()"))
        print("errors:", errors); sys.exit()
    if mode in ("live", "live2"):
        fake = (pathlib.Path(__file__).resolve().parents[1] / "fake-kscope.js").read_text(encoding="utf-8")
        call("Page.enable")
        call("Page.addScriptToEvaluateOnNewDocument", source=fake + """; globalThis.fakePort = new FakeKscopePort();
          Object.defineProperty(navigator, "serial", { value: { getPorts: async () => [fakePort], requestPort: async () => fakePort } });""")
        ev("""localStorage.setItem('uvk1-saved-bands', JSON.stringify([{ name: '2 m', from: '144.56', count: 128, step: '10.00', mode: 'FM', listen: '12.5', squelch: { auto: true, sense: 'NORM' } },
          { name: 'Air', from: '134.567', count: 128, step: '8.33', mode: 'AM', listen: '25', squelch: { auto: false, level: -153 } }]))""")
        call("Page.reload"); time.sleep(1)
        wait_for("document.readyState === 'complete' && typeof startSound === 'function' && link.connected")
        def show(name): print(f"{name}:", ev("""JSON.stringify([live.on, live.phase, live.staying, live.current, live.line, live.offset, sound.on, $('liveSweep').textContent, $('soundStatus').textContent, $('namesTitle').textContent, $('hold').textContent, fakePort.mode])"""), flush=True)
        def snap(name): (pathlib.Path(folder) / f"live-{name}.png").write_bytes(base64.b64decode(call("Page.captureScreenshot")["data"]))
        click = lambda js: ev(js + ".click()")
        at = lambda units: ev(f"(() => {{ const box = $('live').getBoundingClientRect(), part = (live.sweep.place({units}) + .5) / live.sweep.count; $('live').dispatchEvent(new MouseEvent('click', {{ bubbles: true, clientX: box.left + FRAME + part * (box.width - 2 * FRAME) }})); }})()")
        for name in FAKES: call("Runtime.evaluate", expression=(pathlib.Path(__file__).resolve().parents[1] / name).read_text(encoding="utf-8"))
        print("the band of the radio's own spectrum, and round its main screen:", ev("JSON.stringify([bandBefore(new FakeRadio({ view: 'spectrum', step: 9, start: 14420000, countIndex: 0 }).frame.screen), bandBefore(new FakeRadio().frame.screen), bandAround(12000000), bandAround(14550000)])"))
        ev("Object.defineProperty(live, 'opening', { get: () => false, set() {}, configurable: true }); 0")  # the squelch it opens with has its own test
        if mode == "live":
            ev("fakePort.program = 'kscope'"); wait_for("link.app"); time.sleep(.3); show("KScope is on"); snap("empty")
            ev("fakePort.signals = { 14455000: -70 }"); click("document.querySelector('#bandList .play')"); time.sleep(1.2); show("a favourite, sound at once"); print("  sound comes:", ev("[live.open, performance.now() - sound.lastAt < 500, $('bandStatus').textContent].join(' | ')")); wait_for("live.phase === 'run' && live.line !== null", 15); show("then the sweep")
            time.sleep(3); show("sweeping, nothing on"); print("measured offset, near 15:", ev("live.offset")); snap("sweep")
            ev("fakePort.signals = { 14550000: -80 }"); wait_for("live.current === 14550000", 5); time.sleep(1); show("a signal"); print("sound comes, gate open, RX light:", ev("[performance.now() - sound.lastAt < 500, live.open, $('rx').className].join()")); snap("signal")
            ev("fakePort.signals = { 1: 0 }"); wait_for("live.current === null", 6); show("it has gone")
            ev("fakePort.signals = { 14550000: -80, 14500000: -60 }"); wait_for("live.current", 5); first = ev("live.current"); click("$('lockTimed')"); time.sleep(1); show(f"locked out {first}, now on the other")
            click("$('lockKeep')"); time.sleep(1.5); show("both locked out"); print("skipped by the radio:", ev("JSON.stringify([...fakePort.skip])"))
            click("$('clearLockouts')"); time.sleep(1); show("lockouts cleared"); print("skipped by the radio:", ev("JSON.stringify([...fakePort.skip])"))
            ev("fakePort.signals = { 14500000: -60 }"); wait_for("live.current === 14500000", 6); click("$('hold')"); ev("fakePort.signals = { 1: 0 }"); time.sleep(3.2); show("held, signal gone"); click("$('hold')"); time.sleep(.6); show("back")
            ev("fakePort.signals = { 1: 0 }"); at(14520000); time.sleep(.8); show("clicked in the graph"); click("$('liveSweep')"); time.sleep(.6); show("back to the sweep")
            for name, js in (("1 MHz up", "document.querySelectorAll('.move')[5]"), ("more steps", "document.querySelectorAll('.nudge')[1]"), ("bigger steps", "document.querySelectorAll('.nudge')[3]"), ("mode", "document.querySelector('.control.mode .nudge')"), ("mode", "document.querySelector('.control.mode .nudge')"), ("mode", "document.querySelector('.control.mode .nudge')"),
                ("narrower", "document.querySelector('.control.listen .nudge')"), ("manual", "document.querySelector('.control.auto .nudge')"), ("5 dB up", "document.querySelectorAll('.control.squelch .nudge')[3]"), ("automatic", "document.querySelector('.control.auto .nudge')")):
                wait_for("live.phase === 'run'", 12); click(js); time.sleep(.3); print(f"  {name}:", ev("[live.range(), live.band.count, live.band.step, live.band.mode, live.band.listen, live.line, live.margin, $('quickStatus').textContent].join(' | ')"))
            wait_for("live.phase === 'run'", 12); time.sleep(2); snap("wide"); print("KScope got:", ev("JSON.stringify(fakePort.sweep)"))
            # The waterfall: three signals one after the other, then the band moved.
            ev("past.rows.clear(); past.calls = []; past.strip = null; live.start(bandAround(13525000))"); wait_for("live.phase === 'run'", 12)
            for k, level, long in ((40, -70, 5), (90, -95, 3), (41, -85, 2), (120, -100, 2)):
                ev(f"fakePort.signals = {{ [live.sweep.units({k})]: {level} }}"); wait_for("live.current", 6); time.sleep(long); ev("fakePort.signals = { 1: 0 }"); wait_for("live.current === null", 6); time.sleep(.6)
            ev("fakePort.signals = { [live.sweep.units(64)]: -80 }"); wait_for("live.current", 6); time.sleep(2)
            print("the waterfall:", ev("JSON.stringify(past.calls.map(c => [c.units, Math.round((c.to - c.from) / 100) / 10]))"), "rows", ev("past.rows.size"), "with a sweep, with a signal:", ev("[[...past.rows.values()].filter(r => r.overs).length, [...past.rows.values()].filter(r => r.heard.size).length].join()"), "ms to draw:", ev("(() => { const t = performance.now(); for (let i = 0; i < 20; i++) drawLive($('live'), live); $('live').getContext('2d').getImageData(0, 0, 1, 1); return ((performance.now() - t) / 20).toFixed(1); })()")); snap("fall")
            ev("fakePort.signals = { 1: 0 }"); wait_for("live.current === null", 6); ev("live.start({ ...live.band, first: live.band.first + 20000 })"); wait_for("live.phase === 'run'", 12); time.sleep(.5); snap("fall-moved")
            ev("live.start({ first: 14460000, count: 256, step: '12.50', mode: 'FM', listen: '6.25' })"); wait_for("live.phase === 'run'", 12)
            ev("live.start(bandAround(13525000))"); wait_for("live.phase === 'run'", 12); wide = lambda name: print(f"  {name}:", ev("[live.band.mode, live.width, JSON.stringify(fakePort.receiver), $('quickStatus').textContent].join(' | ')"))
            print("bandwidth:"); wide("airband"); snap("width")
            for name, js in (("−", "document.querySelector('.control.listen .nudge')"), ("−", "document.querySelector('.control.listen .nudge')"), ("−", "document.querySelector('.control.listen .nudge')"), ("mode", "document.querySelector('.control.mode .nudge')"), ("+", "document.querySelectorAll('.control.listen .nudge')[1]"), ("mode", "document.querySelector('.control.mode .nudge')")): click(js); time.sleep(.3); wide(name)
            ev("live.start({ first: 14460000, count: 256, step: '12.50', mode: 'FM', listen: '6.25' })"); wait_for("live.phase === 'run'", 12)
            jumps = lambda name: print(f"  {name}:", ev("[live.range(), live.jump, $('quickStatus').textContent, document.querySelectorAll('.control.jump .nudge')[1].title].join(' | ')"))
            print("the ± value:"); jumps("now")
            for name, js in (("+", "document.querySelectorAll('.control.jump .nudge')[1]"), ("−", "document.querySelectorAll('.control.jump .nudge')[0]"), ("−", "document.querySelectorAll('.control.jump .nudge')[0]")): click(js); time.sleep(.3); jumps(name)
            for name in ("UP", "DOWN"): ev(f"press(KEY.{name}); release(KEY.{name})"); time.sleep(.3); jumps(name); wait_for("live.phase === 'run'", 12)
            ev("live.start(bandAround(13525000))"); jumps("airband"); wait_for("live.phase === 'run'", 12); time.sleep(1); snap("jump"); ev("live.start({ first: 14460000, count: 256, step: '12.50', mode: 'FM', listen: '6.25' })"); jumps("as it was"); wait_for("live.phase === 'run'", 12)
            click("$('saveBand')"); time.sleep(.2); print("too wide to save:", ev("$('bandStatus').textContent"))
            ev("$('soundMhz').value = '145.6'; $('soundListen').click()"); time.sleep(1.2); show("typed in the panel"); print("  its squelch:", ev("$('soundSquelchText').textContent")); click("$('soundListen')"); time.sleep(.6); show("Stop there")
            ev("[...document.querySelectorAll('#fmList .play')][1].click()"); time.sleep(1); show("an FM station"); print("  FM:", ev("[$('fmMhz').textContent, $('fmStatus').textContent, fakePort.fm, document.querySelectorAll('#fmList li.on').length, performance.now() - sound.lastAt < 500].join(' | ')")); snap("fm")
            click("$('fmPower')"); time.sleep(.6); print("  off:", ev("[$('fmMhz').textContent, fakePort.fm].join()")); wait_for("live.phase === 'run'", 12); show("sweeping again")
            click("document.querySelectorAll('#bandList .play')[1]"); wait_for("live.phase === 'run' && live.line !== null", 15); time.sleep(1); show("airband"); print("  on the channels:", ev("[live.sweep.units(0), live.sweep.units(1), live.sweep.units(2), JSON.stringify(fakePort.sweep.first), $('soundMode').value, live.receiver].join()"))
            ev("fakePort.signals = { [live.sweep.units(40)]: -75 }"); wait_for("live.current", 5); time.sleep(.8); show("an aircraft"); snap("air")
            print("layout, page and panel too high, too wide:", ev("(a => [document.documentElement.scrollHeight - innerHeight, a.scrollHeight - a.clientHeight, a.scrollWidth - a.clientWidth].join())(document.querySelector('aside'))"))
            ev("fakePort.program = 'screen'; fakePort.reset()"); wait_for("link.connected"); time.sleep(.5); show("EXIT on the radio"); print("  the usual page is back:", ev("[$('screen').hidden, $('live').hidden, $('keypad').offsetHeight > 0, $('fm').parentElement.contains($('sound')), $('names').hidden].join()"))
            call("Emulation.setDeviceMetricsOverride", width=390, height=900, deviceScaleFactor=1, mobile=False); ev("fakePort.program = 'kscope'"); wait_for("link.app"); time.sleep(.5); print("narrow, too wide by:", ev("document.documentElement.scrollWidth - innerWidth")); snap("narrow")
            # A full waterfall in a wide window.
            call("Emulation.setDeviceMetricsOverride", width=3434, height=1284, deviceScaleFactor=1, mobile=False); ev("fakePort.signals = { 1: 0 }; live.start(bandAround(13525000))"); wait_for("live.phase === 'run'", 12)
            ev("""(() => { const own = performance.now.bind(performance), real = () => own() + 200000, end = real(); past.rows.clear(); past.calls = []; past.strip = null;
              const sweep = new Sweep({ ...live.sweep }); sweep.noise = -140; let at = end - 179000; performance.now = () => at;
              const spells = [[20, 4], [20, 3], [96, 6], [50, 2], [96, 9], [20, 12], [70, 3], [96, 4], [20, 1], [50, 8], [96, 14]], levels = [14, 22, 34, 8, 48, 18, 7, 28, 12, 40, 30];
              for (let turn = 0; at < end; turn++) {
                const quiet = at + 3000 + turn % 4 * 2500, [k, long] = spells[turn % spells.length], over = levels[turn % levels.length];
                while (at < Math.min(end, quiet)) { const from = at; at += 700; sweep.levels = sweep.levels.map(() => -140 + Math.round((Math.random() + Math.random() + Math.random() - 1.5) * 3)); notePast(sweep, from); }
                for (const until = at + long * 1000; at < Math.min(end, until); at += 200) noteCall(sweep.units(k), over + Math.round(Math.random() * 6 - 3));
              }
              performance.now = real; })()"""); time.sleep(.5); ev("live.draw()"); time.sleep(.3); snap("full")
            print("errors:", errors); sys.exit()
        # What it opens with: manual at -119 dBm, or automatic where there is more noise than that.
        ev("delete live.opening; live.opening = false"); print("opens with:")
        for floor, first in ((-125, 13525000), (-105, 13525000), (-125, 14550000)):
            ev(f"fakePort.program = 'screen'; fakePort.reset()"); wait_for("link.connected"); ev(f"live.offsets.clear(); fakePort.signals = {{ 1: 0 }}; fakePort.floor = {floor}; fakePort.program = 'kscope'"); wait_for("link.app", 12)
            ev(f"live.start(bandAround({first}))"); wait_for("live.phase === 'run'", 12); time.sleep(.5); print(f"  noise {floor}:", ev("[live.fixed === null ? 'A' : 'M', live.heardLine, live.opening, live.band.count, live.band.step, live.band.mode, live.width].join(' | ')")); snap(f"opens{floor}")
        # The radio starts to read more while listening, so static holds a frequency: measured again, and on. A real weak signal is found again.
        ev("fakePort.floor = -125; fakePort.signals = { 13525000: -80 }; live.fixed = null; live.margin = 5; live.start(bandAround(13525000))"); wait_for("live.current === 13525000 && live.phase === 'run'", 15); was = ev("live.offset")
        ev("fakePort.more = 8; fakePort.signals = { 1: 0 }"); time.sleep(4); print("static holds it:", ev("live.current"), "offset", was); wait_for("live.current === null", 6); wait_for("live.phase === 'run'", 5); print("  measured again:", ev("live.offset")); time.sleep(3); print("  sweeps:", ev("live.current"))
        ev("fakePort.signals = { 13525000: -114 }"); wait_for("live.current === 13525000", 8); time.sleep(14); print("  a weak steady signal, after 14 s:", ev("[live.current, live.offset].join(' ')")); ev("fakePort.more = 0; fakePort.signals = { 1: 0 }; live.offsets.clear()")
        # AM or FM in the panel follows the band, but not what was chosen by hand for one frequency.
        chosen = "[$('soundMode').value, JSON.parse(localStorage.getItem('uvk1-sound')).mode].join(' ')"
        ev(f"$('soundMode').value = 'AM'; live.start(bandAround(14550000))"); print("AM, then the 2 m band:", ev(chosen + "+ ' ' + soundMode(14495000)"))
        ev("live.start(bandAround(13182500))"); print("  then the airband:", ev(chosen + "+ ' ' + soundMode(13182500)"))
        ev("live.halt(); sound.on = false; $('soundMode').value = 'WFM'; $('soundMhz').value = '145.5'; tryListen()"); wait_for("sound.on && !sound.moving", 12); print("  FM 25k by hand:", ev(chosen + "+ ' ' + sound.mode")); ev("$('soundMode').value = 'auto'; live.start(bandAround(14550000))"); wait_for("live.phase === 'run'", 12)
        # Each favourite has its own squelch for the live spectrum, and keeps the radio's.
        fav = lambda name: print(f"  {name}:", ev("[live.fixed === null ? `A ${live.margin}` : 'M', live.heardLine, $('bandStatus').textContent, [...document.querySelectorAll('#bandList small')].map(s => s.textContent.split(' · ').pop()).join(' / '), JSON.stringify(loadBands().map(b => [b.squelch, b.live]))].join(' | ')"), flush=True)
        play = lambda i: (ev(f"document.querySelectorAll('#bandList .play')[{i}].click()"), time.sleep(.3), wait_for("live.phase === 'run' && live.line !== null && !live.visiting", 15), time.sleep(.3))
        over = lambda i: [(ev(f"document.querySelectorAll('#bandList .over')[{i}].click()"), time.sleep(.5)) for _ in range(2)]
        print("squelch of the favourites:"); play(0); fav("opened"); ev("live.setFixed(-110 - live.offset); live.setLine(true)"); over(0); fav("the first saved at -110")
        ev("live.squelchMode()"); play(1); fav("the other"); ev("live.squelchMode()"); time.sleep(.2); over(1); fav("saved on automatic"); play(0); fav("the first again"); play(1); fav("the other again")
        ev("fakePort.program = 'screen'; fakePort.reset()"); wait_for("link.connected"); time.sleep(.3); fav("on the radio's own screen")
        print("the radio's spectrum on the airband at 25k:", ev("JSON.stringify(bandAround(13500000 + 64 * 833))"))
        ev("fakePort.program = 'screen'; fakePort.reset()"); wait_for("link.connected"); ev("fakePort.floor = -120; live.offsets.clear()")
        # From the radio's own spectrum to KScope, then EXIT: back to that spectrum. And from its main screen.
        call("Emulation.clearDeviceMetricsOverride")
        # The Spectrum button: the live spectrum at once, or the radio's own if KScope isn't there.
        ev("fakePort.radio = new FakeRadio({ tuned: { units: 13525000, bands: { F2: { step: 833, mode: 1 } } } }); fakePort.program = 'radio'; fakePort.reset()"); wait_for("link.connected && !tuner.busy", 12); time.sleep(.5)
        ev("globalThis.opened = null; globalThis.fakeKeys = missing => ({ screen: link.frame.screen, main: async () => {}, spectrum: async () => 'the radio\\'s own', startApp: async () => { if (missing) throw Object.assign(new Error('none'), { missing }); fakePort.program = 'kscope'; while (!link.app) await sleep(50); } }); openSpectrum(fakeKeys(true)).then(t => { opened = t; })"); wait_for("opened", 5); print("Spectrum button without KScope:", ev("opened + ' ' + noKscope"))
        ev("noKscope = false; opened = null; openSpectrum(fakeKeys(false)).then(t => { opened = t; }, e => { opened = e.message; })"); wait_for("opened", 12); print("  with it:", ev("[opened, live.range(), live.visiting, live.current].join(' | ')"))
        for name, radio in (("spectrum", "{ view: 'spectrum', step: 9, start: 14420000, countIndex: 0 }"), ("main screen", "{ tuned: { units: 13525000, bands: { F2: { step: 833, mode: 1 } } } }"), ("main screen it can't read", "{}")):
            ev(f"fakePort.radio = new FakeRadio({radio}); fakePort.program = 'radio'; fakePort.reset()"); wait_for("link.connected && !tuner.busy", 12); time.sleep(.5)
            ev("globalThis.opened = null; openSound({ screen: link.frame.screen, main: async () => {}, startApp: async () => { fakePort.program = 'kscope'; while (!link.app) await sleep(50); } }).then(t => { opened = t; }, e => { opened = e.message; })"); wait_for("opened", 12)
            print(f"from the {name}:", ev("[opened, live.range(), sessionStorage.getItem('uvk1-return')].join(' | ')")); time.sleep(1.2); print("  sound at once:", ev("[sound.on && soundMhz(sound.units), sound.on && performance.now() - sound.lastAt < 500, live.staying, $('soundStatus').textContent].join(' | ')")); snap("start-" + name.split()[0])
            if name == "main screen":
                print("  open, Hold button, squelch slider off:", ev("[live.open, live.staying, $('hold').textContent, $('liveSweep').textContent, $('soundSquelch').disabled].join(' | ')"))
                click("$('hold')"); time.sleep(6); print("  Hold stays:", ev("[live.staying, live.current, $('hold').textContent].join(' | ')"))
                ev("live.visit(13525000)"); time.sleep(4.3); print("  after 4.3 s:", ev("live.current")); wait_for("live.phase === 'run' && live.line !== null", 12); time.sleep(.5); print("  then it sweeps by itself:", ev("[live.staying, live.line, live.offset, sound.on, $('soundStatus').textContent].join(' | ')"))
            ev("fakePort.radio = new FakeRadio({ view: 'apps', apps: { 1: 'BroadcastFM', 2: 'KScope-PC' }, v8: true }); fakePort.closes = 'radio'"); print("  the button:", ev("$('status').textContent")); snap("leave"); ev("press(KEY.EXIT); release(KEY.EXIT)"); began = time.time(); wait_for("link.connected", 12); print(f"  the screen is back after {time.time() - began:.1f} s"); time.sleep(1); wait_for("!tuner.busy", 30); time.sleep(.3)
            print("  after EXIT:", ev("[$('quickStatus').textContent, whichScreen(link.frame.screen), JSON.stringify(bandBefore(link.frame.screen)), sessionStorage.getItem('uvk1-return')].join(' | ')"))
        ev("Object.defineProperty(live, 'opening', { get: () => false, set() {}, configurable: true }); 0")
        # A radio that sends only changes, as the real one: the whole main screen is back soon after KScope, also after a refresh of the page meanwhile.
        for name, fresh in (("", False), (", page refreshed meanwhile", True)):
            ev("fakePort.changes = true; fakePort.was = null; fakePort.radio = new FakeRadio({ tuned: { units: 13525000, bands: { F2: { step: 833, mode: 1 } } } }); fakePort.program = 'radio'; fakePort.reset()"); wait_for("link.connected && !link.missing && arrowPage(link.frame.screen) !== null", 20); time.sleep(.5)
            ev("fakePort.program = 'kscope'"); wait_for("link.app", 12); time.sleep(1.5)
            if fresh: ev("link.disconnect()"); wait_for("!link.running", 5); ev("void link.connect(false)"); wait_for("link.app", 12); time.sleep(1.5)
            ev("fakePort.closes = 'radio'; globalThis.partial = 0; globalThis.whole = 0; globalThis.leftAt = performance.now(); link.press = () => {}; globalThis.watch = setInterval(() => { if (!link.connected || !link.frame) return; if (link.frame.screen.join() === fakePort.radio.frame.screen.join()) whole ||= performance.now() - leftAt; else partial++; }, 10); quickButton('Main screen').click()")
            wait_for("whole", 25); wait_for("!tuner.busy", 25); time.sleep(1); print(f"back to a radio that sends only changes{name}:", ev(f"clearInterval(watch); delete link.press; [whole < {4000 if fresh else 1500} ? 'soon' : 'SLOW ' + Math.round(whole) + ' ms', 'partial ' + partial, $('quickStatus').textContent].join(' | ')"), flush=True)
        ev("fakePort.changes = false; fakePort.closes = null")
        # The panel on the radio's own screen: Start, and Listen on what is typed there. Not over the 2-pin cable.
        ev("globalThis.realStart = QuickKeys.prototype.startApp; QuickKeys.prototype.startApp = async () => { fakePort.program = 'kscope'; while (!link.app) await sleep(50); }")
        for id, wanted in (("liveSweep", "live.on"), ("soundListen", "sound.on && sound.byHand && !sound.moving")):
            ev("fakePort.radio = new FakeRadio({ tuned: { units: 13525000, bands: { F2: { step: 833, mode: 1 } } } }); fakePort.program = 'radio'; fakePort.reset()"); wait_for("link.connected && !tuner.busy", 12); time.sleep(.6); ev("$('soundMhz').value = '145.6'")
            print(f"panel on the main screen, {id}:", ev("[$('sound').offsetHeight > 100, $('liveSweep').textContent, $('liveSweep').disabled, $('soundListen').textContent, $('soundListen').disabled, $('soundStatus').textContent].join(' | ')")); snap("panel-main")
            click(f"$('{id}')"); wait_for("link.app && !tuner.busy && " + wanted, 15); time.sleep(.6); print("  then:", ev("[live.range(), sound.on && soundMhz(sound.units), $('liveSweep').textContent, $('soundListen').textContent, $('soundStatus').textContent].join(' | ')"))
        ev("QuickKeys.prototype.startApp = realStart; link.kind = 'cable'; updateButtons()"); print("  2-pin cable, KScope closed:", ev("(a => { const was = link.app; link.app = null; updateButtons(); const r = [$('liveSweep').disabled, $('soundListen').disabled].join(); link.app = was; link.kind = 'usb'; updateButtons(); return r; })()"))
        # A quiet radio: noise about -141 in a sweep, where KScope's own line can't go.
        ev("fakePort.closes = null; fakePort.program = 'kscope'; fakePort.floor = -124; fakePort.signals = { 1: 0 }; fakePort.reset()"); wait_for("link.app", 12); ev("live.offsets.clear(); live.margin = 5; live.start(bandAround(13525000))"); wait_for("live.phase === 'run'", 12); time.sleep(1.5)
        quiet = lambda name: print(f"  {name}:", ev("[live.current, live.line, live.heardLine, live.fixed, live.margin, $('soundSquelch').disabled, $('soundSquelch').value, $('soundSquelchText').textContent, $('quickStatus').textContent, fakePort.rule.line].join(' | ')"), flush=True)
        print("quiet radio:"); quiet("sweeping"); snap("quiet")
        ev("fakePort.signals = { [live.sweep.units(40)]: -117 }"); wait_for("live.current", 6); time.sleep(.7); quiet("a weak signal"); print("    heard:", ev("[live.open, sound.on, performance.now() - sound.lastAt < 500, live.staying].join()")); time.sleep(3); quiet("still there after 3 s")
        ev("fakePort.signals = { 1: 0 }"); wait_for("live.current === null", 6); time.sleep(1.5); quiet("gone, sweeping"); print("    mode:", ev("fakePort.mode"))
        click("document.querySelector('.control.auto .nudge')"); time.sleep(.3); quiet("manual")
        for name, js in (("1 dB up", "document.querySelectorAll('.control.squelch .nudge')[1]"), ("5 dB up", "document.querySelectorAll('.control.squelch .nudge')[3]"), ("1 dB down", "document.querySelectorAll('.control.squelch .nudge')[0]"), ("5 dB down", "document.querySelectorAll('.control.squelch .nudge')[2]"), ("5 dB down", "document.querySelectorAll('.control.squelch .nudge')[2]")): click(js); time.sleep(.3); quiet(name)
        time.sleep(6); quiet("lowest, 6 s later"); print("    still sweeping:", ev("[live.sweep.sweeps, live.doubts.size].join()"))
        ev("globalThis.wns = [...document.querySelectorAll('.control.auto .nudge')][1]"); print("  W / N / S from manual:", end="")
        for _ in range(5): click("wns"); time.sleep(.3); print(ev("[live.fixed, live.margin, live.squelchText()].join(' ')"), end=" / ")
        print(); snap("sense"); ev("live.margin = 5; live.squelchMode()"); time.sleep(.3)
        ev("$('soundSquelch').value = -100; $('soundSquelch').dispatchEvent(new Event('input'))"); time.sleep(.8); quiet("slider to -100"); snap("quiet-manual")
        click("document.querySelector('.control.auto .nudge')"); time.sleep(.3); quiet("automatic"); ev("$('soundSquelch').value = -110; $('soundSquelch').dispatchEvent(new Event('input'))"); time.sleep(.3); quiet("slider from automatic"); click("document.querySelector('.control.auto .nudge')")
        ev("$('soundMhz').value = '135.25'; $('soundListen').click()"); time.sleep(.6); quiet("Listen"); click("document.querySelectorAll('.control.squelch .nudge')[3]"); time.sleep(.3); quiet("5 dB up there")
        ev("fakePort.floor = -120; live.offsets.clear(); live.margin = 12")
        # The keypad and quick buttons while KScope runs. First what works on the live spectrum, then what closes KScope.
        ev("fakePort.closes = null; fakePort.program = 'kscope'; fakePort.reset()"); wait_for("link.app", 12); ev("live.start(bandAround(14550000))"); wait_for("live.phase === 'run'", 12)
        key = lambda name, ms=0: (ev(f"press({name})"), time.sleep(ms / 1000), ev(f"release({name})"), time.sleep(.15))
        def keys(name): print(f"  {name}:", ev("[$('quickStatus').textContent, live.range(), live.staying, sound.on && soundMhz(sound.units), live.margin, $('soundSquelchText').textContent].join(' | ')"), flush=True)
        print("shown, and usable:", ev("[$('keypad').offsetHeight > 0, $('quick').offsetHeight > 0, $('fmOpen').offsetHeight > 0, [...document.querySelectorAll('#keypad button, #quick button')].every(b => !b.disabled), $('sound').nextElementSibling.id].join()")); snap("keys")
        for d in "1352": key(f"KEY.N{d}")
        keys("typing"); key("KEY.N5"); key("KEY.N0"); time.sleep(.6); keys("typed 135250"); key("KEY.UP"); time.sleep(.5); keys("up"); click("quickButton('Squelch +')"); time.sleep(.2); keys("squelch +"); key("KEY.STAR"); time.sleep(.5); keys("*")
        for d in "145": key(f"KEY.N{d}")
        key("KEY.MENU"); time.sleep(.5); keys("145 MENU"); click("quickButton('Spectrum with PC Sound')"); time.sleep(.5); keys("Spectrum"); key("KEY.N1"); key("KEY.EXIT"); keys("1 EXIT, still there"); key("KEY.N7"); key("KEY.MENU"); keys("7 MENU")
        for d in "700000": key(f"KEY.N{d}")
        keys("700 MHz"); wait_for("live.phase === 'run'", 12); click("quickButton('Squelch −')"); time.sleep(.2); keys("squelch −"); key("KEY.UP"); time.sleep(.3); keys("up"); click("$('fmPower')"); time.sleep(.8); keys("FM radio"); print("    FM:", ev("[fakePort.fm, $('fmMhz').textContent].join()")); click("quickButton('Scan')"); time.sleep(.5); keys("Scan")
        for name, js, done in (("Spectrum", "quickButton('Spectrum')", "whichScreen(link.frame.screen) === 'spectrum'"), ("MENU key", "KEY.MENU", "!!readMenu(link.frame.screen)"), ("Main screen", "quickButton('Main screen')", "whichScreen(link.frame.screen) === 'main'"), ("Stop", "(live.start(bandAround(14550000)), $('liveSweep'))", "whichScreen(link.frame.screen) === 'main'"), ("EXIT key", "KEY.EXIT", "whichScreen(link.frame.screen) === 'main'"), ("F key", "KEY.F", "statusShows(link.frame.screen, F_KEY_ICON)"), ("hold *", "KEY.STAR", "isScanning(link.frame.screen)")):
            ev("fakePort.closes = null; fakePort.program = 'kscope'; fakePort.reset()"); wait_for("link.app", 12); time.sleep(.3); ev("fakePort.radio = new FakeRadio({}); fakePort.closes = 'radio'")
            if js.startswith("KEY"): key(js, 700 if name.startswith("hold") else 0)
            else: click(js.removeprefix("click(").removesuffix(")") if js.startswith("click(") else js)
            wait_for("link.connected", 12); time.sleep(1); wait_for("!tuner.busy", 30)
            try: wait_for(done, 5); result = "done"
            except Exception as error: result = f"FAILED {error}"
            print(f"  {name} closes KScope: {result} |", ev("$('quickStatus').textContent"), "|", ev("[$('liveSweep').textContent, $('sound').hidden].join()"), flush=True)
        ev("fakePort.closes = null; fakePort.program = 'kscope'; fakePort.reset()"); wait_for("link.app", 12)
        for version in ("", "1.0.1", "1.0.1x", "1.0.1+2"):
            ev(f"sessionStorage.setItem('uvk1-kscope', '{version}')"); ev("press(KEY.EXIT); release(KEY.EXIT)"); time.sleep(5); snap("leave-original"); print(f"it doesn't close, version '{version}':", ev("[!!link.app, leaving, $('status').textContent, $('quickStatus').textContent].join(' | ')"))
    if mode == "radio":
        fake = (pathlib.Path(__file__).resolve().parents[1] / "fake-kscope.js").read_text(encoding="utf-8")
        call("Page.enable")
        call("Page.addScriptToEvaluateOnNewDocument", source=fake + """; globalThis.fakePort = new FakeKscopePort(); fakePort.steady = true;
          Object.defineProperty(navigator, "serial", { value: { getPorts: async () => [fakePort], requestPort: async () => fakePort } });""")
        call("Page.reload"); time.sleep(1)
        wait_for("document.readyState === 'complete' && typeof startSound === 'function' && link.connected")
        show = lambda name: print(f"{name}:", ev("""JSON.stringify([$('status').textContent, $('sound').open, !$('sound').hidden, $('soundListen').textContent, $('soundMhz').value,
          $('soundStatus').textContent, $('soundRecord').textContent, $('soundNames').innerText.slice(0, 80), Math.round($('soundLevel').value), $('fm').offsetHeight > 0])"""), flush=True)
        size = lambda name: print(f"{name}, layout:", ev("(a => [document.documentElement.scrollHeight - innerHeight, a.scrollHeight - a.clientHeight, a.scrollWidth - a.clientWidth].join())(document.querySelector('aside'))"))
        def picture_of(name): (pathlib.Path(folder) / f"sound-{name}.png").write_bytes(base64.b64decode(call("Page.captureScreenshot")["data"]))
        ev("$('sound').open = true"); show("the radio's screen"); size("the radio's screen"); picture_of("before")
        ev("$('sound').open = false; fakePort.program = 'kscope'"); wait_for("link.app"); show("KScope started")
        ev("$('soundMhz').value = '700'; $('soundListen').click()"); time.sleep(.3); show("can't be tuned")
        ev("$('soundMhz').value = '145,6'; $('soundListen').click()"); time.sleep(2.5); show("listening"); print("sent:", ev("JSON.stringify(fakePort.log.slice(-4))"))
        # What is played, in pieces of 23 ms: a steady tone must have no gaps.
        ev("""fakePort.wave = Float32Array.from({ length: 19200 }, (_, i) => 0.3 * Math.sin(i * 0.2)); globalThis.played = [];
          const listen = sound.context.createScriptProcessor(1024, 1, 1); sound.volume.connect(listen).connect(sound.context.destination);
          listen.onaudioprocess = e => played.push(Math.max(...e.inputBuffer.getChannelData(0)));""")
        time.sleep(1); ev("played.length = 0"); time.sleep(8)
        print("played, strongest and weakest piece:", ev("[played.length, Math.max(...played).toFixed(2), Math.min(...played).toFixed(2)].join()"))
        ev("$('soundSquelch').value = -50; $('soundSquelch').dispatchEvent(new Event('input')); globalThis.saved = []; download = (blob, name) => saved.push([name, blob.size])")
        time.sleep(1.5); ev("played.length = 0"); time.sleep(1); print("squelch closed:", ev("Math.max(...played).toFixed(3)"))
        ev("$('soundRecord').click()"); time.sleep(1.5); ev("$('soundRecord').click()"); print("recorded nothing:", ev("[saved.length, $('soundStatus').textContent].join()"))
        ev("$('soundRecord').click(); $('soundSquelch').value = -100; $('soundSquelch').dispatchEvent(new Event('input'))"); time.sleep(3); show("recording, squelch open")
        ev("$('soundRecord').click()"); print("saved:", ev("JSON.stringify(saved)"))
        ev("fakePort.restart(); $('morse').open = true; $('morseInput').value = 'radio'; $('morseStart').click()")
        wait_for("$('morseText').innerText.includes('DE TEST TEST')", 45); look("Morse from the radio"); size("both panels"); picture_of("on")
        ev("$('soundUp').click()"); time.sleep(.5); show("one step up")
        ev("$('soundMhz').value = '118.1'; $('soundRaw').click()"); time.sleep(.7); show("airband"); print("sent:", ev("JSON.stringify(fakePort.log.slice(-4))"))
        quiet = "void (fakePort.wave = Float32Array.from({ length: 19200 }, (_, i) => 0.04 * Math.sin(i * 0.2)))"
        was = ev("$('soundMode').value"); ev(quiet); time.sleep(3); ev("played.length = 0"); time.sleep(1); print("a quiet station on AM, near 0.32:", ev("Math.max(...played).toFixed(3)"))
        ev("$('soundMode').value = 'FM'; $('soundMode').dispatchEvent(new Event('change'))"); time.sleep(.3); ev(quiet); time.sleep(2); ev("played.length = 0"); time.sleep(1); print("the same on FM, near 0.03:", ev("Math.max(...played).toFixed(3)"))
        ev(f"$('soundMode').value = '{was}'; $('soundMode').dispatchEvent(new Event('change'))"); time.sleep(.5)
        ev("$('soundMode').value = 'WFM'; $('soundMode').dispatchEvent(new Event('change'))"); time.sleep(1); show("FM 25k, raw"); print("sent:", ev("JSON.stringify(fakePort.log.slice(-4))"))
        ev("fakePort.mode = 0; fakePort.state()"); time.sleep(2.2); ev("fakePort.state()"); time.sleep(.5); show("stopped on the radio"); look("Morse then")
        ev("$('soundListen').click()"); time.sleep(1); ev("fakePort.program = 'screen'; fakePort.reset()"); wait_for("link.connected"); show("EXIT on the radio")
        ev("$('morseInput').value = 'radio'; $('morseStart').click()"); time.sleep(.5); look("Morse without KScope")
        call("Emulation.setDeviceMetricsOverride", width=390, height=900, deviceScaleFactor=1, mobile=False); ev("fakePort.program = 'kscope'"); wait_for("link.app"); ev("$('sound').scrollIntoView()"); time.sleep(.3)
        print("narrow, too wide by:", ev("document.documentElement.scrollWidth - innerWidth")); picture_of("narrow")
    else: ev("$('morse').open = true")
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
    elif mode == "input":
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
