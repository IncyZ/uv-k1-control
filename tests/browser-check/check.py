# Drives the real page in headless Edge. Usage: python check.py OUTPUT_FOLDER [sim] [refresh | cable | names | quick | fm] [basic | app]
# "sim" uses simradio.py; without it the real radio on COM3 is used (nothing else may hold the port).
# "cable" checks the 2-pin cable option; use it with sim.
# "basic" makes the simulated firmware lack the nudge request.
# "app", with refresh: the radio has an app such as v8's spectrum open, which nudging doesn't hurry.
# "refresh" times how long the whole screen takes to arrive after a page refresh.
# "names" checks the station names, lockouts and layout, with tests/fake-radio.js in place of the radio; use it with sim.
# "quick" does the same for the quick buttons, and "fm" for the FM radio panel. They can run side by side.
# "part2" and "part3" run their third of tests/tests.html and nothing else; the plain check runs the first, so run all three.
# Only the others open tests/tests.html: several copies of it at once slow each other down until its timings slip.
# Needs: pip install websocket-client pyserial
import base64, json, pathlib, subprocess, sys, tempfile, threading, time, urllib.request, queue
import serial, websocket
S = sys.argv[1]
if "sim" in sys.argv: import simradio; serial.Serial = simradio.Serial
PORT = 9377 + 2 * ("refresh" in sys.argv) + 4 * ("cable" in sys.argv) + 8 * ("basic" in sys.argv) + 16 * ("names" in sys.argv) + 32 * ("quick" in sys.argv) + 64 * ("fm" in sys.argv) + 128 * ("part2" in sys.argv) + 256 * ("part3" in sys.argv) + 512 * ("app" in sys.argv)
ROOT_PATH = pathlib.Path(__file__).resolve().parents[2]; ROOT = ROOT_PATH.as_uri() + "/"
prof = tempfile.mkdtemp(dir=S)
# "names" starts on the page: in a tab that started as about:blank, Edge refuses full screen ("not granted").
# Without Edge's own background jobs, and after everything else on the computer. Run at most two checks at once on a two-core processor.
QUIET = ["--disable-background-networking", "--disable-component-update", "--disable-sync", "--disable-default-apps", "--disable-extensions", "--no-default-browser-check"]
edge = subprocess.Popen([r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe", "--headless=new",
  f"--remote-debugging-port={PORT}", "--remote-allow-origins=*", f"--user-data-dir={prof}", "--no-first-run", "--window-size=1300,760", *QUIET, ROOT + "index.html" if "names" in sys.argv else "about:blank"], creationflags=subprocess.BELOW_NORMAL_PRIORITY_CLASS)
for _ in range(60):
    try:
        t = [x for x in json.load(urllib.request.urlopen(f"http://127.0.0.1:{PORT}/json")) if x["type"] == "page"][0]; break
    except Exception: time.sleep(.25)
ws = websocket.create_connection(t["webSocketDebuggerUrl"]); lock = threading.Lock(); n = 0; replies = {}; errors = []
forward = True; log = []; ser = None
def send(m, **p):
    global n
    with lock:
        n += 1; i = n; ws.send(json.dumps({"id": i, "method": m, "params": p}))
    return i
def call(m, **p):
    i = send(m, **p); end = time.time() + 30  # Edge can take many seconds to list the ports the first time
    while i not in replies:
        if time.time() > end: raise TimeoutError(m)
        time.sleep(.003)
    return replies.pop(i)
def rx():
    while True:
        try: d = json.loads(ws.recv())
        except Exception: return
        if "id" in d: replies[d["id"]] = d.get("result", d); 
        elif d["method"] == "Runtime.exceptionThrown": errors.append(d["params"]["exceptionDetails"])
        elif d["method"] == "Runtime.consoleAPICalled" and d["params"]["type"] == "error": errors.append(d["params"]["args"])
        elif d["method"] == "Runtime.bindingCalled":
            b = bytes.fromhex(d["params"]["payload"])
            if b[0] == 0xAA: log.append(b.hex())
            if ser and (forward or b[0] == 0x55): ser.write(b)
threading.Thread(target=rx, daemon=True).start()
def ev(e): return call("Runtime.evaluate", expression=e, awaitPromise=True, returnByValue=True).get("result", {}).get("value")
def shot(f): open(f"{S}/{f}", "wb").write(base64.b64decode(call("Page.captureScreenshot")["data"]))
def mouse(sel, hold=.05):
    while not ev("document.readyState === 'complete'"): time.sleep(.05)
    x, y = ev(f"(()=>{{({sel}).scrollIntoView({{block:'nearest'}});const r=({sel}).getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2]}})()")
    for ty in ("mousePressed", "mouseReleased"):
        call("Input.dispatchMouseEvent", type=ty, x=x, y=y, button="left", clickCount=1, buttons=1); time.sleep(hold)
def key(k, code, hold=.05):
    call("Input.dispatchKeyEvent", type="rawKeyDown", key=k, code=code); time.sleep(hold)
    call("Input.dispatchKeyEvent", type="keyUp", key=k, code=code)
state = lambda: ev("[document.getElementById('status').textContent, document.getElementById('fps').textContent, link.connected]")
ink = lambda: ev("link.frame.screen.reduce((s,b)=>s+b.toString(2).replace(/0/g,'').length,0)")
try:
    call("Runtime.enable"); call("Page.enable"); call("Runtime.addBinding", name="toRadio")
    part = "3" if "part3" in sys.argv else "2" if "part2" in sys.argv else "1"
    unit = not any(a in sys.argv for a in ("names", "quick", "fm")); end = time.time() + 90
    if unit: call("Page.navigate", url=ROOT + "tests/tests.html#" + part)
    while unit and time.time() < end and not ev("/All passed|FAILED/.test(document.getElementById('out')?.textContent)"): time.sleep(.1)
    if unit: print(ev("out.textContent"))
    if part != "1": print("errors:", errors); raise SystemExit
    call("Page.navigate", url=ROOT + "index.html"); time.sleep(.7)
    print("file page: secure", ev("isSecureContext"), "real Web Serial present", ev("'serial' in navigator"), "ports", any(a in sys.argv for a in ("names", "quick", "fm")) or ev("navigator.serial.getPorts().then(p=>p.length)"), state())
    call("Page.addScriptToEvaluateOnNewDocument", source="""
      (()=>{ let granted=!!sessionStorage.fakeCable, ctl; const hex=a=>[...a].map(b=>b.toString(16).padStart(2,'0')).join('');
      const port={ getInfo:()=>sessionStorage.fakeCable?{usbVendorId:0x1A86,usbProductId:0x7523}:{usbVendorId:0x36B7}, async open(o){ window.baud=o.baudRate; window.opens=(window.opens||0)+1;
          port.readable=new ReadableStream({start(c){ctl=c}}); port.writable=new WritableStream({write(a){toRadio(hex(a))}}); }, async close(){ if(port.readable.locked||port.writable.locked) throw new Error('closed while locked'); window.closes=(window.closes||0)+1; } };
      window.fakePush=s=>{try{ctl&&ctl.enqueue(Uint8Array.from(atob(s),c=>c.charCodeAt(0)))}catch{}}; window.fakeUnplug=()=>ctl.error(new Error('lost'));
      Object.defineProperty(navigator,'serial',{value:{getPorts:async()=>granted?[port]:[],requestPort:async o=>{window.asked=JSON.stringify(o??null);granted=true;return port}}}); })()""")
    ser = serial.Serial("COM3", 115200, timeout=.01)
    def pump():
        while ser.is_open:
            try: b = ser.read(max(1, ser.in_waiting))
            except Exception: return
            if b: send("Runtime.evaluate", expression=f"window.fakePush&&fakePush('{base64.b64encode(b).decode()}')")
    threading.Thread(target=pump, daemon=True).start()
    call("Page.navigate", url=ROOT + "index.html"); time.sleep(1); print("before click", state())
    mouse("document.getElementById('connect')"); time.sleep(3); print("after click", state()); shot("w_live.png")
    if "names" in sys.argv:
        look = lambda: ev("[$('radioFirmware').textContent, $('radioFirmware').className, $('radioFirmware').hidden, link.connected]")
        print("  firmware:", look())
        big = lambda: ev("[isFull(), $('screen').offsetWidth, $('screen').offsetHeight, innerWidth, innerHeight, getComputedStyle($('controls')).display, document.documentElement.scrollWidth <= innerWidth]")
        print("  full screen, before:", big()); mouse("$('fullScreen')"); time.sleep(1); print("  full screen, on:", big()); shot("w_full.png")
        was = len(log); key("5", "Digit5"); time.sleep(.6); key("Escape", "Escape"); time.sleep(.6); print("  full screen, keys sent (only 5, not EXIT):", [k for k in log[was:] if k[:4] == "aa55"])
        ev("document.fullscreenElement && document.exitFullscreen()"); time.sleep(.6); print("  full screen, off:", big()); key("Escape", "Escape"); time.sleep(.4)
        for version in (b"F4HWN v9.0.0", None):
            ser.version = version; mouse("$('disconnect')"); time.sleep(.6); print("  firmware, disconnected:", look()); mouse("$('connect')"); time.sleep(4 if version else 8); print("  firmware,", version, look(), "keys", ev("link.keys.length")); shot("w_version.png") if version else None
    if any(a in sys.argv for a in ("names", "quick", "fm")):
        call("Emulation.setDeviceMetricsOverride", width=1300, height=1080, deviceScaleFactor=1, mobile=False)
        fake = "\n".join((ROOT_PATH / "tests" / f).read_text(encoding="utf-8").replace('"use strict";', "") for f in ("spectrum-screen.js", "menu-screen.js", "fake-fm.js", "fake-radio.js", "fake-memory.js"))
        mouse("$('disconnect')"); time.sleep(.5); print("not connected: buttons off", ev("[...document.querySelectorAll('#quick button')].map(b => b.disabled).join()"))
        ev("(0,eval)(" + json.dumps(fake + """;globalThis.fakeRadio = new FakeRadio({ delay: 60, countIndex: 0, step: 7, jump: 80000 });
          link.press = (k, l) => fakeRadio.press(k, l); link.askVersion = () => fakeRadio.askVersion(); link.readMemory = (a, n) => fakeRadio.readMemory(a, n); fakeRadio.memory = fakeMemory();
          fakeRadio.onFrame = () => { link.frame = fakeRadio.frame; link.onChange(); };
          link.running = true; fakeRadio.onFrame(); link.set(true, 'Connected');""") + ")")
        if "fm" in sys.argv:
            ev("fmList = [[899, 'BBC Radio 2'], [921, 'BBC Radio 3'], [955, 'Test FM'], [971, 'Local'], [982, 'BBC Radio 1'], [1000, ''], [1003, 'Classic FM'], [1032, ''], [1045, 'Town Radio'], [1052, ''], [1056, 'City FM'], [1060, ''], [1066, 'Coast']].map(([units, name]) => ({ units, name })); saveFmStations()")
            ev("fakeRadio.fmOptions = { builtIn: true, band: 2, units: 971, stored: { 1: 899, 2: 955, 3: 1056, 4: 1077 }, onAir: [955, 971, 982, 1017], tick: 30 }; fakeRadio.view = 'main'; fakeRadio.show()")
            state = lambda: ev("[$('fmMhz').textContent, $('fmName').textContent, $('fmPower').textContent, [...document.querySelectorAll('#fmList .on .mhz')].map(e => e.textContent).join(), $('fmCount').textContent, $('fmBand').textContent + ' ' + $('fmBand').className, $('fmStatus').textContent, !$('fmDetails').hidden, fakeRadio.view].join(' | ')")
            def step(what, sel, wait=.4):
                if sel: mouse(sel, .01)
                start = time.time(); time.sleep(.05)
                while ev("tuner.busy") and time.time() - start < 20: time.sleep(.03)
                took = time.time() - start; time.sleep(wait); print(f"  fm {took:.1f}s {what}: {state()}")
            folded = lambda: ev("[$('fmOpen').open, $('fmBody').offsetHeight > 0, $('fmState').innerText].join(' | ')")
            print("  closed at first:", folded()); mouse("document.querySelector('#fmOpen summary')"); print("  opened:", folded())
            step("off", None); print("  playing-only buttons off:", ev("[$('fmUp').disabled, $('fmAdd').disabled, $('fmNext').disabled]"))
            step("on", "$('fmPower')"); step("band", "$('fmBand')"); print("  firmware shown:", ev("$('firmware').textContent")); step("list, 105.6", "document.querySelector('[data-units=\"1056\"] .play')"); print("  on the screen:", ev("fmLabel().map(r => r.text).join()")); step("next", "$('fmNext')"); step("previous", "$('fmPrevious')")
            step("+0.1", "$('fmUp')"); step("add", "$('fmAdd')"); print("  naming:", ev("document.activeElement.tagName + ' ' + document.activeElement.value"))
            for ch in "My 5": call("Input.dispatchKeyEvent", type="keyDown", key=ch, text=ch, code="Digit5" if ch == "5" else ""); call("Input.dispatchKeyEvent", type="keyUp", key=ch)
            key("Enter", "Enter"); step("named", None); ev("fmStation(1057).name = 'A very long station name to see if it fits'; update(); scrollTo(0, 0)"); time.sleep(.3); shot("fm_long.png"); ev("fmStation(1057).name = 'My 5'; update()")
            ev("$('fmInput').value = '95.5'"); step("typed 95.5", "document.querySelector('#fmTune button')"); ev("$('fmInput').value = '145.5'"); step("typed 145.5", "document.querySelector('#fmTune button')")
            for w, h in ((3440, 1270), (1920, 950), (1300, 1080)):
                call("Emulation.setDeviceMetricsOverride", width=w, height=h, deviceScaleFactor=1, mobile=False); time.sleep(.3); ev("scrollTo(0, 0); fakeRadio.show()"); time.sleep(.3)
                print(f"  layout {w}x{h}: panel bottom, page", ev("[$('fm').getBoundingClientRect().bottom, document.documentElement.scrollHeight].map(Math.round)")); shot(f"fm_{w}.png")
            ev("$('fm').scrollIntoView({ block: 'center' })")
            step("read", "$('fmRead')"); step("seek", "$('fmSeek')", 4); ev("fakeRadio.view = 'main'; fakeRadio.show(); link.frame.flags = 4; link.onChange()"); step("signal on the main frequency", None); ev("fakeRadio.view = 'fm'; fakeRadio.show()"); step("signal over", None); step("scan, first click", "$('fmScan')"); print("  button:", ev("$('fmScan').textContent")); shot("fm_ask.png")
            step("scan, second click", "$('fmScan')"); end = time.time() + 30
            while time.time() < end and not ev("$('fmStatus').textContent.includes('stations in the radio')"): time.sleep(.1)
            step("scan finished", None); step("scan asked, not confirmed", "$('fmScan')", 5.5); print("  button:", ev("$('fmScan').textContent"))
            step("remove 89.9", "document.querySelector('[data-units=\"899\"] .remove')"); 
            mouse("document.querySelector('#fmOpen summary')"); print("  closed while it plays:", folded()); mouse("document.querySelector('#fmOpen summary')")
            step("off", "$('fmPower')")
            call("Page.navigate", url=ROOT + "index.html"); time.sleep(1); print("after a refresh:", ev("[$('fmCount').textContent, fmStation(1052)?.name, fmStation(1056)?.name, !fmStation(899)].join(' | ')"))
            call("Emulation.setDeviceMetricsOverride", width=390, height=1300, deviceScaleFactor=1, mobile=False); time.sleep(.5); ev("$('fm').scrollIntoView()"); time.sleep(.2)
            print("narrow overflow px:", ev("document.documentElement.scrollWidth-innerWidth")); print("  too wide:", ev("[...document.querySelectorAll('body *')].filter(e => e.getBoundingClientRect().right > innerWidth).map(e => e.id || e.tagName + ' in ' + e.parentElement.id).join()")); shot("fm_narrow.png"); print("errors:", errors); raise SystemExit
        if "names" in sys.argv:
            mouse("document.querySelectorAll('#quick button')[1]", .01); start = time.time()
            ev("press(KEY.N9); release(KEY.N9)"); time.sleep(.4); print("while busy: others off", ev("[...document.querySelectorAll('#quick button')].every(b => b.disabled)"), "|", ev("$('quickStatus').textContent")); shot("p_busy.png")
            while ev("tuner.busy") and time.time() - start < 12: time.sleep(.03)
            print(f"  {time.time() - start:.1f}s  {ev('$(`quickStatus`).textContent')}"); shot("p_done.png")
        ev("fakeRadio.view = 'main'; fakeRadio.show()")
        for i, name in enumerate(ev("QUICK_BUTTONS.map(b => b[0])") if "quick" in sys.argv else []):
            ev("keyMapBox.open && keyMapBox.close(); if (!globalThis.savedFiles) { globalThis.savedFiles = []; download = async (blob, name) => { const text = await blob.text(); savedFiles.push(name.replace(/\\d/g, '0') + ' ' + text.split('\\r\\n').slice(1).join(' / ')); }; }")
            mouse(f"document.querySelectorAll('#quick button')[{i}]", .01); start = time.time(); time.sleep(.05)
            while ev("tuner.busy") and time.time() - start < 15: time.sleep(.03)
            print(f"  quick {time.time() - start:.1f}s  {name}: {ev('$(`quickStatus`).textContent')} | problem {ev('!$(`quickDetails`).hidden')} | {ev('fakeRadio.view')} | arrows {ev('fakeRadio.jump / 100')}k")
            if name == "Lock keys": mouse(f"document.querySelectorAll('#quick button')[{i}]", .01); time.sleep(1.5); print("    again:", ev("$('quickStatus').textContent"))
        if "quick" in sys.argv:
            ev("fakeRadio.view = 'spectrum'; fakeRadio.show()"); time.sleep(.3); mouse("quickButton('Save channels')", .01); time.sleep(.1)
            while ev("tuner.busy"): time.sleep(.05)
            time.sleep(.2); print("  saved channels, twice:", ev("savedFiles.join(' | ') + ' | ' + $('quickStatus').textContent")); mouse("quickButton('Key map')", .01); time.sleep(.1)
            while ev("tuner.busy"): time.sleep(.05)
            show = lambda: ev("[keyMapBox.open, keyMapBox.querySelectorAll('.key').length, keyMapBox.querySelectorAll('tr').length, [...keyMapBox.querySelectorAll('.v')].filter(v => v.textContent).length, keyMapBox.querySelector('p').textContent, keyMapBox.scrollWidth <= keyMapBox.clientWidth].join(' | ')")
            print("  key map:", show()); shot("q_keymap.png"); ev("keyMapBox.scrollTop = 1500"); time.sleep(.2); shot("q_keymap2.png")
            was = ev("fakeRadio.log.length"); key("5", "Digit5"); [call("Input.dispatchKeyEvent", type=t, key="Escape", code="Escape", windowsVirtualKeyCode=27) for t in ("rawKeyDown", "keyUp")]; time.sleep(.3); print("  key map, after 5 and Esc: keys to the radio, open:", ev("fakeRadio.log.length") - was, ev("keyMapBox.open"))
            for view, memory in (("spectrum", "fakeMemory()"), ("main", "null")):
                ev(f"fakeRadio.view = '{view}'; fakeRadio.memory = {memory}; fakeRadio.show()"); time.sleep(.3); mouse("quickButton('Key map')", .01); time.sleep(.1)
                while ev("tuner.busy"): time.sleep(.05)
                print(f"  key map from {view}, memory {memory}:", show(), "|", ev("$('quickStatus').textContent + ' ' + fakeRadio.view + ' ' + [...keyMapBox.querySelectorAll('.wide span')].slice(0, 2).map(s => s.textContent)")); mouse("keyMapBox.querySelector('.primary')"); time.sleep(.2); print("    closed:", not ev("keyMapBox.open"))
            mine = lambda: ev("[[...document.querySelectorAll('#bandList .play')].map(b => b.innerText.replace(/\\n+/g, ' / ')).join(' ; '), $('bandStatus').textContent, 'form ' + !$('bandForm').hidden].join(' | ')")
            def click(sel):
                mouse(sel, .01); start = time.time(); time.sleep(.05)
                while ev("tuner.busy") and time.time() - start < 25: time.sleep(.03)
                return f"{time.time() - start:.1f}s"
            def enter(): call("Input.dispatchKeyEvent", type="keyDown", key="Enter", code="Enter", text="\r", windowsVirtualKeyCode=13); call("Input.dispatchKeyEvent", type="keyUp", key="Enter", code="Enter", windowsVirtualKeyCode=13); time.sleep(.2)
            def typed(text):
                for ch in text: call("Input.dispatchKeyEvent", type="keyDown", key=ch, text=ch, code="Digit5" if ch == "5" else ""); call("Input.dispatchKeyEvent", type="keyUp", key=ch)
            row = lambda i, part: f"document.querySelectorAll('#bandList li')[{i}].querySelector('.{part}')"
            wide = lambda: call("Emulation.setDeviceMetricsOverride", width=3440, height=1270, deviceScaleFactor=1, mobile=False)
            wide(); ev("fakeRadio.view = 'main'; fakeRadio.show()"); time.sleep(.5); ev("fakeRadio.show()"); time.sleep(.3); print("  arrows on the main screen hidden:", ev("$('moveUp').hidden"))
            ev("fakeRadio.view = 'spectrum'; fakeRadio.start = 14420000; fakeRadio.step = 9; fakeRadio.jump = 80000; fakeRadio.show()"); time.sleep(.5); ev("fakeRadio.show()"); time.sleep(.3)
            at = lambda: ev("[fakeRadio.start / 1e5, $('quickStatus').textContent, $('moveStatus').textContent].join(' | ')"); arrow = lambda i: f"document.querySelectorAll('.move')[{i}]"
            for i in range(6): print("  arrow", ev(arrow(i) + ".title"), click(arrow(i)), at())
            nudge = lambda i: f"document.querySelectorAll('.nudge')[{i}]"
            for i in range(7): print("  control", ev(nudge(i) + ".title"), click(nudge(i)), ev("JSON.stringify(fakeRadio.settings)"), "|", ev("$('quickStatus').textContent"))
            for i in (7, 9, 10, 12, 13, 7, 8, 11): print("  control", ev(nudge(i) + ".title"), click(nudge(i)), ev("JSON.stringify([fakeRadio.auto, fakeRadio.sense, fakeRadio.level, fakeRadio.jump])"), "|", ev("$('quickStatus').textContent"))
            ev("fakeRadio.auto = false; fakeRadio.jump = 80000; fakeRadio.show()")
            for i in (3, 3, 3, 1): mouse(nudge(i), .01)
            mouse(arrow(3), .01); print("  controls, quick clicks:", click(nudge(4)), ev("JSON.stringify(fakeRadio.settings)")); ev("fakeRadio.mode = 0; fakeRadio.start = 14420000; fakeRadio.show()")
            mouse(arrow(3), .01); time.sleep(.3); mouse(arrow(3), .01); print("  arrows while moving on, others off:", ev("[document.querySelector('.move').disabled, document.querySelector('#quick button').disabled]"), click(arrow(3)), at()); shot("q_empty.png")
            ev("fakeRadio.start = 14413125; fakeRadio.step = 7; fakeRadio.jump = fakeRadio.halfWidth; fakeRadio.show()")
            print("  bands, form open:", click("$('saveBand')"), ev("document.activeElement.id + ' ' + document.activeElement.value")); shot("q_form.png")
            keys = ev("fakeRadio.log.length"); typed("Tower 5"); enter(); print("  bands, saved:", mine(), "| typing pressed radio keys:", ev("fakeRadio.log.length") - keys)
            ev("fakeRadio.auto = false; fakeRadio.level = -104; fakeRadio.start = 14412500; fakeRadio.mode = 0; fakeRadio.show()"); click("$('saveBand')"); enter(); print("  bands, second:", mine())
            click("$('saveBand')"); key("Escape", "Escape"); print("  bands, Esc:", mine())
            for i in (0, 1): print("  bands, used:", click(row(i, "play")), ev("$('bandStatus').textContent"), ev("JSON.stringify([fakeRadio.settings, fakeRadio.auto, fakeRadio.level])"))
            look = lambda what: print(f"  bands, {what}:", ev("[...document.querySelectorAll('#bandList .over, #bandList .remove')].map(b => b.textContent + (b.classList.contains('sure') ? '!' : '')).join() + ' | ' + $('bandStatus').textContent + ' | ' + loadBands().length"))
            twice = lambda sel: (mouse(sel, .01), time.sleep(.4), click(sel))
            mouse(row(0, "over")); look("save over asks"); shot("q_ask.png"); mouse(row(1, "remove")); look("delete asks instead"); shot("q_ask2.png"); time.sleep(5.2); look("nobody answered")
            ev(row(0, "remove") + ".click(); " + row(0, "remove") + ".click()"); look("double-click only asks"); time.sleep(5.2)
            ev("fakeRadio.level = -99; fakeRadio.show()"); twice(row(0, "over")); print("  bands, saved over the first:", mine())
            ev("fakeRadio.view = 'main'; fakeRadio.show()"); twice(row(0, "over")); print("  bands, save over from the main screen:", mine())
            mouse(row(1, "edit")); typed("TOWER 5"); enter(); print("  bands, name in use:", mine()); mouse(row(1, "edit")); typed("Low 2 m"); enter(); print("  bands, renamed:", mine())
            twice(row(0, "remove")); print("  bands, removed:", mine())
            ev("storeBands([...loadBands(), ...['City approach', 'Airfield', 'A name that is 30 letters long', 'Four'].map(name => ({ ...loadBands()[0], name }))]); fakeRadio.view = 'spectrum'; fakeRadio.show()")
            for w, h in ((3440, 1270), (1920, 950), (1300, 1080), (390, 1300)):
                call("Emulation.setDeviceMetricsOverride", width=w, height=h, deviceScaleFactor=1, mobile=False); time.sleep(.4); ev("scrollTo(0, 0); fakeRadio.show()"); time.sleep(.2); w == 390 and ev("$('bands').scrollIntoView()"); print(f"  layout {w}: page height, too wide by, screen, bands", ev("[document.documentElement.scrollHeight, document.documentElement.scrollWidth - innerWidth, ...['screen', 'bands'].map(i => { const r = $(i).getBoundingClientRect(); return [r.left, r.top, r.width, r.height].map(Math.round) })]")); shot(f"q_{w}.png")
            wide(); ev("fakeRadio.step = 3; fakeRadio.jump = 6400; fakeRadio.show()"); time.sleep(.6); ev("fakeRadio.show()"); time.sleep(.3); shot("q_fine.png"); ev("storeBands(Array.from({ length: 40 }, (_, i) => ({ ...loadBands()[0], name: 'Band ' + i })))"); print("  40 bands: page height", ev("document.documentElement.scrollHeight"))
            call("Page.navigate", url=ROOT + "index.html"); time.sleep(1); print("  bands after a refresh:", ev("document.querySelectorAll('#bandList li').length"))
            # The settings file, with the real download and load code but no file window.
            ev("globalThis.files = []; download = (blob, name) => files.push({ blob, name }); fmList = [{ units: 955, name: 'Test FM' }]; saveFmStations(); lockouts = [{ units: 11905000, name: 'Tower', until: null, sent: false }, { units: 12000000, name: '', until: Date.now() + 6e5, sent: false }]; saveLockouts(); storeBands(loadBands().slice(0, 3))")
            have = lambda: ev("[loadBands().map(b => b.name).join(), fmList.map(s => s.units + ' ' + s.name).join(), lockouts.map(l => l.units).join(), $('bandStatus').textContent, 'asking ' + !$('fileAsk').hidden, $('fileText').textContent].join(' | ')")
            mouse("$('fileSave')"); time.sleep(.2); print("  file, saved:", ev("files[0].name"), have()); print("  file:", ev("files[0].blob.text().then(t => t.replace(/\\s+/g, ' ').slice(0, 330))"))
            give = lambda what: (ev(f"(async () => {{ const t = new DataTransfer(); t.items.add(new File([{what}], 'x.json')); $('fileChoice').files = t.files; $('fileChoice').dispatchEvent(new Event('change')); }})()"), time.sleep(.3))
            give("'hello'"); print("  file, not a settings file:", have()); give("files[0].blob"); mouse("$('fileCancel')"); print("  file, cancelled:", have())
            give("files[0].blob"); mouse("$('fileAdd')"); print("  file, the same added:", have())
            ev("storeBands([{ ...loadBands()[0], name: 'Mine' }]); fmList = [{ units: 1000, name: 'Mine' }]; saveFmStations(); lockouts = []; saveLockouts()")
            give("files[0].blob"); wide(); time.sleep(.3); shot("q_file.png"); print("  file, page height while it asks", ev("document.documentElement.scrollHeight")); mouse("$('fileAdd')"); print("  file, added:", have())
            give("files[0].blob"); mouse("$('fileReplace')"); print("  file, replaced:", have())
            call("Page.navigate", url=ROOT + "index.html"); time.sleep(1); print("  file, after a refresh:", have())
            if ev("!!$('listLoad')"):  # the public version's station lists
                ev("$('stationLists').open = true"); names = lambda: ev("[$('listCount').textContent, $('listStatus').textContent, STATIONS.map(s => s[1] + ' ' + s[3]).join(), !$('listClear').hidden].join(' | ')"); print("  list, none:", names())
                ev("(() => { const t = new DataTransfer(); t.items.add(new File(['Frequency,Name,Mode,Lat,Long\\n119.05,Far,AM,55,-3\\n119.05,Near,AM,51,0'], 'x.csv')); $('listFile').files = t.files; $('listFile').dispatchEvent(new Event('change')); })()"); time.sleep(.5); print("  list, loaded:", names())
                mouse("$('homeText')"); typed("somewhere"); enter(); print("  list, bad place:", names()); ev("$('homeText').value = ''"); mouse("$('homeText')"); typed("51.5, -0.1"); enter(); print("  list, place set:", names(), "| typing in the box:", ev("document.activeElement.id")); wide(); time.sleep(.4); shot("q_list.png"); print("  list, page height", ev("document.documentElement.scrollHeight"))
                call("Page.navigate", url=ROOT + "index.html"); time.sleep(1); ev("$('stationLists').open = true"); print("  list, after a refresh:", names(), ev("mergeSites(stationsOn(11905000, 'AM', 833)).map(s => s.name + ' ' + sitesDetail(s)).join()"))
                mouse("$('listClear')"); time.sleep(.4); mouse("$('listClear')"); print("  list, removed:", names())
            print("errors:", errors); raise SystemExit
        ev("fakeRadio.view = 'spectrum'; fakeRadio.show()")
        names = lambda: ev("[$('names').hidden, $('namesTitle').textContent, $('namesTitle').className, [...document.querySelectorAll('#namesList li')].map(l => [...l.children].map(c => c.textContent).join(' | ')), $('namesNote').textContent]")
        def signal(mhz, mode, wait=.5):
            ev(f"fakeRadio.signal = {json.dumps(mhz and {'mhz': mhz})}; fakeRadio.mode = {mode}; fakeRadio.show()")
            for _ in range(int(wait / .05)): time.sleep(.05); ev("fakeRadio.show()")
            print("  names:", names())
        locks = lambda: ev("[...document.querySelectorAll('#lockoutList li')].map(l => l.textContent).concat($('lockTimed').disabled, $('lockKeep').disabled, [...fakeRadio.skipped].join(), fakeRadio.settings.step, $('lockoutStatus').textContent, fakeRadio.log.filter(k => k === KEY.SIDE1).length)")
        def report(what, wait):
            for _ in range(int(wait / .05)): time.sleep(.05); ev("fakeRadio.show()")
            print(f"  lockout, {what}:", locks())
        signal(None, 1); signal("119.05000", 1); mouse("$('lockTimed')"); report("10 min", 1); shot("l_one.png")
        signal("121.50000", 1); mouse("$('lockKeep')"); report("kept", 1); shot("l_two.png")
        ev("fakeRadio.skipped.clear()"); signal("119.05000", 1, 1); report("skipped again by itself after a retune", .3)
        ev("lockouts[0].until = Date.now(); 0"); report("time up", 4); print("  names:", names())
        mouse("$('clearLockouts')"); report("clear all", 4)
        signal(None, 1); signal("119.05000", 1); shot("n_air.png"); signal("145.70000", 0); shot("n_ham.png"); signal("144.95000", 0); call("Emulation.setDeviceMetricsOverride", width=3440, height=1270, deviceScaleFactor=1, mobile=False); time.sleep(.4); ev("fakeRadio.show()"); time.sleep(.2); shot("n_use.png"); ev("fakeRadio.signal.dbm = -106; fakeRadio.show()"); time.sleep(1.5); ev("fakeRadio.show()"); time.sleep(.2); shot("n_auto.png"); print("  strength in automatic: radio in manual, page shows", ev("[!fakeRadio.auto, strength.was, findShapes(findText(link.frame.screen)).runs[0].text]")); ev("fakeRadio.auto = false; fakeRadio.signal.dbm = -112; fakeRadio.show()"); time.sleep(.7); ev("fakeRadio.show()"); time.sleep(.2); shot("n_meter.png"); ev("fakeRadio.signal = null; fakeRadio.show()"); time.sleep(.3); shot("n_idle.png"); ev("fakeRadio.auto = true; fakeRadio.show()"); call("Emulation.setDeviceMetricsOverride", width=1300, height=1080, deviceScaleFactor=1, mobile=False); signal("145.70000", 0)
        for w, h in ((3440, 1270), (1920, 950), (1300, 1080)):
            call("Emulation.setDeviceMetricsOverride", width=w, height=h, deviceScaleFactor=1, mobile=False); time.sleep(.3); ev("scrollTo(0, 0); fakeRadio.show()"); time.sleep(.2)
            print(f"  layout {w}x{h}: screen, names bottom, page", ev("[...['screen', 'names'].map(i => { const r = $(i).getBoundingClientRect(); return [r.width, r.height, r.bottom].map(Math.round) }), document.documentElement.scrollHeight]")); shot(f"wide_{w}.png")
        # Hold and back: with a signal, then on the last one heard; tuned with a key while holding; a refresh; left another way.
        ev("Object.assign(fakeRadio, { auto: true, noLine: false, start: 14520000, step: 9, countIndex: 1, rxMode: 2, tuned: { units: 14550000, bands: Object.fromEntries([1, 2, 3, 4, 5, 6, 7].map(n => ['F' + n, { step: 1250, mode: 0 }])) } }); strength.setWas(null)")
        held_state = lambda: ev("[$('hold').textContent, $('hold').disabled, $('holdStatus').textContent, fakeRadio.view, fakeRadio.tuned.units, fakeRadio.rxMode, $('controls').hidden].join(' | ')")
        def hold(what, wait=.6):
            mouse("$('hold')", .01); time.sleep(1.5); print("    busy:", held_state()); shot("h_busy.png"); start = time.time()
            while ev("holdJob") and time.time() - start < 40: time.sleep(.1)
            took = time.time() - start + 1.5; time.sleep(wait); ev("fakeRadio.show()"); print(f"  hold, {what}, {took:.1f}s:", held_state(), names())
        signal("145.60000", 0, 1); print("  hold, before:", held_state()); shot("h_before.png"); hold("held"); shot("h_held.png")
        for _ in range(8): ev("link.frame.flags |= 1; 0"); time.sleep(.05)
        ev("press(KEY.UP); release(KEY.UP)"); time.sleep(.3); ev("fakeRadio.show()"); time.sleep(.3); ev("fakeRadio.show()"); time.sleep(.3); ev("fakeRadio.show()"); print("  hold, one step up:", names()[1])
        ev("hold = loadHold(); holdSeen = false; heard = null; shownNames = ''; nextCheck = 0; fakeRadio.show()"); print("  hold, after a refresh:", names()[1], "|", held_state())
        hold("back"); shot("h_back.png"); signal(None, 0); hold("last heard"); ev("fakeRadio.view = 'spectrum'; fakeRadio.show()"); time.sleep(.3); ev("fakeRadio.show()"); print("  hold, spectrum opened another way:", held_state(), ev("[hold.active, hold.undo.home].join()"))
        ev("setHold(null); fakeRadio.tuned = null; fakeRadio.step = 7; fakeRadio.countIndex = 0; fakeRadio.show()")
        signal("156.80000", 0); signal("137.50000", 0); signal(None, 0)
        ev("fakeRadio.view = 'main'; fakeRadio.show()"); time.sleep(.3); ev("fakeRadio.show()"); time.sleep(.2); print("  main screen:", names()[0])
        print("keypad key 9 sent while busy:", ev("fakeRadio.log.includes(KEY.N9)"))
        call("Emulation.setDeviceMetricsOverride", width=390, height=1300, deviceScaleFactor=1, mobile=False); time.sleep(.5)
        print("narrow overflow px:", ev("document.documentElement.scrollWidth-innerWidth")); shot("p_narrow.png"); print("errors:", errors); raise SystemExit
    if "cable" in sys.argv:
        print("usb-c: baud", ev("baud"), "filter", ev("asked"), "choice locked", ev("$('kind').disabled"))
        mouse("$('disconnect')"); time.sleep(.8); ser.slow = True; ev("sessionStorage.fakeCable = 1")
        ev("$('kind').value='cable'; $('kind').dispatchEvent(new Event('change'))")
        mouse("$('connect')"); time.sleep(4); print("cable: baud", ev("baud"), "filter", ev("asked"), state(), "missing", ev("link.missing"))
        key("5", "Digit5"); time.sleep(1.5); print("key 5 worked:", ink() == 0); key("Escape", "Escape"); time.sleep(1.5); print("EXIT worked:", ink() > 0); shot("c_cable.png")
        call("Page.navigate", url=ROOT + "index.html"); t0 = time.time(); time.sleep(.5)
        while ev("link.missing") and time.time() - t0 < 15: time.sleep(.05)
        print(f"screen complete after {time.time() - t0:.1f}s"); time.sleep(1.2)
        print("after refresh, no click: baud", ev("baud"), "asked again", ev("window.asked ?? null"), state(), "missing", ev("link.missing"))
        mouse("$('disconnect')"); time.sleep(.8); mouse("$('connect')"); time.sleep(2); print("click asks again:", ev("window.asked ?? null"), state()); print("errors:", errors); raise SystemExit
    if "refresh" in sys.argv:
        ser.app = "app" in sys.argv; ser.static = not ser.app; ser.basic = "basic" in sys.argv; time.sleep(1)
        for attempt in range(3):
            call("Page.navigate", url=ROOT + "index.html"); time.sleep(.2)
            while not ev("document.readyState === 'complete' && typeof link === 'object'"): time.sleep(.05)
            mouse("document.getElementById('connect')"); t0 = time.time()
            seen = set()
            while (left := ev("link.missing")) and time.time() - t0 < 25: seen.add(ev("link.status + (link.frame ? ', HALF A SCREEN SHOWN' : '')")); time.sleep(.02)
            print(f"refresh {attempt + 1}: {time.time() - t0:.1f}s, missing {left}, meanwhile {sorted(seen)}")
        ev("link.inApp = () => true; link.disconnect()"); time.sleep(.5); mouse("document.getElementById('connect')"); time.sleep(9); print("version, with an app open:", ev("link.firmware"), state())
        ev("link.inApp = () => false"); time.sleep(1.5); print("app closed:", ev("link.firmware"), ev("$('radioFirmware').textContent"))
        time.sleep(1.5); print(state()); shot("r_full.png"); print("errors:", errors); raise SystemExit
    a = ink(); key("5", "Digit5"); time.sleep(1); b = ink(); shot("w_five.png"); print("ink before/after key 5:", a, b, log)
    if b < a * .5:
        mouse("[...document.querySelectorAll('#keypad button')].find(x=>x.textContent.startsWith('EXIT'))"); time.sleep(1); print("ink after EXIT click:", ink(), log)
    forward = False; log.clear()   # below: checked on the wire only, not sent to the radio
    mouse("buttons.get(KEY.MENU)", .7); key("Enter", "Enter"); key("0", "Digit0"); key("F1", "F1"); key("#", "Backslash"); key("[", "BracketLeft"); key("]", "BracketRight"); mouse("buttons.get(KEY.UP)"); mouse("buttons.get(KEY.SIDE2)"); time.sleep(2); print("long MENU, MENU, 0, F1, #, [, ], up, side 2:", log)
    ev("fakeUnplug()"); time.sleep(.3); print("unplugged", state()); time.sleep(2.5); print("replugged", state(), "opens/closes", ev("[opens,closes]"))
    buttons = lambda: ev("['connect','disconnect'].map(id=>$(id).disabled?'off':'on').join('/')")
    # Another tab of the same page connects: this one must let go and not come back by itself.
    ev("(()=>{const f=document.createElement('iframe');f.src='about:blank';document.body.append(f);f.contentWindow.localStorage.setItem('uvk1-in-use','other tab');f.remove()})()")
    time.sleep(2.5); print("other tab took it", state(), "opens/closes", ev("[opens,closes]"), "connect/disconnect", buttons())
    mouse("document.getElementById('connect')"); time.sleep(1.5); print("taken back", state(), buttons())
    ev("navigator.serial.getPorts().then(([p])=>{p.realOpen=p.open;p.open=async()=>{throw new Error('busy')}})"); ev("fakeUnplug()")
    time.sleep(2.6); print("port busy", state(), buttons())
    mouse("document.getElementById('disconnect')"); time.sleep(.4); print("stopped trying", state(), buttons())
    mouse("document.getElementById('connect')"); time.sleep(.3); print("connecting", state(), buttons())
    ev("navigator.serial.getPorts().then(([p])=>{p.open=p.realOpen})"); mouse("document.getElementById('connect')"); time.sleep(.8); print("free again", state(), buttons())
    mouse("document.getElementById('disconnect')"); time.sleep(.8); print("disconnected", state(), ev("[opens,closes]"), buttons())
    call("Emulation.setDeviceMetricsOverride", width=390, height=800, deviceScaleFactor=2, mobile=False); time.sleep(.5)
    print("narrow overflow px:", ev("document.documentElement.scrollWidth-innerWidth")); shot("w_narrow.png")
    print("errors:", errors)
finally:
    if ser: ser.close()
    try: send("Browser.close")
    except Exception: pass
    time.sleep(1); edge.poll() is None and edge.terminate()
